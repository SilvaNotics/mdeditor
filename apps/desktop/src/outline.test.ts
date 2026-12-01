import { expect, test } from 'vitest';
import { outlineRows, outlineTree } from './outline';

const headings = (...levels: number[]) => levels.map((level, index) => ({ level, label: `h${index}` }));

test('nests headings by level', () => {
  const tree = outlineTree(headings(1, 2, 3, 2, 1));
  expect(tree).toHaveLength(2);
  expect(tree[0]!.children.map((node) => node.level)).toEqual([2, 2]);
  expect(tree[0]!.children[0]!.children.map((node) => node.level)).toEqual([3]);
  expect(tree[1]!.children).toHaveLength(0);
});

test('a skipped level still nests under the previous heading', () => {
  const tree = outlineTree(headings(1, 3, 4));
  expect(tree).toHaveLength(1);
  expect(tree[0]!.children[0]!.level).toBe(3);
  expect(tree[0]!.children[0]!.children[0]!.level).toBe(4);
});

test('rows carry depth and a stable path', () => {
  const rows = outlineRows(outlineTree(headings(1, 2, 2)), new Set());
  expect(rows.map((row) => [row.path, row.depth])).toEqual([['0', 0], ['0.0', 1], ['0.1', 1]]);
});

test('collapsed nodes hide their descendants but keep the heading itself', () => {
  const tree = outlineTree(headings(1, 2, 3, 1));
  const rows = outlineRows(tree, new Set(['0']));
  expect(rows.map((row) => row.path)).toEqual(['0', '1']);
  const nested = outlineRows(tree, new Set(['0', '0.0']));
  expect(nested.map((row) => row.path)).toEqual(['0', '1']);
});
