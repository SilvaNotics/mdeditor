import DOMPurify from 'dompurify';
import type { RenderDiagrams } from './diagrams';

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

type LoadImage = (path: string) => Promise<ArrayBuffer>;

type ImageSource = { kind: 'local'; path: string; mime: string } | { kind: 'remote'; url: string };

function mimeOf(value: string) {
  const extension = (value.split(/[?#]/)[0] ?? '').match(/\.([a-z]+)$/i)?.[1]?.toLowerCase();
  return extension ? imageMime[extension] ?? null : null;
}

// Notes reference images as relative paths, as absolute paths, or by URL. Remote images are only
// fetched over https so a plain-text document cannot downgrade the session.
function imageSource(source: string): ImageSource | null {
  const raw = source.trim();
  if (!raw || /[\u0000-\u001f\u007f]/u.test(raw)) return null;
  if (/^https:\/\//i.test(raw)) {
    return mimeOf(raw) ? { kind: 'remote', url: raw } : null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const path = decoded.replace(/\\/g, '/');
  const mime = mimeOf(path);
  if (!mime) return null;
  const absolute = path.startsWith('/') || /^[a-z]:\//i.test(path);
  if (!absolute) {
    if (path.includes(':') || path.split('/').some((part) => !part || part === '..')) return null;
  } else if (path.startsWith('//')) {
    // Network shares are refused by the backend as well.
    return null;
  }
  return { kind: 'local', path, mime };
}

/** The URL behind a preview link, or null when the scheme is not allowed. */
export function linkTarget(value: string | null | undefined): string | null {
  const url = value?.trim() ?? '';
  if (url.length > 2048 || /[\u0000-\u001f\u007f]/u.test(url)) return null;
  return /^(?:https?:\/\/|mailto:)/i.test(url) ? url : null;
}

/** The link a click landed on, so the app can open it outside the webview. */
export function linkAt(target: EventTarget | null): string | null {
  const element = target instanceof Element ? target.closest('a[data-href]') : null;
  return linkTarget(element?.getAttribute('data-href'));
}

function addError(node: Element, error: unknown) {
  const message = document.createElement('small');
  message.className = 'preview-error';
  message.textContent = error instanceof Error ? error.message : String(error);
  node.after(message);
}

// Document classes may select a code language, but cannot opt into app UI styles.
DOMPurify.addHook('uponSanitizeAttribute', (node, event) => {
  if (event.attrName === 'class') {
    const language = node.nodeName === 'CODE' && event.attrValue.split(/\s+/)
      .find((name) => /^language-[a-z0-9_+#.-]{1,48}$/i.test(name));
    if (language) event.attrValue = language;
    else event.keepAttr = false;
  } else if (event.attrName === 'src' && node.nodeName !== 'IMG') {
    event.keepAttr = false;
  } else if (event.attrName === 'src' && node.nodeName === 'IMG') {
    // A Windows path such as C:\pictures\a.png reads as an unknown `c:` scheme, so the
    // sanitizer would drop it. Encode the colon; `imageSource` decodes it again.
    event.attrValue = event.attrValue.replace(/^([a-zA-Z]):(?=[\\/])/, '$1%3A');
  }
});

export async function buildPreview(html: string, load: LoadImage | null, signal: AbortSignal, renderDiagrams: RenderDiagrams) {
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
      'th', 'td', 'input', 'x-equation',
    ],
    ALLOWED_ATTR: ['align', 'alt', 'checked', 'class', 'colspan', 'href', 'open', 'rowspan', 'src', 'start', 'title', 'type'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });

  for (const input of fragment.querySelectorAll('input')) {
    if (input.type === 'checkbox') input.disabled = true;
    else input.remove();
  }

  // Links stay links, but the href is parked in data-href so the webview never navigates: the app
  // opens the address in the system browser instead (see linkAt).
  for (const anchor of fragment.querySelectorAll('a[href]')) {
    const target = linkTarget(anchor.getAttribute('href'));
    anchor.removeAttribute('href');
    if (!target) continue;
    anchor.setAttribute('data-href', target);
    anchor.setAttribute('role', 'link');
    anchor.setAttribute('tabindex', '0');
    anchor.setAttribute('title', target);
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
      const url = URL.createObjectURL(new Blob([bytes], { type: source.mime }));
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
