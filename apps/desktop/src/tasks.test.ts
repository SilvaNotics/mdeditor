import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { markdownSupport } from './markdown-structure';
import { taskMarkers, taskToggle } from './tasks';

/** A parsed state, because a fresh one only parses for a short budget. */
function state(text: string) {
  const created = EditorState.create({ doc: text, extensions: [markdownSupport] });
  ensureSyntaxTree(created, created.doc.length, 5000);
  return created.update({}).state;
}

const boxes = (text: string) =>
  taskMarkers(state(text)).map((marker) => state(text).sliceDoc(marker.from, marker.to));

test('finds task markers in bullets, numbers and quotes, in document order', () => {
  expect(boxes('- [ ] first\n1. [x] second\n> - [X] third\n- plain item\n\n- [ ] fourth')).toEqual([
    ' ', 'x', 'X', ' ',
  ]);
});

test('skips checklists written inside fenced and indented code blocks', () => {
  const text = ['- [ ] real', '```md', '- [ ] fenced', '```', '', '     - [ ] indented', '', '- [x] also real'].join('\n');
  expect(boxes(text)).toEqual([' ', 'x']);
});

test('numbers the rendered tasks, not the lines that look like tasks', () => {
  // The renderer draws one checkbox: the indented checklist is code. The old line scan counted it
  // and every later toggle moved the wrong line.
  const text = ['    - [ ] example', '', '- [ ] task'].join('\n');
  const parsed = state(text);
  expect(taskMarkers(parsed)).toHaveLength(1);
  const change = taskToggle(parsed, 0);
  expect(change).not.toBeNull();
  expect(parsed.sliceDoc(change!.from, change!.to)).toBe(' ');
  expect(parsed.doc.lineAt(change!.from).text).toBe('- [ ] task');
});

test('mixes fence flavours without losing the tasks after them', () => {
  const text = ['~~~', '- [ ] tilde', '~~~', '', '```', '- [ ] tick', '```', '', '- [ ] after'].join('\n');
  expect(boxes(text)).toEqual([' ']);
});

test('toggling flips only the requested task', () => {
  const text = '- [ ] one\n- [ ] two';
  expect(taskToggle(state(text), 0)).toEqual({ from: 3, to: 4, insert: 'x' });
  expect(taskToggle(state(text), 1)).toEqual({ from: 13, to: 14, insert: 'x' });
});

test('toggling a completed task clears it again', () => {
  expect(taskToggle(state('- [x] done'), 0)).toEqual({ from: 3, to: 4, insert: ' ' });
  expect(taskToggle(state('- [ ] done'), 7)).toBeNull();
});
