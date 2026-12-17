//! Markdown source helpers shared by the importers.

use pulldown_cmark::{Event, Parser, Tag};

/// Applies `rewrite` to the parts of a Markdown document that are not code spans or code blocks.
/// Importers rewrite image destinations in source text; examples inside code must stay literal.
pub fn rewrite_outside_code(markdown: &str, mut rewrite: impl FnMut(&str) -> String) -> String {
    let mut out = String::with_capacity(markdown.len());
    let mut cursor = 0usize;
    for (event, range) in Parser::new(markdown).into_offset_iter() {
        if !matches!(event, Event::Code(_) | Event::Start(Tag::CodeBlock(_))) {
            continue;
        }
        let start = range.start.max(cursor);
        let end = range.end.min(markdown.len());
        if end <= start {
            continue;
        }
        if start > cursor {
            out.push_str(&rewrite(&markdown[cursor..start]));
        }
        out.push_str(&markdown[start..end]);
        cursor = end;
    }
    if cursor < markdown.len() {
        out.push_str(&rewrite(&markdown[cursor..]));
    }
    out
}
