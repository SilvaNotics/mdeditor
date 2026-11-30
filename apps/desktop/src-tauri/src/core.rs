use std::{
    ffi::{c_char, c_int, c_void, CStr, CString},
    path::Path,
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
    fn mdeditor_write_file(path: *const c_char, text: *const c_char, len: usize) -> c_int;
    fn mdeditor_render(text: *const c_char, len: usize, preview: c_int, out: *mut Buffer) -> c_int;
    fn mdeditor_error(status: c_int) -> *const c_char;
    fn mdeditor_free(buffer: *mut c_void);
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

pub fn write(path: &Path, text: &str) -> Result<(), String> {
    let path = file_path(path)?;
    check(unsafe { mdeditor_write_file(path.as_ptr(), text.as_ptr().cast(), text.len()) })
}

pub fn render(text: &str) -> Result<String, String> {
    let mut output = Buffer::new();
    let status = unsafe { mdeditor_render(text.as_ptr().cast(), text.len(), 1, &mut output) };
    output.into_string(status)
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
}
