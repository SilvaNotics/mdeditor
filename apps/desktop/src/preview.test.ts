// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { render } from 'pele';
import { MAX_PREVIEW_HTML_LENGTH, PREVIEW_TOO_LARGE, buildPreview, linkTarget } from './preview';
import { themedDiagram } from './diagram-theme';
import { messages } from './locale';
import type { RenderDiagrams } from './diagrams';

const diagrams: RenderDiagrams = async (sources) => sources.map((source) => {
  try { return { svg: render(source, { links: false, images: false }).svg }; }
  catch (error) { return { error: String(error) }; }
});

const signal = () => new AbortController().signal;

test('renders math and isolates Pele SVG as an image', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const result = await buildPreview(
    '<x-equation>x^2</x-equation><x-equation type="display">y</x-equation>' +
    '<pre><code class="language-mermaid">flowchart LR\n A --> B</code></pre>',
    null, signal(), diagrams,
  );
  expect(result.querySelector('.katex-mathml math')).toBeTruthy();
  expect(result.querySelector('.katex-display')).toBeTruthy();
  expect(result.querySelector('img.preview-diagram')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/);
  expect(result.querySelector('svg')).toBeNull();
});

test('keeps failed content readable and limits preview image requests to relative raster files', async () => {
  const load = vi.fn().mockRejectedValue(new Error('missing'));
  const result = await buildPreview(
    '<img src="https://example.com/a.png" alt="Remote"><img src="../hidden.png" alt="Outside">' +
    '<img src="child/a%20b.png" alt="Local"><img src="a.svg" alt="SVG">' +
    '<x-equation>\\invalidCommand</x-equation><pre><code class="language-mermaid">invalid</code></pre>' +
    '<script>alert(1)</script><a href="javascript:alert(1)">Unsafe</a>',
    load, signal(), diagrams,
  );
  expect(load.mock.calls).toEqual([['child/a b.png']]);
  expect([...result.querySelectorAll('img')].map((image) => image.getAttribute('src')))
    .toEqual(['https://example.com/a.png']);
  expect(result.querySelector('script, [href], [data-href]')).toBeNull();
  for (const text of ['Outside', 'Local', 'SVG', '\\invalidCommand', 'invalid']) {
    expect(result.textContent).toContain(text);
  }
});

test('loads images by absolute path and by https URL', async () => {
  const loaded: string[] = [];
  const png = new TextEncoder().encode('\x89PNG\r\n\x1a\n');
  const result = await buildPreview(
    '<img src="E:\\Photos\\Background\\background_image.png" alt="wall">' +
    '<img src="/home/me/plot.gif" alt="plot">' +
    '<img src="https://cdn.example.com/a.png" alt="remote">',
    async (path) => {
      loaded.push(path);
      return png.slice().buffer;
    },
    signal(), diagrams,
  );
  expect(loaded).toEqual(['E:/Photos/Background/background_image.png', '/home/me/plot.gif']);
  const images = [...result.querySelectorAll('img')];
  expect(images.map((image) => image.getAttribute('src')))
    .toContain('https://cdn.example.com/a.png');
  expect(result.querySelectorAll('span.image-placeholder')).toHaveLength(0);
});

test('exposes links without letting the webview navigate', async () => {
  const result = await buildPreview(
    '<p><a href="https://www.bilibili.com">bilibili</a> <a href="javascript:alert(1)">unsafe</a></p>',
    null, signal(), diagrams,
  );
  const [link, unsafe] = result.querySelectorAll('a');
  expect(link?.getAttribute('data-href')).toBe('https://www.bilibili.com');
  expect(link?.getAttribute('href')).toBeNull();
  expect(link?.getAttribute('role')).toBe('link');
  expect(unsafe?.hasAttribute('data-href')).toBe(false);
  expect(linkTarget('mailto:someone@example.com')).toBe('mailto:someone@example.com');
  expect(linkTarget('file:///etc/passwd')).toBeNull();
  expect(linkTarget('javascript:alert(1)')).toBeNull();
});


