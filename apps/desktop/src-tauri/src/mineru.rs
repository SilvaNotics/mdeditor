use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Cursor, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const API: &str = "https://mineru.net/api/v4";
const MAX_UPLOAD: usize = 200 * 1024 * 1024;
const MAX_RESULT: u64 = 512 * 1024 * 1024;
const POLL_LIMIT: Duration = Duration::from_secs(1800);

/// An import failure the page can translate. `code` is stable; `message` is the raw API text.
#[derive(Clone, Debug, Serialize)]
pub struct ImportError {
    pub code: &'static str,
    pub message: String,
}

impl ImportError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: &'static str,
    pub extracted_pages: u64,
    pub total_pages: u64,
}

/// One image lifted out of the result archive. `name` is the path inside the archive; MinerU has
/// shipped both `images/<hash>.jpg` and flat `<hash>.jpg` siblings of `full.md`, so the caller
/// matches the Markdown references against both the full path and the file name.
#[derive(Debug)]
pub struct ArchiveImage {
    pub name: String,
    pub bytes: Vec<u8>,
}

/// The converted note and every picture found in the result archive.
#[derive(Debug)]
pub struct Archive {
    pub markdown: String,
    pub images: Vec<ArchiveImage>,
}

/// A flag shared with the import command so the user can stop a long MinerU job. The HTTP requests
/// themselves cannot be aborted, but a poll waits only three seconds, so a cancel is observed
/// promptly and the next request is never sent.
#[derive(Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);

