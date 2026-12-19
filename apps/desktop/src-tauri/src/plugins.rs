//! The WebView sees manifest data and opaque jobs, never a shell or plugin-supplied paths.
use crate::{app_config, background, plugin_runtime, OpenDocuments};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
};
use tauri::{ipc::Channel, ipc::Response, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tempfile::{NamedTempFile, TempDir};

const HOST: &str = include_str!("../../../../support/plugins/host.py");
const MAX_INPUT: u64 = 128 * 1024 * 1024;
const MAX_TEXT: usize = 16 * 1024 * 1024;

fn message<T: std::fmt::Display>(error: T) -> String {
    error.to_string()
}

fn runtime(root: &Path) -> Result<Option<PathBuf>, String> {
    if let Some(path) = plugin_runtime::existing(root) {
        return Ok(Some(path));
    }
    if let Some(path) = std::env::var_os("MDEDITOR_PLUGIN_PYTHON").filter(|p| !p.is_empty()) {
        return validate_runtime(PathBuf::from(path)).map(Some);
    }
    let configured = match fs::read_to_string(root.join("python-path")) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(message(error)),
    };
    validate_runtime(PathBuf::from(
        configured
            .trim_start_matches('\u{feff}')
            .trim_end_matches(['\r', '\n']),
    ))
    .map(Some)
}

fn validate_runtime(path: PathBuf) -> Result<PathBuf, String> {
    if !path.is_absolute() || !path.is_file() {
        Err("Choose an existing Python executable (3.10 or newer).".into())
    } else {
        Ok(path)
    }
}

