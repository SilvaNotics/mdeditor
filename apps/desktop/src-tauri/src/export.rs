use cap_std::ambient_authority;
use cap_std::fs::Dir;
use rdocx::{Document, HtmlImageResource, RenderOptions};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

const MAX_IMAGES: usize = 200;
const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Pdf,
    Epub,
    Word,
}

impl Kind {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "pdf" => Ok(Self::Pdf),
            "epub" => Ok(Self::Epub),
            "word" => Ok(Self::Word),
            _ => Err("Unsupported export format".into()),
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Epub => "epub",
            Self::Word => "docx",
        }
    }

    fn filter(self) -> &'static str {
        match self {
            Self::Pdf => "PDF",
            Self::Epub => "EPUB",
            Self::Word => "Word document",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub remote_images: usize,
    pub missing_images: usize,
}

/// Exports one document. The save dialog lives here, like Save As, so a cancelled export writes
/// nothing and returns `None`.
pub fn export(
    app: &AppHandle,
    kind: Kind,
    markdown: &str,
    source: Option<&str>,
    suggested: Option<&str>,
) -> Result<Option<ExportResult>, String> {
    let extension = kind.extension();
    let stem = suggested
        .map(safe_stem)
        .filter(|stem| !stem.is_empty())
        .unwrap_or_else(|| "Untitled".into());
    let source_path = source.map(PathBuf::from).filter(|path| path.is_file());
    let mut picker = app
        .dialog()
        .file()
        .add_filter(kind.filter(), &[extension])
        .set_file_name(format!("{stem}.{extension}"));
    if let Some(parent) = source_path.as_deref().and_then(Path::parent) {
        picker = picker.set_directory(parent);
    }
    let Some(mut path) = picker
        .blocking_save_file()
        .and_then(|path| path.into_path().ok())
    else {
        return Ok(None);
    };
    if !path
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case(extension))
    {
        path.set_extension(extension);
    }

    let directory = source_path.as_deref().and_then(Path::parent);
    let (images, remote_images, missing_images) = collect_images(markdown, directory);
    let resources: Vec<HtmlImageResource<'_>> = images
        .iter()
        .map(|image| HtmlImageResource {
            source: image.source.as_str(),
            bytes: image.bytes.as_slice(),
            filename: image.filename.as_str(),
        })
        .collect();
    let read = Document::from_markdown_with_options(markdown, None, &resources)
        .map_err(|error| format!("The document could not be converted: {error}"))?;
    let mut document = read.document;
    match kind {
        Kind::Word => document
            .save(&path)
            .map_err(|error| format!("The Word document could not be written: {error}"))?,
        Kind::Pdf => document
            .save_pdf_with_options(
                &path,
                RenderOptions {
                    use_system_fonts: true,
                    ..RenderOptions::default()
                },
            )
            .map_err(|error| format!("The PDF could not be written: {error}"))?,
        Kind::Epub => {
            document
                .save_epub(&path)
                .map_err(|error| format!("The EPUB could not be written: {error}"))?;
            // A reflowable book has no page margins of its own; add them before reporting success.
            crate::epub::add_margins(&path)
                .map_err(|error| format!("The EPUB stylesheet could not be updated: {error}"))?;
        }
    }
    Ok(Some(ExportResult {
        path: path.to_string_lossy().into_owned(),
        remote_images,
        missing_images,
    }))
}

struct Image {
    source: String,
    filename: String,
    bytes: Vec<u8>,
}

