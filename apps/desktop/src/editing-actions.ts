import { redo, undo } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, type StateCommand } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';
import { Bold, Code2, FileCode2, Heading1, Heading2, Heading3, Highlighter, Italic, Link2, List, ListOrdered, ListTodo, Minus, Quote, Redo2, Search, Strikethrough, Undo2, type LucideIcon } from 'lucide-react';
import { translate, type Language, type Message } from './locale';
import { createSearchPanel } from './search-panel';

const inlineNodes: Record<string, string> = { '**': 'StrongEmphasis', '*': 'Emphasis', '~~': 'Strikethrough', '`': 'InlineCode', '==': 'MarkSpan' };

/** One parsed span must contain the whole selection, including any selected delimiters. */
function inlineSpan(state: EditorState, from: number, to: number, name: string) {
  const tree = ensureSyntaxTree(state, to, 50) ?? syntaxTree(state);
  const cursor = tree.resolveInner(from, 1).cursor();
  do {
    const node = cursor.node;
    if (node.name === name && node.from <= from && node.to >= to
        && (from !== to || from > node.from && to < node.to)) return node;
    // Selecting ***text*** includes the outer emphasis marks as well as the inner bold span.
    if (Object.values(inlineNodes).includes(node.name) && node.from === from && node.to === to
        && node.firstChild && node.lastChild) {
      return inlineSpan(state, node.firstChild.to, node.lastChild.from, name);
    }
  } while (cursor.parent());
  return null;
}

function wrap(prefix: string, suffix = prefix): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const edit = state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to);
      const nodeName = inlineNodes[prefix];
      const span = nodeName ? inlineSpan(state, range.from, range.to, nodeName) : null;
      if (span?.firstChild && span.lastChild) {
        const changes = state.changes([
          { from: span.firstChild.from, to: span.firstChild.to },
          { from: span.lastChild.from, to: span.lastChild.to },
        ]);
        return { changes, range: range.map(changes) };
      }
      // A freshly inserted empty pair has no parsed span yet. A second click still cancels it.
      if (range.empty && prefix === suffix && prefix !== '`' && range.from >= prefix.length
          && state.sliceDoc(range.from - prefix.length, range.from) === prefix
          && state.sliceDoc(range.to, range.to + suffix.length) === suffix) {
        const from = range.from - prefix.length;
        return { changes: { from, to: range.to + suffix.length, insert: '' }, range: EditorSelection.cursor(from) };
      }
      if (!inlineNodes[prefix] && !range.empty && selected.startsWith(prefix) && selected.endsWith(suffix)
          && selected.length >= prefix.length + suffix.length) {
        const insert = selected.slice(prefix.length, selected.length - suffix.length);
        return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.range(range.from, range.from + insert.length) };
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

type EditItem = { label: Message; command: Command; shortcut?: string; level?: number; icon: LucideIcon };

export type BlockKind = 'heading1' | 'heading2' | 'heading3' | 'quote' | 'bullets' | 'numbers' | 'tasks';

const headingMark = /^(#{1,6})\s+/;
const quoteMark = /^>\s?/;
const taskMark = /^[-+*]\s+\[[ xX]\]\s+/;
const bulletMark = /^[-+*]\s+/;
const numberMark = /^\d+[.)]\s+/;
const blockMark = /^(?:#{1,6}\s+|>\s?|[-+*]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;

function blockPrefix(kind: BlockKind, index: number): string {
  if (kind === 'heading1') return '# ';
  if (kind === 'heading2') return '## ';
  if (kind === 'heading3') return '### ';
  if (kind === 'quote') return '> ';
  if (kind === 'numbers') return `${index + 1}. `;
  if (kind === 'tasks') return '- [ ] ';
  return '- ';
}

function sameBlock(text: string, kind: BlockKind): boolean {
  if (kind.startsWith('heading')) return headingMark.exec(text)?.[0] === blockPrefix(kind, 0);
  if (kind === 'quote') return quoteMark.test(text);
  if (kind === 'tasks') return taskMark.test(text);
  if (kind === 'bullets') return bulletMark.test(text) && !taskMark.test(text);
  return numberMark.test(text);
}

/**
 * Applies a block prefix to every selected line, replacing any other block prefix cheaply enough
 * that a heading can become a list item in one action. Clicking the format the line already has
 * removes it.
 */
export function toggleBlock(kind: BlockKind): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const affected = new Set<number>();
    for (const range of state.selection.ranges) {
      const first = state.doc.lineAt(range.from).number;
      const last = state.doc.lineAt(range.empty ? range.to : range.to - 1).number;
      for (let n = first; n <= last; n++) affected.add(n);
    }
    const lines = [...affected].sort((left, right) => left - right).map((n) => state.doc.line(n));
    const remove = lines.every((line) => sameBlock(line.text.trimStart(), kind));
    let counter = 0;
    const changes = lines.map((line) => {
      const indent = /^\s*/.exec(line.text)![0].length;
      const from = line.from + indent;
      const previous = blockMark.exec(line.text.slice(indent))?.[0] ?? '';
      if (line.text.trim()) counter += 1;
      const prefix = kind === 'numbers' ? `${Math.max(1, counter)}. ` : blockPrefix(kind, counter - 1);
      return { from, to: from + previous.length, insert: remove ? '' : prefix };
    });
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
}

export const headingCommands: Record<1 | 2 | 3, StateCommand> = {
  1: toggleBlock('heading1'),
  2: toggleBlock('heading2'),
  3: toggleBlock('heading3'),
};

export const quoteCommand = toggleBlock('quote');
export const bulletCommand = toggleBlock('bullets');
export const numberCommand = toggleBlock('numbers');
export const taskCommand = toggleBlock('tasks');

