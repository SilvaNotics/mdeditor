use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::{Path, PathBuf},
    ptr, slice,
};

#[repr(C)]
struct Buffer {
    data: *mut c_char,
    len: usize,
}

impl Buffer {
    fn new() -> Self {
        Self {
            data: ptr::null_mut(),
            len: 0,
        }
    }

    fn into_string(self, status: c_int) -> Result<String, String> {
        check(status)?;
        // The C API guarantees a non-null allocation even for empty output.
        let bytes = unsafe { slice::from_raw_parts(self.data.cast(), self.len) };
        std::str::from_utf8(bytes)
            .map(str::to_owned)
            .map_err(|e| e.to_string())
    }
}

impl Drop for Buffer {
    fn drop(&mut self) {
        unsafe { mdeditor_free(self.data.cast()) };
    }
}

extern "C" {
    fn mdeditor_read_file(path: *const c_char, out: *mut Buffer) -> c_int;
    fn mdeditor_write_bytes(path: *const c_char, data: *const c_char, len: usize) -> c_int;
    fn mdeditor_render(text: *const c_char, len: usize, preview: c_int, out: *mut Buffer) -> c_int;
    fn mdeditor_session_read(path: *const c_char, out: *mut Buffer) -> c_int;
    fn mdeditor_session_write(path: *const c_char, text: *const c_char, len: usize) -> c_int;
    fn mdeditor_create_file(path: *const c_char) -> c_int;
    fn mdeditor_create_directory(path: *const c_char) -> c_int;
    fn mdeditor_remove(path: *const c_char) -> c_int;
    fn mdeditor_rename(from: *const c_char, to: *const c_char) -> c_int;
    fn mdeditor_copy_file(from: *const c_char, to: *const c_char) -> c_int;
    fn mdeditor_error(status: c_int) -> *const c_char;
    fn mdeditor_free(buffer: *mut c_void);
    fn mdeditor_open_argument(
        argc: c_int,
        argv: *const *const c_char,
        path: *mut c_char,
        capacity: usize,
    ) -> c_int;
}

fn check(status: c_int) -> Result<(), String> {
    if status == 0 {
        Ok(())
    } else {
        Err(unsafe { CStr::from_ptr(mdeditor_error(status)) }
            .to_string_lossy()
            .into_owned())
    }
}

fn file_path(path: &Path) -> Result<CString, String> {
    let path = path.to_str().ok_or("Expected a UTF-8 file path")?;
    CString::new(path).map_err(|e| e.to_string())
}

pub fn read(path: &Path) -> Result<String, String> {
    let path = file_path(path)?;
    let mut output = Buffer::new();
    let status = unsafe { mdeditor_read_file(path.as_ptr(), &mut output) };
    output.into_string(status)
}

/// Resolve a forwarded launch relative to its own working directory, then let the C core select
/// the existing document argument. The initial launch already runs in the correct directory.
pub fn argument_path(arguments: &[String], cwd: Option<&Path>) -> Option<PathBuf> {
    let arguments: Vec<CString> = arguments
        .iter()
        .enumerate()
        .map(|(index, argument)| {
            if index > 0 && !argument.starts_with('-') {
                if let Some(directory) = cwd {
                    return file_path(&directory.join(argument)).ok();
                }
            }
            CString::new(argument.as_str()).ok()
        })
        .collect::<Option<_>>()?;
    let pointers: Vec<*const c_char> = arguments.iter().map(|argument| argument.as_ptr()).collect();
    // Windows allows paths of 32767 UTF-16 units, which can exceed 32 KiB once encoded as UTF-8.
    let mut path = vec![0u8; 131_072];
    let found = unsafe {
        mdeditor_open_argument(
            pointers.len() as c_int,
            pointers.as_ptr(),
            path.as_mut_ptr().cast(),
            path.len(),
        )
    };
    if found == 0 {
        return None;
    }
    let end = path.iter().position(|byte| *byte == 0)?;
    let path = std::str::from_utf8(&path[..end]).ok()?;
    Some(PathBuf::from(path))
}

pub fn write(path: &Path, text: &str) -> Result<(), String> {
    write_bytes(path, text.as_bytes())
}

/// Writes raw bytes (imported images) through the same C core path as documents.
pub fn write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let path = file_path(path)?;
    check(unsafe { mdeditor_write_bytes(path.as_ptr(), bytes.as_ptr().cast(), bytes.len()) })
}

