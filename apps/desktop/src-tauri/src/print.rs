use std::path::Path;
#[cfg(target_os = "windows")]
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// Whether this platform can write a PDF without an intermediate print dialog.
pub fn supported() -> bool {
    cfg!(target_os = "windows")
}

/// Picks a destination and prints the page into it. The page must already hold the export markup in
/// `#print-root`; only that subtree is visible to the print stylesheet.
pub fn export(app: &AppHandle, suggested: &str) -> Result<Option<String>, String> {
    if !supported() {
        return Err("Direct PDF export is only available on Windows".into());
    }
    let window = app
        .get_webview_window("main")
        .ok_or("The window is closed")?;
    let Some(picked) = window
        .dialog()
        .file()
        .add_filter("PDF", &["pdf"])
        .set_file_name(suggested)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let mut path = picked.into_path().map_err(|error| error.to_string())?;
    if !path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case("pdf"))
    {
        path.set_extension("pdf");
    }
    let result = start(&window, &path);
    result?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[cfg(target_os = "windows")]
fn start(window: &tauri::WebviewWindow, path: &Path) -> Result<(), String> {
    use tauri::webview::PlatformWebview;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_16,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, HSTRING};

    let (sender, receiver) = std::sync::mpsc::channel::<Result<(), String>>();
    let (started, start_receiver) = std::sync::mpsc::channel::<Result<(), String>>();
    let destination = HSTRING::from(path.to_string_lossy().into_owned());
    window
        .with_webview(move |webview: PlatformWebview| {
            let result = (|| -> Result<(), String> {
                let controller = webview.controller();
                let core =
                    unsafe { controller.CoreWebView2() }.map_err(|error| error.to_string())?;
                let core: ICoreWebView2_16 = core.cast().map_err(|error| error.to_string())?;
                let environment: ICoreWebView2Environment6 = webview
                    .environment()
                    .cast()
                    .map_err(|error| error.to_string())?;
                let settings = unsafe { environment.CreatePrintSettings() }
                    .map_err(|error| error.to_string())?;
                unsafe {
                    settings
                        .SetShouldPrintBackgrounds(true.into())
                        .map_err(|error| error.to_string())?;
                    settings
                        .SetShouldPrintHeaderAndFooter(false.into())
                        .map_err(|error| error.to_string())?;
                    // A4 with generous margins; the print stylesheet keeps the same page box.
                    settings
                        .SetPageWidth(8.27)
                        .and_then(|_| settings.SetPageHeight(11.69))
                        .and_then(|_| settings.SetMarginTop(0.79))
                        .and_then(|_| settings.SetMarginBottom(0.79))
                        .and_then(|_| settings.SetMarginLeft(0.79))
                        .and_then(|_| settings.SetMarginRight(0.79))
                        .map_err(|error| error.to_string())?;
                }
                let handler =
                    PrintToPdfCompletedHandler::create(Box::new(move |result, success| {
                        let message = if success {
                            Ok(())
                        } else {
                            let code = result.err().map(|error| error.code().0).unwrap_or_default();
                            Err(format!("Printing to PDF failed (0x{code:08X})"))
                        };
                        let _ = sender.send(message);
                        Ok(())
                    }));
                unsafe { core.PrintToPdf(&destination, &settings, &handler) }
                    .map_err(|error| error.to_string())?;
                Ok(())
            })();
            let _ = started.send(result);
        })
        .map_err(|error| error.to_string())?;
    start_receiver
        .recv_timeout(Duration::from_secs(30))
        .map_err(|_| "The webview did not accept the print request".to_owned())??;
    receiver
        .recv_timeout(Duration::from_secs(180))
        .map_err(|_| "Printing to PDF timed out".to_owned())?
}

#[cfg(not(target_os = "windows"))]
fn start(_window: &tauri::WebviewWindow, _path: &Path) -> Result<(), String> {
    Err("Direct PDF export is only available on Windows".into())
}
