import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, FilePlus2, FileText, Folder as FolderIcon, FolderMinus, FolderOpen, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from './locale';

export interface FileInfo { id: number; name: string; path: string }
export interface OpenedFile { file: FileInfo; text: string }
interface DirectoryEntry { name: string; directory: boolean }
export interface Folder { name: string; path: string; entries: DirectoryEntry[] }

export function workspaceParts(root: string, file: string) {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(root);
  const windowPath = (path: string) => path.replaceAll('\\', '/');
  const base = (windows ? windowPath(root) : root).replace(/\/$/, '') + '/';
  const full = windows ? windowPath(file) : file;
  const under = windows ? full.toLowerCase().startsWith(base.toLowerCase()) : full.startsWith(base);
  return under ? full.slice(base.length).split('/') : null;
}

interface TreeActions {
  disabled: boolean;
  activeParts: string[] | null;
  onOpen: (parts: string[], preview?: boolean) => void;
  onError: (error: string) => void;
  /** Open folder branches, keyed by `parts.join('\u0000')`. */
  expanded: ReadonlySet<string>;
  onToggleFolder: (parts: string[]) => void;
}

function Directory({ parts, actions }: { parts: string[]; actions: TreeActions }) {
  const t = useTranslation();
  const { expanded } = actions;
  const key = parts.join('\u0000');
  const open = expanded.has(key);
  const [entries, setEntries] = useState<DirectoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // The effect must not restart when the parent re-renders with a new `parts` array or a new
  // `actions` object, or its cleanup cancels the in-flight request while `loading` keeps it from
  // starting again. Read the newest values through refs instead.
  const latest = useRef({ parts, onError: actions.onError, loading: false });
  latest.current.parts = parts;
  latest.current.onError = actions.onError;

  // Loading follows the open state instead of the click, so a branch that was restored open still
  // fills in. `failed` stops a missing or unreadable folder from retrying on every render.
  useEffect(() => {
    if (!open || entries || failed || latest.current.loading) return;
    latest.current.loading = true;
    setLoading(true);
    void invoke<DirectoryEntry[]>('list_workspace', { parts: latest.current.parts })
      .then((list) => { setEntries(list); })
      .catch((error) => { setFailed(true); latest.current.onError(String(error)); })
      .finally(() => { latest.current.loading = false; setLoading(false); });
  }, [open, entries, failed, key]);

  return <li>
    <button className="tree-item tree-folder" title={parts.at(-1)} aria-expanded={open} disabled={actions.disabled}
      onClick={() => actions.onToggleFolder(parts)}>
      <ChevronRight size={12} className="tree-chevron" aria-hidden="true" />
      {open ? <FolderOpen size={16} aria-hidden="true" /> : <FolderIcon size={16} aria-hidden="true" />}
      <span className="tree-label">{parts.at(-1)}</span>
    </button>
    {open && (entries?.length ? <Entries entries={entries} parent={parts} actions={actions} />
      : <p className="tree-hint">{t(loading ? 'loading' : 'noFiles')}</p>)}
  </li>;
}

function Entries({ entries, parent, actions }: { entries: DirectoryEntry[]; parent: string[]; actions: TreeActions }) {
  return <ul className="tree-list">{entries.map(({ name, directory }) => {
    const parts = [...parent, name];
    const current = parts.length === actions.activeParts?.length && parts.every((part, index) => part === actions.activeParts?.[index]);
    return directory ? <Directory key={name} parts={parts} actions={actions} /> : <li key={name}>
      <button className="tree-item tree-file" title={name} disabled={actions.disabled} aria-current={current ? 'page' : undefined}
        onClick={() => actions.onOpen(parts)} onDoubleClick={() => actions.onOpen(parts, false)}>
        <FileText size={15} aria-hidden="true" /><span className="tree-label">{name}</span>
      </button>
    </li>;
  })}</ul>;
}

export function FileTree({ folder, hidden, refresh, footer, resize, onNew, onPick, onRefresh, onClose, ...actions }: TreeActions & {
  folder: Folder | null;
  hidden: boolean;
  refresh: number;
  footer: ReactNode;
  resize: ReactNode;
  onNew: () => void;
  onPick: () => void;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const t = useTranslation();
  return <aside id="file-sidebar" className="file-tree" aria-label={t('files')} hidden={hidden}>
    {resize}
    <button className="workspace-picker" title={folder?.path ?? t('openFolder')} aria-label={folder ? t('changeFolder', { name: folder.name }) : t('openFolder')}
      disabled={actions.disabled} onClick={onPick}>
      <span className="workspace-icon"><FolderOpen size={17} aria-hidden="true" /></span>
      <span className="workspace-name">{folder?.name ?? `${t('openFolder')}…`}</span>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
    <header className="sidebar-header">
      <h2>{t('files')}</h2>
      <button className="icon-button" type="button" title={t('newNote')} aria-label={t('newNote')} disabled={actions.disabled} onClick={onNew}>
        <FilePlus2 size={15} aria-hidden="true" />
      </button>
      {folder && <button className="icon-button" type="button" title={t('refreshFolder')} aria-label={t('refreshFolder')} disabled={actions.disabled} onClick={onRefresh}>
        <RefreshCw size={14} aria-hidden="true" />
      </button>}
      {folder && <button className="icon-button" type="button" title={t('closeFolder')} aria-label={t('closeFolder')}
        disabled={actions.disabled} onClick={onClose}>
        <FolderMinus size={15} aria-hidden="true" />
      </button>}
    </header>
    <div className="tree-scroll">{folder?.entries?.length
      ? <Entries key={refresh} entries={folder.entries} parent={[]} actions={actions} />
      : folder && <p className="tree-hint">{t('noFiles')}</p>}
    </div>
    <footer className="sidebar-footer">{footer}</footer>
  </aside>;
}
