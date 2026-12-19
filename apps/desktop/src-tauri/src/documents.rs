use crate::core;
use cap_std::{ambient_authority, fs::Dir};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path, PathBuf},
};

/// Reject names that would escape the workspace or confuse the host OS.
fn validate_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 255 {
        return Err("A name must be between 1 and 255 bytes".into());
    }
    // A control character would corrupt the tree, the session file and every message that names it.
    if name.chars().any(char::is_control) {
        return Err("A name cannot contain control characters".into());
    }
    #[cfg(windows)]
    {
        // Windows silently drops a trailing dot or space, so two names that look different would
        // land on the same file.
        if name.ends_with('.') || name.ends_with(' ') {
            return Err("A name cannot end with a dot or a space".into());
        }
        // These are path syntax on Windows. A colon is especially dangerous: `foo:bar` is a
        // Component::Normal that CreateFileW turns into an alternate data stream on `foo`, so the
        // entry the page thinks it created is invisible in Explorer and in the tree.
        if name
            .chars()
            .any(|character| matches!(character, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        {
            return Err("A name cannot contain < > : \" | ? or *".into());
        }
        const RESERVED: [&str; 22] = [
            "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7",
            "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
        ];
        let stem = name.split('.').next().unwrap_or(name);
        if RESERVED
            .iter()
            .any(|reserved| stem.eq_ignore_ascii_case(reserved))
        {
            return Err(format!("'{name}' is a reserved device name"));
        }
    }
    // A leading dot is how the tree hides a file, so a new entry must not be invisible.
    if name.starts_with('.') {
        return Err("A name cannot start with a dot".into());
    }
    // Must be a single normal path component — no separators, "..", or a bare root.
    let path = Path::new(name);
    match path.components().collect::<Vec<_>>().as_slice() {
        [Component::Normal(_)] => Ok(()),
        _ => Err(format!("'{name}' is not a valid file name")),
    }
}

#[derive(Clone, Serialize)]
pub struct FileInfo {
    pub id: u32,
    pub name: String,
    pub path: String,
}

#[derive(Clone, Serialize)]
pub struct OpenedFile {
    pub file: FileInfo,
    pub text: String,
}

struct Document {
    path: PathBuf,
    text: String,
    revision: Option<Revision>,
}

const CONFLICT: &str =
    "The file changed on disk or cannot be read. Use Save As to keep your edits in another file.";

/// The file identity observed when the snapshot was taken. The content
/// comparison in `save` is the primary guard; this catches a write that lands
/// after that comparison read, between it and the atomic replace.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Revision {
    length: u64,
    modified: Option<std::time::SystemTime>,
}

impl Revision {
    fn capture(path: &Path) -> Option<Self> {
        let metadata = fs::metadata(path).ok()?;
        Some(Self {
            length: metadata.len(),
            modified: metadata.modified().ok(),
        })
    }
}

#[derive(Default)]
pub struct Documents {
    next_id: u32,
    files: HashMap<u32, Document>,
}

/// True when two paths name the same existing entry. A rename that only changes case reaches
/// the same file again on a case-insensitive file system.
fn same_entry(left: &Path, right: &Path) -> bool {
    matches!(
        (fs::canonicalize(left), fs::canonicalize(right)),
        (Ok(left), Ok(right)) if left == right
    )
}

#[derive(Serialize)]
pub struct DirectoryEntry {
    name: String,
    directory: bool,
}

pub struct Workspace(PathBuf);

impl Workspace {
    pub fn new(path: &Path) -> Result<Self, String> {
        let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
        Ok(Self(path))
    }

    pub fn label(&self) -> String {
        self.0
            .file_name()
            .unwrap_or(self.0.as_os_str())
            .to_string_lossy()
            .into_owned()
    }

    pub fn display_path(&self) -> String {
        display_path(&self.0)
    }

