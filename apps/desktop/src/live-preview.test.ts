// @vitest-environment jsdom
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { expect, test, vi } from 'vitest';
import { liveDecorations, type RenderMarkup } from './live-preview';
import { markdownSupport } from './markdown-structure';

const noRender: RenderMarkup = async () => { throw new Error('Only test widget selection'); };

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
