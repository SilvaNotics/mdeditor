import { redo, undo } from '@codemirror/commands';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, type StateCommand } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import { translate, type Language, type Message } from './locale';

function wrap(prefix: string, suffix = prefix): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const edit = state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to);
      if (!range.empty && selected.startsWith(prefix) && selected.endsWith(suffix)
          && selected.length >= prefix.length + suffix.length) {
        const insert = selected.slice(prefix.length, selected.length - suffix.length);
        return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.range(range.from, range.from + insert.length) };
      }
      if (prefix === suffix && prefix !== '`' && range.from >= prefix.length
          && state.sliceDoc(range.from - prefix.length, range.from) === prefix
          && state.sliceDoc(range.to, range.to + suffix.length) === suffix) {
        const from = range.from - prefix.length;
        return { changes: { from, to: range.to + suffix.length, insert: selected },
          range: EditorSelection.range(from, from + selected.length) };
      }
      const start = range.from + prefix.length;
      return {
        changes: { from: range.from, to: range.to, insert: prefix + selected + suffix },
        range: EditorSelection.range(start, start + selected.length),
      };
    });
    dispatch(state.update(edit, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
}

function formatLines(prefix: (index: number) => string, existing: RegExp): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const affected = new Set<number>();
    for (const range of state.selection.ranges) {
      const first = state.doc.lineAt(range.from).number;
      const last = state.doc.lineAt(range.empty ? range.to : range.to - 1).number;
      for (let n = first; n <= last; n++) affected.add(n);
    }
    const lines = [...affected].sort((left, right) => left - right).map((n) => state.doc.line(n));
    const formatted = lines.every((line, index) => existing.exec(line.text.trimStart())?.[0] === prefix(index));
    const changes = lines.map((line, index) => {
      const indent = /^\s*/.exec(line.text)![0].length;
      const from = line.from + indent;
      const previous = existing.exec(line.text.slice(indent))?.[0] ?? '';
      return { from, to: from + previous.length, insert: formatted ? '' : prefix(index) };
    });
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
}

function block(before: string, after = ''): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const edit = state.changeByRange((range) => {
      const start = state.doc.lineAt(range.from);
      const end = state.doc.lineAt(range.to);
      const left = (range.from !== start.from || start.number > 1 && state.doc.line(start.number - 1).length) ? '\n\n' : '';
      const right = (range.to !== end.to || end.number < state.doc.lines && state.doc.line(end.number + 1).length) ? '\n\n' : '';
      const selected = state.sliceDoc(range.from, range.to);
      const anchor = range.from + left.length + before.length;
      return { changes: { from: range.from, to: range.to, insert: left + before + selected + after + right },
        range: EditorSelection.range(anchor, anchor + selected.length) };
    });
    dispatch(state.update(edit, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
}

const listMark = /^(?:[-+*]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;
type EditItem = { label: Message; command: Command; shortcut?: string; level?: number };
export const editItems: EditItem[][] = [
  [{ label: 'undo', command: undo, shortcut: 'Mod-z' }, { label: 'redo', command: redo, shortcut: 'Mod-Shift-z' },
    { label: 'findReplace', command: openSearchPanel, shortcut: 'Mod-f' }],
  [{ label: 'bold', command: wrap('**'), shortcut: 'Mod-b' }, { label: 'italic', command: wrap('*'), shortcut: 'Mod-i' },
    { label: 'strikethrough', command: wrap('~~') }, { label: 'inlineCode', command: wrap('`') },
    { label: 'link', command: wrap('[', '](https://)'), shortcut: 'Mod-k' }],
  [1, 2, 3].map((level) => ({ label: 'heading', level, command: formatLines(() => '#'.repeat(level) + ' ', /^#{1,6}(?:\s+|$)/) })),
  [{ label: 'quote', command: formatLines(() => '> ', /^>\s?/) }, { label: 'bullets', command: formatLines(() => '- ', listMark) },
    { label: 'numbers', command: formatLines((index) => `${index + 1}. `, listMark) },
    { label: 'tasks', command: formatLines(() => '- [ ] ', listMark) }, { label: 'codeBlock', command: block('```\n', '\n```') },
    { label: 'divider', command: block('\n---\n') }],
];

export const editingTools = [search(), keymap.of([
  ...editItems[1]!.flatMap(({ shortcut, command }) => shortcut ? [{ key: shortcut, run: command, preventDefault: true }] : []),
  ...searchKeymap,
])];
export const editorLanguage = new Compartment();

export function editorPhrases(language: Language) {
  const pairs = {
    Find: 'find', Replace: 'replace', replace: 'replace', 'replace all': 'replaceAll', next: 'next', previous: 'previous',
    all: 'all', 'match case': 'matchCase', regexp: 'regexp', 'by word': 'wholeWord', close: 'close',
  } as const;
  return EditorState.phrases.of(Object.fromEntries(Object.entries(pairs).map(([original, key]) => [original, translate(language, key)])));
}
