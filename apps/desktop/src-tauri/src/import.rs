use crate::documents::Workspace;
use crate::{app_config, core, epub, mineru, OpenDocuments, OpenWorkspace};
use mineru::{Archive, ArchiveImage, ImportError, Progress};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const MAX_FILE: u64 = 200 * 1024 * 1024;
const MAX_TITLE: usize = 120;
/// `validate_name` refuses a component over 255 bytes. The note adds `.md` and may add ` (999)`;
/// the picture folder adds `-images` and may add `-999`, so the title itself stays within 240.
const MAX_TITLE_BYTES: usize = 240;
const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES: usize = 24 * 1024 * 1024;
/// The preview only accepts a base64 `data:` image while the complete URL stays this short.
/// Keep this in step with `imageSource` in apps/desktop/src/preview.ts.
const MAX_INLINE_DATA_URI_BYTES: usize = 12 * 1024 * 1024;
/// The C core refuses documents over 16 MiB (MDEDITOR_MAX_DOCUMENT_BYTES in mdeditor.h).
const MAX_DOCUMENT_BYTES: usize = 16 * 1024 * 1024;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub title: String,
    pub markdown: String,
    /// Set when the note was created inside the open folder; empty means "open it in a tab".
    pub path: Option<String>,
    /// The registered document, ready for the page to open as a permanent tab.
    pub file: Option<crate::documents::FileInfo>,
}

/// Asks for one PDF, Word or EPUB file, converts it (MinerU for PDF/Word, local extraction for
/// EPUB) and writes the result into the focused folder — the workspace root, because the toolbar and
/// the file tree both allow a destination only by folder, and the tree's selected folder is published
/// separately as `import-folder` for the frontend to pass along.
pub fn import(
    app: &AppHandle,
    folder_parts: &[String],
    cancel: &mineru::Cancel,
    progress: &mut dyn FnMut(Progress),
) -> Result<Option<ImportResult>, ImportError> {
    cancel.check()?;
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Documents", &["pdf", "doc", "docx", "epub"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|error| ImportError::new("unsupported", error.to_string()))?;
    let title = title_of(&path);
    let bytes = read(&path)?;
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let archive = if extension == "epub" {
        if !bytes.starts_with(b"PK") {
            return Err(ImportError::new(
                "unsupported",
                "The EPUB file is not valid",
            ));
        }
        progress(Progress {
            stage: "reading",
            extracted_pages: 0,
            total_pages: 0,
        });
        let book = epub::convert_preferred(&path, &bytes)
            .map_err(|error| ImportError::new("rejected", error))?;
        cancel.check()?;
        Archive {
            markdown: book.markdown,
            images: book
                .images
                .into_iter()
                .map(|(name, bytes)| ArchiveImage { name, bytes })
                .collect(),
        }
    } else {
        let config = app_config(app).map_err(|error| ImportError::new("rejected", error))?;
        let (key, enabled, language) = config
            .mineru()
            .map_err(|error| ImportError::new("rejected", error))?;
        if !enabled || key.is_empty() {
            return Err(ImportError::new(
                "notConfigured",
                "Add a MinerU API key in Settings and enable import",
            ));
        }
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("document")
            .to_owned();
        mineru::extract(&key, &name, &bytes, &language, cancel, progress)?
    };
    let Archive {
        mut markdown,
        images,
    } = archive;
    if images.iter().map(|image| image.bytes.len()).sum::<usize>() > MAX_IMAGE_BYTES {
        return Err(ImportError::new(
            "tooLarge",
            "The document's pictures are too large to import",
        ));
    }
    if markdown.len() > MAX_DOCUMENT_BYTES {
        return Err(ImportError::new(
            "tooLarge",
            "The imported note is larger than 16 MiB",
        ));
    }

    // An open folder is the destination; without one the note stays a draft tab, so its pictures
    // have to live inside the Markdown instead of a folder the note does not have yet.
    let state = app.state::<OpenWorkspace>();
    let workspace = state
        .lock()
        .map_err(|error| ImportError::new("rejected", error.to_string()))?;
    let Some(workspace) = workspace.as_ref() else {
        markdown = inline_images(&markdown, images)?;
        return Ok(Some(ImportResult {
            title,
            markdown,
            path: None,
            file: None,
        }));
    };
    let name = unique_name(workspace, folder_parts, &title);
    let path = workspace
        .create_file(folder_parts, &name)
        .map_err(|error| ImportError::new("rejected", error))?;
    let cleanup = |workspace: &Workspace, extra: Option<&str>| {
        let _ = workspace.delete_entry(
            &folder_parts
                .iter()
                .cloned()
                .chain([name.clone()])
                .collect::<Vec<_>>(),
        );
        if let Some(extra) = extra {
            let _ = workspace.delete_entry(
                &folder_parts
                    .iter()
                    .cloned()
                    .chain([extra.to_owned()])
                    .collect::<Vec<_>>(),
            );
        }
    };
    let mut asset_folder = None;
    if !images.is_empty() {
        let folder = unique_folder_name(workspace, folder_parts, &title);
        let placed = place_images(images);
        match write_images(workspace, folder_parts, &folder, &placed) {
            Ok(()) => {
                markdown = rewrite_images(&markdown, &folder, &placed);
                asset_folder = Some(folder);
            }
            Err(error) => {
                cleanup(workspace, None);
                return Err(ImportError::new("rejected", error));
            }
        }
    }
    if markdown.len() > MAX_DOCUMENT_BYTES {
        cleanup(workspace, asset_folder.as_deref());
        return Err(ImportError::new(
            "tooLarge",
            "The imported note is larger than 16 MiB",
        ));
    }
    if let Err(error) = core::write(&path, &markdown) {
        cleanup(workspace, asset_folder.as_deref());
        return Err(ImportError::new("rejected", error));
    }
    let file = app
        .state::<OpenDocuments>()
        .lock()
        .ok()
        .and_then(|mut documents| documents.open(&path).ok())
        .map(|opened| opened.file);
    Ok(Some(ImportResult {
        title,
        markdown,
        path: Some(crate::documents::display_path(&path)),
        file,
    }))
}

