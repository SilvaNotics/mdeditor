import { foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language';
import type { EditorState, StateEffect, Transaction } from '@codemirror/state';
import { sections } from './folding';

/** A heading fold remembered by line number and text, so a file edited outside skips the stale fold. */
export interface SessionFolds {
  line: number;
  text: string;
}

export interface SessionWindow {
  width: number;
  height: number;
  maximized: boolean;
  /** Width and height describe the normal window, including when it is currently maximized. */
  normal?: boolean;
}

/**
 * What the editor had on screen when it last closed. It lives in its own small file beside
 * `settings.json`, because it changes on every tab, fold and window move while preferences only
 * change when the user chooses something.
 */
export interface Session {
  version: 1;
  /** The open folder, or `null` when the editor was used without one. */
  folder: string | null;
  /** Open folder-tree branches, as `parts.join('\u0000')`. */
  expanded: string[];
  showFiles: boolean;
  showOutline: boolean;
  filesWidth: number | null;
  outlineWidth: number | null;
  /** Paths of the open files, in tab order. Untitled notes are not part of a session. */
  tabs: string[];
  /** Index into `tabs` of the tab that was active. */
  active: number;
  window: SessionWindow;
  /** Folded sections per file path. */
  folds: Record<string, SessionFolds[]>;
}

const MAX_TABS = 100;
const MAX_EXPANDED = 500;
const MAX_FOLDS = 500;

function readSize(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Reads the session file. A corrupt or foreign file is ignored instead of failing the launch. */
export function parseSession(raw: string | null | undefined): Session | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const data = value as Record<string, unknown>;
  if (data.version !== 1) return null;
  const expanded = Array.isArray(data.expanded)
    ? data.expanded.filter((part): part is string => typeof part === 'string').slice(0, MAX_EXPANDED)
    : [];
  const tabs = Array.isArray(data.tabs)
    ? data.tabs.filter((path): path is string => typeof path === 'string').slice(0, MAX_TABS)
    : [];
  const folds: Record<string, SessionFolds[]> = {};
  if (data.folds && typeof data.folds === 'object') {
    for (const [path, records] of Object.entries(data.folds as Record<string, unknown>)) {
      if (!Array.isArray(records)) continue;
      folds[path] = records.flatMap((record) => {
        if (!record || typeof record !== 'object') return [];
        const { line, text } = record as Record<string, unknown>;
        return typeof line === 'number' && Number.isInteger(line) && line > 0 && typeof text === 'string'
          ? [{ line, text }]
          : [];
      }).slice(0, MAX_FOLDS);
    }
  }
  const active = typeof data.active === 'number' && Number.isInteger(data.active) ? data.active : 0;
  const window = data.window && typeof data.window === 'object' ? data.window as Record<string, unknown> : {};
  return {
    version: 1,
    folder: typeof data.folder === 'string' && data.folder ? data.folder : null,
    expanded,
    showFiles: typeof data.showFiles === 'boolean' ? data.showFiles : true,
    showOutline: typeof data.showOutline === 'boolean' ? data.showOutline : true,
    filesWidth: readSize(data.filesWidth),
    outlineWidth: readSize(data.outlineWidth),
    tabs,
    active: Math.max(0, Math.min(active, Math.max(0, tabs.length - 1))),
    window: {
      width: readSize(window.width) ?? 0,
      height: readSize(window.height) ?? 0,
      maximized: window.maximized === true,
      ...(window.normal === true ? { normal: true } : {}),
    },
    folds,
  };
}

/** Folded sections of a document, for writing into the session. */
export function foldsOf(state: EditorState): SessionFolds[] {
  const folds: SessionFolds[] = [];
  foldedRanges(state).between(0, state.doc.length, (from) => {
    const line = state.doc.lineAt(from);
    folds.push({ line: line.number, text: line.text });
  });
  return folds;
}

/**
 * Rebuilds the remembered folds on an opened document. A fold is only restored when the heading is
 * still at the same line with the same text and still has a body — the file may have changed while
 * the editor was closed.
 */
export function restoreFolds(state: EditorState, records: SessionFolds[] | undefined): EditorState {
  if (!records?.length) return state;
  // Every section is resolved in one walk; asking per record re-parsed the whole document for
  // each of the (up to 500) remembered folds.
  const byLine = new Map<number, { from: number; to: number }>();
  for (const section of sections(state)) {
    if (section.to > section.from) byLine.set(section.line, section);
  }
  const effects: StateEffect<unknown>[] = [];
  for (const record of records) {
    if (record.line < 1 || record.line > state.doc.lines) continue;
    const line = state.doc.line(record.line);
    if (line.text !== record.text) continue;
    const section = byLine.get(line.from);
    if (!section) continue;
    effects.push(foldEffect.of({ from: section.from, to: section.to }));
  }
  return effects.length ? state.update({ effects }).state : state;
}

/** True when a transaction folds or unfolds something, so the page knows to remember the file. */
export function foldsChanged(transactions: readonly Transaction[]) {
  return transactions.some((transaction) =>
    transaction.effects.some((effect) => effect.is(foldEffect) || effect.is(unfoldEffect)));
}