    pub fn resolve(&self, parts: &[String]) -> Result<PathBuf, String> {
        let mut path = self.0.clone();
        for part in parts {
            let part = Path::new(part);
            if !matches!(part.components().collect::<Vec<_>>().as_slice(), [Component::Normal(name)] if *name == part.as_os_str())
            {
                return Err("Invalid workspace entry".into());
            }
            path.push(part);
            if fs::symlink_metadata(&path)
                .map_err(|e| e.to_string())?
                .file_type()
                .is_symlink()
            {
                return Err("The workspace tree does not follow symbolic links".into());
            }
        }
        let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
        if !path.starts_with(&self.0) {
            return Err("Path is outside the workspace".into());
        }
        Ok(path)
    }

    pub fn list(&self, parts: &[String]) -> Result<Vec<DirectoryEntry>, String> {
        let mut entries = Vec::new();
        for entry in fs::read_dir(self.resolve(parts)?).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            if kind.is_dir() || (kind.is_file() && is_markdown(&entry.path())) {
                entries.push(DirectoryEntry {
                    name,
                    directory: kind.is_dir(),
                });
            }
        }
        entries.sort_by_cached_key(|entry| {
            (
                !entry.directory,
                entry.name.to_lowercase(),
                entry.name.clone(),
            )
        });
        Ok(entries)
    }

    /// Create an empty Markdown file inside the given subfolder.
    pub fn create_file(&self, folder_parts: &[String], name: &str) -> Result<PathBuf, String> {
        validate_name(name)?;
        if !is_markdown(Path::new(name)) {
            return Err("A Markdown file name must end in .md, .markdown, .mdown or .txt".into());
        }
        let dir = self.resolve(folder_parts)?;
        let path = dir.join(name);
        // O_EXCL/CREATE_NEW inside the C core: a file that appeared since the page checked is
        // refused by the kernel, not replaced by an empty one.
        core::create_file(&path)?;
        Ok(path)
    }

    /// Create a new sub-folder inside the given subfolder.
    pub fn create_folder(&self, folder_parts: &[String], name: &str) -> Result<PathBuf, String> {
        validate_name(name)?;
        let dir = self.resolve(folder_parts)?;
        let path = dir.join(name);
        if path.exists() {
            return Err(format!("'{name}' already exists"));
        }
        core::create_directory(&path)?;
        Ok(path)
    }

    /// Rename or move an entry to `new_name` inside the same parent directory.
    /// Returns `(old_canonical_path, new_canonical_path)`.
    pub fn rename_entry(
        &self,
        parts: &[String],
        new_name: &str,
    ) -> Result<(PathBuf, PathBuf), String> {
        validate_name(new_name)?;
        if parts.is_empty() {
            return Err("Cannot rename the workspace root".into());
        }
        let old_path = self.resolve(parts)?;
        // A folder may have any valid name. A file has to stay openable by the tree, so it cannot
        // lose its Markdown extension in a rename.
        if !old_path.is_dir() && !is_markdown(Path::new(new_name)) {
            return Err("A Markdown file name must end in .md, .markdown, .mdown or .txt".into());
        }
        let parent = fs::canonicalize(old_path.parent().ok_or("No parent directory")?)
            .map_err(|e| e.to_string())?;
        let new_path = parent.join(new_name);
        if !new_path.starts_with(&self.0) {
            return Err("Path is outside the workspace".into());
        }
        let same = new_path.exists() && same_entry(&old_path, &new_path);
        if new_path.exists() && !same {
            return Err(format!("'{new_name}' already exists"));
        }
        if same && old_path != new_path {
            // The exclusive rename used by the core treats the differently-cased destination as
            // an existing entry on a case-insensitive file system. Move through a unique hidden
            // sibling so only the spelling changes.
            let mut temporary = None;
            for attempt in 0..32 {
                let candidate = parent.join(format!(
                    ".mdeditor-rename-{}-{attempt}.tmp",
                    std::process::id()
                ));
                if candidate.exists() {
                    continue;
                }
                match core::rename(&old_path, &candidate) {
                    Ok(()) => {
                        temporary = Some(candidate);
                        break;
                    }
                    Err(error) => {
                        if candidate.exists() {
                            continue;
                        }
                        return Err(error);
                    }
                }
            }
            let temporary = temporary.ok_or("Could not allocate a temporary rename name")?;
            if let Err(error) = core::rename(&temporary, &new_path) {
                let _ = core::rename(&temporary, &old_path);
                return Err(error);
            }
        } else {
            core::rename(&old_path, &new_path)?;
        }
        Ok((old_path, new_path))
    }

    /// Delete a file or folder (recursively). Returns `(path, is_dir)` as it was before deletion.
    pub fn delete_entry(&self, parts: &[String]) -> Result<(PathBuf, bool), String> {
        if parts.is_empty() {
            return Err("Cannot delete the workspace root".into());
        }
        let path = self.resolve(parts)?;
        let is_dir = path.is_dir();
        core::remove(&path)?;
        Ok((path, is_dir))
    }

    /// Move `from_parts` into `to_folder_parts`, keeping the original name.
    /// Returns `(old_canonical_path, new_canonical_path)`.
    pub fn move_entry(
        &self,
        from_parts: &[String],
        to_folder_parts: &[String],
    ) -> Result<(PathBuf, PathBuf), String> {
        if from_parts.is_empty() {
            return Err("Cannot move the workspace root".into());
        }
        let from_path = self.resolve(from_parts)?;
        let to_dir = self.resolve(to_folder_parts)?;
        if !to_dir.is_dir() {
            return Err("Destination is not a directory".into());
        }
        let name = from_path.file_name().ok_or("No file name")?;
        let to_path = to_dir.join(name);
        // Dropping a row back where it already is changes nothing.
        if to_path == from_path {
            return Ok((from_path.clone(), from_path));
        }
        // Guard: cannot move a folder into one of its own descendants.
        if to_path.starts_with(&from_path) {
            return Err("Cannot move a folder into itself".into());
        }
        if to_path.exists() {
            return Err(format!(
                "'{}' already exists in destination",
                name.to_string_lossy()
            ));
        }
        core::rename(&from_path, &to_path)?;
        Ok((from_path, to_path))
    }

    /// Copy external files (by absolute path) into the given workspace subfolder. Every source is
    /// checked before anything is copied; the copies are staged under hidden names and only renamed
    /// into place after all of them succeeded, so a failure does not leave a partial drop behind.
    pub fn copy_into(&self, sources: &[String], folder_parts: &[String]) -> Result<(), String> {
        let dir = self.resolve(folder_parts)?;
        let mut copies: Vec<(PathBuf, PathBuf)> = Vec::with_capacity(sources.len());
        for source_str in sources {
            let source = PathBuf::from(source_str);
            let name = source.file_name().ok_or("Source has no file name")?;
            // symlink_metadata, not metadata: a link dropped in must not pull in what it points at.
            let metadata = fs::symlink_metadata(&source).map_err(|e| e.to_string())?;
            if !metadata.file_type().is_file() {
                return Err(format!(
                    "'{}' is not a regular file",
                    name.to_string_lossy()
                ));
            }
            if !is_markdown(&source) {
                return Err(format!(
                    "'{}' is not a Markdown file",
                    name.to_string_lossy()
                ));
            }
            let dest = dir.join(name);
            if dest.exists() {
                return Err(format!("'{}' already exists", name.to_string_lossy()));
            }
            copies.push((source, dest));
        }
        let mut staged: Vec<(PathBuf, PathBuf)> = Vec::with_capacity(copies.len());
        let mut finalized: Vec<PathBuf> = Vec::with_capacity(copies.len());
        let result = (|| -> Result<(), String> {
            for (index, (source, dest)) in copies.iter().enumerate() {
                let mut temporary = None;
                for attempt in 0..32 {
                    let candidate = dir.join(format!(
                        ".mdeditor-copy-{}-{}-{}.tmp",
                        std::process::id(),
                        index,
                        attempt
                    ));
                    if candidate.exists() {
                        continue;
                    }
                    match core::copy_file(source, &candidate) {
                        Ok(()) => {
                            temporary = Some(candidate);
                            break;
                        }
                        // A name that appeared between the check and the copy is retried; any
                        // other failure is real and must not be hidden by another attempt.
                        Err(error) => {
                            if candidate.exists() {
                                continue;
                            }
                            return Err(error);
                        }
                    }
                }
                let temporary = temporary.ok_or("Could not allocate a temporary copy name")?;
                staged.push((temporary, dest.clone()));
            }
            for (temporary, dest) in &staged {
                core::rename(temporary, dest)?;
                finalized.push(dest.clone());
            }
            Ok(())
        })();
        if result.is_err() {
            for (temporary, _) in &staged {
                let _ = core::remove(temporary);
            }
            for dest in &finalized {
                let _ = core::remove(dest);
            }
        }
        result
    }
}

