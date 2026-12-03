// @vitest-environment jsdom
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { expect, test, vi } from 'vitest';
import { jumpToLiveFootnote, liveDecorations, type RenderMarkup } from './live-preview';
import { footnotes } from './footnotes';
import { markdownSupport } from './markdown-structure';

const noRender: RenderMarkup = async () => { throw new Error('Only test widget selection'); };

test('shows numbered footnote links and one endnote section while hiding inactive definitions', () => {
  const doc = 'First[^b], again[^b], then[^a].\n\n[^a]: Alpha note.\n[^b]: **Beta** note.\n\nEnd';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  const links: HTMLAnchorElement[] = [];
  const hidden: string[] = [];
  let footer = 0;
  const view = { state, requestMeasure: () => {} } as unknown as EditorView;
  liveDecorations(state, noRender).between(0, doc.length, (from, to, value) => {
    const widget = value.spec.widget as { toDOM(view: EditorView): HTMLElement } | undefined;
    if (!widget && to > from) hidden.push(state.sliceDoc(from, to));
    if (widget) {
      const dom = widget.toDOM(view);
      links.push(...dom.querySelectorAll<HTMLAnchorElement>('a[data-footnote-target]'));
      if (from === doc.length && to === from && value.spec.block) footer++;
    }
  });
  expect(links.map((a) => [a.textContent, a.dataset.footnoteTarget, a.id])).toEqual([
    ['1', 'fn-1', 'fnref-1-1'], ['1', 'fn-1', 'fnref-1-2'], ['2', 'fn-2', 'fnref-2-1'],
  ]);
  expect(hidden).toContain('[^a]: Alpha note.');
  expect(hidden).toContain('[^b]: **Beta** note.');
  expect(footer).toBe(1);
});

test('leaves literal and escaped footnotes alone and keeps a definition editable at the caret', () => {
  const doc = '`[^a]` and \\[^a] and [^missing].\n\n[^a]: Note';
  const state = parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownSupport] }));
  const hidden: string[] = [];
  const links: Element[] = [];
  liveDecorations(state, noRender).between(0, doc.length, (from, to, value) => {
    if (!value.spec.widget && to > from) hidden.push(state.sliceDoc(from, to));
    if (value.spec.widget) links.push(...value.spec.widget.toDOM({ state }).querySelectorAll('[data-footnote-target]'));
  });
  expect(hidden.some((text) => text.includes('[^a]:'))).toBe(false);
  expect(links).toHaveLength(0);
});

test('passes continuation lines after a link-like definition to the native footnote renderer', () => {
  const doc = 'Text[^a]\n\n[^a]: note\ncontinued with **formatting**.\n\nOutside';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  const render = vi.fn(noRender);
  liveDecorations(state, render).between(doc.length, doc.length, (_from, _to, value) => {
    value.spec.widget?.toDOM({ state, requestMeasure() {} });
  });
  expect(render.mock.calls[0]?.[0]).toContain('[^a]: note\ncontinued with **formatting**.');
  expect(render.mock.calls[0]?.[0]).not.toContain('Outside');
});

test('clicking a footnote body enters its source definition for editing', async () => {
  const doc = 'Text[^a]\n\n[^a]: Editable note\n\nEnd';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  const render: RenderMarkup = async () => {
    const template = document.createElement('template');
    template.innerHTML = '<section class="footnotes"><ol><li id="fn-1"><p>Editable note</p></li></ol></section>';
    return template.content;
  };
  const dispatch = vi.fn();
  const view = { state, dispatch, focus: vi.fn(), requestMeasure() {} } as unknown as EditorView;
  let footer: HTMLElement | undefined;
  liveDecorations(state, render).between(doc.length, doc.length, (_from, _to, value) => { footer = value.spec.widget?.toDOM(view); });
  await Promise.resolve();
  footer!.querySelector('p')!.click();
  expect(dispatch).toHaveBeenCalledOnce();
  const next = state.update(dispatch.mock.calls[0]![0]).state;
  expect(next.selection.main.head).toBe(doc.indexOf('Editable'));
  const hidden: string[] = [];
  let renderedFooter = false;
  liveDecorations(next, render).between(0, doc.length, (from, to, value) => {
    if (!value.spec.widget && to > from) hidden.push(next.sliceDoc(from, to));
    if (from === doc.length && value.spec.widget) renderedFooter = true;
  });
  expect(hidden.some((text) => text.includes('Editable'))).toBe(false);
  expect(renderedFooter).toBe(false);
});

