import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';

import { headingFolding } from './folding';
import { markdownSupport } from './markdown-structure';
import { editingTools, editorLanguage, editorPhrases } from './editing-actions';
import { defaultEditorPreferences, type EditorPreferences } from './preferences';

export const presentation = new Compartment();
export const editorPreferences = new Compartment();

export function editorOptions(preferences: EditorPreferences, source: boolean): Extension[] {
  return [
    preferences.lineWrapping ? EditorView.lineWrapping : [],
    source && preferences.lineNumbers ? lineNumbers() : [],
    source && preferences.activeLine ? highlightActiveLine() : [],
    EditorState.tabSize.of(preferences.tabSize),
    indentUnit.of(preferences.insertSpaces ? ' '.repeat(preferences.tabSize) : '\t'),
    EditorView.contentAttributes.of({ spellcheck: String(preferences.spellcheck) }),
    keymap.of([indentWithTab, ...(preferences.autoCloseBrackets ? closeBracketsKeymap : [])]),
    preferences.autoCloseBrackets ? closeBrackets() : [],
  ];
}

export function editorState(text: string) {
  return EditorState.create({ doc: text, extensions: [
    drawSelection(), history(), markdownSupport, presentation.of(sourcePresentation), editingTools, editorLanguage.of(editorPhrases('en')), headingFolding(),
    editorPreferences.of(editorOptions(defaultEditorPreferences, true)),
    keymap.of([...defaultKeymap, ...historyKeymap]),
  ] });
}

export const sourcePresentation = [syntaxHighlighting(HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--syntax-keyword)' },
  { tag: [tags.string, tags.regexp], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.bool, tags.atom, tags.attributeName, tags.variableName], color: 'var(--syntax-value)' },
  { tag: tags.comment, color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.typeName], color: 'var(--syntax-function)' },
  { tag: tags.heading, color: 'var(--heading)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: [tags.link, tags.url], color: 'var(--link)' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.monospace, color: 'var(--syntax-string)' },
]))];