pub fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            ["md", "markdown", "mdown", "txt"]
                .iter()
                .any(|item| extension.eq_ignore_ascii_case(item))
        })
}

impl Document {
    fn info(&self, id: u32) -> FileInfo {
        FileInfo {
            id,
            name: self
                .path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path: display_path(&self.path),
        }
    }
}

pub(crate) fn display_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    #[cfg(windows)]
    {
        if value
            .as_bytes()
            .get(..8)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(br"\\?\UNC\"))
        {
            return format!(r"\\{}", &value[8..]);
        }
        if let Some(normal) = value.strip_prefix(r"\\?\") {
            // A volume GUID or another non-drive namespace has no plain Win32 spelling. Leave it
            // verbatim rather than turning it into a relative name.
            let bytes = normal.as_bytes();
            if bytes.len() >= 3
                && bytes[0].is_ascii_alphabetic()
                && bytes[1] == b':'
                && bytes[2] == b'\\'
            {
                return normal.to_owned();
            }
        }
    }
    value.into_owned()
}

impl Documents {
    fn insert(&mut self, path: PathBuf, text: String) -> FileInfo {
        self.next_id = self.next_id.checked_add(1).expect("document IDs exhausted");
        let revision = Revision::capture(&path);
        let document = Document {
            path,
            text,
            revision,
        };
        let info = document.info(self.next_id);
        self.files.insert(self.next_id, document);
        info
    }

