import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { liveDecorations, type RenderMarkup } from './live-preview';
import { markdownSupport } from './markdown-structure';

const noRender: RenderMarkup = async () => { throw new Error('Only test widget selection'); };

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
  liveDecorations(state, noRender).between(0, doc.length, (from, to, value) => {
    const widget = value.spec.widget as { marker?: string; checked?: boolean } | undefined;
    if (widget) widgets.push(widget.marker ?? (widget.checked ? 'checked' : 'unchecked'));
  });
  // Two task checkboxes and a single bullet for the plain item.
  expect(widgets.sort()).toEqual(['checked', 'unchecked', '•']);
});
