use roxmltree::Document;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use zip::ZipArchive;

const MAX_EPUB: usize = 100 * 1024 * 1024;
const MAX_ENTRY: usize = 16 * 1024 * 1024;
const MAX_IMAGE: usize = 16 * 1024 * 1024;
const MAX_IMAGES: usize = 500;
const MAX_CHAPTERS: usize = 2000;
const MAX_TEXT: usize = 64 * 1024 * 1024;

/// A book flattened into Markdown plus the pictures it referenced. Names are relative to a
/// synthetic `images/` folder so the importer can treat EPUB and MinerU results the same way.
pub struct Book {
    pub markdown: String,
    pub images: Vec<(String, Vec<u8>)>,
}

/// Prefers Pandoc when it is installed: its EPUB reader keeps reading order, footnotes, nested
/// tables and media better than the small built-in converter. Without Pandoc (or when it fails) the
/// local parser still produces a usable note, so an import never depends on an external program.
pub fn convert_preferred(path: &Path, bytes: &[u8]) -> Result<Book, String> {
    if let Some(book) = pandoc(path) {
        return Ok(book);
    }
    convert(bytes)
}

/// GUI applications on macOS do not inherit the shell PATH, so Homebrew's usual locations are probed
/// before giving up and relying on the built-in reader.
fn pandoc_binary() -> String {
    if let Some(configured) = std::env::var_os("MDEDITOR_PANDOC") {
        return Path::new(&configured).to_string_lossy().into_owned();
    }
    for candidate in [
        "/opt/homebrew/bin/pandoc",
        "/usr/local/bin/pandoc",
        "/usr/bin/pandoc",
    ] {
        if Path::new(candidate).is_file() {
            return candidate.to_owned();
        }
    }
    "pandoc".to_owned()
}

fn pandoc(path: &Path) -> Option<Book> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or_default();
    let directory =
        std::env::temp_dir().join(format!("mdeditor-epub-{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&directory).ok()?;
    let media = directory.join("media");
    let output = directory.join("note.md");
    let mut child = Command::new(pandoc_binary())
        .arg("-f")
        .arg("epub")
        .arg("-t")
        .arg("gfm")
        .arg("--wrap=none")
        .arg(format!("--extract-media={}", media.display()))
        .arg("-o")
        .arg(&output)
        .arg(path)
        .current_dir(&directory)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    // A damaged book must not leave the import thread (and the disabled window) waiting forever.
    let deadline = Instant::now() + Duration::from_secs(60);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(50));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    let book = match status {
        Some(status) if status.success() => std::fs::read_to_string(&output)
            .ok()
            .filter(|markdown| !markdown.trim().is_empty())
            .map(|markdown| {
                let mut images: Vec<(String, Vec<u8>)> = Vec::new();
                let mut seen: HashMap<String, Vec<u8>> = HashMap::new();
                let mut names: HashMap<String, String> = HashMap::new();
                collect_media(&media, &media, &mut images, &mut seen, &mut names);
                let markdown = retarget(&markdown, &names);
                Book { markdown, images }
            }),
        _ => None,
    };
    let _ = std::fs::remove_dir_all(&directory);
    book
}

/// Walks Pandoc's media folder and stores every picture under an `images/` name. The lookup map goes
/// from both the archive path (`media/<dir>/<file>`) and the bare file name to that stored reference:
/// two books can hold two different `cover.png`, and the path keeps them apart.
fn collect_media(
    directory: &Path,
    root: &Path,
    images: &mut Vec<(String, Vec<u8>)>,
    seen: &mut HashMap<String, Vec<u8>>,
    names: &mut HashMap<String, String>,
) {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_media(&path, root, images, seen, names);
            continue;
        }
        if images.len() >= MAX_IMAGES {
            return;
        }
        let Some(base) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let Some(name) = image_name(base) else {
            continue;
        };
        let Some(bytes) = std::fs::read(&path)
            .ok()
            .filter(|bytes| bytes.len() <= MAX_IMAGE)
        else {
            continue;
        };
        let target = unique_name(&format!("images/{name}"), &bytes, seen);
        if let Ok(relative) = path.strip_prefix(root) {
            let key = relative
                .components()
                .map(|part| part.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/")
                .to_ascii_lowercase();
            names.insert(format!("media/{key}"), target.clone());
        }
        names
            .entry(base.to_ascii_lowercase())
            .or_insert(target.clone());
        if !seen.contains_key(&target) {
            seen.insert(target.clone(), bytes.clone());
            images.push((target, bytes));
        }
    }
}

