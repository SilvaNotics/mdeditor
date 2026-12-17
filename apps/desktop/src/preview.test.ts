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

test('keeps native footnote numbering and forward links without repeated return arrows', async () => {
  const result = await buildPreview(
    '<p>Text<sup><a href="#fn-1" id="fnref-1-1">1</a></sup> again<sup><a href="#fn-1" id="fnref-1-2">1</a></sup>.</p>' +
    '<section class="footnotes"><ol><li id="fn-1">A <em>note</em>.' +
    '<a href="#fnref-1-1" class="footnote-backref">↩</a> <a href="#fnref-1-2" class="footnote-backref">↩</a></li></ol></section>',
    null, signal(), diagrams,
  );
  expect(result.querySelector('.footnotes li')?.id).toBe('fn-1');
  expect(result.querySelector('.footnotes em')?.textContent).toBe('note');
  expect([...result.querySelectorAll('a')].map((a) => [a.id, a.dataset.footnoteTarget])).toEqual([
    ['fnref-1-1', 'fn-1'], ['fnref-1-2', 'fn-1'],
  ]);
  expect(result.querySelector('a[href], a[data-href]')).toBeNull();
  expect(result.querySelectorAll('a[role="link"][tabindex="0"]')).toHaveLength(2);
  expect(result.querySelectorAll('.footnote-ref')).toHaveLength(2);
  expect(result.querySelector('#fn-1')?.getAttribute('tabindex')).toBe('-1');
});

test('keeps arbitrary document IDs and unresolved anchors out of footnote navigation', async () => {
  const result = await buildPreview('<p id="root">Body</p><input id="fn-1"><a href="#fn-1">fake</a><a href="#missing">missing</a>', null, signal(), diagrams);
  expect(result.querySelector('[id], [data-footnote-target], [href]')).toBeNull();
});

test('normalizes table footnote reference IDs and removes return arrows', async () => {
  // md4c scans table cells twice, so its first emitted reference has occurrence 2.
  const result = await buildPreview('<table><tr><td><sup><a href="#fn-1" id="fnref-1-2">1</a></sup></td></tr></table>' +
    '<section class="footnotes"><ol><li id="fn-1">Note' +
    '<a class="footnote-backref" href="#fnref-1-1">↩</a><a class="footnote-backref" href="#fnref-1-2">↩</a></li></ol></section>',
    null, signal(), diagrams);
  expect(result.querySelector('td a')?.id).toBe('fnref-1-1');
  expect(result.querySelectorAll('.footnote-backref')).toHaveLength(0);
});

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

test('keeps a base64 picture embedded by a folder-less import', async () => {
  const result = await buildPreview(
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="Embedded">',
    null, signal(), diagrams,
  );
  expect(result.querySelector('img')?.getAttribute('src'))
    .toBe('data:image/png;base64,iVBORw0KGgo=');
});

