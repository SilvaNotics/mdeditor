#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod core;
mod images;

use cap_std::{ambient_authority, fs::Dir};
use serde::Serialize;
use std::{path::PathBuf, sync::Mutex};
use tauri::{ipc::Response, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Selection {
    revision: u32,
    file: Option<PathBuf>,
    directory: Option<Dir>,
}

impl Selection {
    fn select(&mut self, file: PathBuf) -> FileInfo {
        self.revision = self.revision.wrapping_add(1);
        self.directory = file
            .parent()
            .and_then(|dir| Dir::open_ambient_dir(dir, ambient_authority()).ok());
        let name = file
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        self.file = Some(file);
        FileInfo {
            name,
            revision: self.revision,
        }
    }
}

type ActiveFile = Mutex<Selection>;

#[derive(Serialize)]
struct FileInfo {
    name: String,
    revision: u32,
}

#[derive(Serialize)]
struct OpenedFile {
    file: FileInfo,
    text: String,
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_document(app: AppHandle) -> Result<Option<OpenedFile>, String> {
    background(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown", "mdown", "txt"])
            .add_filter("All files", &["*"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        let text = core::read(&path)?;
        let file = app
            .state::<ActiveFile>()
            .lock()
            .map_err(|e| e.to_string())?
            .select(path);
        Ok(Some(OpenedFile { file, text }))
    })
    .await
}

#[tauri::command]
async fn save_document(
    app: AppHandle,
    text: String,
    save_as: bool,
) -> Result<Option<FileInfo>, String> {
    background(move || {
        let active = app.state::<ActiveFile>();
        let current = active.lock().map_err(|e| e.to_string())?.file.clone();
        let path = match (save_as, current.as_ref()) {
            (false, Some(path)) => path.clone(),
            _ => {
                let name = current
                    .as_deref()
                    .and_then(|p| p.file_name())
                    .and_then(|s| s.to_str())
                    .unwrap_or("Untitled.md");
                let mut dialog = app
                    .dialog()
                    .file()
                    .add_filter("Markdown", &["md", "markdown"])
                    .set_file_name(name);
                if let Some(parent) = current.as_deref().and_then(|p| p.parent()) {
                    dialog = dialog.set_directory(parent);
                }
                let Some(path) = dialog.blocking_save_file() else {
                    return Ok(None);
                };
                path.into_path().map_err(|e| e.to_string())?
            }
        };
        core::write(&path, &text)?;
        let mut selection = active.lock().map_err(|e| e.to_string())?;
        if selection.file.as_ref() == Some(&path) {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            Ok(Some(FileInfo {
                name,
                revision: selection.revision,
            }))
        } else {
            Ok(Some(selection.select(path)))
        }
    })
    .await
}

#[tauri::command]
fn new_document(active: State<'_, ActiveFile>) -> Result<(), String> {
    let mut selected = active.lock().map_err(|e| e.to_string())?;
    selected.file = None;
    selected.directory = None;
    Ok(())
}

#[tauri::command]
async fn render_markdown(text: String) -> Result<String, String> {
    background(move || core::render(&text)).await
}

#[tauri::command]
async fn read_preview_image(
    app: AppHandle,
    revision: u32,
    relative_path: String,
) -> Result<Response, String> {
    background(move || {
        let active = app.state::<ActiveFile>();
        let directory = {
            let selection = active.lock().map_err(|e| e.to_string())?;
            if selection.revision != revision {
                return Err("The document has changed".into());
            }
            selection
                .directory
                .as_ref()
                .ok_or("No document directory")?
                .try_clone()
                .map_err(|e| e.to_string())?
        };
        images::read(&directory, &relative_path).map(Response::new)
    })
    .await
}

fn main() {
    tauri::Builder::default()
        .manage(ActiveFile::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            open_document,
            save_document,
            new_document,
            render_markdown,
            read_preview_image
        ])
        .run(tauri::generate_context!())
        .expect("failed to run MDEditor");
}