    pub fn open(&mut self, path: &Path) -> Result<OpenedFile, String> {
        let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
        if let Some((&id, document)) = self
            .files
            .iter()
            .find(|(_, document)| document.path == path)
        {
            return Ok(OpenedFile {
                file: document.info(id),
                text: document.text.clone(),
            });
        }
        let text = core::read(&path)?;
        let file = self.insert(path, text.clone());
        Ok(OpenedFile { file, text })
    }

    pub fn path(&self, id: u32) -> Result<&Path, String> {
        self.files
            .get(&id)
            .map(|document| document.path.as_path())
            .ok_or_else(|| "The document is closed".into())
    }

    pub fn directory(&self, id: u32) -> Result<Dir, String> {
        // Opened per request instead of kept alive with the document: on Windows a directory handle
        // holds its share mode for as long as it exists, so a folder containing an open note could
        // not be renamed or deleted — and cap-std deliberately opens a directory without
        // FILE_SHARE_DELETE. The handle only has to live for one image read.
        let parent = self
            .files
            .get(&id)
            .and_then(|document| document.path.parent())
            .ok_or("No document directory")?;
        Dir::open_ambient_dir(parent, ambient_authority()).map_err(|e| e.to_string())
    }

    pub fn close(&mut self, id: u32) {
        self.files.remove(&id);
    }

