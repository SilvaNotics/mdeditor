// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { render } from 'pele';
import { buildPreview } from './preview';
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
  expect(result.querySelectorAll('img')).toHaveLength(0);
  expect(result.querySelector('script, [href]')).toBeNull();
  for (const text of ['Remote', 'Outside', 'Local', 'SVG', '\\invalidCommand', 'invalid']) {
    expect(result.textContent).toContain(text);
  }
});