fn unique_folder_name(workspace: &Workspace, folder_parts: &[String], title: &str) -> String {
    let base = format!(
        "{}-images",
        title
            .chars()
            .map(|character| if character.is_whitespace() {
                '-'
            } else {
                character
            })
            .collect::<String>()
    );
    let directory = workspace.resolve(folder_parts);
    let exists = |name: &str| match &directory {
        Ok(directory) => match std::fs::symlink_metadata(directory.join(name)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            _ => true,
        },
        Err(_) => true,
    };
    if !exists(&base) {
        return base;
    }
    for number in 2..1000 {
        let name = format!("{base}-{number}");
        if !exists(&name) {
            return name;
        }
    }
    format!("{base}-import")
}

/// An image from the MinerU archive, mapped to one flat file name in the workspace. MinerU has put
/// pictures under `images/` and directly beside `full.md`; flattening keeps both usable, and the
/// Markdown references are rewritten from either the archive path or the bare file name.
struct PlacedImage {
    source: String,
    suffix: Option<String>,
    base: String,
    target: String,
    bytes: Vec<u8>,
}

fn place_images(images: Vec<ArchiveImage>) -> Vec<PlacedImage> {
    let mut used = std::collections::HashSet::new();
    let mut placed = Vec::with_capacity(images.len());
    for image in images {
        let base = image
            .name
            .rsplit('/')
            .next()
            .unwrap_or(&image.name)
            .to_owned();
        let Some(path) = safe_relative(&base) else {
            continue;
        };
        let stem = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("image");
        let extension = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("png");
        let mut target = base.clone();
        for number in 2.. {
            if used.insert(target.to_ascii_lowercase()) {
                break;
            }
            target = format!("{stem}-{number}.{extension}");
        }
        let suffix = image
            .name
            .find("images/")
            .map(|position| image.name[position..].to_owned());
        placed.push(PlacedImage {
            source: image.name,
            suffix,
            base,
            target,
            bytes: image.bytes,
        });
    }
    placed
}

