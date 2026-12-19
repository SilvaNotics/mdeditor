#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod core;
mod documents;
mod epub;
mod export;
mod images;
mod import;
mod markdown;
mod mineru;
mod plugin_runtime;
mod plugins;
mod print;

use documents::{DirectoryEntry, Documents, FileInfo, OpenedFile, Workspace};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

type OpenDocuments = Mutex<Documents>;
type OpenWorkspace = Mutex<Option<Workspace>>;
/// The file named on the command line, taken once by the page when it starts.
type StartupPath = Mutex<Option<PathBuf>>;

/// Files handed to the application after it started (macOS "Open With", or a second launch on
/// Windows and Linux), waiting for the page.
#[derive(Default)]
struct PendingFiles(Mutex<Vec<OpenedFile>>);

impl PendingFiles {
    /// The page drains this queue when it handles an "open-file" event, so in normal use it holds
    /// at most the files that arrived before the listener existed. The bound is a backstop: each
    /// entry carries the whole document text.
    const LIMIT: usize = 64;

    fn queue(&self, file: OpenedFile) {
        if let Ok(mut files) = self.0.lock() {
            if files.len() == Self::LIMIT {
                files.remove(0);
            }
            files.push(file);
        }
    }
}

#[derive(Serialize)]
struct Folder {
    name: String,
    path: String,
    entries: Vec<DirectoryEntry>,
}

async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

// An imported draft carries its title only in the page, so the save dialog has to receive it here.
// It is still a file name, not a path: separators and trailing dots are stripped, and a bare name
// gains the Markdown extension the rest of the app expects.
fn suggested_name(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|ch| {
            !ch.is_control() && !matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .take(120)
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(|ch| ch == '.' || ch == ' ');
    if cleaned.is_empty() {
        return None;
    }
    let cleaned = if cleaned.rsplit_once('.').is_some_and(|(stem, extension)| {
        !stem.is_empty() && !extension.is_empty() && extension.len() <= 16
    }) {
        cleaned.to_owned()
    } else {
        format!("{cleaned}.md")
    };
    Some(cleaned)
}

#[tauri::command]
async fn open_startup_file(app: AppHandle) -> Result<Option<OpenedFile>, String> {
    let path = app
        .state::<StartupPath>()
        .lock()
        .map_err(|e| e.to_string())?
        .take();
    let Some(path) = path else {
        return Ok(None);
    };
    background(move || {
        app.state::<OpenDocuments>()
            .lock()
            .map_err(|e| e.to_string())?
            .open(&path)
            .map(Some)
    })
    .await
}

/// Takes the files macOS handed over before the page had a listener for the event.
#[tauri::command]
fn take_pending_files(pending: State<'_, PendingFiles>) -> Vec<OpenedFile> {
    pending
        .0
        .lock()
        .map(|mut files| std::mem::take(&mut *files))
        .unwrap_or_default()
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
        app.state::<OpenDocuments>()
            .lock()
            .map_err(|e| e.to_string())?
            .open(&path)
            .map(Some)
    })
    .await
}

#[tauri::command]
async fn pick_workspace(app: AppHandle) -> Result<Option<Folder>, String> {
    background(move || {
        let Some(path) = app.dialog().file().blocking_pick_folder() else {
            return Ok(None);
        };
        let workspace = Workspace::new(&path.into_path().map_err(|e| e.to_string())?)?;
        let folder = Folder {
            name: workspace.label(),
            path: workspace.display_path(),
            entries: workspace.list(&[])?,
        };
        *app.state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())? = Some(workspace);
        Ok(Some(folder))
    })
    .await
}