impl Cancel {
    pub fn reset(&self) {
        self.0.store(false, Ordering::SeqCst);
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    fn cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    pub fn check(&self) -> Result<(), ImportError> {
        if self.cancelled() {
            Err(ImportError::new("cancelled", "The import was cancelled"))
        } else {
            Ok(())
        }
    }
}

/// One document converted by MinerU.
pub fn extract(
    key: &str,
    name: &str,
    bytes: &[u8],
    language: &str,
    cancel: &Cancel,
    progress: &mut dyn FnMut(Progress),
) -> Result<Archive, ImportError> {
    cancel.check()?;
    if bytes.is_empty() {
        return Err(ImportError::new("unsupported", "The file is empty"));
    }
    if bytes.len() > MAX_UPLOAD {
        return Err(ImportError::new(
            "tooLarge",
            "The file is larger than 200 MB",
        ));
    }
    // reqwest is built without a crypto provider so the tree does not compile aws-lc; ring is
    // installed once here, and installing twice is harmless.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let client = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|error| ImportError::new("network", error.to_string()))?;

    progress(Progress {
        stage: "uploading",
        extracted_pages: 0,
        total_pages: 0,
    });
    let mut body = json!({
        "model_version": "vlm",
        "enable_formula": true,
        "enable_table": true,
        "files": [{ "name": name, "data_id": "mdeditor" }],
    });
    // `auto` is our own choice meaning "let the VLM read it"; sending the literal value would be
    // rejected, so the hint is simply omitted.
    if language != "auto" {
        body["language"] = Value::String(language.to_owned());
    }
    let response = client
        .post(format!("{API}/file-urls/batch"))
        .header("Authorization", format!("Bearer {key}"))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .map_err(network)?;
    let status = response.status();
    let value: Value = response.json().map_err(network)?;
    check_status(status, &value)?;
    let batch = data(&value)?
        .get("batch_id")
        .and_then(Value::as_str)
        .ok_or_else(|| ImportError::new("rejected", "MinerU returned no batch id"))?
        .to_owned();
    let upload = data(&value)?
        .get("file_urls")
        .and_then(Value::as_array)
        .and_then(|urls| urls.first())
        .and_then(Value::as_str)
        .ok_or_else(|| ImportError::new("rejected", "MinerU returned no upload URL"))?
        .to_owned();

    // The signed URL accepts the bytes with no Content-Type header and submits the job itself.
    let response = client
        .put(&upload)
        .body(bytes.to_vec())
        .send()
        .map_err(network)?;
    if !response.status().is_success() {
        return Err(ImportError::new(
            "network",
            format!("Upload failed with HTTP {}", response.status()),
        ));
    }

    progress(Progress {
        stage: "converting",
        extracted_pages: 0,
        total_pages: 0,
    });
    let started = Instant::now();
    loop {
        cancel.check()?;
        if started.elapsed() > POLL_LIMIT {
            return Err(ImportError::new(
                "rejected",
                "MinerU did not finish within 30 minutes",
            ));
        }
        std::thread::sleep(Duration::from_secs(3));
        let response = client
            .get(format!("{API}/extract-results/batch/{batch}"))
            .header("Authorization", format!("Bearer {key}"))
            .send()
            .map_err(network)?;
        let status = response.status();
        let value: Value = response.json().map_err(network)?;
        check_status(status, &value)?;
        let result = data(&value)?
            .get("extract_result")
            .and_then(Value::as_array)
            .and_then(|items| items.first())
            .cloned()
            .ok_or_else(|| ImportError::new("rejected", "MinerU returned no result"))?;
        let state = result
            .get("state")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let progress_value = result.get("extract_progress");
        progress(Progress {
            stage: match state {
                "waiting-file" => "uploading",
                "done" => "downloading",
                _ => "converting",
            },
            extracted_pages: progress_value
                .and_then(|value| value.get("extracted_pages"))
                .and_then(Value::as_u64)
                .unwrap_or(0),
            total_pages: progress_value
                .and_then(|value| value.get("total_pages"))
                .and_then(Value::as_u64)
                .unwrap_or(0),
        });
        match state {
            "done" => {
                let url = result
                    .get("full_zip_url")
                    .and_then(Value::as_str)
                    .filter(|url| !url.is_empty())
                    .ok_or_else(|| ImportError::new("rejected", "MinerU returned no archive"))?;
                let archive = download(&client, url)?;
                cancel.check()?;
                return markdown_from_zip(&archive);
            }
            "failed" => {
                let message = result
                    .get("err_msg")
                    .and_then(Value::as_str)
                    .unwrap_or("Conversion failed");
                return Err(ImportError::new("rejected", message));
            }
            _ => {}
        }
    }
}

fn download(client: &reqwest::blocking::Client, url: &str) -> Result<Vec<u8>, ImportError> {
    let response = client.get(url).send().map_err(network)?;
    if !response.status().is_success() {
        return Err(ImportError::new(
            "network",
            format!("Download failed with HTTP {}", response.status()),
        ));
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESULT)
    {
        return Err(ImportError::new(
            "tooLarge",
            "The converted archive is too large",
        ));
    }
    let mut bytes = Vec::new();
    response
        .take(MAX_RESULT + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| ImportError::new("network", error.to_string()))?;
    if bytes.len() as u64 > MAX_RESULT {
        return Err(ImportError::new(
            "tooLarge",
            "The converted archive is too large",
        ));
    }
    Ok(bytes)
}

/// `full.md` is normally UTF-8, but the service has returned a BOM (and, rarely, UTF-16) in the
/// wild; a plain `read_to_string` turned those into "Expected valid UTF-8" and failed the import.
fn decode_markdown(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let units: Vec<u16> = rest
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let units: Vec<u16> = rest
            .chunks_exact(2)
            .map(|pair| u16::from_be_bytes([pair[0], pair[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    String::from_utf8_lossy(bytes).into_owned()
}

/// The result archive holds `full.md` plus pictures and JSON. MinerU has used both an `images/`
/// folder and flat `<hash>.jpg` siblings of `full.md`, so every image entry is collected wherever it
/// sits; the caller rewrites the Markdown references to the folder it creates in the workspace.
fn markdown_from_zip(bytes: &[u8]) -> Result<Archive, ImportError> {
    const MAX_IMAGE: u64 = 16 * 1024 * 1024;
    const MAX_IMAGES: usize = 500;
    const IMAGE_SUFFIXES: [&str; 8] = [
        ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff",
    ];
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| ImportError::new("rejected", error.to_string()))?;
    let mut markdown = None;
    let mut fallback = None;
    let mut images = Vec::new();
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|error| ImportError::new("rejected", error.to_string()))?;
        let name = match file.name() {
            Ok(name) => name.into_owned(),
            Err(_) => continue,
        };
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".md") {
            let mut data = Vec::new();
            file.by_ref()
                .take(MAX_RESULT)
                .read_to_end(&mut data)
                .map_err(|error| ImportError::new("rejected", error.to_string()))?;
            let text = decode_markdown(&data);
            if name.ends_with("full.md") {
                markdown = Some(text);
            } else {
                fallback = Some(text);
            }
            continue;
        }
        let name = name.trim_start_matches("./").to_owned();
        if name.is_empty()
            || !IMAGE_SUFFIXES.iter().any(|suffix| lower.ends_with(suffix))
            || images.len() >= MAX_IMAGES
        {
            continue;
        }
        let mut data = Vec::new();
        file.by_ref()
            .take(MAX_IMAGE + 1)
            .read_to_end(&mut data)
            .map_err(|error| ImportError::new("rejected", error.to_string()))?;
        if data.is_empty() || data.len() as u64 > MAX_IMAGE {
            continue;
        }
        images.push(ArchiveImage { name, bytes: data });
    }
    // The cloud API names the result `full.md`; a few pipelines (and older local layouts) use
    // `auto/auto.md`, so any Markdown is accepted when `full.md` is absent.
    let markdown = markdown
        .or(fallback)
        .ok_or_else(|| ImportError::new("rejected", "The result contains no Markdown"))?;
    if markdown.trim().is_empty() {
        return Err(ImportError::new("rejected", "The converted note is empty"));
    }
    Ok(Archive { markdown, images })
}

fn network(error: reqwest::Error) -> ImportError {
    ImportError::new("network", error.to_string())
}

fn check_status(status: reqwest::StatusCode, value: &Value) -> Result<(), ImportError> {
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err(ImportError::new("unauthorized", "The API key was rejected"));
    }
    if matches!(
        value.get("code").and_then(Value::as_str),
        Some("A0202") | Some("A0211")
    ) {
        return Err(ImportError::new("unauthorized", message(value)));
    }
    let code = value.get("code").and_then(Value::as_i64);
    match code {
        Some(0) => Ok(()),
        Some(-10001) | Some(-10002) | Some(-60001) | Some(-60002) | Some(-60003) | Some(-60004)
        | Some(-60005) | Some(-60006) | Some(-60007) | Some(-60008) | Some(-60009) => {
            Err(ImportError::new("rejected", message(value)))
        }
        Some(-2) => Err(ImportError::new("unauthorized", message(value))),
        None if value.get("code").is_none() => Ok(()),
        _ => Err(ImportError::new("rejected", message(value))),
    }
}

