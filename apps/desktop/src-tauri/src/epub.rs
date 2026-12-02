use roxmltree::Document;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use zip::ZipArchive;

const MAX_EPUB: usize = 100 * 1024 * 1024;
const MAX_ENTRY: usize = 16 * 1024 * 1024;
const MAX_CHAPTERS: usize = 2000;

/// Converts an EPUB into one Markdown document locally. MinerU does not accept EPUB uploads, and a
/// book is mostly XHTML, so the spine is read in order and each chapter is translated as HTML.
pub fn convert(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_EPUB {
        return Err("The EPUB is larger than 100 MB".into());
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|error| error.to_string())?;
    let names: Vec<String> = archive
        .file_names()
        .filter_map(Result::ok)
        .map(|name| name.into_owned())
        .collect();
    let container = read(&mut archive, &names, "META-INF/container.xml")?
        .ok_or("The EPUB has no META-INF/container.xml")?;
    let container = Document::parse(&container).map_err(|error| error.to_string())?;
    let rootfile = container
        .descendants()
        .find(|node| node.has_tag_name("rootfile"))
        .and_then(|node| node.attribute("full-path"))
        .ok_or("The EPUB names no package document")?;
    let opf_path = normalize(rootfile).ok_or("The EPUB package path is invalid")?;
    let opf = read(&mut archive, &names, &opf_path)?.ok_or("The EPUB package is missing")?;
    let opf = Document::parse(&opf).map_err(|error| error.to_string())?;
    let base = opf_path
        .rsplit_once('/')
        .map(|(base, _)| base)
        .unwrap_or("");

    let mut manifest: HashMap<String, (String, String)> = HashMap::new();
    for item in opf.descendants().filter(|node| node.has_tag_name("item")) {
        let (Some(id), Some(href)) = (item.attribute("id"), item.attribute("href")) else {
            continue;
        };
        manifest.insert(
            id.to_owned(),
            (
                href.to_owned(),
                item.attribute("media-type").unwrap_or_default().to_owned(),
            ),
        );
    }
    let mut chapters: Vec<String> = Vec::new();
    for item in opf
        .descendants()
        .filter(|node| node.has_tag_name("itemref"))
    {
        let Some((href, _media)) = item
            .attribute("idref")
            .and_then(|id| manifest.get(id))
            .filter(|(_, media)| is_html(media))
        else {
            continue;
        };
        let Some(path) = join(base, href) else {
            continue;
        };
        if let Ok(Some(html)) = read(&mut archive, &names, &path) {
            chapters.push(html_to_markdown(&html));
        }
    }
    if chapters.is_empty() {
        // A malformed spine should not lose the text: fall back to the HTML files in the archive.
        for name in &names {
            if !is_html_path(name) || !(name.ends_with(".xhtml") || name.ends_with(".html")) {
                continue;
            }
            if let Ok(Some(html)) = read(&mut archive, &names, name) {
                chapters.push(html_to_markdown(&html));
            }
            if chapters.len() >= MAX_CHAPTERS {
                break;
            }
        }
    }
    let markdown = chapters
        .into_iter()
        .map(|chapter| chapter.trim().to_owned())
        .filter(|chapter| !chapter.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    if markdown.trim().is_empty() {
        return Err("The EPUB contains no readable text".into());
    }
    Ok(markdown)
}

fn is_html(media: &str) -> bool {
    media.eq_ignore_ascii_case("application/xhtml+xml") || media.eq_ignore_ascii_case("text/html")
}

fn is_html_path(name: &str) -> bool {
    name.ends_with(".xhtml") || name.ends_with(".html") || name.ends_with(".htm")
}

fn html_to_markdown(html: &str) -> String {
    // html2md would otherwise turn the document title in <head> into a heading before the text.
    let body = body(html).unwrap_or(html);
    let markdown = html2md::parse_html(body);
    let lines: Vec<&str> = markdown.lines().map(str::trim_end).collect();
    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut index = 0;
    while index < lines.len() {
        let line = lines[index];
        if index + 1 < lines.len() && !line.trim().is_empty() {
            let underline = lines[index + 1].trim();
            let level = if underline.len() >= 1 && underline.chars().all(|c| c == '=') {
                1
            } else if underline.len() >= 2 && underline.chars().all(|c| c == '-') {
                2
            } else {
                0
            };
            if level > 0 && !line.trim_start().starts_with(['#', '-', '*', '>', '|']) {
                out.push(format!("{} {}", "#".repeat(level), line.trim()));
                index += 2;
                continue;
            }
        }
        out.push(line.to_owned());
        index += 1;
    }
    out.join("\n")
}

fn body(html: &str) -> Option<&str> {
    let lower = html.to_ascii_lowercase();
    let start = lower.find("<body")?;
    let start = start + lower[start..].find('>')? + 1;
    let end = lower[start..].find("</body>")? + start;
    Some(&html[start..end])
}

/// Looks up an archive entry without trusting its name: the path is normalised first, and absolute
/// or escaping names are refused.
fn read(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    names: &[String],
    path: &str,
) -> Result<Option<String>, String> {
    let Some(name) = names.iter().find(|name| name.eq_ignore_ascii_case(path)) else {
        return Ok(None);
    };
    let mut file = archive.by_name(name).map_err(|error| error.to_string())?;
    if file.size() as usize > MAX_ENTRY {
        return Err("An EPUB chapter is too large".into());
    }
    let mut bytes = Vec::new();
    file.by_ref()
        .take(MAX_ENTRY as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_ENTRY {
        return Err("An EPUB chapter is too large".into());
    }
    // EPUB 2 books often declare XML without a charset; a lossy UTF-8 read keeps the text instead of
    // rejecting the whole book over one stray byte.
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

fn join(base: &str, href: &str) -> Option<String> {
    let href = decode_percent(href.split('#').next().unwrap_or_default());
    if href.is_empty() {
        return None;
    }
    let path = if href.starts_with('/') {
        href.trim_start_matches('/').to_owned()
    } else if base.is_empty() {
        href
    } else {
        format!("{base}/{href}")
    };
    normalize(&path)
}

/// Resolves `.` and `..` inside the archive and refuses anything that would leave it.
fn normalize(path: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ if part.contains(['\\', ':']) => return None,
            _ => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn epub(files: &[(&str, &str)]) -> Vec<u8> {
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
    fn follows_the_spine_and_converts_xhtml() {
        let bytes = epub(&[
            ("META-INF/container.xml", r#"<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>"#),
            ("OEBPS/content.opf", r#"<package><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch%202.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c2"/><itemref idref="c1"/></spine></package>"#),
            ("OEBPS/ch1.xhtml", "<html><head><title>Ignored</title></head><body><h1>One</h1><p>First</p></body></html>"),
            ("OEBPS/ch 2.xhtml", "<html><body><h1>Two</h1><p>Second</p></body></html>"),
        ]);
        let markdown = convert(&bytes).unwrap();
        assert!(markdown.starts_with("# Two"), "{markdown}");
        assert!(markdown.contains("# One"));
        assert!(markdown.contains("Second"));
        assert!(!markdown.contains("Ignored"));
    }

    #[test]
    fn refuses_paths_that_escape_the_archive() {
        assert_eq!(normalize("../x"), None);
        assert_eq!(normalize("a/../b"), Some("b".into()));
        assert_eq!(normalize("a/b"), Some("a/b".into()));
    }
}