/// Replaces every Markdown image destination whose file name came out of Pandoc with the flattened
/// `images/<file>` name. Absolute and relative Pandoc destinations both end in that file name.
fn retarget(markdown: &str, names: &HashMap<String, String>) -> String {
    crate::markdown::rewrite_outside_code(markdown, |segment| retarget_segment(segment, names))
}

fn retarget_segment(markdown: &str, names: &HashMap<String, String>) -> String {
    let mut out = String::with_capacity(markdown.len());
    let mut rest = markdown;
    loop {
        let Some((start, open)) = destination_start(rest) else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..start]);
        let after = &rest[start + open..];
        let Some(end) = after.find(')') else {
            out.push_str(&rest[start..]);
            break;
        };
        let mut destination = after[..end].trim();
        if destination.starts_with('<') && destination.ends_with('>') {
            destination = &destination[1..destination.len() - 1];
        }
        let file = destination
            .split(['?', '#'])
            .next()
            .unwrap_or_default()
            .rsplit('/')
            .next()
            .unwrap_or_default();
        let key = decode_percent(file).to_ascii_lowercase();
        let path_key = media_key(destination);
        match path_key
            .as_deref()
            .and_then(|key| names.get(key))
            .or_else(|| names.get(&key))
        {
            Some(target) => {
                out.push_str(&rest[start..start + open]);
                out.push_str(target);
                out.push(')');
            }
            None => out.push_str(&rest[start..start + open + end + 1]),
        }
        rest = &after[end + 1..];
    }
    out
}

/// Finds `](` in a Markdown image/link destination. Only images are retargeted, so the callers pass
/// Markdown that Pandoc wrote for pictures; a plain link to a media file would be rare.
fn destination_start(text: &str) -> Option<(usize, usize)> {
    let index = text.find("](")?;
    Some((index, 2))
}

/// Normalizes a Pandoc media destination to the `media/<relative path>` key used by `collect_media`.
/// Pandoc may write `media/abc/pic.png`, `./media/abc/pic.png`, or an absolute temporary path.
fn media_key(destination: &str) -> Option<String> {
    let path = destination.replace('\\', "/");
    let marker = path.rfind("/media/").map(|index| index + 1);
    let slice = match marker {
        Some(index) => &path[index..],
        None => path.strip_prefix("./").unwrap_or(&path),
    };
    if slice.starts_with("media/") {
        Some(decode_percent(slice).to_ascii_lowercase())
    } else {
        None
    }
}