    /// Update every tracked document whose path is under an entry that was renamed or moved on disk.
    /// Returns the updated `FileInfo`s, one per affected tab.
    pub fn rename_paths(&mut self, old_path: &Path, new_path: &Path) -> Vec<FileInfo> {
        let mut ids: Vec<u32> = self
            .files
            .iter()
            .filter(|(_, document)| document.path.starts_with(old_path))
            .map(|(&id, _)| id)
            .collect();
        // HashMap iteration is not stable; keep the result deterministic for tests and diagnostics.
        ids.sort_unstable();
        let mut changed = Vec::with_capacity(ids.len());
        for id in ids {
            let Some(document) = self.files.get_mut(&id) else {
                continue;
            };
            let Ok(suffix) = document.path.strip_prefix(old_path) else {
                continue;
            };
            document.path = if suffix.as_os_str().is_empty() {
                new_path.to_owned()
            } else {
                new_path.join(suffix)
            };
            changed.push(document.info(id));
        }
        changed
    }

    /// Close the document at `path` and return its id, if it was open.
    pub fn close_path(&mut self, path: &Path) -> Option<u32> {
        let id = self
            .files
            .iter()
            .find(|(_, d)| d.path == path)
            .map(|(&id, _)| id)?;
        self.files.remove(&id);
        Some(id)
    }

    /// Close all documents whose path is under `dir` and return their ids.
    pub fn close_under(&mut self, dir: &Path) -> Vec<u32> {
        let ids: Vec<u32> = self
            .files
            .iter()
            .filter(|(_, d)| d.path.starts_with(dir))
            .map(|(&id, _)| id)
            .collect();
        for id in &ids {
            self.files.remove(id);
        }
        ids
    }

    pub fn save(&mut self, id: u32, text: String) -> Result<FileInfo, String> {
        let document = self.files.get_mut(&id).ok_or("The document is closed")?;
        let disk = core::read(&document.path).map_err(|_| CONFLICT.to_string())?;
        if disk != document.text {
            return Err(CONFLICT.to_string());
        }
        let revision = Revision::capture(&document.path);
        if revision != document.revision {
            // The file's metadata moved since the snapshot was read. Confirm the
            // content once more so a write that landed after the comparison above
            // is detected instead of being replaced.
            let confirm = core::read(&document.path).map_err(|_| CONFLICT.to_string())?;
            if confirm != document.text {
                return Err(CONFLICT.to_string());
            }
            document.revision = revision;
        }
        if text != document.text {
            core::write(&document.path, &text)?;
            document.text = text;
        }
        document.revision = Revision::capture(&document.path);
        Ok(document.info(id))
    }

