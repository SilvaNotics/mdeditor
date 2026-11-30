import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { expect, it } from 'vitest';
import { editItems } from './editing-actions';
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