/// Converts an EPUB into one Markdown document locally. MinerU does not accept EPUB uploads, and a
/// book is mostly XHTML, so the spine is read in order and each chapter is translated as HTML.
/// Pictures are pulled out of the archive and their `src` rewritten to `images/<file>`.
pub fn convert(bytes: &[u8]) -> Result<Book, String> {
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
    let mut text_bytes = 0usize;
    let mut images: Vec<(String, Vec<u8>)> = Vec::new();
    let mut referenced: std::collections::HashMap<String, Vec<u8>> =
        std::collections::HashMap::new();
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
            let html = rewrite_images(
                &html,
                &path,
                &mut archive,
                &names,
                &mut images,
                &mut referenced,
            );
            let chapter = html_to_markdown(&html);
            text_bytes += chapter.len();
            if text_bytes > MAX_TEXT {
                return Err("The EPUB contains too much text to import".into());
            }
            chapters.push(chapter);
        }
    }
    if chapters.is_empty() {
        // A malformed spine should not lose the text: fall back to the HTML files in the archive.
        for name in &names {
            if !is_html_path(name) || !(name.ends_with(".xhtml") || name.ends_with(".html")) {
                continue;
            }
            if let Ok(Some(html)) = read(&mut archive, &names, name) {
                let html = rewrite_images(
                    &html,
                    name,
                    &mut archive,
                    &names,
                    &mut images,
                    &mut referenced,
                );
                let chapter = html_to_markdown(&html);
                text_bytes += chapter.len();
                if text_bytes > MAX_TEXT {
                    return Err("The EPUB contains too much text to import".into());
                }
                chapters.push(chapter);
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
    Ok(Book { markdown, images })
}

/// Finds every `<img src>` in a chapter, resolves the file inside the archive, flattens it to
/// `images/<basename>` and returns the rewritten HTML. Missing pictures are left untouched so a
/// reader can still see the original reference.
fn rewrite_images(
    html: &str,
    chapter: &str,
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    names: &[String],
    images: &mut Vec<(String, Vec<u8>)>,
    referenced: &mut std::collections::HashMap<String, Vec<u8>>,
) -> String {
    let directory = chapter.rsplit_once('/').map(|(base, _)| base).unwrap_or("");
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0usize;
    while let Some(offset) = lower[cursor..].find("<img") {
        let start = cursor + offset;
        let Some(end) = tag_end(html, start) else {
            break;
        };
        let tag = &html[start..end];
        out.push_str(&html[cursor..start]);
        out.push_str(&replace_source(
            tag, directory, archive, names, images, referenced,
        ));
        cursor = end;
    }
    out.push_str(&html[cursor..]);
    out
}

fn tag_end(html: &str, start: usize) -> Option<usize> {
    let bytes = html.as_bytes();
    let mut quote = 0u8;
    for (offset, byte) in bytes.iter().enumerate().skip(start) {
        match *byte {
            b'"' | b'\'' if quote == 0 => quote = *byte,
            b'"' | b'\'' if quote == *byte => quote = 0,
            b'>' if quote == 0 => return Some(offset + 1),
            _ => {}
        }
    }
    None
}

fn replace_source(
    tag: &str,
    directory: &str,
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    names: &[String],
    images: &mut Vec<(String, Vec<u8>)>,
    referenced: &mut std::collections::HashMap<String, Vec<u8>>,
) -> String {
    let lower = tag.to_ascii_lowercase();
    let Some(mut index) = lower.find("src") else {
        return tag.to_owned();
    };
    index += 3;
    while lower[index..]
        .chars()
        .next()
        .is_some_and(char::is_whitespace)
    {
        index += 1;
    }
    if !lower[index..].starts_with('=') {
        return tag.to_owned();
    }
    index += 1;
    while lower[index..]
        .chars()
        .next()
        .is_some_and(char::is_whitespace)
    {
        index += 1;
    }
    let Some(quote) = tag[index..]
        .chars()
        .next()
        .filter(|c| *c == '"' || *c == '\'')
    else {
        return tag.to_owned();
    };
    let value_start = index + quote.len_utf8();
    let Some(close) = tag[value_start..].find(quote) else {
        return tag.to_owned();
    };
    let value = &tag[value_start..value_start + close];
    let Some(path) = join(directory, value) else {
        return tag.to_owned();
    };
    let Some(bytes) = read_bytes(archive, names, &path) else {
        return tag.to_owned();
    };
    if images.len() >= MAX_IMAGES {
        return tag.to_owned();
    }
    let Some(name) = image_name(value) else {
        return tag.to_owned();
    };
    let target = unique_name(&format!("images/{name}"), &bytes, referenced);
    if !referenced.contains_key(&target) {
        referenced.insert(target.clone(), bytes.clone());
        images.push((target.clone(), bytes));
    }
    format!(
        "{}{}{}",
        &tag[..value_start],
        target,
        &tag[value_start + close..]
    )
}

fn image_name(value: &str) -> Option<String> {
    let value = value.split(['?', '#']).next().unwrap_or_default();
    let decoded = decode_percent(value);
    let base = decoded.rsplit('/').next().unwrap_or(&decoded);
    let mut name: String = base
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if name.is_empty() || name.starts_with('.') {
        return None;
    }
    if !name.contains('.') {
        name.push_str(".png");
    }
    Some(name)
}

fn unique_name(
    target: &str,
    bytes: &[u8],
    existing: &std::collections::HashMap<String, Vec<u8>>,
) -> String {
    match existing.get(target) {
        None => target.to_owned(),
        Some(known) if known == bytes => target.to_owned(),
        Some(_) => {
            let (stem, extension) = target.rsplit_once('.').unwrap_or((target, ""));
            let mut counter = 2;
            loop {
                let candidate = if extension.is_empty() {
                    format!("{stem}-{counter}")
                } else {
                    format!("{stem}-{counter}.{extension}")
                };
                if !existing.contains_key(&candidate) {
                    return candidate;
                }
                counter += 1;
            }
        }
    }
}

fn read_bytes(
    archive: &mut ZipArchive<Cursor<&[u8]>>,
    names: &[String],
    path: &str,
) -> Option<Vec<u8>> {
    let name = names.iter().find(|name| name.eq_ignore_ascii_case(path))?;
    if !is_image_path(name) {
        return None;
    }
    let file = archive.by_name(name).ok()?;
    if file.size() as usize > MAX_IMAGE {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_IMAGE as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() <= MAX_IMAGE).then_some(bytes)
}

fn is_image_path(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]
        .iter()
        .any(|extension| lower.ends_with(extension))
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

/// Reflowable EPUB readers ignore page boxes, so the generated workbook needs explicit body
/// whitespace. rdocx writes every chapter with `<link href="styles.css">`; appending to that sheet is
/// enough and keeps the package valid.
const EPUB_MARGINS: &str = "\n/* Added by MDEditor: readable page whitespace. */\n@page { margin: 18mm; }\nbody { margin: 2.2em 1.7em !important; line-height: 1.65; }\nimg, svg, table { max-width: 100%; height: auto; }\n";
const EPUB_BODY_STYLE: &str = " style=\"margin: 2.2em 1.7em; line-height: 1.65;\"";

/// Adds page whitespace to a freshly exported EPUB. The updated archive is written beside the book
/// first and then renamed over it: `rename` replaces the destination in one step on every platform,
/// so a failed write or rename leaves the exported book untouched instead of deleting it first.
pub fn add_margins(path: &Path) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|error| error.to_string())?;
    let Some(updated) = widen_styles(&bytes)? else {
        return Ok(());
    };
    let temporary = path.with_extension("epub.tmp");
    std::fs::write(&temporary, updated).map_err(|error| error.to_string())?;
    let replaced = std::fs::rename(&temporary, path).map_err(|error| error.to_string());
    if replaced.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    replaced
}