/// Pictures are written directly into the `<note>-images` folder under their flattened name.
fn write_images(
    workspace: &Workspace,
    folder_parts: &[String],
    folder: &str,
    images: &[PlacedImage],
) -> Result<(), String> {
    let root = workspace.create_folder(folder_parts, folder)?;
    for image in images {
        let Some(relative) = safe_relative(&image.target) else {
            continue;
        };
        if let Err(error) = core::write_bytes(&root.join(relative), &image.bytes) {
            // The caller removes the note; a half-written asset folder must not survive it.
            let _ = workspace.delete_entry(
                &folder_parts
                    .iter()
                    .cloned()
                    .chain([folder.to_owned()])
                    .collect::<Vec<_>>(),
            );
            return Err(error);
        }
    }
    Ok(())
}

fn safe_relative(name: &str) -> Option<PathBuf> {
    let mut path = PathBuf::new();
    for part in name.split('/') {
        if part.is_empty()
            || part == "."
            || part == ".."
            || part.contains('\\')
            || part.contains(':')
            || part.chars().any(char::is_control)
        {
            return None;
        }
        path.push(part);
    }
    (!path.as_os_str().is_empty()).then_some(path)
}

/// MinerU writes pictures as `images/<hash>.<ext>` — and in some releases `<hash>.<ext>` beside
/// `full.md` — in Markdown and raw HTML tables; the folder the application creates has a different
/// name, so both the archived path and the bare file name are retargeted.
fn rewrite_images(markdown: &str, folder: &str, images: &[PlacedImage]) -> String {
    let replacements: Vec<(Vec<&str>, String)> = images
        .iter()
        .map(|image| {
            let target = format!("{folder}/{}", image.target);
            let mut sources = vec![image.source.as_str(), image.base.as_str()];
            if let Some(suffix) = image.suffix.as_deref() {
                sources.push(suffix);
            }
            (sources, target)
        })
        .collect();
    crate::markdown::rewrite_outside_code(markdown, |segment| {
        let mut rewritten = segment.to_owned();
        for (sources, target) in &replacements {
            for source in sources {
                rewritten = rewritten
                    .replace(&format!("]({source}"), &format!("]({target}"))
                    .replace(&format!("src=\"{source}\""), &format!("src=\"{target}\""))
                    .replace(&format!("src='{source}'"), &format!("src='{target}'"));
            }
        }
        rewritten
    })
}

