use crate::core;
use cap_std::{ambient_authority, fs::Dir};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path, PathBuf},
};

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
    directory: Option<Dir>,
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

fn display_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{unc}");
        }
        if let Some(normal) = value.strip_prefix(r"\\?\") {
            return normal.to_owned();
        }
    }
    value.into_owned()
}

impl Documents {
    fn insert(&mut self, path: PathBuf, text: String) -> FileInfo {
        self.next_id = self.next_id.checked_add(1).expect("document IDs exhausted");
        // The dialog is the authority grant; the handle only narrows later opens
        // to the chosen directory and keeps them from following a swapped
        // symlink, so an ambient handle here does not widen what the user allowed.
        let directory = path
            .parent()
            .and_then(|parent| Dir::open_ambient_dir(parent, ambient_authority()).ok());
        let revision = Revision::capture(&path);
        let document = Document {
            path,
            text,
            directory,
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
        self.files
            .get(&id)
            .and_then(|document| document.directory.as_ref())
            .ok_or("No document directory")?
            .try_clone()
            .map_err(|e| e.to_string())
    }

    pub fn close(&mut self, id: u32) {
        self.files.remove(&id);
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
