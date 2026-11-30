import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { liveDecorations, type RenderMarkup } from './live-preview';
import { markdownSupport } from './markdown-structure';

const noRender: RenderMarkup = async () => { throw new Error('Only test widget selection'); };

function richSources(doc: string, anchor = 0) {
  const state = EditorState.create({ doc, selection: { anchor }, extensions: [markdownSupport] });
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