export const inlineCommands = {
  bold: wrap('**'),
  italic: wrap('*'),
  strikethrough: wrap('~~'),
  code: wrap('`'),
  highlight: wrap('=='),
  link: wrap('[', '](https://)'),
} as const;

export const codeBlockCommand = block('```\n', '\n```');
export const dividerCommand = block('\n---\n');
export const imageCommand: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const edit = state.changeByRange((range) => ({
    changes: { from: range.from, to: range.to, insert: '![alt](url)' },
    range: EditorSelection.range(range.from + 2, range.from + 5),
  }));
  dispatch(state.update(edit, { scrollIntoView: true, userEvent: 'input' }));
  return true;
};

export interface FormatState {
  heading: 0 | 1 | 2 | 3;
  quote: boolean;
  list: 'bullets' | 'numbers' | 'tasks' | null;
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  code: boolean;
  highlight: boolean;
  link: boolean;
}

/** The formatting the Format menu should tick for the current selection. */
export function formatState(state: EditorState): FormatState {
  const range = state.selection.main;
  const line = state.doc.lineAt(range.from);
  const text = line.text;
  const offset = range.from - line.from;
  const end = Math.max(offset, Math.min(range.to - line.from, text.length));
  const heading = /^(#{1,6})\s+/.exec(text)?.[1]?.length ?? 0;
  return {
    heading: (heading >= 1 && heading <= 3 ? heading : 0) as FormatState['heading'],
    quote: quoteMark.test(text),
    list: taskMark.test(text) ? 'tasks'
      : bulletMark.test(text) ? 'bullets'
      : numberMark.test(text) ? 'numbers'
      : null,
    bold: Boolean(inlineSpan(state, range.from, range.to, 'StrongEmphasis')),
    italic: Boolean(inlineSpan(state, range.from, range.to, 'Emphasis')),
    strikethrough: Boolean(inlineSpan(state, range.from, range.to, 'Strikethrough')),
    code: Boolean(inlineSpan(state, range.from, range.to, 'InlineCode')),
    highlight: Boolean(inlineSpan(state, range.from, range.to, 'MarkSpan')),
    link: /\[[^\]]*\]\([^)]*\)/.test(text.slice(offset, end))
      || (text.slice(Math.max(0, offset - 1), offset) === '[' && text.slice(end, end + 2) === ']('),
  };
}

/** Inserts a pipe table of `rows` total rows (header included) and `cols` columns. */
export function insertTable(rows: number, cols: number): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const width = Math.max(1, Math.min(10, cols));
    const height = Math.max(1, Math.min(20, rows));
    const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
    const empty = Array.from({ length: width }, () => '  ');
    const lines = [line(empty), line(Array.from({ length: width }, () => '---'))];
    for (let row = 1; row < height; row += 1) lines.push(line(empty));
    const edit = state.changeByRange((range) => {
      const current = state.doc.lineAt(range.from);
      const previous = current.number > 1 ? state.doc.line(current.number - 1) : null;
      const atStart = range.from === current.from;
      const before = atStart ? (previous?.length ? '\n\n' : '') : '\n\n';
      const insert = before + lines.join('\n') + '\n\n';
      const anchor = range.from + before.length + 2;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.cursor(anchor),
      };
    });
    dispatch(state.update(edit, { scrollIntoView: true, userEvent: 'input' }));
    return true;
  };
}

export const editItems: EditItem[][] = [
  [{ label: 'undo', command: undo, shortcut: 'Mod-z', icon: Undo2 }, { label: 'redo', command: redo, shortcut: 'Mod-Shift-z', icon: Redo2 },
    { label: 'findReplace', command: openSearchPanel, shortcut: 'Mod-f', icon: Search }],
  [{ label: 'bold', command: inlineCommands.bold, shortcut: 'Mod-b', icon: Bold }, { label: 'italic', command: inlineCommands.italic, shortcut: 'Mod-i', icon: Italic },
    { label: 'highlight', command: inlineCommands.highlight, icon: Highlighter },
    { label: 'strikethrough', command: inlineCommands.strikethrough, icon: Strikethrough }, { label: 'inlineCode', command: inlineCommands.code, icon: Code2 },
    { label: 'link', command: inlineCommands.link, shortcut: 'Mod-k', icon: Link2 }],
  [1, 2, 3].map((level) => ({ label: 'heading', level, command: headingCommands[level as 1 | 2 | 3],
    icon: [Heading1, Heading2, Heading3][level - 1]! })),
  [{ label: 'quote', command: quoteCommand, icon: Quote }, { label: 'bullets', command: bulletCommand, icon: List },
    { label: 'numbers', command: numberCommand, icon: ListOrdered },
    { label: 'tasks', command: taskCommand, icon: ListTodo }, { label: 'codeBlock', command: codeBlockCommand, icon: FileCode2 },
    { label: 'divider', command: dividerCommand, icon: Minus }],
];

export const editingTools = [search({ createPanel: createSearchPanel }), keymap.of([
  ...editItems[1]!.flatMap(({ shortcut, command }) => shortcut ? [{ key: shortcut, run: command, preventDefault: true }] : []),
  ...searchKeymap,
])];
export const editorLanguage = new Compartment();

export function editorPhrases(language: Language) {
  const pairs = {
    Find: 'find', Replace: 'replace', replace: 'replace', 'replace all': 'replaceAll', next: 'next', previous: 'previous',
    all: 'all', 'select matches': 'selectAll', 'match case': 'matchCase', regexp: 'regexp', 'by word': 'wholeWord', close: 'close',
  } as const;
  return EditorState.phrases.of(Object.fromEntries(Object.entries(pairs).map(([original, key]) => [original, translate(language, key)])));
}
