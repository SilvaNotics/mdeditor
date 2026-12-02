use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Cursor, Read};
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

/// One document converted by MinerU. `html` documents (an EPUB converted to one HTML file) use the
/// MinerU-HTML model, which returns Markdown only.
pub fn extract(
    key: &str,
    name: &str,
    bytes: &[u8],
    html: bool,
    progress: &mut dyn FnMut(Progress),
) -> Result<String, ImportError> {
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
    let model = if html { "MinerU-HTML" } else { "vlm" };
    let body = if html {
        json!({
            "model_version": model,
            "files": [{ "name": name, "data_id": "mdeditor" }],
        })
    } else {
        json!({
            "model_version": model,
            "language": "ch",
            "enable_formula": true,
            "enable_table": true,
            "files": [{ "name": name, "data_id": "mdeditor" }],
        })
    };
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

/// The result archive holds `full.md` plus the extracted images; only the Markdown is used, and
/// image references stay relative to a folder this application does not create.
fn markdown_from_zip(bytes: &[u8]) -> Result<String, ImportError> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| ImportError::new("rejected", error.to_string()))?;
    let index = (0..archive.len()).find(|index| {
        archive
            .by_index(*index)
            .ok()
            .and_then(|file| file.name().ok().map(|name| name.into_owned()))
            .is_some_and(|name| name.ends_with("full.md"))
    });
    let Some(index) = index else {
        return Err(ImportError::new(
            "rejected",
            "The result contains no Markdown",
        ));
    };
    let mut file = archive
        .by_index(index)
        .map_err(|error| ImportError::new("rejected", error.to_string()))?;
    let mut markdown = String::new();
    file.read_to_string(&mut markdown)
        .map_err(|error| ImportError::new("rejected", error.to_string()))?;
    if markdown.trim().is_empty() {
        return Err(ImportError::new("rejected", "The converted note is empty"));
    }
    Ok(markdown)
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
    fn reads_full_markdown_from_the_result_archive() {
        let bytes = zip_with(&[
            ("anything/full.md", "# Title\n\nBody"),
            ("anything/images/a.png", "png"),
        ]);
        assert_eq!(markdown_from_zip(&bytes).unwrap(), "# Title\n\nBody");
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
        let html = std::env::var("MINERU_HTML").is_ok();
        let markdown = extract(&key, &name, &bytes, html, &mut |progress| {
            stages.push(progress.stage)
        })
        .expect("MinerU conversion");
        println!(
            "stages={stages:?} chars={} head={}",
            markdown.chars().count(),
            markdown.chars().take(60).collect::<String>()
        );
        assert!(markdown.contains("MinerU"));
    }
}
