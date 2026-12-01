import { Text } from '@codemirror/state';
import { expect, test } from 'vitest';
import { taskMarkers, taskToggle } from './tasks';

const doc = (text: string) => Text.of(text.split('\n'));

test('finds task markers in bullets, numbers and quotes, in document order', () => {
  const text = '- [ ] first\n1. [x] second\n> - [X] third\n- plain item\n\n- [ ] fourth';
  const markers = taskMarkers(doc(text));
  expect(markers.map((marker) => doc(text).sliceString(marker.from, marker.to))).toEqual([' ', 'x', 'X', ' ']);
});

test('skips checklists written inside fenced blocks', () => {
  const text = ['- [ ] real', '```md', '- [ ] example', '```', '- [x] also real'].join('\n');
  const markers = taskMarkers(doc(text));
  expect(markers).toHaveLength(2);
  expect(doc(text).sliceString(markers[0]!.from, markers[0]!.to)).toBe(' ');
  expect(doc(text).sliceString(markers[1]!.from, markers[1]!.to)).toBe('x');
});

test('toggling flips only the requested task', () => {
  const text = '- [ ] one\n- [ ] two';
  const first = taskToggle(doc(text), 0);
  expect(first).toEqual({ from: 3, to: 4, insert: 'x' });
  const second = taskToggle(doc(text), 1);
  expect(second).toEqual({ from: 13, to: 14, insert: 'x' });
});

test('toggling a completed task clears it again', () => {
  expect(taskToggle(doc('- [x] done'), 0)).toEqual({ from: 3, to: 4, insert: ' ' });
  expect(taskToggle(doc('- [ ] done'), 7)).toBeNull();
});
