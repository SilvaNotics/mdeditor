import DOMPurify from 'dompurify';
import { linkTarget } from './external-link';
export { linkTarget } from './external-link';
import type { RenderDiagrams } from './diagrams';
import { sanitizeDocumentCss, sanitizeInlineStyle } from './document-css';

const loadMath = () => import('./math');
const loadHighlighter = () => import('./code-highlight');

const MAX_HIGHLIGHT_BLOCK_LENGTH = 32_768;
const MAX_HIGHLIGHT_TOTAL_LENGTH = 131_072;
const MAX_IMAGE_REQUESTS = 64;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

// The core rejects anything over 64 MiB, but a preview that large already means
// seconds of main-thread DOM work and a second copy of the document in memory.
// This matches the document limit and still allows a fourfold markup expansion.
export const MAX_PREVIEW_HTML_LENGTH = 16 * 1024 * 1024;
export const PREVIEW_TOO_LARGE = 'The preview is too large to display. Reduce the document or switch to Source.';

const imageMime: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};

// Notes often save a screenshot as `shot.png` when the file is really a JPEG. The core accepts
// such a file because its bytes are a raster image, so the blob type has to follow the bytes too.
function sniffMime(bytes: ArrayBuffer): string | undefined {
  const head = new Uint8Array(bytes.slice(0, 12));
  const tag = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  if (head[0] === 0x89 && tag(1, 4) === 'PNG') return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (tag(0, 4) === 'GIF8') return 'image/gif';
  if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'image/webp';
  return undefined;
}

export type PreviewOptions = {
  /** Called with the position of a task checkbox, in document order. */
  onToggleTask?: (index: number) => void;
  copyLabel?: string;
  copiedLabel?: string;
};

const copyIcon = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
const copiedIcon = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 12 5 5L20 6"/></svg>';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard permission or no secure context: fall back to the selection trick.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  return copied;
}

/**
 * Fence infos are typed the way a keyboard reaches for them (`js`, `py`, `cpp`); the corner shows
 * the name the language is actually written with.
 */
const languageNames: Record<string, string> = {
  bash: 'Bash', c: 'C', cmake: 'CMake', cpp: 'C++', css: 'CSS', go: 'Go', html: 'HTML',
  java: 'Java', javascript: 'JavaScript', js: 'JavaScript', json: 'JSON', makefile: 'Makefile',
  md: 'Markdown', mermaid: 'Mermaid', powershell: 'PowerShell', ps1: 'PowerShell', py: 'Python',
  python: 'Python', rust: 'Rust', sh: 'Shell', shell: 'Shell', sql: 'SQL', ts: 'TypeScript',
  tsx: 'TypeScript', typescript: 'TypeScript', xml: 'XML', yaml: 'YAML', yml: 'YAML',
};

function languageName(language: string) {
  const known = languageNames[language.toLowerCase()];
  if (known) return known;
  return language.charAt(0).toUpperCase() + language.slice(1);
}

/** Puts the language and a copy action in the top-right corner of a fenced block. */
function addCodeTools(pre: HTMLElement, language: string | undefined, options: PreviewOptions) {
  const wrapper = document.createElement('div');
  wrapper.className = 'code-block';
  const tools = document.createElement('div');
  tools.className = 'code-block-tools';
  if (language) {
    const name = document.createElement('span');
    name.className = 'code-language';
    name.textContent = languageName(language);
    tools.append(name);
  }
  const copy = options.copyLabel ?? 'Copy';
  const copied = options.copiedLabel ?? 'Copied';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'code-copy';
  button.title = copy;
  button.setAttribute('aria-label', copy);
  button.innerHTML = copyIcon;
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void copyText(pre.textContent ?? '').then((done) => {
      if (!done) return;
      button.dataset.copied = 'true';
      button.title = copied;
      button.setAttribute('aria-label', copied);
      button.innerHTML = copiedIcon;
      window.setTimeout(() => {
        delete button.dataset.copied;
        button.title = copy;
        button.setAttribute('aria-label', copy);
        button.innerHTML = copyIcon;
      }, 2000);
    });
  });
  tools.append(button);
  pre.before(wrapper);
  wrapper.append(tools, pre);
}