/// Reads every image the Markdown refers to. Remote addresses are counted and skipped: MinerU and
/// rdocx both work without network access, and a silent failure would look like a broken export.
fn collect_images(markdown: &str, directory: Option<&Path>) -> (Vec<Image>, usize, usize) {
    let mut images = Vec::new();
    let mut seen = HashSet::new();
    let mut remote = 0usize;
    let mut missing = 0usize;
    let mut total = 0usize;
    let dir = directory.and_then(|path| Dir::open_ambient_dir(path, ambient_authority()).ok());
    for source in image_sources(markdown) {
        if !seen.insert(source.clone()) {
            continue;
        }
        if source.starts_with("http://")
            || source.starts_with("https://")
            || source.starts_with("data:")
        {
            remote += 1;
            continue;
        }
        let Some(dir) = dir.as_ref() else {
            missing += 1;
            continue;
        };
        if images.len() >= MAX_IMAGES {
            missing += 1;
            continue;
        }
        match crate::images::read(dir, &decode_percent(&source)) {
            Ok(bytes) if total + bytes.len() <= MAX_IMAGE_BYTES => {
                total += bytes.len();
                images.push(Image {
                    filename: image_name(&source),
                    source,
                    bytes,
                });
            }
            _ => missing += 1,
        }
    }
    (images, remote, missing)
}

/// The destinations of Markdown images, in document order. A simple scanner is enough here: this
/// is not a Markdown parser, and the renderer has already validated what the document means.
fn image_sources(markdown: &str) -> Vec<String> {
    let bytes = markdown.as_bytes();
    let mut found = Vec::new();
    let mut index = 0usize;
    while index + 1 < bytes.len() {
        if bytes[index] != b'!' || bytes[index + 1] != b'[' {
            index += 1;
            continue;
        }
        let Some(label_end) = markdown[index + 2..].find("](").map(|at| index + 2 + at) else {
            break;
        };
        if label_end + 2 >= bytes.len() {
            break;
        }
        let mut start = label_end + 2;
        while start < bytes.len() && bytes[start].is_ascii_whitespace() {
            start += 1;
        }
        if start >= bytes.len() {
            break;
        }
        let source = if bytes[start] == b'<' {
            let Some(end) = markdown[start + 1..].find('>').map(|at| start + 1 + at) else {
                break;
            };
            markdown[start + 1..end].to_string()
        } else {
            let mut end = start;
            let mut depth = 0usize;
            while end < bytes.len() {
                match bytes[end] {
                    b'(' => depth += 1,
                    b')' if depth == 0 => break,
                    b')' => depth -= 1,
                    b'\\' => {
                        end += 1;
                    }
                    _ => {}
                }
                end += 1;
            }
            let raw = markdown[start..end].trim();
            // A destination may be followed by a title: `![alt](path "title")`.
            raw.split_whitespace()
                .next()
                .unwrap_or_default()
                .to_string()
        };
        if !source.is_empty() {
            found.push(source);
        }
        index = label_end + 2;
    }
    found
}

