import DOMPurify from 'dompurify';
import type { RenderDiagrams } from './diagrams';

const loadMath = () => import('./math');

const MAX_IMAGE_REQUESTS = 64;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

const imageMime: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};

type LoadImage = (path: string) => Promise<ArrayBuffer>;

function imagePath(source: string) {
  try {
    const path = decodeURIComponent(source);
    if (/[\\:\u0000-\u001f\u007f]/u.test(path) || path.split('/').some((part) => !part || part === '..')) {
      return null;
    }
    const extension = path.match(/\.([a-z]+)$/i)?.[1]?.toLowerCase();
    const mime = extension && imageMime[extension];
    return mime ? { path, mime } : null;
  } catch {
    return null;
  }
}

function addError(node: Element, error: unknown) {
  const message = document.createElement('small');
  message.className = 'preview-error';
  message.textContent = error instanceof Error ? error.message : String(error);
  node.after(message);
}

export async function buildPreview(html: string, load: LoadImage | null, signal: AbortSignal, renderDiagrams: RenderDiagrams) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'ol', 'ul', 'li',
      'strong', 'em', 'del', 'pre', 'code', 'img', 'a', 'table', 'thead', 'tbody', 'tr',
      'th', 'td', 'input', 'x-equation',
    ],
    ALLOWED_ATTR: ['alt', 'align', 'checked', 'class', 'disabled', 'src', 'start', 'title', 'type'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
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

  const diagrams = [...fragment.querySelectorAll('pre > code.language-mermaid')];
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

  // Replace original Markdown images before attaching the fragment to the page.
  const localImages = [...fragment.querySelectorAll('img:not(.preview-diagram)')];
  let requests = 0;
  let bytesRemaining = MAX_IMAGE_BYTES;
  for (const original of localImages) {
    const source = imagePath(original.getAttribute('src') ?? '');
    const alt = original.getAttribute('alt') ?? '';
    const placeholder = document.createElement('span');
    placeholder.className = 'image-placeholder';
    placeholder.textContent = alt || 'Image unavailable';
    original.replaceWith(placeholder);
    if (!source || !load || signal.aborted || requests >= MAX_IMAGE_REQUESTS || !bytesRemaining) continue;
    ++requests;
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
