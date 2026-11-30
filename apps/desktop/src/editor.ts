import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';

import { markdownSupport } from './markdown-structure';

export const presentation = new Compartment();

export function editorState(text: string) {
  return EditorState.create({ doc: text, extensions: [
    drawSelection(), history(), markdownSupport, presentation.of(sourcePresentation),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    EditorView.lineWrapping,
  ] });
}

export const sourcePresentation = [lineNumbers(), highlightActiveLine(), syntaxHighlighting(defaultHighlightStyle),
  EditorView.contentAttributes.of({ 'aria-label': 'Markdown source' })];
