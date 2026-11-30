import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

export interface FileInfo { id: number; name: string; path: string }
export interface OpenedFile { file: FileInfo; text: string }
interface DirectoryEntry { name: string; directory: boolean }
export interface Folder { name: string; entries: DirectoryEntry[] }

interface TreeActions {
  disabled: boolean;
  refresh: number;
  onOpen: (parts: string[]) => void;
  onError: (error: string) => void;
}

function Directory({ parts, disabled, refresh, onOpen, onError }: TreeActions & { parts: string[] }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<DirectoryEntry[] | null>(null);
  const [loaded, setLoaded] = useState(-1);
  const request = useRef(0);

  function load() {
    const id = ++request.current;
    void invoke<DirectoryEntry[]>('list_workspace', { parts }).then((items) => {
      if (id !== request.current) return;
      setEntries(items);
      setLoaded(refresh);
    }).catch((error) => {
      if (id === request.current) onError(String(error));
    });
  }

  // A tree refresh remounts the root. Other tab actions leave expanded folders alone.
  return <li>
    <button className="tree-item" aria-expanded={open} disabled={disabled} onClick={() => {
      if (!open && loaded !== refresh) load();
      setOpen(!open);
    }}>
      <span aria-hidden="true">{open ? '⌄' : '›'}</span>{parts.at(-1)}
    </button>
    {open && (entries ? (entries.length
      ? <Entries entries={entries} parent={parts} {...{ disabled, refresh, onOpen, onError }} />
      : <p className="tree-hint">No Markdown files</p>) : <p className="tree-hint">Loading…</p>)}
  </li>;
}

function Entries({ entries, parent, ...actions }: TreeActions & { entries: DirectoryEntry[]; parent: string[] }) {
  return <ul className="tree-list">{entries.map(({ name, directory }) => {
    const parts = [...parent, name];
    return directory ? <Directory key={name} parts={parts} {...actions} /> : <li key={name}>
      <button className="tree-item" title={name} disabled={actions.disabled} onClick={() => actions.onOpen(parts)}>
        <span aria-hidden="true">·</span>{name}
      </button>
    </li>;
  })}</ul>;
}

export function FileTree({ folder, onPick, onRefresh, ...actions }: TreeActions & {
  folder: Folder | null;
  onPick: () => void;
  onRefresh: () => void;
}) {
  return <aside className="file-tree" aria-label="Files">
    <header className="sidebar-header"><strong title={folder?.name}>{folder?.name ?? 'Files'}</strong>
      <button title="Open folder" aria-label="Open folder" disabled={actions.disabled} onClick={onPick}>Folder…</button>
      {folder && <button title="Refresh folder" aria-label="Refresh folder" disabled={actions.disabled} onClick={onRefresh}>↻</button>}
    </header>
    <div className="tree-scroll">{folder
      ? folder.entries.length > 0
        ? <Entries key={actions.refresh} entries={folder.entries} parent={[]} {...actions} />
        : <p className="tree-hint">No Markdown files</p>
      : <p className="tree-hint">Open a folder to browse Markdown files.</p>}
    </div>
  </aside>;
}