test('gives rendered tables the definitions and preceding references needed for global footnote numbering', () => {
  const doc = 'Text[^a]\n\n| Head |\n| --- |\n| Text[^b] |\n\n[^a]: first\n[^b]: second\n\nEnd';
  const state = parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownSupport] }));
  const render = vi.fn(noRender);
  liveDecorations(state, render).between(0, doc.length, (from, to, value) => {
    if (to > from && value.spec.widget) value.spec.widget.toDOM({ state, requestMeasure() {} });
  });
  const source = render.mock.calls[0]![0];
  expect(source).toContain('[^a]');
  expect(source).toContain('[^a]: first');
  expect(source).toContain('[^b]: second');
});

test('recognizes quoted and list footnote definitions with continuation lines', () => {
  for (const definition of ['> [^a]: note\n> continued', '- [^a]: note\n  continued']) {
    const state = parsed(EditorState.create({ doc: `Text[^a]\n\n${definition}\n\nEnd`, extensions: [markdownSupport] }));
    const notes = footnotes(state);
    expect(notes.references.map(({ target }) => target)).toEqual(['fn-1']);
    expect(notes.definitions[0]?.source).toBe('[^a]: note\ncontinued');
  }
});

test('keeps footnotes inside highlighted prose in the global reference list', () => {
  const doc = 'Start\n\n==Text[^a]==\n\n[^a]: Alpha';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  expect(footnotes(state).references.map(({ target }) => target)).toEqual(['fn-1']);
  let footer = false;
  liveDecorations(state, noRender).between(doc.length, doc.length, (_from, _to, value) => { footer ||= !!value.spec.widget; });
  expect(footer).toBe(true);
});

test('numbers adjacent references independently in prose and note bodies', () => {
  const doc = 'Text[^a][^b] then[^c].\n\n[^a]: Alpha[^d][^e]\n[^b]: Beta\n[^c]: Gamma\n[^d]: Delta\n[^e]: Epsilon';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  const notes = footnotes(state);
  expect(notes.references.map(({ number }) => number)).toEqual([1, 2, 3]);
  expect(notes.numberedDefinitions.map(({ definition }) => definition.label)).toEqual(['a', 'b', 'c', 'd', 'e']);
});

test('links inside the footnote section can jump to another footnote', () => {
  const doc = 'Text[^a]\n\n[^a]: note [^b]\n[^b]: second';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  const root = document.createElement('div');
  root.innerHTML = '<section class="footnotes"><ol><li id="fn-2" tabindex="-1">second</li></ol></section>';
  document.body.append(root);
  const view = { state, dom: root, scrollDOM: root, dispatch: vi.fn(), requestMeasure() {} } as unknown as EditorView;
  jumpToLiveFootnote(view, 'fn-2');
  expect(document.activeElement?.id).toBe('fn-2');
  root.remove();
});

test('keeps code typography on every line while a fenced block is being edited', () => {
  const doc = 'Text\n\n```js\nconst x = 1;\n\nconsole.log(x);\n```\n\nEnd';
  const state = parsed(EditorState.create({ doc, selection: { anchor: doc.indexOf('const') }, extensions: [markdownSupport] }));
  const lines: number[] = [];
  liveDecorations(state, noRender).between(0, doc.length, (from, _to, value) => {
    if (value.spec.class === 'live-code-line') lines.push(state.doc.lineAt(from).number);
  });
  expect(lines).toEqual([3, 4, 5, 6, 7]);
});