test('keeps failed content readable and limits local preview requests to raster paths', async () => {
  const load = vi.fn().mockRejectedValue(new Error('missing'));
  const result = await buildPreview(
    '<img src="https://example.com/a.png" alt="Remote"><img src="ftp://example.com/a.png" alt="Outside">' +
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

test('loads parent-relative images with encoded Chinese, spaces and parentheses', async () => {
  const load = vi.fn().mockResolvedValue(new Uint8Array([0xff, 0xd8, 0xff]).buffer);
  const path = '../attachments/闭区间 连续函数(性质)/01.jpg';
  const result = await buildPreview(
    `<p><img src="${encodeURI(path)}" alt="最值的定义"></p>`, load, signal(), diagrams,
  );
  expect(load.mock.calls).toEqual([[path]]);
  expect(result.querySelector('img')?.getAttribute('alt')).toBe('最值的定义');
  expect(result.querySelector('.image-placeholder')).toBeNull();
});

test.each([
  ['../attachments/图%231.png', '../attachments/图#1.png'],
  ['../attachments/图%3F1.png', '../attachments/图?1.png'],
  ['../attachments/100%.png', '../attachments/100%.png'],
  ['../attachments/图%2520.png', '../attachments/图%20.png'],
  ['/Users/me/Pictures/图%201.PNG', '/Users/me/Pictures/图 1.PNG'],
])('loads the local image filename %s without treating it as a URL suffix', async (source, path) => {
  const load = vi.fn().mockResolvedValue(new Uint8Array([0xff, 0xd8, 0xff]).buffer);
  const result = await buildPreview(`<img src="${source}" alt="Picture">`, load, signal(), diagrams);
  expect(load.mock.calls).toEqual([[path]]);
  expect(result.querySelector('img')).not.toBeNull();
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

test('loads the percent-encoded Windows path the renderer emits', async () => {
  // md4c writes backslashes from a link destination as %5C, so the drive colon is not followed by
  // a literal separator and the sanitizer would otherwise read `E:` as an unknown scheme.
  const loaded: string[] = [];
  const png = new TextEncoder().encode('\x89PNG\r\n\x1a\n');
  const result = await buildPreview(
    '<p><img src="E:%5CPhotos%5CBackground%5Cbackground_image.png" alt="图片"></p>',
    async (path) => {
      loaded.push(path);
      return png.slice().buffer;
    },
    signal(), diagrams,
  );
  expect(loaded).toEqual(['E:/Photos/Background/background_image.png']);
  expect(result.querySelector('img')?.getAttribute('alt')).toBe('图片');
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
  expect(result.querySelector('script, style, iframe, svg, form, button, [id], [style], [onclick], [href], [target], [autofocus]')).toBeNull();
  // The only class the sanitizer may keep is the table scroller it adds itself.
  expect([...result.querySelectorAll('[class]')].map((element) => element.className)).toEqual(['table-scroll']);
  expect(result.querySelectorAll('input')).toHaveLength(1);
  expect(result.querySelector('input[disabled]:checked')).not.toBeNull();
});

test('applies a document stylesheet only inside the rendered body', async () => {
  const result = await buildPreview(
    '<style>p { color: teal } body { background: #000 }</style>' +
    '<p style="color: teal; position: fixed">styled</p>',
    null, signal(), diagrams,
  );
  expect(result.querySelector('style')?.textContent)
    .toBe('.rendered p { color:teal }\n.rendered { background:#000 }');
  expect(result.querySelector('p')?.getAttribute('style')).toBe('color:teal');
  expect(result.querySelector('p')?.textContent).toBe('styled');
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
  expect(load.mock.calls).toEqual([['photo.png'], ['../other.png']]);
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

test('marks a fence with its language and offers a copy action', async () => {
  const result = await buildPreview(
    '<pre><code class="language-rust">fn main() {}</code></pre><pre><code>plain</code></pre>' +
    '<pre><code class="language-mermaid">flowchart LR\n A-->B</code></pre>',
    null, signal(), diagrams, { copyLabel: '复制代码', copiedLabel: '已复制' },
  );
  const blocks = result.querySelectorAll('.code-block');
  // The diagram became an image, so only the two real code blocks are wrapped.
  expect(blocks).toHaveLength(2);
  expect(blocks[0]!.querySelector('.code-language')?.textContent).toBe('Rust');
  expect(blocks[1]!.querySelector('.code-language')).toBeNull();
  const copy = blocks[0]!.querySelector('button.code-copy');
  expect(copy?.getAttribute('aria-label')).toBe('复制代码');
  expect(result.querySelector('img.preview-diagram')).not.toBeNull();
});

test('copies the fence text and confirms it in place', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  try {
    const result = await buildPreview(
      '<pre><code class="language-c">int x = 1;</code></pre>', null, signal(), diagrams,
      { copyLabel: 'Copy code', copiedLabel: 'Copied' },
    );
    const button = result.querySelector<HTMLButtonElement>('button.code-copy')!;
    button.click();
    await vi.waitFor(() => expect(button.dataset.copied).toBe('true'));
    expect(writeText).toHaveBeenCalledWith('int x = 1;');
    expect(button.getAttribute('aria-label')).toBe('Copied');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('lets a task be ticked from the preview and reports which one', async () => {
  const toggled: number[] = [];
  const result = await buildPreview(
    '<ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> 未完成</li>' +
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled> 已完成</li></ul>' +
    '<input type="text">',
    null, signal(), diagrams, { onToggleTask: (index) => toggled.push(index) },
  );
  const boxes = result.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect(boxes).toHaveLength(2);
  expect(boxes[0]!.disabled).toBe(false);
  expect(result.querySelector('input[type="text"]')).toBeNull();
  // Activation behavior only runs for a connected element, which is how the app inserts it.
  document.body.append(result);
  try {
    boxes[1]!.click();
  } finally {
    document.body.replaceChildren();
  }
  expect(toggled).toEqual([1]);
});

test('a checkbox written as raw HTML cannot shift the task index', async () => {
  const toggled: number[] = [];
  const result = await buildPreview(
    '<p><input type="checkbox"></p>' +
    '<ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> one</li>' +
    '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled> two</li></ul>',
    null, signal(), diagrams, { onToggleTask: (index) => toggled.push(index) },
  );
  const boxes = [...result.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(boxes).toHaveLength(3);
  // The raw one stays as inert content; only the renderer's own boxes carry a task index.
  expect(boxes[0]!.disabled).toBe(true);
  expect(boxes.slice(1).map((box) => box.disabled)).toEqual([false, false]);
  document.body.append(result);
  try {
    boxes[2]!.click();
  } finally {
    document.body.replaceChildren();
  }
  expect(toggled).toEqual([1]);
});

test('a raw checkbox inside a plain list item stays inert even with the renderer class', async () => {
  const toggled: number[] = [];
  const result = await buildPreview(
    '<ul><li><input type="checkbox" class="task-list-item-checkbox"></li></ul>' +
    '<ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> one</li></ul>',
    null, signal(), diagrams, { onToggleTask: (index) => toggled.push(index) },
  );
  const boxes = [...result.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(boxes.map((box) => box.disabled)).toEqual([true, false]);
  expect(result.querySelector('li.task-list-item')).toBeTruthy();
  document.body.append(result);
  try {
    boxes[1]!.click();
  } finally {
    document.body.replaceChildren();
  }
  expect(toggled).toEqual([0]);
});

test('types an image by its bytes, so a misnamed screenshot still renders', async () => {
  const types: string[] = [];
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = (blob: Blob) => { types.push(blob.type); return 'blob:sniffed'; };
    static revokeObjectURL = () => {};
  });
  try {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]).buffer;
    const result = await buildPreview('<p><img src="shot.png" alt="shot"></p>', async () => jpeg, signal(), diagrams);
    expect(types).toEqual(['image/jpeg']);
    expect(result.querySelector('img')?.getAttribute('src')).toBe('blob:sniffed');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('keeps the title a document gave a link', async () => {
  const result = await buildPreview(
    '<p><a href="https://example.com" title="作者标题">链接</a><a href="https://example.com">裸链接</a></p>',
    null, signal(), diagrams,
  );
  const [titled, bare] = Array.from(result.querySelectorAll('a'));
  expect(titled!.getAttribute('title')).toBe('作者标题');
  expect(bare!.getAttribute('title')).toBe('https://example.com');
});

test('restores escaped pipes that Markdown keeps inside table cells', async () => {
  const result = await buildPreview(
    '<table><tbody><tr><td><code>a \| b</code></td><td>c \| d</td></tr></tbody></table>',
    null, signal(), diagrams,
  );
  expect(result.querySelector('td code')?.textContent).toBe('a | b');
  // Outside code spans the parser already unescaped it, so plain text is untouched.
  expect(result.querySelectorAll('td')[1]?.textContent).toBe('c \| d');
});

test('gives a table its own horizontal scroller so it cannot widen the editor', async () => {
  const result = await buildPreview(
    '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    async () => new ArrayBuffer(0),
    signal(),
    diagrams,
  );
  const table = result.querySelector('table');
  expect(table?.parentElement?.className).toBe('table-scroll');
  expect(result.querySelectorAll('.table-scroll table').length).toBe(1);
});

test('completes ==highlight== into a mark, but leaves code and links alone', async () => {
  const result = await buildPreview(
    '<p>前 ==重点== 后</p><p><code>==不是高亮==</code></p><p><a href="https://example.com">==链接==</a></p><p>a == b 不成对 ==</p>',
    null,
    signal(),
    diagrams,
  );
  expect(result.querySelector('p mark')?.textContent).toBe('重点');
  expect(result.querySelectorAll('mark').length).toBe(1);
  expect(result.querySelector('code')?.textContent).toBe('==不是高亮==');
  expect(result.querySelector('a')?.textContent).toBe('==链接==');
  expect(result.querySelectorAll('p')[3]?.textContent).toBe('a == b 不成对 ==');
});

test('highlights across nested inline formatting without flattening it', async () => {
  const result = await buildPreview(
    '<p>==<strong>粗体</strong>==</p><p>==<em>斜体</em>==</p>' +
    '<p>==前 <strong><em>粗斜体</em></strong> 后==</p>' +
    '<p><strong>==内部高亮==</strong></p>' +
    '<p>==<del>删除线</del>== 与 ==第二处==</p>',
    null, signal(), diagrams,
  );
  expect([...result.querySelectorAll('mark')].map((mark) => mark.textContent))
    .toEqual(['粗体', '斜体', '前 粗斜体 后', '内部高亮', '删除线', '第二处']);
  expect(result.querySelector('mark strong em')?.textContent).toBe('粗斜体');
  expect(result.querySelector('strong mark')?.textContent).toBe('内部高亮');
  expect(result.textContent).not.toContain('==');
});

test('keeps highlight pairs within a block and preserves opaque inline content', async () => {
  const result = await buildPreview(
    '<p>==<strong>未闭合</strong></p><p>另一个段落==</p>' +
    '<p>==前 <code>==代码==</code> <a href="https://example.com">==链接==</a> 后==</p>' +
    '<p>==换行<br>以后==</p>',
    null, signal(), diagrams,
  );
  expect(result.querySelectorAll('mark')).toHaveLength(1);
  expect(result.querySelector('mark code')?.textContent).toBe('==代码==');
  expect(result.querySelector('mark a')?.textContent).toBe('==链接==');
  expect(result.querySelector('p')?.textContent).toBe('==未闭合');
  expect(result.querySelectorAll('p')[1]?.textContent).toBe('另一个段落==');
});