#[tauri::command]
fn close_workspace(workspace: State<'_, OpenWorkspace>) -> Result<(), String> {
    *workspace.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[tauri::command]
async fn list_workspace(app: AppHandle, parts: Vec<String>) -> Result<Vec<DirectoryEntry>, String> {
    background(move || {
        app.state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .list(&parts)
    })
    .await
}

#[tauri::command]
async fn open_workspace_document(app: AppHandle, parts: Vec<String>) -> Result<OpenedFile, String> {
    background(move || {
        let path = app
            .state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .resolve(&parts)?;
        if !documents::is_markdown(&path) {
            return Err("Expected a Markdown file".into());
        }
        app.state::<OpenDocuments>()
            .lock()
            .map_err(|e| e.to_string())?
            .open(&path)
    })
    .await
}

#[tauri::command]
async fn save_document(
    app: AppHandle,
    id: Option<u32>,
    text: String,
    save_as: bool,
    suggested: Option<String>,
) -> Result<Option<FileInfo>, String> {
    background(move || {
        let files = app.state::<OpenDocuments>();
        if let Some(id) = id.filter(|_| !save_as) {
            return files
                .lock()
                .map_err(|e| e.to_string())?
                .save(id, text)
                .map(Some);
        }
        let current = id
            .map(|id| {
                files
                    .lock()
                    .map_err(|e| e.to_string())?
                    .path(id)
                    .map(std::path::Path::to_owned)
            })
            .transpose()?;
        let name = current
            .as_deref()
            .and_then(|path| path.file_name())
            .and_then(|name| name.to_str())
            .map(str::to_owned)
            .or_else(|| suggested.and_then(|name| suggested_name(&name)))
            .unwrap_or_else(|| "Untitled.md".to_owned());
        let mut dialog = app
            .dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown"])
            .set_file_name(name);
        if let Some(parent) = current.as_deref().and_then(|path| path.parent()) {
            dialog = dialog.set_directory(PathBuf::from(crate::documents::display_path(parent)));
        }
        let Some(path) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        let mut documents = files.lock().map_err(|e| e.to_string())?;
        documents.save_as(id, &path, text).map(Some)
    })
    .await
}

#[tauri::command]
fn close_document(files: State<'_, OpenDocuments>, id: u32) -> Result<(), String> {
    files.lock().map_err(|e| e.to_string())?.close(id);
    Ok(())
}

#[tauri::command]
async fn render_markdown(text: String) -> Result<String, String> {
    background(move || core::render(&text)).await
}

#[tauri::command]
async fn read_preview_image(
    app: AppHandle,
    id: u32,
    relative_path: String,
) -> Result<Response, String> {
    background(move || {
        let directory = app
            .state::<OpenDocuments>()
            .lock()
            .map_err(|e| e.to_string())?
            .directory(id)?;
        images::read(&directory, &relative_path).map(Response::new)
    })
    .await
}

/// Opens a link from a document in the system browser.
///
/// The preview never navigates the webview, so the scheme is checked here rather than relying on
/// the sanitizer alone: `file:` and custom schemes would hand the OS an arbitrary handler.
fn openable(url: &str) -> bool {
    let url = url.trim();
    let scheme = url
        .split_once(':')
        .map(|(scheme, _)| scheme.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(scheme.as_str(), "http" | "https" | "mailto")
        && url.len() <= 2048
        // A control character or a literal space would be split into separate words by the
        // platform opener, so the handler would receive something other than the checked URL.
        && !url.chars().any(|character| character.is_control() || character.is_whitespace())
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !openable(&url) {
        return Err("Only http, https and mailto links can be opened".into());
    }
    let url = url.trim();
    #[cfg(target_os = "windows")]
    let spawned = std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(url).spawn();
    spawned.map(|_| ()).map_err(|e| e.to_string())
}

fn app_config(app: &AppHandle) -> Result<config::Config, String> {
    config::locate(std::env::current_exe(), || {
        app.path().home_dir().map_err(|error| error.to_string())
    })
}

#[tauri::command]
async fn load_settings(app: AppHandle) -> Result<config::ThemeSettings, String> {
    background(move || app_config(&app)?.themes()).await
}

#[tauri::command]
async fn save_settings(
    app: AppHandle,
    theme: String,
    language: String,
    mineru_key: Option<String>,
    mineru_enabled: Option<bool>,
    mineru_language: Option<String>,
    editor: Option<config::EditorPreferences>,
) -> Result<(), String> {
    background(move || {
        let config = app_config(&app)?;
        // A page that only changes the theme must not wipe the import settings; fields it leaves
        // out keep the value already on disk.
        let (current_key, current_enabled, current_language) = config.mineru()?;
        config.select_with_editor(
            &theme,
            &language,
            mineru_key.as_deref().unwrap_or(&current_key),
            mineru_enabled.unwrap_or(current_enabled),
            mineru_language.as_deref().unwrap_or(&current_language),
            editor,
        )
    })
    .await
}

#[tauri::command]
fn read_clipboard(app: AppHandle) -> Result<String, String> {
    app.clipboard()
        .read_text()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn write_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard()
        .write_text(text)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn pdf_support() -> bool {
    print::supported()
}

#[tauri::command]
async fn export_document(
    app: AppHandle,
    kind: String,
    markdown: String,
    source: Option<String>,
    suggested: String,
) -> Result<Option<export::ExportResult>, String> {
    background(move || {
        let kind = export::Kind::parse(&kind)?;
        export::export(&app, kind, &markdown, source.as_deref(), Some(&suggested))
    })
    .await
}

#[tauri::command]
async fn export_pdf(app: AppHandle, suggested: String) -> Result<Option<String>, String> {
    background(move || print::export(&app, &suggested)).await
}

#[tauri::command]
async fn import_document(
    app: AppHandle,
    folder: Option<Vec<String>>,
    cancel: State<'_, mineru::Cancel>,
) -> Result<Option<import::ImportResult>, mineru::ImportError> {
    cancel.reset();
    let cancel = cancel.inner().clone();
    let emitter = app.clone();
    // The import reports a structured error (a code the page translates), so it cannot go through
    // `background`, which flattens every failure to a string.
    tauri::async_runtime::spawn_blocking(move || {
        let mut progress = |event: mineru::Progress| {
            let _ = emitter.emit("import-progress", event);
        };
        import::import(
            &app,
            folder.as_deref().unwrap_or_default(),
            &cancel,
            &mut progress,
        )
    })
    .await
    .map_err(|error| mineru::ImportError::new("rejected", error.to_string()))?
}

/// Stops the import that is running, if any. The worker notices at the next poll or stage boundary.
#[tauri::command]
fn cancel_import(cancel: State<'_, mineru::Cancel>) {
    cancel.cancel();
}

/// Reopens the folder the editor had open last time, without showing the folder picker. The path is
/// checked exactly like a picker result: it must still exist and be a folder.
#[tauri::command]
async fn open_workspace(app: AppHandle, path: String) -> Result<Folder, String> {
    background(move || {
        let workspace = Workspace::new(Path::new(&path))?;
        let folder = Folder {
            name: workspace.label(),
            path: workspace.display_path(),
            entries: workspace.list(&[])?,
        };
        *app.state::<OpenWorkspace>()
            .lock()
            .map_err(|error| error.to_string())? = Some(workspace);
        Ok(folder)
    })
    .await
}

/// Reopens a file the editor had open last time, without showing the file picker.
#[tauri::command]
async fn open_path(app: AppHandle, path: String) -> Result<OpenedFile, String> {
    background(move || {
        app.state::<OpenDocuments>()
            .lock()
            .map_err(|error| error.to_string())?
            .open(Path::new(&path))
    })
    .await
}

#[tauri::command]
async fn load_session(app: AppHandle) -> Result<Option<String>, String> {
    background(move || app_config(&app)?.session()).await
}

#[tauri::command]
async fn save_session(app: AppHandle, state: String) -> Result<(), String> {
    background(move || app_config(&app)?.save_session(&state)).await
}

// ── Workspace file-management commands ──────────────────────────────────────

/// Result of any workspace mutation that may affect open tabs.
///
/// Tauri renames command *arguments* but never return values, so the page would read `closedIds`
/// from a field called `closed_ids` and get `undefined`. The rename has to be declared here.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MutationResult {
    /// Updated FileInfo for every tab whose path changed. A folder rename or move can affect many
    /// tabs at once, not just the entry that was dragged.
    affected_tabs: Vec<FileInfo>,
    /// Tab IDs that were closed because their file was deleted or the folder containing
    /// them was deleted.
    closed_ids: Vec<u32>,
}

#[tauri::command]
async fn workspace_create_file(
    app: AppHandle,
    folder_parts: Vec<String>,
    name: String,
) -> Result<String, String> {
    background(move || {
        let path = app
            .state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .create_file(&folder_parts, &name)?;
        Ok(crate::documents::display_path(&path))
    })
    .await
}

#[tauri::command]
async fn workspace_create_folder(
    app: AppHandle,
    folder_parts: Vec<String>,
    name: String,
) -> Result<(), String> {
    background(move || {
        app.state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .create_folder(&folder_parts, &name)
            .map(|_| ())
    })
    .await
}

#[tauri::command]
async fn workspace_rename(
    app: AppHandle,
    parts: Vec<String>,
    new_name: String,
) -> Result<MutationResult, String> {
    background(move || {
        let (old_path, new_path) = app
            .state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .rename_entry(&parts, &new_name)?;
        let affected_tabs = app
            .state::<OpenDocuments>()
            .lock()
            .map_err(|e| e.to_string())?
            .rename_paths(&old_path, &new_path);
        Ok(MutationResult {
            affected_tabs,
            closed_ids: vec![],
        })
    })
    .await
}

#[tauri::command]
async fn workspace_delete(app: AppHandle, parts: Vec<String>) -> Result<MutationResult, String> {
    background(move || {
        let (path, is_dir) = app
            .state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .delete_entry(&parts)?;
        let closed_ids = if is_dir {
            app.state::<OpenDocuments>()
                .lock()
                .map_err(|e| e.to_string())?
                .close_under(&path)
        } else {
            app.state::<OpenDocuments>()
                .lock()
                .map_err(|e| e.to_string())?
                .close_path(&path)
                .into_iter()
                .collect()
        };
        Ok(MutationResult {
            affected_tabs: vec![],
            closed_ids,
        })
    })
    .await
}

#[tauri::command]
async fn workspace_move(
    app: AppHandle,
    from_parts: Vec<String>,
    to_folder_parts: Vec<String>,
) -> Result<MutationResult, String> {
    background(move || {
        let (old_path, new_path) = app
            .state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .move_entry(&from_parts, &to_folder_parts)?;
        let affected_tabs = app
            .state::<OpenDocuments>()
            .lock()
            .map_err(|e| e.to_string())?
            .rename_paths(&old_path, &new_path);
        Ok(MutationResult {
            affected_tabs,
            closed_ids: vec![],
        })
    })
    .await
}

#[tauri::command]
async fn workspace_copy_into(
    app: AppHandle,
    sources: Vec<String>,
    folder_parts: Vec<String>,
) -> Result<(), String> {
    background(move || {
        app.state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .copy_into(&sources, &folder_parts)
    })
    .await
}

/// Opens the system file manager with the entry selected. Dragging a row to the desktop is not
/// available on every webview, so this is the dependable way to reach the file itself.
#[tauri::command]
async fn reveal_in_folder(app: AppHandle, parts: Vec<String>) -> Result<(), String> {
    background(move || {
        let path = app
            .state::<OpenWorkspace>()
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .ok_or("No workspace folder")?
            .resolve(&parts)?;
        #[cfg(target_os = "windows")]
        let spawned = std::process::Command::new("explorer.exe")
            .arg(format!(
                "/select,\"{}\"",
                crate::documents::display_path(&path)
            ))
            .spawn();
        #[cfg(target_os = "macos")]
        let spawned = std::process::Command::new("open")
            .arg("-R")
            .arg(&path)
            .spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let spawned = std::process::Command::new("xdg-open")
            .arg(path.parent().unwrap_or(&path))
            .spawn();
        spawned.map(|_| ()).map_err(|e| e.to_string())
    })
    .await
}

/// Restores the window the user left behind before the page's first frame, so the window does not
/// paint at the default size and then jump. The page stores the numbers in the session file.
fn restore_window(app: &AppHandle, config: &config::Config) {
    let Some(session) = config.session().ok().flatten() else {
        return;
    };
    let Ok(session) = serde_json::from_str::<serde_json::Value>(&session) else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Some(remembered) = session.get("window") {
        let maximized = remembered
            .get("maximized")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
        // Older sessions stored the maximized screen size as the restore size. In that case use
        // the configured normal size, rather than restoring to another screen-sized window.
        let normal = remembered.get("normal").and_then(|value| value.as_bool()) == Some(true);
        let width = remembered.get("width").and_then(|value| value.as_f64());
        let height = remembered.get("height").and_then(|value| value.as_f64());
        if let (Some(width), Some(height), true) = (width, height, !maximized || normal) {
            if (520.0..=16_384.0).contains(&width) && (400.0..=16_384.0).contains(&height) {
                let _ = window.set_size(tauri::PhysicalSize::new(width as u32, height as u32));
            }
        }
        if maximized {
            let _ = window.maximize();
        }
    }
}

fn main() {
    let app = tauri::Builder::default()
        // A second launch — a file dropped onto the executable, or a file association — hands its
        // command line to this process instead of opening another window.
        .plugin(tauri_plugin_single_instance::init(|app, arguments, cwd| {
            if let Some(path) = core::argument_path(&arguments, Some(std::path::Path::new(&cwd))) {
                let app = app.clone();
                std::thread::spawn(move || {
                    let opened = app
                        .state::<OpenDocuments>()
                        .lock()
                        .ok()
                        .and_then(|mut files| files.open(&path).ok());
                    if let Some(opened) = opened {
                        app.state::<PendingFiles>().queue(opened.clone());
                        let _ = app.emit("open-file", opened);
                    }
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                });
            } else if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(OpenDocuments::default())
        .manage(OpenWorkspace::default())
        .manage(StartupPath::default())
        .manage(PendingFiles::default())
        .manage(mineru::Cancel::default())
        .manage(plugins::Jobs::default())
        .plugin(tauri_plugin_dialog::init())
        // The editor supplies its own context menus; the plugin gives Cut/Copy/Paste real system
        // clipboard access, which WebView2 does not expose to `navigator.clipboard` reliably.
        .plugin(tauri_plugin_clipboard_manager::init())
        // Dragging a row out of the tree: the plugin starts the platform's own drag (OLE on
        // Windows, NSDragging on macOS, GDK on Linux), which the webview alone cannot do.
        .plugin(tauri_plugin_drag::init())
        .setup(|app| {
            if let Ok(mut startup) = app.state::<StartupPath>().lock() {
                *startup = core::argument_path(
                    &std::env::args_os()
                        .map(|argument| argument.to_string_lossy().into_owned())
                        .collect::<Vec<_>>(),
                    None,
                );
            }
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                // Every in-app context menu is built by the page. WebView2's own menu (Inspect,
                // Reload, Back, Save as) must never appear over the editor.
                let _ = window.with_webview(|webview| unsafe {
                    let Ok(core) = webview.controller().CoreWebView2() else {
                        return;
                    };
                    let Ok(settings) = core.Settings() else {
                        return;
                    };
                    let _ = settings.SetAreDefaultContextMenusEnabled(false);
                });
            }
            // Restore client dimensions after choosing the final frame. Removing decorations
            // afterwards increases the client height and makes it grow on every restart.
            #[cfg(not(target_os = "macos"))]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_decorations(false);
            }
            if let Ok(config) = app_config(app.handle()) {
                restore_window(app.handle(), &config);
            }
            // The window is created hidden so the WebView never paints an empty frame. The page
            // shows it after its first commit; this is the fallback for a page that fails to run.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(5));
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.show();
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            plugins::plugin_manage,
            plugins::plugin_open,
            plugins::plugin_execute,
            plugins::plugin_page,
            plugins::plugin_save,
            plugins::plugin_close,
            open_document,
            open_path,
            open_workspace,
            open_startup_file,
            take_pending_files,
            pick_workspace,
            close_workspace,
            list_workspace,
            open_workspace_document,
            save_document,
            close_document,
            render_markdown,
            read_preview_image,
            open_external,
            load_settings,
            save_settings,
            load_session,
            save_session,
            workspace_create_file,
            workspace_create_folder,
            workspace_rename,
            workspace_delete,
            workspace_move,
            workspace_copy_into,
            reveal_in_folder,
            read_clipboard,
            write_clipboard,
            pdf_support,
            export_document,
            export_pdf,
            import_document,
            cancel_import
        ])
        .build(tauri::generate_context!())
        .expect("failed to build MDEditor");
    app.run(|app, event| {
        // macOS delivers documents to a running application as an "open document" event; Windows
        // and Linux reach the same page through the single-instance callback above. Reopen fires
        // when the user clicks the Dock icon after the window was hidden by Close.
        #[cfg(target_os = "macos")]
        match event {
            tauri::RunEvent::Opened { urls } => {
                let app = app.clone();
                std::thread::spawn(move || {
                    for url in urls {
                        let Ok(path) = url.to_file_path() else {
                            continue;
                        };
                        let opened = app
                            .state::<OpenDocuments>()
                            .lock()
                            .ok()
                            .and_then(|mut files| files.open(&path).ok());
                        if let Some(opened) = opened {
                            app.state::<PendingFiles>().queue(opened.clone());
                            let _ = app.emit("open-file", opened);
                        }
                    }
                });
            }
            tauri::RunEvent::Reopen { .. } => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            _ => {}
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}

#[cfg(test)]
mod tests {
    use super::{openable, FileInfo, MutationResult, OpenedFile, PendingFiles};

    #[test]
    fn mutation_results_reach_the_page_in_camel_case() {
        // The page reads `result.closedIds`; a snake_case field arrives as undefined and the tree
        // throws on `.length`, so the wire names are part of the contract.
        let value = serde_json::to_value(MutationResult {
            affected_tabs: vec![],
            closed_ids: vec![7],
        })
        .unwrap();
        assert_eq!(value["closedIds"][0], 7);
        assert!(value.get("closed_ids").is_none());
        assert!(value.get("affectedTabs").is_some());
        assert!(value.get("affected_tab").is_none());
    }

    #[test]
    fn pending_files_stay_bounded() {
        let pending = PendingFiles::default();
        for id in 0..(PendingFiles::LIMIT as u32 + 3) {
            pending.queue(OpenedFile {
                file: FileInfo {
                    id,
                    name: "note.md".into(),
                    path: "note.md".into(),
                },
                text: String::new(),
            });
        }
        let files = pending.0.lock().unwrap();
        assert_eq!(files.len(), PendingFiles::LIMIT);
        // The oldest entries are dropped first.
        assert_eq!(files[0].file.id, 3);
    }

    #[test]
    fn opens_only_web_and_mail_links() {
        for url in [
            "https://www.bilibili.com",
            "http://example.com/a?b=c#d",
            "mailto:someone@example.com",
            "  https://example.com/space  ",
        ] {
            assert!(openable(url), "rejected {url}");
        }
        for url in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://example.com/\u{1}",
            "https://example.com/a b",
            "mailto:someone@example.com?subject=hi there",
            "ms-settings:network",
        ] {
            assert!(!openable(url), "accepted {url}");
        }
    }
}