fn widen_styles(bytes: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|error| error.to_string())?;
    let mut entries = Vec::with_capacity(archive.len());
    let mut changed = false;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
        let name = entry
            .name()
            .map_err(|error| error.to_string())?
            .into_owned();
        let mut body = Vec::new();
        entry
            .read_to_end(&mut body)
            .map_err(|error| error.to_string())?;
        if name.ends_with("styles.css") {
            let mut text = String::from_utf8_lossy(&body).into_owned();
            text.push_str(EPUB_MARGINS);
            body = text.into_bytes();
            changed = true;
        } else if name.ends_with(".xhtml") || name.ends_with(".html") {
            // Some readers drop linked stylesheets; the inline body margin survives that and keeps
            // the chapter from touching the screen edge.
            let mut text = String::from_utf8_lossy(&body).into_owned();
            if let Some(start) = text.find("<body") {
                if let Some(end) = text[start..].find('>').map(|offset| start + offset) {
                    if !text[start..end].contains("style=") {
                        text.insert_str(start + 5, EPUB_BODY_STYLE);
                        body = text.into_bytes();
                        changed = true;
                    }
                }
            }
        }
        entries.push((name, body));
    }
    if !changed {
        return Ok(None);
    }
    let mut buffer = Cursor::new(Vec::new());
    {
        let mut writer = zip::ZipWriter::new(&mut buffer);
        let options: zip::write::FileOptions<'_, '_, ()> = zip::write::FileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .unix_permissions(0o644);
        for (name, body) in entries {
            // The EPUB specification requires an uncompressed, first `mimetype` entry.
            let options = if name == "mimetype" {
                options.compression_method(zip::CompressionMethod::Stored)
            } else {
                options
            };
            writer
                .start_file(name, options)
                .map_err(|error| error.to_string())?;
            writer.write_all(&body).map_err(|error| error.to_string())?;
        }
        writer.finish().map_err(|error| error.to_string())?;
    }
    Ok(Some(buffer.into_inner()))
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let markdown = convert(&bytes).unwrap().markdown;
        assert!(markdown.starts_with("# Two"), "{markdown}");
        assert!(markdown.contains("# One"));
        assert!(markdown.contains("Second"));
        assert!(!markdown.contains("Ignored"));
    }

    #[test]
    fn retargets_pandoc_media_paths() {
        let mut names = HashMap::new();
        names.insert("pic.png".to_owned(), "images/pic.png".to_owned());
        let markdown = retarget(
            "![a](media/pic.png)\n![b](<C:/tmp/media/pic.png>)\n[page](chapter.md)",
            &names,
        );
        assert_eq!(markdown.matches("images/pic.png").count(), 2, "{markdown}");
        assert!(markdown.contains("[page](chapter.md)"), "{markdown}");
    }

    #[test]
    fn duplicate_picture_names_follow_their_own_folder() {
        let mut names = HashMap::new();
        names.insert("media/one/pic.png".to_owned(), "images/pic.png".to_owned());
        names.insert(
            "media/two/pic.png".to_owned(),
            "images/pic-2.png".to_owned(),
        );
        names.insert("pic.png".to_owned(), "images/pic.png".to_owned());
        let markdown = retarget(
            "![one](media/one/pic.png)\n![two](<C:/tmp/media/two/pic.png>)",
            &names,
        );
        assert!(markdown.contains("![one](images/pic.png)"), "{markdown}");
        assert!(markdown.contains("![two](images/pic-2.png)"), "{markdown}");
    }

    #[test]
    fn retarget_keeps_code_examples() {
        let mut names = HashMap::new();
        names.insert("pic.png".to_owned(), "images/pic.png".to_owned());
        let markdown =
            "```md\n![a](media/pic.png)\n```\n\n`![b](media/pic.png)`\n\n![c](media/pic.png)\n";
        assert_eq!(
            retarget(markdown, &names),
            "```md\n![a](media/pic.png)\n```\n\n`![b](media/pic.png)`\n\n![c](images/pic.png)\n"
        );
    }

    #[test]
    fn pulls_pictures_out_of_chapters() {
        let bytes = epub(&[
            (
                "META-INF/container.xml",
                r#"<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>"#,
            ),
            (
                "OEBPS/content.opf",
                r#"<package><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="i1" href="images/pic.png" media-type="image/png"/></manifest><spine><itemref idref="c1"/></spine></package>"#,
            ),
            (
                "OEBPS/ch1.xhtml",
                r#"<html><body><p>See the picture</p><img src="images/pic.png" alt="pic"/></body></html>"#,
            ),
            ("OEBPS/images/pic.png", "not-really-a-png"),
        ]);
        let book = convert(&bytes).unwrap();
        assert!(
            book.markdown.contains("images/pic.png"),
            "{}",
            book.markdown
        );
        assert_eq!(book.images.len(), 1);
        assert_eq!(book.images[0].0, "images/pic.png");
        assert_eq!(book.images[0].1, b"not-really-a-png");
    }

    #[test]
    fn refuses_paths_that_escape_the_archive() {
        assert_eq!(normalize("../x"), None);
        assert_eq!(normalize("a/../b"), Some("b".into()));
        assert_eq!(normalize("a/b"), Some("a/b".into()));
    }

    #[test]
    fn replaces_an_existing_book_without_leaving_the_temporary_behind() {
        let path = std::env::temp_dir().join(format!(
            "mdeditor-epub-replace-{}-{}.epub",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or_default()
        ));
        std::fs::write(
            &path,
            epub(&[
                ("mimetype", "application/epub+zip"),
                ("EPUB/styles.css", "p { color: #000; }"),
                ("EPUB/ch1.xhtml", "<html><body>One</body></html>"),
            ]),
        )
        .unwrap();
        // The export is rewritten once and then again: the second run is the one that replaces an
        // existing book, which used to delete it before the rename on Windows.
        add_margins(&path).unwrap();
        add_margins(&path).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        let mut archive = ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut styles = String::new();
        archive
            .by_name("EPUB/styles.css")
            .unwrap()
            .read_to_string(&mut styles)
            .unwrap();
        assert!(styles.contains("@page { margin: 18mm; }"), "{styles}");
        assert!(!path.with_extension("epub.tmp").exists());
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn widens_the_exported_stylesheet_without_touching_other_entries() {
        let bytes = epub(&[
            ("mimetype", "application/epub+zip"),
            ("EPUB/styles.css", "p { color: #000; }"),
            ("EPUB/ch1.xhtml", "<html><body>One</body></html>"),
        ]);
        let widened = widen_styles(&bytes).unwrap().unwrap();
        let mut archive = ZipArchive::new(Cursor::new(widened)).unwrap();
        let mut styles = String::new();
        archive
            .by_name("EPUB/styles.css")
            .unwrap()
            .read_to_string(&mut styles)
            .unwrap();
        assert!(styles.contains("p { color: #000; }"), "{styles}");
        assert!(styles.contains("@page { margin: 18mm; }"), "{styles}");
        assert!(styles.contains("body { margin: 2.2em 1.7em"), "{styles}");
        let mut chapter = String::new();
        archive
            .by_name("EPUB/ch1.xhtml")
            .unwrap()
            .read_to_string(&mut chapter)
            .unwrap();
        assert!(
            chapter.contains("style=\"margin: 2.2em 1.7em;"),
            "{chapter}"
        );
        assert_eq!(
            archive.by_name("mimetype").unwrap().compression(),
            zip::CompressionMethod::Stored
        );
    }
}
