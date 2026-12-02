use crate::{app_config, epub, mineru, OpenDocuments, OpenWorkspace};
use crate::{core, documents::Workspace};
use mineru::{ImportError, Progress};
use std::path::Path;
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
    let markdown = if extension == "epub" {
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
        epub::convert(&bytes).map_err(|error| ImportError::new("rejected", error))?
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
    if let Err(error) = core::write(&path, &markdown) {
        let _ = workspace.delete_entry(
            &folder_parts
                .iter()
                .cloned()
                .chain([name])
                .collect::<Vec<_>>(),
        );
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
