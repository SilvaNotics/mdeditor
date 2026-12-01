import { describe, expect, it } from 'vitest';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, Text } from '@codemirror/state';
import { collectHeadings, markdownSupport } from './markdown-structure';
import { liveDecorations } from './live-preview';

/**
 * Creating a state only parses for twenty milliseconds, so a loaded runner hands back a partially
 * parsed document and the decorations depend on its speed. Finish the parse first, then apply an
 * empty transaction: the language field snapshots the tree at creation and only uses a finished one
 * after a transaction.
 */
function parsed(state: EditorState) {
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state.update({}).state;
}

describe('Markdown presentation', () => {
  it('collects real headings in hierarchy order, including repeated names and Setext headings', () => {
    const source = 'Intro *here*\n===\n\n### [Link](relative.md)\n\n```md\n# ignored\n```\n\n> ## Quote\n\n### Link ###';
    expect(collectHeadings(Text.of(source.split('\n')))).toEqual([
      { from: 0, level: 1, label: 'Intro here' },
      { from: source.indexOf('###'), level: 3, label: 'Link' },
      { from: source.indexOf('## Quote'), level: 2, label: 'Quote' },
      { from: source.lastIndexOf('### Link'), level: 3, label: 'Link' },
    ]);
  });

  it('hides Markdown outside the cursor line without changing the bytes', () => {
    const doc = 'Leading\n# **Heading**\n\n[link](url) with `$code$` and $x$\n\n```js\ncode\n```';
    const state = parsed(EditorState.create({ doc, extensions: [markdownSupport] }));
    const inactive = liveDecorations(state, async () => new DocumentFragment());
    const active = liveDecorations(state.update({ selection: EditorSelection.cursor(10) }).state,
      async () => new DocumentFragment());
    const hidden = (decorations: typeof inactive) => {
      const ranges: string[] = [];
      decorations.between(0, doc.length, (from, to) => { if (to > from) ranges.push(doc.slice(from, to)); });
      return ranges;
    };
    expect(hidden(inactive)).toEqual(expect.arrayContaining(['# ', '**', '$x$', '```js\ncode\n```']));
    expect(hidden(active)).not.toContain('# ');
    expect(hidden(inactive)).not.toContain('$code$');
    expect(state.doc.toString()).toBe(doc);
  });
});

it('parses ==highlight== as a mark span', () => {
  const tree = markdownSupport.language.parser.parse('前 ==重点== 后');
  const names: string[] = [];
  tree.iterate({ enter(node) { if (node.name === 'MarkSpan') names.push(node.name); } });
  expect(names.length).toBe(1);
});
