use cap_std::fs::{Dir, OpenOptions};
use std::{fs, io::Read, path::Path};

const MAX_BYTES: u64 = 16 * 1024 * 1024;
const EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];

/// Reads a raster image referenced by a document.
///
/// Relative paths stay inside the document directory. Notes written elsewhere often point at
/// absolute paths ("E:\Pictures\plot.png" or "/home/me/plot.png"), so those are read directly;
/// the file still has to be a regular raster file within the size limit, and network shares and
/// Windows device namespaces are refused because opening them can block or leave the machine.
/// The bytes, not the file name, decide which format it is.
pub fn read(directory: &Dir, source: &str) -> Result<Vec<u8>, String> {
    if source.is_empty() || source.chars().any(char::is_control) {
        return Err("Unsupported image path".into());
    }
    let path = Path::new(source);
    if path.is_absolute() {
        read_absolute(path)
    } else {
        read_inside(directory, source)
    }
}

fn extension(path: &Path) -> Result<String, String> {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if EXTENSIONS.contains(&extension.as_str()) {
        Ok(extension)
    } else {
        Err("Unsupported image format".into())
    }
}

fn read_inside(directory: &Dir, relative: &str) -> Result<Vec<u8>, String> {
    if relative.contains(['\\', ':'])
        || relative.split('/').any(|part| {
            part.is_empty() || part == ".." || (part != "." && part.ends_with(['.', ' ']))
        })
    {
        return Err("Expected an image path inside the document directory".into());
    }
    extension(Path::new(relative))?;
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
    if !metadata.is_file() {
        return Err("Expected an image file no larger than 16 MiB".into());
    }
    collect(file, metadata.len())
}

fn read_absolute(path: &Path) -> Result<Vec<u8>, String> {
    let text = path.to_string_lossy().replace('\\', "/");
    if text.starts_with("//") {
        return Err("Network shares are not supported for images".into());
    }
    extension(path)?;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A FIFO would block inside `open` before the regular-file check below could refuse it.
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() {
        return Err("Expected an image file no larger than 16 MiB".into());
    }
    collect(file, metadata.len())
}

fn collect(file: impl Read, length: u64) -> Result<Vec<u8>, String> {
    if length > MAX_BYTES {
        return Err("Expected an image file no larger than 16 MiB".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES || detected_format(&bytes).is_none() {
        return Err("Invalid or oversized image".into());
    }
    Ok(bytes)
}

/// Identifies the format from the bytes rather than the file name.
///
/// Notes routinely save a screenshot as `shot.png` when the file is really a JPEG, and refusing it
/// would hide a perfectly good image without making anything safer: the webview only ever gets
/// raster data that starts with a known image signature.
fn detected_format(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("png");
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return Some("jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("gif");
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        return Some("webp");
    }
    None
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use cap_std::ambient_authority;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn restricts_relative_images_to_the_selected_directory() {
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
            "images",
        ] {
            assert!(read(&dir, path).is_err(), "accepted {path}");
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn trusts_the_bytes_over_the_file_name() {
        let root = std::env::temp_dir().join(format!(
            "mdeditor-image-signature-test-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        // Screenshots are routinely saved with the wrong extension; the webview renders whatever
        // the bytes are, so the name must not decide whether the image shows.
        let jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF";
        fs::write(root.join("screenshot.png"), jpeg).unwrap();
        let dir = Dir::open_ambient_dir(&root, ambient_authority()).unwrap();
        assert_eq!(read(&dir, "screenshot.png").unwrap(), jpeg);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_absolute_images_but_not_directories_or_scripts() {
        let root = std::env::temp_dir().join(format!(
            "mdeditor-absolute-image-test-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        let png = b"\x89PNG\r\n\x1a\n";
        let image = root.join("plot.png");
        fs::write(&image, png).unwrap();
        fs::write(root.join("page.svg"), b"<svg></svg>").unwrap();
        let dir = Dir::open_ambient_dir(&root, ambient_authority()).unwrap();
        assert_eq!(read(&dir, image.to_str().unwrap()).unwrap(), png);
        for path in [
            root.to_str().unwrap(),
            root.join("page.svg").to_str().unwrap(),
            root.join("missing.png").to_str().unwrap(),
        ] {
            assert!(read(&dir, path).is_err(), "accepted {path}");
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_a_named_pipe_instead_of_waiting_inside_open() {
        let pipe =
            std::env::temp_dir().join(format!("mdeditor-pipe-test-{}.png", std::process::id()));
        let _ = fs::remove_file(&pipe);
        let name = std::ffi::CString::new(pipe.to_str().unwrap()).unwrap();
        // SAFETY: `name` is a valid NUL-terminated path and mkfifo does not retain it.
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        let started = std::time::Instant::now();
        assert!(read_absolute(&pipe).is_err());
        // A blocking open would never return, so the elapsed time is the assertion.
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        fs::remove_file(&pipe).unwrap();
    }
}