test('bounds the number and total bytes of local images loaded by a preview', async () => {
  const html = '<img src="local.png" alt="Local">'.repeat(65);
  const load = vi.fn().mockRejectedValue(new Error('missing'));
  await buildPreview(html, load, signal(), diagrams);
  expect(load).toHaveBeenCalledTimes(64);

  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:test';
    static revokeObjectURL = revoke;
  });
  const controller = new AbortController();
  try {
    const bytes = new ArrayBuffer(16 * 1024 * 1024);
    const read = vi.fn().mockResolvedValue(bytes);
    const result = await buildPreview(html, read, controller.signal, diagrams);
    expect(read).toHaveBeenCalledTimes(2);
    expect(result.querySelectorAll('img')).toHaveLength(2);
    expect(result.querySelectorAll('.image-placeholder')).toHaveLength(63);
    controller.abort();
    expect(revoke).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('bakes the theme into generated diagrams so their colors never depend on page CSS', async () => {
  const tokens: Record<string, string> = {
    '--panel': '#232d3e', '--text': '#e8edf6', '--muted': '#b0bed2', '--surface': '#1c2330',
    '--background': '#161b25', '--border': '#374860', '--accent': '#9bb6ff', '--error': '#ffb7a0',
  };
  const themed: RenderDiagrams = async (sources) => sources.map((source) => ({
    svg: themedDiagram(render(source, { links: false, images: false }).svg, (token) => tokens[token] ?? ''),
  }));
  const result = await buildPreview(
    '<pre><code class="language-mermaid">flowchart LR\n A-->B</code></pre>',
    null, signal(), themed,
  );
  const src = result.querySelector('img.preview-diagram')?.getAttribute('src') ?? '';
  expect(src).toContain('--pele-bg%3A%23232d3e');
  expect(src).toContain('--pele-fg%3A%23e8edf6');
  expect(src).not.toContain('#');
});

test('highlights labeled C and C++ fences without interpreting their contents as HTML', async () => {
  const result = await buildPreview(
    '<pre><code class="language-c">int x = 10; // 注释\nchar *s = "&lt;img src=x&gt;";</code></pre>' +
    '<pre><code class="language-c++">int x = 20;</code></pre>' +
    '<pre><code class="language-missing">int y = 20;</code></pre><pre><code>int z = 30;</code></pre>',
    null, signal(), diagrams,
  );
  const [c, cpp, unknown, plain] = result.querySelectorAll('pre > code');
  expect(c!.querySelector('.hljs-type, .hljs-keyword')?.textContent).toBe('int');
  expect(c!.querySelector('.hljs-comment')?.textContent).toBe('// 注释');
  expect(c!.textContent).toBe('int x = 10; // 注释\nchar *s = "<img src=x>";');
  expect(c!.querySelector('img')).toBeNull();
  expect(cpp!.querySelector('.hljs-number')?.textContent).toBe('20');
  expect(unknown!.innerHTML).toBe('int y = 20;');
  expect(plain!.innerHTML).toBe('int z = 30;');
});

test('preserves supported inline and block HTML while dropping document-controlled UI and active content', async () => {
  const result = await buildPreview(
    '<details open><summary>More</summary><p><kbd>Ctrl</kbd> <mark>Note</mark><sup>2</sup>' +
    '<span class="app" id="root" style="display:none" onclick=""> words</span>' +
    '<a href="https://example.com" target="_blank">reference</a></p></details>' +
    '<table><tbody><tr><td colspan="2">wide</td></tr></tbody></table>' +
    '<script>script text</script><style>p {display:none}</style><iframe></iframe><svg><title>svg</title></svg>' +
    '<form><button>action</button></form><input type="text"><input type="checkbox" checked autofocus>',
    null, signal(), diagrams,
  );
  expect(result.querySelector('details[open] > summary')?.textContent).toBe('More');
  expect(result.querySelector('kbd')?.textContent).toBe('Ctrl');
  expect(result.querySelector('mark')?.textContent).toBe('Note');
  expect(result.querySelector('sup')?.textContent).toBe('2');
  expect(result.querySelector('td')?.colSpan).toBe(2);
  expect(result.querySelector('a')?.textContent).toBe('reference');
  expect(result.querySelector('script, style, iframe, svg, form, button, [id], [style], [class], [onclick], [href], [target], [autofocus]')).toBeNull();
  expect(result.querySelectorAll('input')).toHaveLength(1);
  expect(result.querySelector('input[disabled]:checked')).not.toBeNull();
});

test('routes document images through the bounded loader even when markup supplies a diagram class', async () => {
  const load = vi.fn().mockRejectedValue(new Error('fixture image unavailable'));
  const result = await buildPreview(
    '<img class="preview-diagram" src="photo.png" alt="Local">' +
    '<img class="preview-diagram" src="https://example.com/remote.png" alt="Remote">' +
    '<img class="preview-diagram" src="../other.png" alt="Outside">' +
    '<img class="preview-diagram" src="data:image/svg+xml,untrusted" alt="Data">' +
    '<pre><code class="language-mermaid">flowchart LR\n A --> B</code></pre>',
    load, signal(), diagrams,
  );
  expect(load.mock.calls).toEqual([['photo.png']]);
  expect([...result.querySelectorAll('img')].map((image) => image.getAttribute('src')))
    .toContain('https://example.com/remote.png');
  expect(result.querySelector('img.preview-diagram')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/);
  expect([...result.querySelectorAll('.image-placeholder')].map((node) => node.textContent)).toEqual(['Local', 'Outside', 'Data']);
});

test('rejects markup over the preview budget before parsing it', async () => {
  const tooLarge = '<p>' + 'x'.repeat(MAX_PREVIEW_HTML_LENGTH) + '</p>';
  await expect(buildPreview(tooLarge, null, signal(), diagrams)).rejects.toThrow(PREVIEW_TOO_LARGE);
  // The message is matched verbatim by `localError`, which localizes it for the UI.
  expect(messages.previewTooLarge[0]).toBe(PREVIEW_TOO_LARGE);
  expect(MAX_PREVIEW_HTML_LENGTH).toBeLessThan(64 * 1024 * 1024);
});