/// Reads the editor session file. The C core enforces the regular-file, UTF-8 and size rules.
pub fn session_read(path: &Path) -> Result<String, String> {
    let path = file_path(path)?;
    let mut output = Buffer::new();
    let status = unsafe { mdeditor_session_read(path.as_ptr(), &mut output) };
    output.into_string(status)
}

/// Writes the editor session file atomically, next to the settings instead of inside them.
pub fn session_write(path: &Path, text: &str) -> Result<(), String> {
    let path = file_path(path)?;
    check(unsafe { mdeditor_session_write(path.as_ptr(), text.as_ptr().cast(), text.len()) })
}

pub fn render(text: &str) -> Result<String, String> {
    let mut output = Buffer::new();
    let status = unsafe { mdeditor_render(text.as_ptr().cast(), text.len(), 1, &mut output) };
    output.into_string(status)
}

/// Creates an empty file. The C core fails when the path already exists, so a name that appeared
/// since the page checked is refused instead of replaced.
pub fn create_file(path: &Path) -> Result<(), String> {
    let path = file_path(path)?;
    check(unsafe { mdeditor_create_file(path.as_ptr()) })
}

/// Creates a directory. The C core refuses an existing path.
pub fn create_directory(path: &Path) -> Result<(), String> {
    let path = file_path(path)?;
    check(unsafe { mdeditor_create_directory(path.as_ptr()) })
}

/// Removes a file, or a directory and everything inside it, without following symlinks.
pub fn remove(path: &Path) -> Result<(), String> {
    let path = file_path(path)?;
    check(unsafe { mdeditor_remove(path.as_ptr()) })
}

/// Moves `from` to `to`, refusing an existing destination.
pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
    let from = file_path(from)?;
    let to = file_path(to)?;
    check(unsafe { mdeditor_rename(from.as_ptr(), to.as_ptr()) })
}

/// Copies a regular file, refusing an existing destination.
pub fn copy_file(from: &Path, to: &Path) -> Result<(), String> {
    let from = file_path(from)?;
    let to = file_path(to)?;
    check(unsafe { mdeditor_copy_file(from.as_ptr(), to.as_ptr()) })
}

#[cfg(test)]
mod tests {
    #[test]
    fn renders_preview_with_the_c_library() {
        let html = super::render(
            "# 中文\n\n$x$ and <kbd>Enter</kbd>\n\n<details><summary>More</summary></details>",
        )
        .unwrap();
        assert!(html.contains("<h1>中文</h1>"));
        assert!(html.contains("<x-equation>x</x-equation>"));
        assert!(html.contains("<kbd>Enter</kbd>"));
        assert!(html.contains("<details><summary>More</summary></details>"));
        assert_eq!(super::render("").unwrap(), "");
    }

    #[test]
    fn finds_no_argument_in_a_bare_command_line() {
        assert_eq!(super::argument_path(&["mdeditor".into()], None), None);
        assert_eq!(
            super::argument_path(&["mdeditor".into(), "--debug".into()], None),
            None
        );
    }

    #[test]
    fn finds_an_existing_file_argument() {
        let name = "mdeditor-argument-test.md";
        std::fs::write(name, "# title\n").unwrap();
        let found = super::argument_path(&["mdeditor".into(), "--debug".into(), name.into()], None);
        std::fs::remove_file(name).unwrap();
        assert_eq!(found, Some(std::path::PathBuf::from(name)));
    }

    #[test]
    fn resolves_a_second_launch_from_its_working_directory() {
        let directory =
            std::env::temp_dir().join(format!("mdeditor-launch-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("另一篇笔记.md");
        std::fs::write(&path, "# Other working directory\n").unwrap();
        let arguments = ["mdeditor".into(), "--debug".into(), "另一篇笔记.md".into()];
        let found = super::argument_path(&arguments, Some(&directory));
        std::fs::remove_dir_all(&directory).unwrap();
        assert_eq!(found, Some(path));
    }

    #[test]
    fn writes_binary_bytes_without_a_utf8_check() {
        let path = std::env::temp_dir().join(format!("mdeditor-bytes-{}.png", std::process::id()));
        let bytes = [0x89u8, b'P', b'N', b'G', 0x00, 0xFF, 0xFE];
        super::write_bytes(&path, &bytes).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        std::fs::remove_file(path).unwrap();
    }
}