type LoadImage = (path: string) => Promise<ArrayBuffer>;

type ImageSource = { kind: 'local'; path: string; mime: string } | { kind: 'remote'; url: string };

function mimeOf(value: string) {
  const extension = value.match(/\.([a-z]+)$/i)?.[1]?.toLowerCase();
  return extension ? imageMime[extension] ?? null : null;
}

// Notes reference images as relative paths, as absolute paths, or by URL. Remote images are only
// fetched over https so a plain-text document cannot downgrade the session.
function imageSource(source: string): ImageSource | null {
  const raw = source.trim();
  if (!raw || /[\u0000-\u001f\u007f]/u.test(raw)) return null;
  // An import without an open folder embeds its pictures in the Markdown, so a draft keeps them.
  // Only a base64 raster image is accepted, and the size is bounded like a local file.
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|tiff);base64,[A-Za-z0-9+/=]+$/i.test(raw)) {
    return raw.length <= 12 * 1024 * 1024 ? { kind: 'remote', url: raw } : null;
  }
  if (/^https:\/\//i.test(raw)) {
    return mimeOf(raw.split(/[?#]/)[0] ?? '') ? { kind: 'remote', url: raw } : null;
  }
  let decoded: string;
  try {
    // md4c leaves literal percent signs alone. Preserve those while decoding valid URL escapes
    // exactly once, so both `100%.png` and an encoded literal `%20` filename keep their spelling.
    decoded = decodeURIComponent(raw.replace(/%(?![\da-f]{2})/gi, '%25'));
  } catch {
    return null;
  }
  const path = decoded.replace(/\\/g, '/');
  const mime = mimeOf(path);
  if (!mime) return null;
  const absolute = path.startsWith('/') || /^[a-z]:\//i.test(path);
  if (!absolute) {
    if (path.includes(':') || path.split('/').some((part) => !part)) return null;
  } else if (path.startsWith('//')) {
    // Network shares are refused by the backend as well.
    return null;
  }
  return { kind: 'local', path, mime };
}

/**
 * Completes `==text==` into `<mark>`. md4c renders CommonMark plus GFM, and neither dialect has a
 * highlight span, so the syntax is finished here — never inside code, links or math, where the
 * equals signs are content.
 */
const HIGHLIGHT = /==(?=\S)([^=\n]*?\S)==/g;

function markHighlights(root: ParentNode) {
  for (const child of Array.from(root.children)) {
    if (!child.matches('code, pre, a, kbd, samp, var, script, style, x-equation, mark')) markHighlights(child);
  }
  // Inline elements may sit between the delimiters. Treat them as opaque content so their own
  // equals signs cannot close the surrounding highlight, and block boundaries cannot be crossed.
  const texts: { node: Text; from: number; to: number }[] = [];
  let value = '';
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const from = value.length;
      value += child.textContent;
      texts.push({ node: child as Text, from, to: value.length });
    } else {
      value += child instanceof Element && child.matches('strong, em, del, b, i, u, s, small, sub, sup, mark, kbd, samp, var, abbr, cite, q, span, code, img, a, input, x-equation') ? '\ufffc' : '\n';
    }
  }
  HIGHLIGHT.lastIndex = 0;
  // Work backwards so extracting a later span leaves earlier text offsets intact.
  for (const match of Array.from(value.matchAll(HIGHLIGHT)).reverse()) {
    const end = match.index + match[0].length;
    const first = texts.find((text) => text.from <= match.index && text.to > match.index)!;
    const last = texts.find((text) => text.from < end && text.to >= end)!;
    const range = document.createRange();
    range.setStart(first.node, match.index - first.from);
    range.setEnd(last.node, end - last.from);
    const content = range.extractContents();
    const opening = content.firstChild as Text;
    const closing = content.lastChild as Text;
    opening.deleteData(0, 2);
    closing.deleteData(closing.length - 2, 2);
    const mark = document.createElement('mark');
    mark.append(content);
    range.insertNode(mark);
  }
}

