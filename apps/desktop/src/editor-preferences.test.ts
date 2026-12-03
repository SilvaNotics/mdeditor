// @vitest-environment jsdom
import { indentUnit } from '@codemirror/language';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { insertBracket } from '@codemirror/autocomplete';
import { undo } from '@codemirror/commands';
import { expect, it } from 'vitest';
import { editorOptions, editorPreferences, editorState } from './editor';
import { defaultEditorPreferences, normalizeEditorPreferences } from './preferences';

it('normalizes loaded preferences with finite bounded numbers and valid option values', () => {
  expect(normalizeEditorPreferences(undefined)).toEqual(defaultEditorPreferences);
  expect(normalizeEditorPreferences({
    fontSize: 100, lineHeight: 0.5, lineWidth: Number.NaN, tabSize: 3,
    defaultMode: 'invalid', fontFamily: 'serif', autosave: false, spellcheck: 'true',
  })).toMatchObject({
    fontSize: 32, lineHeight: 1.2, lineWidth: 720, tabSize: 2,
    defaultMode: 'live', fontFamily: 'serif', autosave: false, spellcheck: false,
  });
});

it('loads code typography independently of body typography and rejects unknown fonts', () => {
  expect(normalizeEditorPreferences({
    fontFamily: 'serif', fontSize: 24, codeFontFamily: 'consolas', codeFontSize: 18,
  })).toMatchObject({ fontFamily: 'serif', fontSize: 24, codeFontFamily: 'consolas', codeFontSize: 18 });
  expect(normalizeEditorPreferences({ codeFontFamily: 'unknown', codeFontSize: 100 }))
    .toMatchObject({ codeFontFamily: 'mono', codeFontSize: 32 });
});

it('loads line number typography independently of code typography', () => {
  expect(normalizeEditorPreferences({
    codeFontSize: 20, lineNumberFontFamily: 'cascadia', lineNumberFontSize: 12,
  })).toMatchObject({ codeFontSize: 20, lineNumberFontFamily: 'cascadia', lineNumberFontSize: 12 });
  expect(normalizeEditorPreferences({ lineNumberFontFamily: 'unknown', lineNumberFontSize: 0 }))
    .toMatchObject({ lineNumberFontFamily: 'code', lineNumberFontSize: 10 });
});

it('reconfigures editing options while preserving document selection and undo history', () => {
  let state = editorState('alpha');
  state = state.update({ changes: { from: 5, insert: ' beta' }, selection: { anchor: 10 } }).state;
  const prefs = { ...defaultEditorPreferences, tabSize: 4 as const, insertSpaces: false, spellcheck: true };
  state = state.update({ effects: editorPreferences.reconfigure(editorOptions(prefs, true)) }).state;
  expect(state.doc.toString()).toBe('alpha beta');
  expect(state.selection.main.head).toBe(10);
  expect(state.facet(EditorState.tabSize)).toBe(4);
  expect(state.facet(indentUnit)).toBe('\t');
  expect(state.facet(EditorView.contentAttributes)).toContainEqual({ spellcheck: 'true' });
  expect(undo({ state, dispatch(transaction) { state = transaction.state; } })).toBe(true);
  expect(state.doc.toString()).toBe('alpha');
});

it('removes wrapping and changes spellcheck when preferences are updated', () => {
  let state = editorState('long line');
  expect(state.facet(EditorView.contentAttributes)).toContainEqual({ class: 'cm-lineWrapping' });
  state = state.update({ effects: editorPreferences.reconfigure(editorOptions({
    ...defaultEditorPreferences, lineWrapping: false, spellcheck: true,
  }, false)) }).state;
  expect(state.facet(EditorView.contentAttributes)).not.toContainEqual({ class: 'cm-lineWrapping' });
  expect(state.facet(EditorView.contentAttributes)).toContainEqual({ spellcheck: 'true' });
});

it('uses the selected indentation unit for Tab', () => {
  for (const [insertSpaces, expected] of [[true, '    alpha'], [false, '\talpha']] as const) {
    let state = editorState('alpha');
    state = state.update({ effects: editorPreferences.reconfigure(editorOptions({
      ...defaultEditorPreferences, tabSize: 4, insertSpaces,
    }, true)) }).state;
    const tab = state.facet(keymap).flat().find((binding) => binding.key === 'Tab')!;
    const view = {
      get state() { return state; },
      dispatch(spec: TransactionSpec) { state = state.update(spec).state; },
    } as unknown as EditorView;
    expect(tab.run!(view)).toBe(true);
    expect(state.doc.toString()).toBe(expected);
  }
});

it('deletes both automatically paired brackets with Backspace', () => {
  const view = new EditorView({ state: editorState('') });
  try {
    view.dispatch(insertBracket(view.state, '(')!);
    expect(view.state.doc.toString()).toBe('()');
    expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key: 'Backspace' }), 'editor')).toBe(true);
    expect(view.state.doc.toString()).toBe('');
  } finally {
    view.destroy();
  }
});