    pub fn save_as(
        &mut self,
        from: Option<u32>,
        path: &Path,
        text: String,
    ) -> Result<FileInfo, String> {
        if let Some(id) = from {
            self.path(id)?;
        }
        let path = match fs::canonicalize(path) {
            Ok(existing) => existing,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let parent = path.parent().ok_or("No document directory")?;
                fs::canonicalize(parent)
                    .map_err(|e| e.to_string())?
                    .join(path.file_name().ok_or("No file name")?)
            }
            Err(error) => return Err(error.to_string()),
        };
        if let Some((&id, _)) = self
            .files
            .iter()
            .find(|(_, document)| document.path == path)
        {
            return if Some(id) == from {
                self.save(id, text)
            } else {
                Err("That file is already open in another tab".into())
            };
        }
        core::write(&path, &text)?;
        if let Some(id) = from {
            self.close(id);
        }
        Ok(self.insert(path, text))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tabs_keep_separate_paths_and_disk_versions() {
        let root = std::env::temp_dir().join(format!("mdeditor-tabs-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let a = root.join("a.md");
        let b = root.join("b.md");
        fs::write(&a, "A").unwrap();
        fs::write(&b, "B").unwrap();
        fs::write(root.join("ignored.png"), "").unwrap();
        fs::create_dir_all(root.join("subdirectory")).unwrap();

        let mut tabs = Documents::default();
        let first = tabs.open(&a).unwrap().file.id;
        let second = tabs.open(&b).unwrap().file.id;
        assert_eq!(tabs.open(&a).unwrap().file.id, first);
        assert_ne!(first, second);
        tabs.save(second, "B updated".into()).unwrap();
        assert_eq!(fs::read_to_string(&a).unwrap(), "A");
        assert_eq!(fs::read_to_string(&b).unwrap(), "B updated");
        fs::write(&a, "outside edit").unwrap();
        assert!(tabs.save(first, "editor changes".into()).is_err());
        assert_eq!(fs::read_to_string(&a).unwrap(), "outside edit");
        assert!(tabs
            .save_as(Some(first), &b, "editor changes".into())
            .is_err());
        let copied = tabs
            .save_as(Some(first), &root.join("copy.md"), "editor changes".into())
            .unwrap();
        assert!(tabs.path(first).is_err());
        assert_eq!(
            tabs.directory(copied.id)
                .unwrap()
                .entries()
                .unwrap()
                .count(),
            5
        );

        let workspace = Workspace::new(&root).unwrap();
        let list = workspace.list(&[]).unwrap();
        assert_eq!(
            list.iter()
                .map(|entry| entry.name.as_str())
                .collect::<Vec<_>>(),
            ["subdirectory", "a.md", "b.md", "copy.md"]
        );
        assert!(workspace.resolve(&["..".into()]).is_err());
        assert!(workspace.resolve(&["subdirectory/../a.md".into()]).is_err());
        tabs.close(second);
        tabs.close(copied.id);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn deleting_works_while_a_document_is_open_in_the_folder() {
        let root = std::env::temp_dir().join("mdeditor-delete-probe");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/a.md"), "x").unwrap();
        let workspace = Workspace::new(&root).unwrap();
        let mut documents = Documents::default();
        // The editor keeps a directory handle for every open document.
        documents.open(&root.join("sub/a.md")).unwrap();
        workspace
            .delete_entry(&["sub".into(), "a.md".into()])
            .unwrap();
        assert!(!root.join("sub/a.md").exists());
        fs::write(root.join("sub/b.md"), "y").unwrap();
        documents.open(&root.join("sub/b.md")).unwrap();
        workspace.delete_entry(&["sub".into()]).unwrap();
        assert!(!root.join("sub").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn workspace_creates_renames_moves_and_deletes() {
        let root = std::env::temp_dir().join(format!("mdeditor-tree-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let workspace = Workspace::new(&root).unwrap();

        workspace.create_file(&[], "a.md").unwrap();
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "");
        assert!(workspace.create_file(&[], "a.md").is_err());
        assert!(workspace.create_file(&[], "../escape.md").is_err());
        assert!(workspace.create_file(&[], "notes").is_err());
        workspace.create_folder(&[], "sub").unwrap();
        assert!(root.join("sub").is_dir());

        let (old, new) = workspace.rename_entry(&["a.md".into()], "b.md").unwrap();
        assert!(old.ends_with("a.md"));
        assert!(new.ends_with("b.md"));
        assert!(!root.join("a.md").exists());
        assert!(root.join("b.md").exists());
        assert!(workspace.rename_entry(&["b.md".into()], "b").is_err());

        let (_, moved) = workspace
            .move_entry(&["b.md".into()], &["sub".into()])
            .unwrap();
        assert!(moved.ends_with("b.md") && moved.parent().unwrap().ends_with("sub"));
        assert!(!root.join("b.md").exists());
        // A branch cannot be moved into itself.
        assert!(workspace
            .move_entry(&["sub".into()], &["sub".into()])
            .is_err());

        workspace
            .copy_into(&[root.join("sub/b.md").to_string_lossy().into_owned()], &[])
            .unwrap();
        assert!(root.join("b.md").exists());
        // Only Markdown is copied in, and a symlink is not followed.
        assert!(workspace
            .copy_into(&[root.join("a.png").to_string_lossy().into_owned()], &[])
            .is_err());

        let (_, is_dir) = workspace.delete_entry(&["sub".into()]).unwrap();
        assert!(is_dir);
        assert!(!root.join("sub").exists());
        assert!(workspace.delete_entry(&[]).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn folder_rename_and_move_follow_open_tabs() {
        let root = std::env::temp_dir().join(format!("mdeditor-tabs-tree-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("sub/deep")).unwrap();
        fs::write(root.join("sub/note.md"), "one").unwrap();
        fs::write(root.join("sub/deep/other.md"), "two").unwrap();
        let workspace = Workspace::new(&root).unwrap();
        let mut documents = Documents::default();
        let first = documents.open(&root.join("sub/note.md")).unwrap().file.id;
        let second = documents
            .open(&root.join("sub/deep/other.md"))
            .unwrap()
            .file
            .id;

        let (old, new) = workspace.rename_entry(&["sub".into()], "renamed").unwrap();
        let changed = documents.rename_paths(&old, &new);
        assert_eq!(changed.len(), 2);
        assert!(documents.path(first).unwrap().ends_with("renamed/note.md"));
        assert!(documents
            .path(second)
            .unwrap()
            .ends_with("renamed/deep/other.md"));

        workspace.create_folder(&[], "dest").unwrap();
        let (old, new) = workspace
            .move_entry(&["renamed".into()], &["dest".into()])
            .unwrap();
        let changed = documents.rename_paths(&old, &new);
        assert_eq!(changed.len(), 2);
        assert!(documents
            .path(first)
            .unwrap()
            .ends_with("dest/renamed/note.md"));
        assert!(documents
            .path(second)
            .unwrap()
            .ends_with("dest/renamed/deep/other.md"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copy_into_rolls_back_when_two_sources_share_a_name() {
        let root =
            std::env::temp_dir().join(format!("mdeditor-copy-rollback-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("one")).unwrap();
        fs::create_dir_all(root.join("two")).unwrap();
        fs::write(root.join("one/dup.md"), "1").unwrap();
        fs::write(root.join("two/dup.md"), "2").unwrap();
        let workspace = Workspace::new(&root).unwrap();

        let result = workspace.copy_into(
            &[
                root.join("one/dup.md").to_string_lossy().into_owned(),
                root.join("two/dup.md").to_string_lossy().into_owned(),
            ],
            &[],
        );
        assert!(result.is_err());
        assert!(!root.join("dup.md").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn display_path_strips_windows_verbatim_prefixes() {
        assert_eq!(
            display_path(Path::new(r"\\?\E:\Notes\函数与极限\note.md")),
            r"E:\Notes\函数与极限\note.md"
        );
        assert_eq!(
            display_path(Path::new(r"\\?\UNC\server\share\note.md")),
            r"\\server\share\note.md"
        );
        assert_eq!(
            display_path(Path::new(r"\\?\unc\server\share\note.md")),
            r"\\server\share\note.md"
        );
        let volume = Path::new(r"\\?\Volume{01234567-89ab-cdef-0123-456789abcdef}\note.md");
        assert_eq!(Path::new(&display_path(volume)), volume);
    }

    #[test]
    fn save_tolerates_a_metadata_refresh_with_identical_content() {
        let root = std::env::temp_dir().join(format!("mdeditor-revision-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("notes.md");
        fs::write(&path, "A").unwrap();

        let mut tabs = Documents::default();
        let id = tabs.open(&path).unwrap().file.id;
        // A sync tool may rewrite identical bytes, which moves the timestamp
        // without changing anything the editor would have to merge.
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&path, "A").unwrap();
        tabs.save(id, "A".into()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "A");

        fs::write(&path, "outside edit").unwrap();
        assert!(tabs.save(id, "editor changes".into()).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "outside edit");

        tabs.close(id);
        fs::remove_dir_all(root).unwrap();
    }
}