/// A draft tab has no folder, so its pictures are embedded in the Markdown. The preview accepts
/// `data:image/...` sources directly; saving the note elsewhere leaves the pictures inside it.
fn inline_images(markdown: &str, images: Vec<ArchiveImage>) -> Result<String, ImportError> {
    let total: usize = images.iter().map(|image| image.bytes.len()).sum();
    if total > MAX_INLINE_IMAGE_BYTES {
        return Err(ImportError::new(
            "tooLarge",
            "The pictures are too large to keep in an unsaved draft; open a folder first",
        ));
    }
    let mut replacements: Vec<(Vec<String>, String)> = Vec::new();
    for image in place_images(images) {
        let mime = match image
            .target
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_ascii_lowercase())
            .as_deref()
        {
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("gif") => "image/gif",
            Some("webp") => "image/webp",
            Some("bmp") => "image/bmp",
            Some("tif" | "tiff") => "image/tiff",
            _ => "image/png",
        };
        let uri = format!("data:{mime};base64,{}", base64(&image.bytes));
        if uri.len() > MAX_INLINE_DATA_URI_BYTES {
            return Err(ImportError::new(
                "tooLarge",
                "A picture is too large to keep in an unsaved draft; open a folder first",
            ));
        }
        let mut sources = vec![image.source, image.base];
        if let Some(suffix) = image.suffix {
            sources.push(suffix);
        }
        sources.sort_by_key(|source| std::cmp::Reverse(source.len()));
        replacements.push((sources, uri));
    }
    let rewritten = crate::markdown::rewrite_outside_code(markdown, |segment| {
        let mut rewritten = segment.to_owned();
        for (sources, uri) in &replacements {
            for source in sources {
                rewritten = rewritten
                    .replace(&format!("]({source}"), &format!("]({uri}"))
                    .replace(&format!("src=\"{source}\""), &format!("src=\"{uri}\""))
                    .replace(&format!("src='{source}'"), &format!("src='{uri}'"));
            }
        }
        rewritten
    });
    if rewritten.len() > MAX_DOCUMENT_BYTES {
        return Err(ImportError::new(
            "tooLarge",
            "The imported note is larger than 16 MiB; open a folder first",
        ));
    }
    Ok(rewritten)
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let a = chunk[0] as u32;
        let b = chunk.get(1).copied().unwrap_or(0) as u32;
        let c = chunk.get(2).copied().unwrap_or(0) as u32;
        let value = (a << 16) | (b << 8) | c;
        encoded.push(ALPHABET[(value >> 18) as usize & 63] as char);
        encoded.push(ALPHABET[(value >> 12) as usize & 63] as char);
        encoded.push(if chunk.len() > 1 {
            ALPHABET[(value >> 6) as usize & 63] as char
        } else {
            '='
        });
        encoded.push(if chunk.len() > 2 {
            ALPHABET[value as usize & 63] as char
        } else {
            '='
        });
    }
    encoded
}