function addError(node: Element, error: unknown) {
  const message = document.createElement('small');
  message.className = 'preview-error';
  message.textContent = error instanceof Error ? error.message : String(error);
  node.after(message);
}

// Document classes may select a code language, but cannot opt into app UI styles.
DOMPurify.addHook('uponSanitizeAttribute', (node, event) => {
  if (event.attrName === 'id') {
    event.keepAttr = (node.nodeName === 'LI' && /^fn-[1-9]\d*$/.test(event.attrValue))
      || (node.nodeName === 'A' && /^fnref-[1-9]\d*-[1-9]\d*$/.test(event.attrValue));
    return;
  }
  if (event.attrName === 'style') {
    // Documents may style themselves, but only through the property allowlist in document-css.ts;
    // a value that styles nothing safe is dropped instead of being passed through.
    const clean = sanitizeInlineStyle(event.attrValue);
    if (clean) event.attrValue = clean;
    else event.keepAttr = false;
    return;
  }
  if (event.attrName === 'class') {
    if ((node.nodeName === 'SECTION' && event.attrValue === 'footnotes')
      || (node.nodeName === 'A' && event.attrValue === 'footnote-backref')) return;
    // md4c wraps its task checkbox in a task list item. Keep that one class through the
    // sanitiser so the binding below can require the whole generated shape, not just an input
    // that happens to carry the checkbox class.
    if (node.nodeName === 'LI' && event.attrValue === 'task-list-item') return;
    // The renderer's own task checkboxes are the only inputs the toggle may bind to, and its
    // class and parent class are the only way to tell them apart from raw HTML.
    if (node.nodeName === 'INPUT' && event.attrValue.split(/\s+/).includes('task-list-item-checkbox')) {
      event.attrValue = 'task-list-item-checkbox';
      return;
    }
    const language = node.nodeName === 'CODE' && event.attrValue.split(/\s+/)
      .find((name) => /^language-[a-z0-9_+#.-]{1,48}$/i.test(name));
    if (language) event.attrValue = language;
    else event.keepAttr = false;
  } else if (event.attrName === 'src' && node.nodeName !== 'IMG') {
    event.keepAttr = false;
  } else if (event.attrName === 'src' && node.nodeName === 'IMG') {
    // A Windows path such as C:\pictures\a.png reads as an unknown `c:` scheme, so the
    // sanitizer would drop it. Encode the colon; `imageSource` decodes it again. The renderer
    // percent-encodes the backslashes, so the separator can also arrive as `%5C` or `%2F`.
    event.attrValue = event.attrValue.replace(/^([a-zA-Z]):(?=%(?:5c|2f)|[\\/])/i, '$1%3A');
  }
});

export async function buildPreview(html: string, load: LoadImage | null, signal: AbortSignal, renderDiagrams: RenderDiagrams, options: PreviewOptions = {}) {
  signal.throwIfAborted();
  // Parsing happens before sanitizing, so the cap has to come first.
  if (html.length > MAX_PREVIEW_HTML_LENGTH) throw new Error(PREVIEW_TOO_LARGE);
  // Template contents stay inert while the browser builds the document tree.
  const template = document.createElement('template');
  template.innerHTML = html;
  const fragment = DOMPurify.sanitize(template.content, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'p', 'br', 'hr', 'wbr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ol', 'ul', 'li',
      'strong', 'em', 'del', 'b', 'i', 'u', 's', 'small', 'sub', 'sup', 'mark', 'kbd', 'samp', 'var',
      'abbr', 'cite', 'q', 'span', 'div', 'section', 'article', 'figure', 'figcaption', 'details', 'summary',
      'dl', 'dt', 'dd', 'pre', 'code', 'img', 'a', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr',
      'th', 'td', 'input', 'x-equation', 'style',
    ],
    ALLOWED_ATTR: ['align', 'alt', 'checked', 'class', 'colspan', 'href', 'id', 'open', 'rowspan', 'src', 'start', 'title', 'type', 'style'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });

  // A document's stylesheet is reduced to rules scoped under `.rendered` before it can reach the
  // page. Plain text is safe to re-insert because sanitizeDocumentCss only emits selectors and
  // declarations it kept.
  for (const style of Array.from(fragment.querySelectorAll('style'))) {
    const css = sanitizeDocumentCss(style.textContent ?? '');
    if (!css) {
      style.remove();
      continue;
    }
    style.textContent = css;
  }

  markHighlights(fragment);

  // Only the renderer's own task box may be bound: it is the first element of a task list item.
  // A checkbox written into the document as raw HTML is kept visible but inert, because binding
  // it would consume a task index and make a click toggle a different line.
  const boxes: HTMLInputElement[] = [];
  for (const input of Array.from(fragment.querySelectorAll<HTMLInputElement>('input'))) {
    if (input.type !== 'checkbox') {
      input.remove();
      continue;
    }
    const item = input.parentElement;
    const owned = input.classList.contains('task-list-item-checkbox')
      && item?.tagName === 'LI'
      && item.classList.contains('task-list-item')
      && item.firstElementChild === input;
    if (owned) boxes.push(input); else input.disabled = true;
  }
  // Checkboxes stay inert unless the caller can write the toggle back into the document.
  boxes.forEach((box, index) => {
    if (!options.onToggleTask) {
      box.disabled = true;
      return;
    }
    box.disabled = false;
    box.addEventListener('change', () => options.onToggleTask?.(index));
  });

  // Links stay links, but the href is parked in data-href so the webview never navigates: the app
  // opens the address in the system browser instead (see the click handler in main.tsx).
  // Wide tables get their own horizontal scroller so they stop widening the whole editor.
  for (const table of Array.from(fragment.querySelectorAll('table'))) {
    const wrapper = document.createElement('div');
    wrapper.className = 'table-scroll';
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
  // md4c also counts its table-cell scan as a reference. Number the actual emitted anchors so
  // Live widgets and the full Reading document agree.
  const occurrences = new Map<string, number>();
  for (const anchor of fragment.querySelectorAll('sup > a[id][href]')) {
    const href = anchor.getAttribute('href') ?? '';
    if (!/^#fn-[1-9]\d*$/.test(href) || !/^fnref-[1-9]\d*-[1-9]\d*$/.test(anchor.id)
      || !fragment.querySelector(`[id="${href.slice(1)}"]`)?.matches('.footnotes > ol > li')) continue;
    const count = (occurrences.get(href) ?? 0) + 1;
    occurrences.set(href, count);
    anchor.id = `fnref-${href.slice(4)}-${count}`;
  }
  for (const anchor of fragment.querySelectorAll('.footnotes .footnote-backref')) anchor.remove();
  for (const anchor of fragment.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href') ?? '';
    anchor.removeAttribute('href');
    const local = /^#(?:fn-[1-9]\d*|fnref-[1-9]\d*-[1-9]\d*)$/.test(href) ? href.slice(1) : null;
    const destination = local ? fragment.querySelector<HTMLElement>(`[id="${local}"]`) : null;
    const reference = anchor.parentElement?.tagName === 'SUP' && /^fnref-/.test(anchor.id)
      && destination?.matches('.footnotes > ol > li');
    if (local && reference) {
      anchor.setAttribute('data-footnote-target', local);
      anchor.setAttribute('role', 'link');
      anchor.setAttribute('tabindex', '0');
      if (reference) {
        anchor.parentElement!.classList.add('footnote-ref');
        destination!.tabIndex = -1;
      }
      continue;
    }
    const target = linkTarget(href);
    if (!target) continue;
    anchor.setAttribute('data-href', target);
    anchor.setAttribute('role', 'link');
    anchor.setAttribute('tabindex', '0');
    // The document's own title wins; the address is only a fallback tooltip.
    if (!anchor.hasAttribute('title')) anchor.setAttribute('title', target);
  }

  // Markdown escapes pipes inside table cells before parsing them, but its code spans keep the
  // backslash. GitHub shows `|` there, so restore it in table cells only.
  for (const code of fragment.querySelectorAll('td code, th code')) {
    if (code.textContent?.includes('\\|')) {
      code.textContent = code.textContent.replace(/\\\|/g, '|');
    }
  }

  // Capture only document images. Generated diagram images are added later.
  const images = Array.from(fragment.querySelectorAll('img'), (original) => {
    const source = imageSource(original.getAttribute('src') ?? '');
    const alt = original.alt;
    const placeholder = document.createElement('span');
    placeholder.className = 'image-placeholder';
    placeholder.textContent = alt || 'Image unavailable';
    original.replaceWith(placeholder);
    return { source, alt, placeholder };
  });

  const equations = fragment.querySelectorAll('x-equation');
  const math = equations.length ? await loadMath() : null;
  for (const equation of equations) {
    const text = equation.textContent ?? '';
    const displayMode = equation.getAttribute('type') === 'display';
    const element = document.createElement('span');
    equation.replaceWith(element);
    try {
      math!.renderMath(text, element, displayMode);
    } catch (error) {
      const delimiter = displayMode ? '$$' : '$';
      element.textContent = delimiter + text + delimiter;
      addError(element, error);
    }
  }

  const diagrams: Element[] = [];
  let highlightBudget = MAX_HIGHLIGHT_TOTAL_LENGTH;
  let highlighter: Awaited<ReturnType<typeof loadHighlighter>> | undefined;
  for (const block of fragment.querySelectorAll('pre > code[class]')) {
    const language = [...block.classList].find((name) => name.startsWith('language-'))?.slice(9).toLowerCase();
    if (language === 'mermaid') {
      diagrams.push(block);
      continue;
    }
    const length = block.textContent?.length ?? 0;
    if (!language || /^(?:text|txt|plain|plaintext)$/.test(language) || !length ||
        length > MAX_HIGHLIGHT_BLOCK_LENGTH || length > highlightBudget) continue;
    highlightBudget -= length;
    highlighter ??= await loadHighlighter();
    signal.throwIfAborted();
    highlighter.highlightCode(block, language);
  }

  if (diagrams.length) {
    const results = await renderDiagrams(diagrams.map((block) => block.textContent ?? ''), signal);
    diagrams.forEach((block, index) => {
      const parent = block.parentElement;
      const result = results[index];
      if (!parent || !result) return;
      if ('error' in result) {
        addError(parent, result.error);
      } else {
        const image = document.createElement('img');
        image.className = 'preview-diagram';
        image.alt = 'Mermaid diagram';
        image.src = `data:image/svg+xml,${encodeURIComponent(result.svg)}`;
        parent.replaceWith(image);
      }
    });
  }

  // Diagram blocks are images by now, so whatever is left is a real code block.
  for (const pre of fragment.querySelectorAll('pre')) {
    const code = pre.querySelector('code');
    const language = [...(code?.classList ?? [])].find((name) => name.startsWith('language-'))?.slice(9).toLowerCase();
    if (language === 'mermaid') continue;
    addCodeTools(pre, language, options);
  }

  let requests = 0;
  let bytesRemaining = MAX_IMAGE_BYTES;
  for (const { source, alt, placeholder } of images) {
    if (!source || !fragment.contains(placeholder) || signal.aborted || requests >= MAX_IMAGE_REQUESTS) continue;
    ++requests;
    if (source.kind === 'remote') {
      // The webview fetches it under the document CSP; nothing from the host page is executed.
      const image = document.createElement('img');
      image.alt = alt;
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.replaceWith(placeholder), { once: true });
      image.src = source.url;
      placeholder.replaceWith(image);
      continue;
    }
    if (!load || !bytesRemaining) continue;
    try {
      const bytes = await load(source.path);
      if (signal.aborted || bytes.byteLength > bytesRemaining) continue;
      bytesRemaining -= bytes.byteLength;
      const image = document.createElement('img');
      const url = URL.createObjectURL(new Blob([bytes], { type: sniffMime(bytes) ?? source.mime }));
      signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
      image.alt = alt;
      image.src = url;
      image.addEventListener('error', () => image.replaceWith(placeholder), { once: true });
      placeholder.replaceWith(image);
    } catch {
      // The alternative text remains visible if the image is unavailable.
    }
  }
  return fragment;
}
