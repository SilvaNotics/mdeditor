use cap_std::fs::{Dir, OpenOptions};
use std::{io::Read, path::Path};

const MAX_BYTES: u64 = 16 * 1024 * 1024;

pub fn read(directory: &Dir, relative: &str) -> Result<Vec<u8>, String> {
    if relative.contains(['\\', ':'])
        || relative.chars().any(char::is_control)
        || relative.split('/').any(|part| {
            part.is_empty() || part == ".." || (part != "." && part.ends_with(['.', ' ']))
        })
    {
        return Err("Expected an image path inside the document directory".into());
    }
    let extension = Path::new(relative)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Err("Unsupported image format".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = directory
        .open_with(relative, &options)
        .map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return Err("Expected an image file no larger than 16 MiB".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES || !matches_signature(&extension, &bytes) {
        return Err("Invalid or oversized image".into());
    }
    Ok(bytes)
}

fn matches_signature(extension: &str, bytes: &[u8]) -> bool {
    match extension {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use cap_std::ambient_authority;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn restricts_images_to_the_selected_directory() {
        let root = std::env::temp_dir().join(format!("mdeditor-image-test-{}", std::process::id()));
        let docs = root.join("docs");
        fs::create_dir_all(docs.join("images")).unwrap();
        let png = b"\x89PNG\r\n\x1a\n";
        fs::write(docs.join("images/内.png"), png).unwrap();
        fs::write(root.join("outside.png"), png).unwrap();
        fs::write(docs.join("invalid.png"), b"invalid").unwrap();
        symlink("../outside.png", docs.join("escape.png")).unwrap();
        let dir = Dir::open_ambient_dir(&docs, ambient_authority()).unwrap();
        assert_eq!(read(&dir, "./images/内.png").unwrap(), png);
        for path in [
            "../outside.png",
            "escape.png",
            "https://example.com/a.png",
            "invalid.png",
            "/outside.png",
        ] {
            assert!(read(&dir, path).is_err(), "accepted {path}");
        }
        fs::remove_dir_all(root).unwrap();
    }
}
