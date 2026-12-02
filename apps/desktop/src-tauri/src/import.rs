use crate::documents::Workspace;
use crate::{app_config, core, epub, mineru, OpenDocuments, OpenWorkspace};
use mineru::{Archive, ArchiveImage, ImportError, Progress};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const MAX_FILE: u64 = 200 * 1024 * 1024;
const MAX_TITLE: usize = 120;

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
    progress: &mut dyn FnMut(Progress),
) -> Result<Option<ImportResult>, ImportError> {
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
            stage: "converting",
            extracted_pages: 0,
            total_pages: 0,
        });
        let book = epub::convert_preferred(&path, &bytes)
            .map_err(|error| ImportError::new("rejected", error))?;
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
        let (key, enabled) = config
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
        mineru::extract(&key, &name, &bytes, false, progress)?
    };
    let Archive {
        mut markdown,
        images,
    } = archive;

    // An open folder is the destination; without one the note stays a draft tab.
    let state = app.state::<OpenWorkspace>();
    let workspace = state
        .lock()
        .map_err(|error| ImportError::new("rejected", error.to_string()))?;
    let Some(workspace) = workspace.as_ref() else {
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
        path: Some(path.to_string_lossy().into_owned()),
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
    let exists = |name: &str| {
        let mut parts = folder_parts.to_vec();
        parts.push(name.to_owned());
        workspace
            .resolve(&parts)
            .map(|path| path.exists())
            .unwrap_or(true)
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
        core::write_bytes(&root.join(relative), &image.bytes)?;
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
    let mut rewritten = markdown.to_owned();
    for image in images {
        let target = format!("{folder}/{}", image.target);
        let mut sources = vec![image.source.as_str(), image.base.as_str()];
        if let Some(suffix) = image.suffix.as_deref() {
            sources.push(suffix);
        }
        for source in sources {
            rewritten = rewritten
                .replace(&format!("]({source}"), &format!("]({target}"))
                .replace(&format!("src=\"{source}\""), &format!("src=\"{target}\""))
                .replace(&format!("src='{source}'"), &format!("src='{target}'"));
        }
    }
    rewritten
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
    title
}

fn unique_name(workspace: &Workspace, folder_parts: &[String], title: &str) -> String {
    let base = format!("{title}.md");
    let exists = |name: &str| {
        let mut parts = folder_parts.to_vec();
        parts.push(name.to_owned());
        workspace
            .resolve(&parts)
            .map(|path| path.exists())
            .unwrap_or(true)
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
}
