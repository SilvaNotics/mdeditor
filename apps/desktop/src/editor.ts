import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, type Text } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';

export interface EditorStatus {
  document: Text;
  line: number;
  column: number;
}

export function editorState(text: string, onChange: (status: EditorStatus) => void) {
  return EditorState.create({ doc: text, extensions: [
    lineNumbers(), drawSelection(), highlightActiveLine(), history(),
    markdown(), syntaxHighlighting(defaultHighlightStyle),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ 'aria-label': 'Markdown source' }),
    EditorView.updateListener.of(({ docChanged, selectionSet, state }) => {
      if (!docChanged && !selectionSet) return;
      const position = state.selection.main.head;
      const line = state.doc.lineAt(position);
      onChange({ document: state.doc, line: line.number, column: position - line.from + 1 });
    }),
  ] });
}