fn rpc(
    python: &Path,
    root: &Path,
    work: Option<&Path>,
    request: &Value,
    mut progress: impl FnMut(Value),
) -> Result<Value, String> {
    // Keep source in the executable without adding a separate runtime resource to portable builds.
    let mut script = NamedTempFile::new().map_err(message)?;
    script.write_all(HOST.as_bytes()).map_err(message)?;
    let script = script.into_temp_path();
    let mut command = Command::new(python);
    command
        .args(["-I", "-B", "-X", "utf8"])
        .arg(&script)
        .arg("--root")
        .arg(root);
    if let Some(work) = work {
        command.arg("--work").arg(work);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .arg("rpc")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Could not start the Python plugin host: {error}"))?;
    let result = (|| {
        let mut stdin = child.stdin.take().ok_or("Plugin host input is closed")?;
        serde_json::to_writer(&mut stdin, request).map_err(message)?;
        stdin.write_all(b"\n").map_err(message)?;
        drop(stdin);
        let stdout = child.stdout.take().ok_or("Plugin host output is closed")?;
        let mut result =
            Err("Plugin host exited without a result (Python 3.10+ is required).".into());
        for line in BufReader::new(stdout).lines() {
            let event: Value = serde_json::from_str(&line.map_err(message)?).map_err(message)?;
            match event["type"].as_str() {
                Some("progress") => progress(event),
                Some("result") => result = Ok(event["data"].clone()),
                Some("error") => {
                    let detail = event["message"].as_str().unwrap_or("Plugin failed");
                    result = Err(match event["code"].as_str() {
                        Some(code @ ("environment-setup" | "missing-dependency")) => {
                            format!("{code}: {detail}")
                        }
                        _ => detail.into(),
                    });
                }
                _ => return Err("Invalid response from the plugin host".into()),
            }
        }
        result
    })();
    if result.is_err() {
        // The supervisor ordinarily exits after sending an error. Reap it if the pipe failed.
        let _ = child.kill();
    }
    let status = child.wait().map_err(message)?;
    if status.success() || result.is_err() {
        result
    } else {
        Err("The plugin host failed".into())
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Manage {
    List,
    Configure,
    Install { replace: bool },
    Enable { id: String },
    Repair { id: String },
    Disable { id: String },
    Remove { id: String },
    Interpreter { id: String, reset: bool },
}

fn pick_python(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    app.dialog()
        .file()
        .set_title("Choose a Python executable")
        .blocking_pick_file()
        .map(|path| path.into_path().map_err(message).and_then(validate_runtime))
        .transpose()
}

#[tauri::command]
pub async fn plugin_manage(app: AppHandle, request: Manage) -> Result<Value, String> {
    background(move || {
        let root = app_config(&app)?.plugins();
        let request = match request {
            Manage::Configure => {
                let Some(python) = pick_python(&app)? else { return Ok(Value::Null) };
                return rpc(&python, &root, None, &json!({"op":"configure", "python":python}), |_| {});
            }
            Manage::List => {
                let Some(python) = runtime(&root)? else {
                    return Ok(json!({"plugins":[],"errors":[]}));
                };
                return rpc(&python, &root, None, &json!({"op":"list"}), |_| {});
            }
            Manage::Install { replace } => {
                let Some(path) = app.dialog().file().add_filter("Plugin ZIP", &["zip"]).blocking_pick_file() else {
                    return Ok(Value::Null);
                };
                json!({"op":"install","archive":path.into_path().map_err(message)?,"replace":replace})
            }
            Manage::Enable { id } => json!({"op":"enable","id":id}),
            Manage::Repair { id } => json!({"op":"repair","id":id}),
            Manage::Disable { id } => json!({"op":"disable","id":id}),
            Manage::Remove { id } => json!({"op":"remove","id":id}),
            Manage::Interpreter { id, reset } => {
                let path = if reset { None } else {
                    let Some(path) = pick_python(&app)? else { return Ok(Value::Null) };
                    Some(path)
                };
                json!({"op":"interpreter","id":id,"python":path})
            }
        };
        let python = if matches!(request["op"].as_str(), Some("disable" | "remove" | "interpreter")) {
            match runtime(&root)? {
                Some(python) => python,
                None => plugin_runtime::prepare(&root)?,
            }
        } else {
            plugin_runtime::prepare(&root)?
        };
        rpc(&python, &root, None, &request, |_| {})
    }).await
}

#[derive(Deserialize)]
pub struct Open {
    id: String,
    action: String,
    version: String,
    text: Option<String>,
    file: Option<u32>,
    name: String,
    locale: String,
}

struct Job {
    dir: TempDir,
    python: PathBuf,
    root: PathBuf,
    base: Value,
    extension: String,
    kind: String,
    title: String,
    preview: bool,
    pages: AtomicU32,
    rendered: AtomicBool,
    closed: AtomicBool,
    busy: Mutex<()>,
}

#[derive(Default)]
pub struct Jobs {
    next: AtomicU32,
    active: Mutex<HashMap<u32, Arc<Job>>>,
}
impl Jobs {
    fn job(&self, id: u32) -> Result<Arc<Job>, String> {
        self.active
            .lock()
            .map_err(message)?
            .get(&id)
            .cloned()
            .ok_or("Plugin job has closed".into())
    }
}

#[tauri::command]
pub async fn plugin_open(app: AppHandle, request: Open) -> Result<Option<u32>, String> {
    background(move || {
        let root = app_config(&app)?.plugins();
        let python = plugin_runtime::prepare(&root)?;
        let inventory = rpc(&python, &root, None, &json!({"op":"list"}), |_| {})?;
        let manifest = inventory["plugins"].as_array().and_then(|items| items.iter().find(|row| {
            row["enabled"] == true && row["manifest"]["id"] == request.id && row["manifest"]["version"] == request.version
        })).map(|row| &row["manifest"]).ok_or("Plugin is disabled or has changed; reload Plugins in Settings")?;
        let action = manifest["actions"].as_array().and_then(|items| items.iter().find(|row| row["id"] == request.action)).ok_or("Unknown plugin action")?;
        let kind = action["kind"].as_str().ok_or("Plugin action kind is missing")?.to_owned();
        let dir = tempfile::tempdir().map_err(message)?;
        let input = dir.path().join("input");
        let (name, source_dir) = if kind == "import" {
            let extensions: Vec<_> = action["extensions"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            let Some(source) = app.dialog().file().add_filter("Plugin input", &extensions).blocking_pick_file() else {
                return Ok(None);
            };
            let source = source.into_path().map_err(message)?;
            let mut reader = File::open(&source).map_err(message)?;
            let metadata = reader.metadata().map_err(message)?;
            if !metadata.is_file() || metadata.len() > MAX_INPUT { return Err("Invalid or oversized plugin input file".into()); }
            let mut target = File::create(&input).map_err(message)?;
            if std::io::copy(&mut std::io::Read::take(&mut reader, MAX_INPUT + 1), &mut target).map_err(message)? > MAX_INPUT {
                return Err("Input file is too large".into());
            }
            let name = source.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let source_dir = source.parent().map(|dir| PathBuf::from(crate::documents::display_path(dir)));
            (name, source_dir)
        } else {
            let text = request.text.ok_or("A document is required for this action")?;
            if text.len() > MAX_TEXT { return Err("This document is too large for the plugin host".into()); }
            fs::write(&input, text).map_err(message)?;
            let source = request.file.map(|id| {
                let documents = app.state::<OpenDocuments>();
                let documents = documents.lock().map_err(message)?;
                documents.path(id).map(|path| PathBuf::from(crate::documents::display_path(path)))
            }).transpose()?;
            (request.name, source.and_then(|path| path.parent().map(Path::to_owned)))
        };
        let extension = if kind == "export" { action["extension"].as_str().ok_or("Missing output extension")? } else { "md" };
        if extension.is_empty() || extension.len() > 12 || !extension.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) {
            return Err("Invalid output extension".into());
        }
        let job = Job {
            dir, python, root, kind, extension: extension.to_owned(), title: name.clone(),
            preview: action["preview"] == true, pages: AtomicU32::new(0), rendered: AtomicBool::new(false),
            closed: AtomicBool::new(false), busy: Mutex::new(()), base: json!({
                "id":request.id,"action":request.action,"version":request.version,"locale":request.locale,
                "input":{"path": input,"name":name,"sourceDir":source_dir},
            }),
        };
        let jobs = app.state::<Jobs>();
        let id = jobs.next.fetch_add(1, Ordering::Relaxed);
        jobs.active.lock().map_err(message)?.insert(id, Arc::new(job));
        Ok(Some(id))
    }).await
}

fn begin(job: &Job) -> Result<std::sync::MutexGuard<'_, ()>, String> {
    let guard = job
        .busy
        .try_lock()
        .map_err(|_| "A plugin operation is already running")?;
    let cancel = job.dir.path().join(".cancel");
    if cancel.exists() {
        fs::remove_file(cancel).map_err(message)?;
    }
    if job.closed.load(Ordering::Acquire) {
        return Err("Plugin job has closed".into());
    }
    Ok(guard)
}

#[tauri::command]
pub async fn plugin_execute(
    app: AppHandle,
    id: u32,
    op: String,
    options: Value,
    on_progress: Channel<Value>,
) -> Result<Value, String> {
    let job = app.state::<Jobs>().job(id)?;
    background(move || {
        let _busy = begin(&job)?;
        if !matches!(op.as_str(), "prepare" | "run") {
            return Err("Unknown plugin operation".into());
        }
        if op == "run" {
            job.rendered.store(false, Ordering::Release);
        }
        let mut request = job.base.clone();
        request["op"] = json!(op);
        request["options"] = options;
        let result = rpc(
            &job.python,
            &job.root,
            Some(job.dir.path()),
            &request,
            |event| {
                let _ = on_progress.send(event);
            },
        )?;
        if op == "run" {
            job.pages.store(
                result["pages"].as_u64().unwrap_or(0) as u32,
                Ordering::Release,
            );
            job.rendered.store(true, Ordering::Release);
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn plugin_page(
    app: AppHandle,
    id: u32,
    page: u32,
    options: Value,
) -> Result<Response, String> {
    let job = app.state::<Jobs>().job(id)?;
    background(move || {
        let _busy = begin(&job)?;
        if !job.preview
            || !job.rendered.load(Ordering::Acquire)
            || page == 0
            || page > job.pages.load(Ordering::Acquire)
        {
            return Err("Plugin preview page is not available".into());
        }
        let mut request = job.base.clone();
        request["op"] = json!("preview");
        request["page"] = json!(page);
        request["options"] = options;
        rpc(
            &job.python,
            &job.root,
            Some(job.dir.path()),
            &request,
            |_| {},
        )?;
        fs::read(job.dir.path().join("page.png"))
            .map(Response::new)
            .map_err(message)
    })
    .await
}

#[tauri::command]
pub async fn plugin_save(app: AppHandle, id: u32) -> Result<bool, String> {
    let job = app.state::<Jobs>().job(id)?;
    background(move || {
        let _busy = begin(&job)?;
        if job.kind != "export" || !job.rendered.load(Ordering::Acquire) { return Err("No export to save".into()); }
        let suggested = crate::suggested_name(&job.title).unwrap_or_else(|| "Untitled.md".into());
        let suggested = Path::new(&suggested).with_extension(&job.extension).to_string_lossy().into_owned();
        let Some(destination) = app.dialog().file().add_filter("Plugin export", &[&job.extension]).set_file_name(suggested).blocking_save_file() else { return Ok(false); };
        rpc(&job.python, &job.root, Some(job.dir.path()), &json!({"op":"save","extension":job.extension,"destination":destination.into_path().map_err(message)?}), |_| {})?;
        Ok(true)
    }).await
}

#[tauri::command]
pub fn plugin_close(jobs: State<'_, Jobs>, id: u32) -> Result<(), String> {
    if let Some(job) = jobs.active.lock().map_err(message)?.remove(&id) {
        job.closed.store(true, Ordering::Release);
        fs::write(job.dir.path().join(".cancel"), []).map_err(message)?;
    }
    Ok(())
}