fn title_of(path: &Path) -> String {
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("Imported note");
    let cleaned: String = stem
        .chars()
        .map(|character| {
            if character.is_control()
                || matches!(
                    character,
                    '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
                )
            {
                '-'
            } else {
                character
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim();
    let title = if cleaned.is_empty() {
        "Imported note".to_owned()
    } else {
        cleaned.to_owned()
    };
    let title: String = title.chars().take(MAX_TITLE).collect();
    let title = truncate_title(&title);
    if is_reserved_device_name(&title) {
        // A suffix does not help: Windows also treats `CON.foo-import` as the CON device.
        // Prefix the whole name so the part before the first dot is no longer reserved.
        return truncate_title(&format!("import-{title}"));
    }
    title
}

/// Cuts a title on a character boundary so the note and its picture folder stay valid names.
/// Counting characters alone is not enough: a CJK title can be several times longer in bytes.
fn truncate_title(title: &str) -> String {
    if title.len() <= MAX_TITLE_BYTES {
        return title.to_owned();
    }
    let mut end = MAX_TITLE_BYTES;
    while !title.is_char_boundary(end) {
        end -= 1;
    }
    let title = title[..end].trim_end();
    if title.is_empty() {
        "Imported note".to_owned()
    } else {
        title.to_owned()
    }
}

/// Windows refuses to create a file or folder whose stem is a DOS device name, so an import called
/// "CON.pdf" must not become "CON.md" (or "CON-images").
fn is_reserved_device_name(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or(name)
        .trim()
        .to_ascii_uppercase();
    matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"))
        .is_some_and(|number| number.len() == 1 && matches!(number.as_bytes()[0], b'1'..=b'9'))
}

fn unique_name(workspace: &Workspace, folder_parts: &[String], title: &str) -> String {
    let base = format!("{title}.md");
    let directory = workspace.resolve(folder_parts);
    let exists = |name: &str| match &directory {
        Ok(directory) => match std::fs::symlink_metadata(directory.join(name)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            _ => true,
        },
        Err(_) => true,
    };
    if !exists(&base) {
        return base;
    }
    for number in 2..1000 {
        let name = format!("{title} ({number}).md");
        if !exists(&name) {
            return name;
        }
    }
    format!("{title} (import).md")
}

fn read(path: &Path) -> Result<Vec<u8>, ImportError> {
    let metadata = std::fs::metadata(path)
        .map_err(|error| ImportError::new("unsupported", error.to_string()))?;
    if !metadata.is_file() {
        return Err(ImportError::new(
            "unsupported",
            "The selection is not a file",
        ));
    }
    if metadata.len() > MAX_FILE {
        return Err(ImportError::new(
            "tooLarge",
            "The file is larger than 200 MB",
        ));
    }
    std::fs::read(path).map_err(|error| ImportError::new("unsupported", error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imported_notes_use_the_first_available_name_without_replacing_files() {
        let root =
            std::env::temp_dir().join(format!("mdeditor-import-names-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let workspace = Workspace::new(&root).unwrap();

        let first = unique_name(&workspace, &[], "Book");
        assert_eq!(first, "Book.md");
        let path = workspace.create_file(&[], &first).unwrap();
        std::fs::write(&path, "first import").unwrap();
        let second = unique_name(&workspace, &[], "Book");
        assert_eq!(second, "Book (2).md");
        workspace.create_file(&[], &second).unwrap();
        assert_eq!(unique_name(&workspace, &[], "Book"), "Book (3).md");
        assert_eq!(std::fs::read_to_string(path).unwrap(), "first import");

        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn imported_pictures_use_the_first_available_folder_name() {
        let root =
            std::env::temp_dir().join(format!("mdeditor-import-folders-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let workspace = Workspace::new(&root).unwrap();
        workspace.create_folder(&[], "chapter").unwrap();
        let parts = ["chapter".to_owned()];

        let first = unique_folder_name(&workspace, &parts, "My Book");
        assert_eq!(first, "My-Book-images");
        workspace.create_folder(&parts, &first).unwrap();
        let second = unique_folder_name(&workspace, &parts, "My Book");
        assert_eq!(second, "My-Book-images-2");
        std::fs::write(root.join("chapter").join(second), "existing file").unwrap();
        assert_eq!(
            unique_folder_name(&workspace, &parts, "My Book"),
            "My-Book-images-3"
        );

        std::fs::remove_dir_all(root).unwrap();
    }

    fn archive(name: &str) -> ArchiveImage {
        ArchiveImage {
            name: name.to_owned(),
            bytes: Vec::new(),
        }
    }

    #[test]
    fn rewrites_every_image_reference_to_the_folder_it_creates() {
        let images = place_images(vec![
            archive("images/a.png"),
            archive("images/b.jpg"),
            archive("images/c.png"),
            archive("output/test/images/d.png"),
        ]);
        let markdown = "![](images/a.png)\n<img src=\"images/b.jpg\">\n<img src='images/c.png'>\n![](images/d.png)";
        let rewritten = rewrite_images(markdown, "Note-images", &images);
        assert!(rewritten.contains("](Note-images/a.png)"));
        assert!(rewritten.contains("src=\"Note-images/b.jpg\""));
        assert!(rewritten.contains("src='Note-images/c.png'"));
        assert!(rewritten.contains("](Note-images/d.png)"));
        assert!(!rewritten.contains("](images/"));
        assert!(!rewritten.contains("src=\"images/"));
        assert!(!rewritten.contains("src='images/"));
    }

    #[test]
    fn image_rewrites_keep_examples_inside_code() {
        let images = place_images(vec![archive("images/a.png")]);
        let markdown = "```md\n![](images/a.png)\n```\n\n`![](images/a.png)`\n\n![](images/a.png)\n<img src=\"images/a.png\">";
        let rewritten = rewrite_images(markdown, "Note-images", &images);
        assert!(
            rewritten.starts_with("```md\n![](images/a.png)\n```\n\n`![](images/a.png)`\n\n"),
            "{rewritten}"
        );
        assert!(rewritten.contains("![](Note-images/a.png)"));
        assert!(rewritten.contains("src=\"Note-images/a.png\""));
    }

    #[test]
    fn flattens_flat_sibling_images_and_keeps_names_unique() {
        // MinerU has shipped `<hash>.jpg` directly beside full.md, not only under images/.
        let images = place_images(vec![
            archive("table_1.jpg"),
            archive("nested/a.png"),
            archive("other/a.png"),
        ]);
        assert_eq!(images[0].target, "table_1.jpg");
        assert_eq!(images[1].target, "a.png");
        assert_eq!(images[2].target, "a-2.png");
        let rewritten = rewrite_images(
            "![](table_1.jpg)\n![](nested/a.png)\n![](other/a.png)",
            "Note-images",
            &images,
        );
        assert_eq!(
            rewritten,
            "![](Note-images/table_1.jpg)\n![](Note-images/a.png)\n![](Note-images/a-2.png)"
        );
    }

    #[test]
    fn refuses_archive_paths_that_escape_the_workspace() {
        assert!(safe_relative("a/b.png").is_some());
        assert!(safe_relative("../a.png").is_none());
        assert!(safe_relative("a/../../b.png").is_none());
        assert!(safe_relative("C:/a.png").is_none());
        assert!(safe_relative("a\\b.png").is_none());
        assert!(safe_relative("").is_none());
    }

    #[test]
    fn embeds_pictures_for_a_draft_note() {
        let mut image = archive("images/a.png");
        image.bytes = vec![0x89, b'P', b'N', b'G'];
        let rewritten = inline_images("![](images/a.png)", vec![image]).unwrap();
        assert_eq!(rewritten, "![](data:image/png;base64,iVBORw==)");
        assert_eq!(base64(&[]), "");
        assert_eq!(base64(b"a"), "YQ==");
        assert_eq!(base64(b"ab"), "YWI=");
        assert_eq!(base64(b"abc"), "YWJj");
    }

    #[test]
    fn refuses_inline_pictures_the_preview_would_reject() {
        let mut image = archive("images/a.png");
        image.bytes = vec![0u8; 9 * 1024 * 1024];
        let error = inline_images("![](images/a.png)", vec![image]).unwrap_err();
        assert_eq!(error.code, "tooLarge");
    }

    #[test]
    fn refuses_a_draft_over_the_document_limit() {
        let mut image = archive("images/a.png");
        image.bytes = vec![0u8; 8 * 1024 * 1024];
        let markdown = format!("{}\n\n![](images/a.png)", "x".repeat(6 * 1024 * 1024));
        let error = inline_images(&markdown, vec![image]).unwrap_err();
        assert_eq!(error.code, "tooLarge");
    }

    #[test]
    fn keeps_a_long_imported_title_within_the_name_limit() {
        // A CJK title is three bytes per character, so the old 120-character cap could exceed the
        // 255-byte name limit and the finished import failed when the note was created.
        let title = title_of(Path::new(&format!("{}.pdf", "长".repeat(120))));
        assert!(title.len() <= MAX_TITLE_BYTES, "{} bytes", title.len());
        assert_eq!(title, "长".repeat(80));
        assert!(format!("{title}.md").len() <= 255);
        assert!(format!("{title} (999).md").len() <= 255);
        assert!(format!("{title}-images-999").len() <= 255);
    }

    #[test]
    fn refuses_windows_device_names_for_imported_titles() {
        assert_eq!(title_of(Path::new("CON.pdf")), "import-CON");
        assert_eq!(title_of(Path::new("lpt1.docx")), "import-lpt1");
        assert_eq!(title_of(Path::new("CON.foo.pdf")), "import-CON.foo");
        assert!(!is_reserved_device_name(&title_of(Path::new(
            "CON.foo.pdf"
        ))));
        assert_eq!(title_of(Path::new("console.pdf")), "console");
        assert_eq!(title_of(Path::new("COM10.pdf")), "COM10");
    }
}
