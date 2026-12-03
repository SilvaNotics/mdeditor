// @vitest-environment jsdom
import { history, undo } from '@codemirror/commands';
import { getSearchQuery, openSearchPanel, SearchQuery, setSearchQuery } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it } from 'vitest';
import { editingTools, editorPhrases } from './editing-actions';

let view: EditorView;
function start(readOnly = false) {
  view = new EditorView({ parent: document.body, state: EditorState.create({
    doc: 'cat Cat cat', extensions: [editingTools, history(), editorPhrases('zh'), EditorState.allowMultipleSelections.of(true), EditorState.readOnly.of(readOnly)],
  }) });
  openSearchPanel(view);
}
function input(name: string, value: string) {
  const field = view.dom.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field;
}
function click(name: string) { view.dom.querySelector<HTMLButtonElement>(`button[name="${name}"]`)!.click(); }
afterEach(() => { view?.destroy(); document.body.replaceChildren(); });

it('updates the query on input, including paste, and replaces with undo support', () => {
  start();
  input('search', 'cat');
  input('replace', 'dog');
  expect(getSearchQuery(view.state)).toMatchObject({ search: 'cat', replace: 'dog' });
  click('replaceAll');
  expect(view.state.doc.toString()).toBe('dog dog dog');
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe('cat Cat cat');
});

it('synchronizes external queries and match options and flags invalid expressions', () => {
  start();
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'Cat', caseSensitive: true, literal: true })) });
  expect(view.dom.querySelector<HTMLInputElement>('[name="search"]')!.value).toBe('Cat');
  expect(view.dom.querySelector<HTMLButtonElement>('[name="case"]')!.getAttribute('aria-pressed')).toBe('true');
  click('re');
  input('search', '[');
  expect(view.dom.querySelector('[name="search"]')!.getAttribute('aria-invalid')).toBe('true');
  expect(getSearchQuery(view.state).literal).toBe(true);
});

it('navigates with Enter and Shift+Enter and closes with Escape', () => {
  start();
  const field = input('search', 'cat');
  const key = (key: string, shiftKey = false) => field.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode: key === 'Enter' ? 13 : 27, shiftKey, bubbles: true, cancelable: true }));
  key('Enter');
  expect(view.state.selection.main.from).toBe(0);
  key('Enter');
  expect(view.state.selection.main.from).toBe(4);
  key('Enter', true);
  expect(view.state.selection.main.from).toBe(0);
  key('Escape');
  expect(view.dom.querySelector('.cm-search')).toBeNull();
});

it('omits replacement controls for read-only documents', () => {
  start(true);
  expect(view.dom.querySelector('[name="search"]')?.getAttribute('aria-label')).toBe('查找');
  expect(view.dom.querySelector('[name="replace"]')).toBeNull();
});

it('replaces a single match with Enter and selects the remaining matches', () => {
  start();
  input('search', 'cat');
  const replacement = input('replace', 'dog');
  click('next');
  replacement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
  expect(view.state.doc.toString()).toBe('cat Cat cat');
  replacement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(view.state.doc.toString()).toBe('dog Cat cat');
  click('next');
  expect(view.state.selection.main.from).toBe(8);
  click('prev');
  expect(view.state.selection.main.from).toBe(4);
  click('select');
  expect(view.state.selection.ranges.map(({ from, to }) => [from, to])).toEqual([[4, 7], [8, 11]]);
});
