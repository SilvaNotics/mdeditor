import { ensureSyntaxTree, foldEffect, foldable, foldedRanges, unfoldEffect } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { headingFolding, sections } from './folding';
import { markdownSupport } from './markdown-structure';

/** A parsed state, because a fresh one only parses for a short budget. */
function state(text: string) {
  const created = EditorState.create({ doc: text, extensions: [markdownSupport] });
  ensureSyntaxTree(created, created.doc.length, 5000);
  return created.update({}).state;
}

const slice = (text: string, from: number, to: number) => state(text).sliceDoc(from, to);

test('a section ends where the next heading of the same level starts', () => {
  const text = '# One\nbody\n\n## Two\nmore\n\n# Three\ntail';
  const found = sections(state(text));
  expect(found.map((section) => [slice(text, section.from, section.to), section.level])).toEqual([
    ['\nbody\n\n## Two\nmore', 1],
    ['\nmore', 2],
    ['\ntail', 1],
  ]);
});

test('deeper headings stay inside the section that contains them', () => {
  const text = '## Parent\n### Child\ntext\n#### Grandchild\ntext\n## Sibling\ntext';
  const found = sections(state(text));
  expect(found[0]!.to).toBe(state(text).doc.line(5).to);
  expect(slice(text, found[0]!.from, found[0]!.to)).toBe('\n### Child\ntext\n#### Grandchild\ntext');
  expect(found[1]!.to).toBe(state(text).doc.line(5).to);
});

test('the last section runs to the document end but drops trailing blank lines', () => {
  const text = '# Only\ncontent\n\n\n';
  const found = sections(state(text));
  expect(slice(text, found[0]!.from, found[0]!.to)).toBe('\ncontent');
});

test('a heading with nothing under it has an empty section', () => {
  const empty = sections(state('# One\n# Two\nbody'));
  expect(empty[0]!.to).toBe(empty[0]!.from);
  expect(empty[1]!.to).toBeGreaterThan(empty[1]!.from);
});

test('headings inside fenced code are not sections', () => {
  const text = '# Real\n```md\n# Fake\n```\nend';
  expect(sections(state(text)).map((section) => section.level)).toEqual([1]);
});

test('setext headings are sections too', () => {
  const text = 'Title\n=====\nbody\n\nNext\n----\nmore';
  const found = sections(state(text));
  expect(found.map((section) => section.level)).toEqual([1, 2]);
  // The underline belongs to the heading, and the level-two heading stays inside level one.
  expect(slice(text, found[0]!.from, found[0]!.to)).toBe('\n=====\nbody\n\nNext\n----\nmore');
});

/** A parsed state with the folding extension installed, so `foldable()` can consult its service. */
function foldableState(text: string) {
  const created = EditorState.create({ doc: text, extensions: [markdownSupport, headingFolding()] });
  ensureSyntaxTree(created, created.doc.length, 5000);
  return created.update({}).state;
}

test('the fold service offers the section of the heading line, so folding works from the keyboard too', () => {
  const text = '# One\nbody\n## Two\nmore';
  const parsed = foldableState(text);
  const heading = parsed.doc.line(1);
  const range = foldable(parsed, heading.from, heading.to);
  expect(range).not.toBeNull();
  expect(parsed.sliceDoc(range!.from, range!.to)).toBe('\nbody\n## Two\nmore');
});

test('folding and unfolding keep the heading itself visible', () => {
  const text = '# One\nbody\nmore\n# Two';
  const parsed = foldableState(text);
  const heading = parsed.doc.line(1);
  const range = foldable(parsed, heading.from, heading.to)!;
  const folded = parsed.update({ effects: foldEffect.of(range) }).state;
  expect(foldedRanges(folded).size).toBe(1);
  const opened = folded.update({ effects: unfoldEffect.of(range) }).state;
  expect(foldedRanges(opened).size).toBe(0);
});