fn message(value: &Value) -> String {
    value
        .get("msg")
        .and_then(Value::as_str)
        .unwrap_or("MinerU returned an error")
        .to_owned()
}

fn data(value: &Value) -> Result<&Value, ImportError> {
    value
        .get("data")
        .ok_or_else(|| ImportError::new("rejected", message(value)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_with(files: &[(&str, &str)]) -> Vec<u8> {
        let mut buffer = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buffer);
            let options: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            for (name, body) in files {
                writer.start_file(*name, options).unwrap();
                writer.write_all(body.as_bytes()).unwrap();
            }
            writer.finish().unwrap();
        }
        buffer.into_inner()
    }

    #[test]
    fn decodes_bom_and_utf16_markdown() {
        assert_eq!(decode_markdown(b"\xEF\xBB\xBF# Title"), "# Title");
        let mut utf16 = vec![0xFF, 0xFE];
        for unit in "# 标题".encode_utf16() {
            utf16.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_markdown(&utf16), "# 标题");
        // Invalid UTF-8 must not fail the whole import.
        assert_eq!(decode_markdown(b"a\xFFb"), "a\u{FFFD}b");
    }

    #[test]
    fn reads_markdown_and_images_from_the_result_archive() {
        let bytes = zip_with(&[
            ("anything/full.md", "# Title\n\n![](images/a.png)"),
            ("anything/images/a.png", "png-bytes"),
            ("anything/images/nested/b.jpg", "jpg-bytes"),
            // MinerU has also returned screenshots as siblings of full.md.
            ("anything/table_1.jpg", "flat-bytes"),
            ("anything/content_list.json", "{}"),
        ]);
        let archive = markdown_from_zip(&bytes).unwrap();
        assert_eq!(archive.markdown, "# Title\n\n![](images/a.png)");
        assert_eq!(archive.images.len(), 3);
        assert_eq!(archive.images[0].name, "anything/images/a.png");
        assert_eq!(archive.images[0].bytes, b"png-bytes");
        assert_eq!(archive.images[1].name, "anything/images/nested/b.jpg");
        assert_eq!(archive.images[2].name, "anything/table_1.jpg");
    }

    #[test]
    fn accepts_any_markdown_when_full_md_is_absent() {
        let bytes = zip_with(&[
            ("auto/auto.md", "# Auto"),
            ("auto/images/a.png", "png-bytes"),
        ]);
        let archive = markdown_from_zip(&bytes).unwrap();
        assert_eq!(archive.markdown, "# Auto");
        assert_eq!(archive.images[0].name, "auto/images/a.png");

        let bytes = zip_with(&[("full.md", "# Full"), ("auto/auto.md", "# Auto")]);
        assert_eq!(markdown_from_zip(&bytes).unwrap().markdown, "# Full");
    }

    #[test]
    fn refuses_an_archive_without_markdown() {
        let bytes = zip_with(&[("anything/other.txt", "x")]);
        assert_eq!(markdown_from_zip(&bytes).unwrap_err().code, "rejected");
    }

    /// Manually run against the real service: `MINERU_KEY=... MINERU_FILE=... cargo test
    /// live_mineru_round_trip -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live_mineru_round_trip() {
        let key = std::env::var("MINERU_KEY").expect("MINERU_KEY");
        let path = std::env::var("MINERU_FILE").expect("MINERU_FILE");
        let bytes = std::fs::read(&path).expect("test file");
        let name = std::path::Path::new(&path)
            .file_name()
            .expect("file name")
            .to_string_lossy()
            .into_owned();
        let mut stages = Vec::new();

        let archive = extract(
            &key,
            &name,
            &bytes,
            "ch",
            &Cancel::default(),
            &mut |progress| stages.push(progress.stage),
        )
        .expect("MinerU conversion");
        let super::Archive { markdown, images } = archive;
        println!(
            "stages={stages:?} chars={} images={} head={}",
            markdown.chars().count(),
            images.len(),
            markdown.chars().take(60).collect::<String>()
        );
        assert!(markdown.contains("MinerU"));
    }

    #[test]
    fn cancellation_is_observed_and_reset() {
        let cancel = Cancel::default();
        assert!(cancel.check().is_ok());
        cancel.cancel();
        assert_eq!(cancel.check().unwrap_err().code, "cancelled");
        cancel.reset();
        assert!(cancel.check().is_ok());
    }
}