/**
 * Building a state parses at most twenty milliseconds synchronously, so on a loaded machine
 * `syntaxTree()` hands back a partially parsed document and these assertions would depend on the
 * runner's speed. Finish the parse, then apply an empty transaction: the field snapshots the tree
 * when it is created and only picks the finished one up through a transaction.
 */
function parsed(state: EditorState) {
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state.update({}).state;
}

function richSources(doc: string, anchor = 0) {
  const state = parsed(EditorState.create({ doc, selection: { anchor }, extensions: [markdownSupport] }));
  const widgets: string[] = [];
  liveDecorations(state, noRender).between(0, doc.length, (from, to, value) => {
    if (value.spec.widget && to > from) widgets.push(state.sliceDoc(from, to));
  });
  return widgets;
}

test('sends complete HTML blocks and inline Markdown containers to the live renderer', () => {
  const block = '<details>\n<summary>More</summary>\n<p>Body</p>\n</details>';
  const inline = 'Press <kbd>Ctrl</kbd> for **help**.';
  const quoted = 'Quoted <mark>text</mark>.';
  const code = 'Literal `<kbd>Ctrl</kbd>`.';
  const doc = `Editing here.\n\n${block}\n\n${inline}\n\n> ${quoted}\n\n${code}`;
  expect(richSources(doc)).toEqual([block, inline, quoted]);
  expect(richSources(doc, doc.indexOf('<kbd>'))).toEqual([block, quoted]);
});

test('keeps one checkbox per task instead of a checkbox next to a bullet', () => {
  const doc = '- [ ] open task\n- [x] done task\n- plain item\n\nend';
  const state = parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownSupport] }));
  const widgets: string[] = [];
  liveDecorations(state, noRender).between(0, doc.length, (_from, _to, value) => {
    const widget = value.spec.widget as { marker?: string; checked?: boolean } | undefined;
    if (widget) widgets.push(widget.marker ?? (widget.checked ? 'checked' : 'unchecked'));
  });
  // Two task checkboxes and a single bullet for the plain item.
  expect(widgets.sort()).toEqual(['checked', 'unchecked', '•']);
});

test('hides the list mark of a task instead of printing it before the checkbox', () => {
  const doc = '- [ ] open task\n- [x] done task\n- plain item\n\nend';
  const state = parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [markdownSupport] }));
  const hidden: string[] = [];
  liveDecorations(state, noRender).between(0, doc.length, (from, to, value) => {
    if (!value.spec.widget && to > from) hidden.push(state.sliceDoc(from, to));
  });
  // The plain item's mark becomes the bullet widget; a task's mark is replaced by nothing, so both
  // task lines lose "- " while the plain line keeps its bullet.
  expect(hidden.filter((text) => text.startsWith('-'))).toEqual(['- ', '- ']);
});

test('keeps a rendered link and a code toolbar clickable inside a widget', () => {
  const doc = '# Title\n\n<div class="note">Body</div>\n\nend';
  const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
  let widget: { toDOM(view: EditorView): HTMLElement } | undefined;
  liveDecorations(state, noRender).between(0, doc.length, (from, to, value) => {
    if (value.spec.widget && to > from) widget = value.spec.widget as { toDOM(view: EditorView): HTMLElement };
  });
  expect(widget).toBeDefined();

  const dispatch = vi.fn();
  const view = { posAtDOM: () => 0, dispatch, focus: () => {}, requestMeasure: () => {} } as unknown as EditorView;
  const container = widget!.toDOM(view);
  container.innerHTML = '<a data-href="https://example.com">link</a><div class="code-block-tools"><button>copy</button></div><p>body</p>';

  // The link and the toolbar keep the pointer so their own click handlers can run.
  container.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, cancelable: true }));
  container.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, cancelable: true }));
  expect(dispatch).not.toHaveBeenCalled();

  // Pressing the widget must not move the caret, otherwise grabbing a scrollbar swaps it for source.
  container.querySelector('p')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, cancelable: true }));
  expect(dispatch).not.toHaveBeenCalled();

  // A real click inside the widget still enters the source.
  container.querySelector('p')!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0, cancelable: true }));
  expect(dispatch).toHaveBeenCalledTimes(1);
});
