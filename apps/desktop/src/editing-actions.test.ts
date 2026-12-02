import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { expect, it } from 'vitest';
import { editItems, formatState, insertTable } from './editing-actions';
import { editorState } from './editor';

it('toggles inline formatting and converts a task marker to a bullet', () => {
  let state = editorState('example').update({ selection: EditorSelection.range(0, 7) }).state;
  const fakeView = { get state() { return state; }, dispatch(transaction: { state: typeof state }) { state = transaction.state; } } as unknown as EditorView;
  const format = (label: string) => editItems.flat().find((item) => item.label === label)!.command(fakeView);
  format('bold');
  expect(state.doc.toString()).toBe('**example**');
  format('bold');
  expect(state.doc.toString()).toBe('example');
  format('tasks');
  expect(state.doc.toString()).toBe('- [ ] example');
  format('bullets');
  expect(state.doc.toString()).toBe('- example');
});

it('ticks the format of the current block and inserts a sized table', () => {
  let state = editorState('## Title\n\nbody').update({ selection: EditorSelection.cursor(4) }).state;
  const fakeView = { get state() { return state; }, dispatch(transaction: { state: typeof state }) { state = transaction.state; } } as unknown as EditorView;
  const format = (label: string) => editItems.flat().find((item) => item.label === label)!.command(fakeView);
  expect(formatState(state).heading).toBe(2);
  expect(formatState(state).quote).toBe(false);
  format('bullets');
  // A block format is exclusive: choosing bullets replaces the heading rather than stacking.
  expect(state.doc.line(1).text).toBe('- Title');
  insertTable(2, 2)(fakeView);
  expect(state.doc.toString()).toMatch(/\|\s+\|\s+\|\n\| --- \| --- \|\n\|\s+\|\s+\|/);
});