fn decode_percent(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0usize;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = |byte: u8| match byte {
                b'0'..=b'9' => Some(byte - b'0'),
                b'a'..=b'f' => Some(byte - b'a' + 10),
                b'A'..=b'F' => Some(byte - b'A' + 10),
                _ => None,
            };
            if let (Some(high), Some(low)) = (hex(bytes[index + 1]), hex(bytes[index + 2])) {
                out.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn image_name(source: &str) -> String {
    let name = source
        .rsplit(['/', '\\'])
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or("image");
    name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-")
}

/// A file-name suggestion must not smuggle path separators into the save dialog.
fn safe_stem(name: &str) -> String {
    let stem = Path::new(name)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or(name);
    stem.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-")
        .trim()
        .trim_matches('.')
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_markdown_image_destinations() {
        assert_eq!(
            image_sources("![a](img/one.png) and ![b](<two words.png> \"title\")"),
            ["img/one.png", "two words.png"]
        );
        assert_eq!(image_sources("`![a](img/no.png)`"), ["img/no.png"]);
        assert!(image_sources("plain text").is_empty());
    }

    #[test]
    fn decodes_percent_escapes_and_keeps_other_text() {
        assert_eq!(decode_percent("a%20b%2Fc.png"), "a b/c.png");
        assert_eq!(decode_percent("100%.png"), "100%.png");
    }

    #[test]
    fn strips_extensions_and_separators_from_the_suggested_name() {
        assert_eq!(safe_stem("note.md"), "note");
        assert_eq!(safe_stem("a/b:c.md"), "b-c");
    }

    #[test]
    fn an_exported_epub_receives_page_margins() {
        use std::io::Read;
        let dir = std::env::temp_dir().join(format!(
            "mdeditor-epub-margins-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("margins.epub");
        let read = Document::from_markdown("# 标题\n\n正文。\n").unwrap();
        read.document.save_epub(&path).unwrap();
        crate::epub::add_margins(&path).unwrap();

        let bytes = std::fs::read(&path).unwrap();
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut found = false;
        let mut chapter_with_margin = false;
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).unwrap();
            let name = entry.name().unwrap().into_owned();
            if name.ends_with("styles.css") {
                let mut styles = String::new();
                entry.read_to_string(&mut styles).unwrap();
                assert!(styles.contains("@page { margin: 18mm; }"), "{styles}");
                assert!(styles.contains("body { margin: 2.2em 1.7em"), "{styles}");
                found = true;
            } else if name.ends_with(".xhtml") {
                let mut chapter = String::new();
                entry.read_to_string(&mut chapter).unwrap();
                if chapter.contains("style=\"margin: 2.2em 1.7em;") {
                    chapter_with_margin = true;
                }
            }
        }
        assert!(found, "the exported EPUB has no stylesheet");
        assert!(
            chapter_with_margin,
            "no chapter carries the inline page margin"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn writes_word_epub_and_pdf_from_markdown() {
        let dir = std::env::temp_dir().join(format!(
            "mdeditor-export-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let markdown = "# 标题\n\n正文 **粗体** 与 `代码`。\n\n- 一\n- 二\n\n| 列 | 值 |\n|---|---|\n| A | 1 |\n";
        let read = Document::from_markdown(markdown).unwrap();
        let mut document = read.document;

        let docx = dir.join("note.docx");
        document.save(&docx).unwrap();
        let epub = dir.join("note.epub");
        document.save_epub(&epub).unwrap();
        let pdf = dir.join("note.pdf");
        document
            .save_pdf_with_options(
                &pdf,
                RenderOptions {
                    use_system_fonts: true,
                    ..RenderOptions::default()
                },
            )
            .unwrap();

        for path in [docx, epub, pdf] {
            let size = std::fs::metadata(&path).unwrap().len();
            assert!(size > 100, "{path:?} is empty");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn word_keeps_a_picture() {
        // A 1×1 transparent PNG, so the Word package really has to embed an image part.
        const PNG: &[u8] = &[
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, b'I', b'H', b'D', b'R',
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0a, b'I',
            b'D', b'A', b'T', 0x78, 0x9c, 0x63, 0, 0, 0, 2, 0, 1, 0x48, 0x05, 0x41, 0, 0, 0, 0, 0,
            b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
        ];
        let dir = std::env::temp_dir().join(format!(
            "mdeditor-word-image-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("pic.png"), PNG).unwrap();
        let markdown = "# 图片\n\n![图](pic.png)\n";
        let resources = vec![HtmlImageResource {
            source: "pic.png",
            bytes: PNG,
            filename: "pic.png",
        }];
        let read = Document::from_markdown_with_options(markdown, None, &resources).unwrap();
        let mut document = read.document;
        let docx = dir.join("note.docx");
        document.save(&docx).unwrap();

        let file = std::fs::File::open(&docx).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let media = (0..archive.len()).any(|index| {
            archive
                .by_index(index)
                .map(|entry| {
                    entry
                        .name()
                        .map(|name| name.into_owned())
                        .unwrap_or_default()
                        .starts_with("word/media/")
                })
                .unwrap_or(false)
        });
        assert!(media, "the Word package contains no embedded picture");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
