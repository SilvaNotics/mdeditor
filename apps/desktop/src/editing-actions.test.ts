import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { expect, it } from 'vitest';
import { editItems, formatState, inlineCommands, insertTable } from './editing-actions';
import { editorState } from './editor';

it.each(['bold', 'italic', 'strikethrough', 'highlight'] as const)('cancels empty %s marks when invoked twice before typing', (kind) => {
  let state = editorState('');
  const target = { get state() { return state; }, dispatch(transaction: { state: typeof state }) { state = transaction.state; } };
  inlineCommands[kind](target);
  expect(state.doc.length).toBeGreaterThan(0);
  inlineCommands[kind](target);
  expect(state.doc.toString()).toBe('');
  expect(state.selection.main.head).toBe(0);
});

it.each([
  ['**LaTeX**', 0, 9],
  ['**LaTeX**', 2, 7],
  ['**LaTeX**', 3, 6],
  ['**LaTeX**', 4, 4],
  ['__LaTeX__', 0, 9],
  ['**La\nTeX**', 4, 7],
])('recognizes bold in %s at %i..%i and removes its existing marks', (text, from, to) => {
  let state = editorState(text).update({ selection: EditorSelection.range(from, to) }).state;
  expect(formatState(state).bold).toBe(true);
  inlineCommands.bold({ get state() { return state; }, dispatch(transaction) { state = transaction.state; } });
  expect(state.doc.toString()).toBe(text.includes('\n') ? 'La\nTeX' : 'LaTeX');
  expect(formatState(state).bold).toBe(false);
});

it('removes enclosing bold at the caret without inserting another pair', () => {
  let state = editorState('before **LaTeX** after').update({ selection: EditorSelection.cursor(11) }).state;
  inlineCommands.bold({ get state() { return state; }, dispatch(transaction) { state = transaction.state; } });
  expect(state.doc.toString()).toBe('before LaTeX after');
  expect(state.selection.main.head).toBe(9);
});

it('recognizes nested bold and italic independently and removes only the requested format', () => {
  let state = editorState('***LaTeX***').update({ selection: EditorSelection.range(3, 8) }).state;
  expect(formatState(state)).toMatchObject({ bold: true, italic: true });
  inlineCommands.bold({ get state() { return state; }, dispatch(transaction) { state = transaction.state; } });
  expect(state.doc.toString()).toBe('*LaTeX*');
  expect(formatState(state)).toMatchObject({ bold: false, italic: true });
});

it('recognizes both formats when the full nested span including every mark is selected', () => {
  let state = editorState('***LaTeX***').update({ selection: EditorSelection.range(0, 11) }).state;
  expect(formatState(state)).toMatchObject({ bold: true, italic: true });
  inlineCommands.bold({ get state() { return state; }, dispatch(transaction) { state = transaction.state; } });
  expect(state.doc.toString()).toBe('*LaTeX*');
  expect(state.sliceDoc(state.selection.main.from, state.selection.main.to)).toBe('*LaTeX*');
});

it.each([
  ['`**plain**`', 4, 7],
  ['\\*\\*plain**', 6, 8],
  ['**bold** plain', 2, 13],
  ['**bold**', 8, 8],
  ['**bold**', 0, 0],
])('does not report bold for literal or mixed text in %s at %i..%i', (text, from, to) => {
  expect(formatState(editorState(text).update({ selection: EditorSelection.range(from, to) }).state).bold).toBe(false);
});

it.each([
  ['italic', '_LaTeX_', 1, 6],
  ['strikethrough', '~~LaTeX~~', 0, 9],
  ['code', '``La`TeX``', 2, 8],
] as const)('toggles an existing %s span using its actual Markdown delimiter', (kind, text, from, to) => {
  let state = editorState(text).update({ selection: EditorSelection.range(from, to) }).state;
  expect(formatState(state)[kind]).toBe(true);
  inlineCommands[kind]({ get state() { return state; }, dispatch(transaction) { state = transaction.state; } });
  expect(state.doc.toString()).toBe(kind === 'code' ? 'La`TeX' : 'LaTeX');
});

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

it.each([
  ['==LaTeX==', 0, 9, 'LaTeX'],
  ['==LaTeX==', 2, 7, 'LaTeX'],
  ['==LaTeX==', 3, 6, 'LaTeX'],
  ['==LaTeX==', 4, 4, 'LaTeX'],
  ['==La\nTeX==', 4, 7, 'La\nTeX'],
  ['*==LaTeX==*', 0, 11, '*LaTeX*'],
  ['==**LaTeX**==', 4, 9, '**LaTeX**'],
] as const)('recognizes highlight in %s at %i..%i and removes only its marks', (text, from, to, expected) => {
  let state = editorState(text).update({ selection: EditorSelection.range(from, to) }).state;
  const selected = state.sliceDoc(state.selection.main.from, state.selection.main.to);
  expect(formatState(state).highlight).toBe(true);
  inlineCommands.highlight({ get state() { return state; }, dispatch(transaction) { state = transaction.state; } });
  expect(state.doc.toString()).toBe(expected);
  expect(formatState(state).highlight).toBe(false);
  expect(state.sliceDoc(state.selection.main.from, state.selection.main.to)).toBe(selected.replaceAll('==', ''));
});

it.each([
  ['`==plain==`', 4, 7],
  ['\\==plain==', 4, 7],
  ['==marked== plain', 2, 16],
  ['==marked==', 0, 0],
  ['==marked==', 10, 10],
])('does not report highlight for literal, mixed or outside text in %s', (text, from, to) => {
  expect(formatState(editorState(text).update({ selection: EditorSelection.range(from, to) }).state).highlight).toBe(false);
});

it('adds and removes highlight through the shared edit command', () => {
  let state = editorState('example').update({ selection: EditorSelection.range(0, 7) }).state;
  const view = { get state() { return state; }, dispatch(transaction: { state: typeof state }) { state = transaction.state; } } as unknown as EditorView;
  const command = editItems.flat().find((item) => item.label === 'highlight')!.command;
  command(view);
  expect(state.doc.toString()).toBe('==example==');
  expect(formatState(state).highlight).toBe(true);
  command(view);
  expect(state.doc.toString()).toBe('example');
});
