import { ensureSyntaxTree, foldEffect, foldedRanges } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { headingFolding, sections } from './folding';
import { markdownSupport } from './markdown-structure';
import { foldsOf, parseSession, restoreFolds } from './session';

function state(text: string) {
  const created = EditorState.create({ doc: text, extensions: [markdownSupport, headingFolding()] });
  ensureSyntaxTree(created, created.doc.length, 5000);
  return created.update({}).state;
}

const folded = (current: EditorState) => {
  const ranges: { from: number; to: number }[] = [];
  foldedRanges(current).between(0, current.doc.length, (from, to) => { ranges.push({ from, to }); });
  return ranges;
};

test('a session is parsed and clamped', () => {
  const parsed = parseSession(JSON.stringify({
    version: 1,
    folder: '/notes',
    expanded: ['sub', 'sub\u0000deep'],
    showFiles: false,
    showOutline: false,
    filesWidth: 300,
    outlineWidth: null,
    tabs: ['/notes/a.md', '/notes/b.md'],
    active: 7,
    window: { width: 1280, height: 800, maximized: true },
    folds: { '/notes/a.md': [{ line: 2, text: '## Two' }, { line: 0, text: 'bad' }] },
  }));
  expect(parsed).not.toBeNull();
  expect(parsed!.active).toBe(1);
  expect(parsed!.folds['/notes/a.md']).toEqual([{ line: 2, text: '## Two' }]);
  expect(parsed!.window).toEqual({ width: 1280, height: 800, maximized: true });
  expect(parseSession('not json')).toBeNull();
  expect(parseSession(JSON.stringify({ version: 2 }))).toBeNull();
  expect(parseSession(null)).toBeNull();
});

test('folds survive a save and load when the heading is still there', () => {
  const text = '# One\nbody\n\n## Two\nmore';
  const source = state(text);
  const section = sections(source)[1]!;
  const foldedState = source.update({ effects: foldEffect.of({ from: section.from, to: section.to }) }).state;
  const records = foldsOf(foldedState);
  expect(records).toEqual([{ line: 4, text: '## Two' }]);

  const restored = restoreFolds(state(text), records);
  expect(folded(restored)).toEqual([{ from: section.from, to: section.to }]);
});

test('a fold is dropped when the heading moved to another line', () => {
  const text = '# One\nbody\n\n## Two\nmore';
  const source = state(text);
  const section = sections(source)[1]!;
  const foldedState = source.update({ effects: foldEffect.of({ from: section.from, to: section.to }) }).state;
  const records = foldsOf(foldedState);
  // The file gained a paragraph, so the heading is no longer on line 4.
  const restored = restoreFolds(state('# Intro\ntext\n\n# One\nbody\n\n## Two\nmore'), records);
  expect(folded(restored)).toEqual([]);
});

test('a fold on the last heading with no body is ignored', () => {
  const source = state('# One\nbody\n# Two');
  const section = sections(source)[0]!;
  const foldedState = source.update({ effects: foldEffect.of({ from: section.from, to: section.to }) }).state;
  const records = foldsOf(foldedState);
  expect(records).toEqual([{ line: 1, text: '# One' }]);
  const restored = restoreFolds(state('# One\n# Two'), records);
  expect(folded(restored)).toEqual([]);
});
