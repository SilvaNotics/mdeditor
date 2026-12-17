import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronRight, FilePlus2, FileText, Folder as FolderIcon, FolderMinus, FolderOpen, FolderPlus,
  Pencil, RefreshCw, SquareArrowOutUpRight, Trash2,
} from 'lucide-react';
import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useTranslation, type Message } from './locale';

export interface FileInfo { id: number; name: string; path: string }
export interface OpenedFile { file: FileInfo; text: string }
interface DirectoryEntry { name: string; directory: boolean }
export interface Folder { name: string; path: string; entries: DirectoryEntry[] }

/** What a workspace mutation did to documents that were already open. */
export interface MutationResult { affectedTabs: FileInfo[]; closedIds: number[] }

export function workspaceParts(root: string, file: string) {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(root);
  const windowPath = (path: string) => path.replaceAll('\\', '/');
  const base = (windows ? windowPath(root) : root).replace(/\/$/, '') + '/';
  const full = windows ? windowPath(file) : file;
  const under = windows ? full.toLowerCase().startsWith(base.toLowerCase()) : full.startsWith(base);
  return under ? full.slice(base.length).split('/') : null;
}

const separatorOf = (root: string) => /^[a-z]:[\\/]|^\\\\/i.test(root) ? '\\' : '/';
const keyOf = (parts: string[]) => parts.join('\u0000');

/** Document labels leave off the extension shared by supported text files. */
export function displayName(name: string) {
  return name.replace(/\.(md|markdown|mdown|txt)$/i, '');
}

/** A new or renamed file stays openable: a bare name gets the editor's default extension. */
function markdownName(name: string, directory: boolean) {
  if (directory || /\.[^./\\]+$/.test(name)) return name;
  return `${name}.md`;
}

/** The absolute path of a tree entry, in the separator its folder uses. */
function fullPath(root: string, parts: string[]) {
  return root.replace(/[\\/]+$/, '') + separatorOf(root) + parts.join(separatorOf(root));
}

/** Two paths name the same entry; Windows does not distinguish case. */
function samePath(a: string, b: string) {
  const normalize = (value: string) => value.replaceAll('\\', '/').replace(/\/+$/, '');
  const left = normalize(a);
  const right = normalize(b);
  return /^[a-z]:/i.test(left) ? left.toLowerCase() === right.toLowerCase() : left === right;
}

// A 1x1 transparent PNG: the platform drag needs an image, and Markdown has no thumbnail.
const DRAG_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** The `data-drop-parts` attribute of a droppable element, if it names a folder. */
function parseParts(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every((part) => typeof part === 'string') ? value : null;
  } catch {
    return null;
  }
}

type EditMode = 'rename' | 'create-file' | 'create-folder';
interface EditState {
  mode: EditMode;
  /** Where a new entry is created; for a rename these are the entry's own parts. */
  parent: string[];
  initial: string;
  directory: boolean;
}

interface TreeState {
  disabled: boolean;
  activeParts: string[] | null;
  expanded: ReadonlySet<string>;
  selected: string | null;
  editing: EditState | null;
  dragging: string | null;
  dropTarget: string | null;
  onOpen: (parts: string[], preview?: boolean) => void;
  onToggleFolder: (parts: string[]) => void;
  onSelect: (key: string, directory: boolean) => void;
  onContextMenu: (event: React.MouseEvent, parts: string[], directory: boolean) => void;
  onBeginRename: (parts: string[], directory: boolean) => void;
  onBeginCreate: (parent: string[], directory: boolean) => void;
  onCommitEdit: (name: string) => void;
  onCancelEdit: () => void;
  /** Rows are moved with pointer events: WebView2 hands drags to the native layer, which leaves
   *  HTML5 dragstart/drop dead on Windows. */
  onRowPointerDown: (event: React.PointerEvent, parts: string[]) => void;
  onRowPointerMove: (event: React.PointerEvent) => void;
  onRowPointerUp: (event: React.PointerEvent) => void;
  onRowPointerCancel: () => void;
  /** True while a click must not act on the row it follows. */
  suppressedClick: () => boolean;
}

const TreeContext = createContext<TreeState | null>(null);

function useTree() {
  const tree = useContext(TreeContext);
  if (!tree) throw new Error('TreeContext is missing');
  return tree;
}

/** An inline name field, used for renaming and for naming a new entry. */
function NameEditor({ initial, directory, onCommit, onCancel }: {
  initial: string; directory: boolean; onCommit: (name: string) => void; onCancel: () => void;
}) {
  const t = useTranslation();
  const [value, setValue] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  // Committing twice — Enter then blur, or blur while the tree unmounts — must not run twice.
  const settled = useRef(false);

  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.focus();
    // Select the stem so typing replaces the name but keeps the extension, like other editors.
    const dot = directory ? -1 : initial.lastIndexOf('.');
    field.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [directory, initial]);

  function commit() {
    if (settled.current) return;
    settled.current = true;
    onCommit(value.trim());
  }

  return <li className="tree-editor">
    {directory ? <FolderIcon size={16} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
    <input ref={input} value={value} aria-label={t('entryName')} spellCheck={false}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
        else if (event.key === 'Escape') { event.preventDefault(); settled.current = true; onCancel(); }
      }}
      onBlur={commit} />
  </li>;
}

function Directory({ parts }: { parts: string[] }) {
  const t = useTranslation();
  const tree = useTree();
  const key = keyOf(parts);
  const open = tree.expanded.has(key);
  const [entries, setEntries] = useState<DirectoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // The effect must not restart when the parent re-renders with a new `parts` array, or its cleanup
  // cancels the in-flight request while `loading` keeps it from starting again. Read the newest
  // values through refs instead.
  const latest = useRef({ parts, loading: false });
  latest.current.parts = parts;

  // Loading follows the open state instead of the click, so a branch that was restored open still
  // fills in. `failed` stops a missing or unreadable folder from retrying on every render.
  useEffect(() => {
    if (!open || entries || failed || latest.current.loading) return;
    latest.current.loading = true;
    setLoading(true);
    void invoke<DirectoryEntry[]>('list_workspace', { parts: latest.current.parts })
      .then((list) => { setEntries(list); })
      .catch(() => { setFailed(true); })
      .finally(() => { latest.current.loading = false; setLoading(false); });
  }, [open, entries, failed, key]);

  const name = parts.at(-1) ?? '';
  const creating = tree.editing && tree.editing.mode !== 'rename' && keyOf(tree.editing.parent) === key;

  return <li>
    <button className="tree-item tree-folder" title={name} aria-expanded={open} disabled={tree.disabled}
      data-selected={tree.selected === key || undefined}
      data-drop-parts={JSON.stringify(parts)}
      data-drop-target={tree.dropTarget === key || undefined}
      data-dragging={tree.dragging === key || undefined}
      onClick={() => { if (tree.suppressedClick()) return; tree.onSelect(key, true); tree.onToggleFolder(parts); }}
      onContextMenu={(event) => tree.onContextMenu(event, parts, true)}
      onPointerDown={(event) => tree.onRowPointerDown(event, parts)}
      onPointerMove={tree.onRowPointerMove}
      onPointerUp={tree.onRowPointerUp}
      onPointerCancel={tree.onRowPointerCancel}
      onLostPointerCapture={tree.onRowPointerCancel}>
      <ChevronRight size={12} className="tree-chevron" aria-hidden="true" />
      {open ? <FolderOpen size={16} aria-hidden="true" /> : <FolderIcon size={16} aria-hidden="true" />}
      <span className="tree-label">{name}</span>
    </button>
    {(open || creating) && <ul className="tree-list" data-drop-parts={JSON.stringify(parts)}>
      {creating && tree.editing && <NameEditor initial={tree.editing.initial} directory={tree.editing.directory}
        onCommit={tree.onCommitEdit} onCancel={tree.onCancelEdit} />}
      {!open ? null : entries?.length
        ? <Entries entries={entries} parent={parts} />
        : <p className="tree-hint">{t(loading ? 'loading' : 'noFiles')}</p>}
    </ul>}
  </li>;
}

function Entries({ entries, parent }: { entries: DirectoryEntry[]; parent: string[] }) {
  const tree = useTree();
  return <>{entries.map(({ name, directory }) => {
    const parts = [...parent, name];
    const key = keyOf(parts);
    const renaming = tree.editing?.mode === 'rename' && keyOf(tree.editing.parent) === key;
    if (renaming && tree.editing) {
      return <NameEditor key={name} initial={tree.editing.initial} directory={tree.editing.directory}
        onCommit={tree.onCommitEdit} onCancel={tree.onCancelEdit} />;
    }
    if (directory) return <Directory key={name} parts={parts} />;
    const current = parts.length === tree.activeParts?.length
      && parts.every((part, index) => part === tree.activeParts?.[index]);
    return <li key={name}>
      <button className="tree-item tree-file" title={name} disabled={tree.disabled}
        aria-current={current ? 'page' : undefined}
        data-selected={tree.selected === key || undefined}
        onClick={() => { if (tree.suppressedClick()) return; tree.onSelect(key, false); tree.onOpen(parts); }}
        onDoubleClick={() => tree.onOpen(parts, false)}
        onContextMenu={(event) => tree.onContextMenu(event, parts, false)}
        data-dragging={tree.dragging === key || undefined}
        onPointerDown={(event) => tree.onRowPointerDown(event, parts)}
        onPointerMove={tree.onRowPointerMove}
        onPointerUp={tree.onRowPointerUp}
        onPointerCancel={tree.onRowPointerCancel}
        onLostPointerCapture={tree.onRowPointerCancel}>
        <FileText size={15} aria-hidden="true" /><span className="tree-label">{displayName(name)}</span>
      </button>
    </li>;
  })}</>;
}

function activePartsKey(parts: string[] | null): string {
  return parts ? parts.join('\u0000') : '';
}

interface MenuItem { label: Message; icon: ReactNode; action: () => void; danger?: boolean }

export function FileTree({ folder, hidden, refresh, footer, resize, onNew, onPick, onRefresh, onClose, onMutated, onError, onOpen, onFocusFolder, ...actions }: {
  folder: Folder | null;
  hidden: boolean;
  refresh: number;
  footer: ReactNode;
  resize: ReactNode;
  onNew: () => void;
  onPick: () => void;
  onRefresh: () => Promise<unknown>;
  onClose: () => void;
  onMutated: (result: MutationResult) => void;
  onError: (error: string) => void;
  disabled: boolean;
  activeParts: string[] | null;
  expanded: ReadonlySet<string>;
  onToggleFolder: (parts: string[]) => void;
  onOpen: (parts: string[], preview?: boolean) => void;
  /** The folder Import writes into: the selected branch, else the active note's folder, else root. */
  onFocusFolder: (parts: string[]) => void;
}) {
  const t = useTranslation();
  // What the header buttons and the context menu act on. A null selection follows the note being
  // edited; the empty area below the tree selects the workspace root.
  const [selection, setSelection] = useState<{ parts: string[]; directory: boolean } | null>(null);
  const selected = selection ? keyOf(selection.parts) : null;
  const [editing, setEditing] = useState<EditState | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; parts: string[]; directory: boolean } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ parts: string[]; name: string; directory: boolean } | null>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  // A move in progress. Pointer events are used instead of HTML5 drag and drop because WebView2
  // hands native drags to Tauri, which leaves dragstart/drop dead on Windows.
  const drag = useRef<{ from: string[]; key: string; x: number; y: number; active: boolean } | null>(null);
  const suppress = useRef(false);
  // The entry currently handed to the platform drag, so a drop back inside the tree is a move.
  const dragOut = useRef<{ path: string; parts: string[] } | null>(null);

  function outsideWindow(event: { clientX: number; clientY: number }) {
    return event.clientX < 0 || event.clientY < 0
      || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight;
  }

  /** Hands the gesture to the operating system, which copies the file where it is dropped. */
  async function startOsDrag(path: string) {
    try {
      // The plugin reports Cancel when the OS gesture ends without a drop. Without this the
      // origin stays armed, and the next external drag of the same file is mistaken for a move.
      const events = new Channel<{ result: 'Dropped' | 'Cancel' }>();
      events.onmessage = ({ result }) => {
        if (result === 'Cancel') dragOut.current = null;
      };
      await invoke('plugin:drag|start_drag', {
        item: [path],
        image: DRAG_ICON,
        options: { mode: 'copy' },
        onEvent: events,
      });
    } catch (error) {
      dragOut.current = null;
      onError(String(error));
    }
  }

  /** The folder under a viewport point: a branch row, or the empty area below the tree. */
  function dropTargetAt(x: number, y: number): { parts: string[] } | null {
    const hovered = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-parts]');
    if (!hovered || !scroll.current?.contains(hovered)) return null;
    const parts = parseParts(hovered.dataset.dropParts);
    return parts ? { parts } : null;
  }

  // The folder a header button acts on: the selected branch, else the active file's folder, else
  // root. A selected file is not itself a folder, so it contributes its parent.
  const target = (): string[] => {
    if (!selection) return activeParent();
    return selection.directory ? selection.parts : selection.parts.slice(0, -1);
  };
  const folderKey = folder ? folder.path : '';
  const focusKey = selection ? keyOf(selection.parts) : activePartsKey(actions.activeParts);
  useEffect(() => {
    onFocusFolder(target());
    // target() reads selection, the active note and the folder; the joined keys capture all three.
  }, [focusKey, selection?.directory, folderKey, onFocusFolder]);
  const activeParentRef = useRef<() => string[]>(() => []);
  function activeParent() { return activeParentRef.current(); }
  activeParentRef.current = () => {
    const parts = actions.activeParts;
    return parts && parts.length > 1 ? parts.slice(0, -1) : [];
  };

  async function refreshTree() {
    await onRefresh();
  }

  // A selection belongs to the folder it was made in; opening another folder clears it.
  useEffect(() => { setSelection(null); }, [folder?.path]);

  async function commitEdit(name: string) {
    const edit = editing;
    setEditing(null);
    if (!edit || !name) return;
    const finalName = markdownName(name, edit.directory);
    // A rename to the same name changes nothing; a new entry keeps its suggested name.
    if (edit.mode === 'rename' && finalName === edit.initial) return;
    try {
      if (edit.mode === 'rename') {
        onMutated(await invoke<MutationResult>('workspace_rename', { parts: edit.parent, newName: finalName }));
        // The old selection names a path that no longer exists; follow the renamed entry so the
        // header buttons keep acting on it.
        setSelection({ parts: [...edit.parent.slice(0, -1), finalName], directory: edit.directory });
        await refreshTree();
      } else if (edit.mode === 'create-file') {
        await invoke<string>('workspace_create_file', { folderParts: edit.parent, name: finalName });
        // Reveal the branch the note was created in, then open it like any other document.
        setSelection({ parts: edit.parent, directory: true });
        await refreshTree();
        onOpen([...edit.parent, finalName], false);
      } else {
        await invoke('workspace_create_folder', { folderParts: edit.parent, name: finalName });
        setSelection({ parts: edit.parent, directory: true });
        await refreshTree();
      }
    } catch (error) {
      onError(String(error));
    }
  }

  async function deleteEntry(parts: string[]) {
    try {
      onMutated(await invoke<MutationResult>('workspace_delete', { parts }));
      setSelection(null);
      await refreshTree();
    } catch (error) {
      onError(String(error));
    }
  }

  async function moveEntry(from: string[], to: string[]) {
    if (keyOf(from) === keyOf(to) || (to.length > from.length && keyOf(to).startsWith(keyOf(from) + '\u0000'))) return;
    try {
      onMutated(await invoke<MutationResult>('workspace_move', { fromParts: from, toFolderParts: to }));
      // Keep the selection on the entry that moved, and rebase a selected descendant as well.
      const moved = [...to, from.at(-1)!];
      const fromKey = keyOf(from);
      setSelection((current) => {
        if (!current) return current;
        const key = keyOf(current.parts);
        if (key !== fromKey && !key.startsWith(`${fromKey}\u0000`)) return current;
        return { parts: [...moved, ...current.parts.slice(from.length)], directory: current.directory };
      });
      await refreshTree();
    } catch (error) {
      onError(String(error));
    }
  }

  async function copyInto(sources: string[], to: string[]) {
    try {
      await invoke('workspace_copy_into', { sources, folderParts: to });
      await refreshTree();
    } catch (error) {
      onError(String(error));
    }
  }

  // Escape abandons a move without changing anything.
  useEffect(() => {
    if (!dragging) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      drag.current = null;
      setDragging(null);
      setDropTarget(null);
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [dragging]);

  // Files dragged in from the system file manager are copied into the folder under the pointer. The
  // position is in physical pixels, so it is divided by the device pixel ratio before the hit test.
  // The listener outlives a render, so both callbacks go through refs that always name the newest
  // ones. The move path used to capture the first render's `moveEntry`, so a drop back into the
  // tree rebased open tabs against the stale tab list that existed when the folder was opened.
  const moveRef = useRef(moveEntry);
  moveRef.current = moveEntry;
  const copyRef = useRef(copyInto);
  copyRef.current = copyInto;
  useEffect(() => {
    if (!isTauri() || !folder) return;
    let stop: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === 'leave') { setDropTarget(null); return; }
      const ratio = window.devicePixelRatio || 1;
      const x = payload.position.x / ratio;
      const y = payload.position.y / ratio;
      const hovered = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-parts]');
      const target = hovered && scroll.current?.contains(hovered)
        ? parseParts(hovered.dataset.dropParts) : null;
      if (payload.type === 'drop') {
        setDropTarget(null);
        if (!target) return;
        // A row that left the window and came back is the editor's own drag: the drop means
        // "move it here", not "copy this file in from outside".
        const origin = dragOut.current;
        dragOut.current = null;
        if (origin && payload.paths.length === 1 && samePath(payload.paths[0]!, origin.path)) {
          void moveRef.current(origin.parts, target);
          return;
        }
        void copyRef.current(payload.paths, target);
        return;
      }
      setDropTarget(target ? keyOf(target) : null);
    }).then((unlisten) => { if (disposed) unlisten(); else stop = unlisten; })
      .catch(() => {});
    return () => { disposed = true; stop?.(); };
    // `folder` only gates the listener; the callbacks read the newest state through refs.
  }, [folder?.path]);

  const tree: TreeState = {
    disabled: actions.disabled,
    activeParts: actions.activeParts,
    expanded: actions.expanded,
    selected,
    editing,
    dragging,
    dropTarget,
    onOpen,
    onToggleFolder: actions.onToggleFolder,
    onSelect: (key, directory) => setSelection({ parts: key ? key.split('\u0000') : [], directory }),
    onContextMenu: (event, parts, directory) => {
      event.preventDefault();
      event.stopPropagation();
      setSelection({ parts, directory });
      // Keep the menu inside the window, like a native one.
      setMenu({ x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 190), parts, directory });
    },
    onBeginRename: (parts, directory) => setEditing({
      mode: 'rename',
      parent: parts,
      initial: parts.at(-1) ?? '',
      directory,
    }),
    onBeginCreate: (parent, directory) => setEditing({
      mode: directory ? 'create-folder' : 'create-file',
      parent,
      initial: directory ? '' : `${t('untitled')}.md`,
      directory,
    }),
    onCommitEdit: (name) => { void commitEdit(name); },
    onCancelEdit: () => setEditing(null),
    onRowPointerDown: (event, parts) => {
      if (event.button !== 0) return;
      // A finished OS drag leaves nothing for the next gesture to match against.
      dragOut.current = null;
      drag.current = { from: parts, key: keyOf(parts), x: event.clientX, y: event.clientY, active: false };
    },
    onRowPointerMove: (event) => {
      const current = drag.current;
      if (!current) return;
      if (!current.active) {
        // A few pixels of slack keeps a plain click from turning into a drag.
        if (Math.abs(event.clientX - current.x) < 4 && Math.abs(event.clientY - current.y) < 4) return;
        current.active = true;
        setDragging(current.key);
        // Capture keeps the moves coming once the pointer leaves the row it started on.
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      // Crossing the window edge hands the gesture to the platform: the webview cannot start a
      // file drag itself, so the plugin takes over from here and the tree move is abandoned.
      if (folder && outsideWindow(event)) {
        drag.current = null;
        setDragging(null);
        setDropTarget(null);
        dragOut.current = { path: fullPath(folder.path, current.from), parts: current.from };
        (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
        void startOsDrag(fullPath(folder.path, current.from));
        return;
      }
      event.preventDefault();
      const target = dropTargetAt(event.clientX, event.clientY);
      setDropTarget(target ? keyOf(target.parts) : null);
    },
    onRowPointerUp: (event) => {
      const current = drag.current;
      drag.current = null;
      setDragging(null);
      if (!current?.active) return;
      setDropTarget(null);
      // A drag still ends with a click; it must not also open or toggle the row.
      suppress.current = true;
      window.setTimeout(() => { suppress.current = false; }, 0);
      const target = dropTargetAt(event.clientX, event.clientY);
      if (target) void moveEntry(current.from, target.parts);
    },
    onRowPointerCancel: () => { drag.current = null; setDragging(null); setDropTarget(null); },
    suppressedClick: () => suppress.current,
  };

  const items: MenuItem[] | null = menu && folder ? [
    { label: 'newFile', icon: <FilePlus2 size={14} aria-hidden="true" />, action: () => onBeginCreate(menu.directory ? menu.parts : menu.parts.slice(0, -1), false) },
    { label: 'newFolder', icon: <FolderPlus size={14} aria-hidden="true" />, action: () => onBeginCreate(menu.directory ? menu.parts : menu.parts.slice(0, -1), true) },
    ...(menu.parts.length ? [
      { label: 'renameEntry' as Message, icon: <Pencil size={14} aria-hidden="true" />, action: () => tree.onBeginRename(menu.parts, menu.directory) },
      { label: 'revealInFolder' as Message, icon: <SquareArrowOutUpRight size={14} aria-hidden="true" />, action: () => { void invoke('reveal_in_folder', { parts: menu.parts }).catch((error) => onError(String(error))); } },
      { label: 'deleteEntry' as Message, icon: <Trash2 size={14} aria-hidden="true" />, danger: true, action: () => setPendingDelete({ parts: menu.parts, name: menu.parts.at(-1) ?? '', directory: menu.directory }) },
    ] : []),
  ] : null;

  function onBeginCreate(parent: string[], directory: boolean) {
    setMenu(null);
    tree.onBeginCreate(parent, directory);
  }

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => { if (!(event.target as Element).closest('.context-menu')) setMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null); };
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  useEffect(() => {
    const dialog = confirm.current;
    if (!dialog) return;
    if (pendingDelete && !dialog.open) dialog.showModal();
  }, [pendingDelete]);

  return <TreeContext.Provider value={tree}>
    <aside id="file-sidebar" className="file-tree" aria-label={t('files')} hidden={hidden}
      data-dragging={dragging !== null || undefined}>
      {resize}
      <button className="workspace-picker" title={folder?.path ?? t('openFolder')} aria-label={folder ? t('changeFolder', { name: folder.name }) : t('openFolder')}
        disabled={actions.disabled} onClick={onPick}>
        <span className="workspace-icon"><FolderOpen size={17} aria-hidden="true" /></span>
        <span className="workspace-name">{folder?.name ?? `${t('openFolder')}…`}</span>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      <header className="sidebar-header">
        <h2>{t('files')}</h2>
        <button className="icon-button" type="button" title={t('newFolder')} aria-label={t('newFolder')}
          disabled={actions.disabled || !folder} onClick={() => onBeginCreate(target(), true)}>
          <FolderPlus size={15} aria-hidden="true" />
        </button>
        <button className="icon-button" type="button" title={t('newFile')} aria-label={t('newFile')}
          disabled={actions.disabled} onClick={() => { if (folder) onBeginCreate(target(), false); else onNew(); }}>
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
      <div className="tree-scroll" ref={scroll} data-drop-parts="[]"
        onClick={(event) => {
          // Clicking past the last row drops the selection back to the workspace root.
          if ((event.target as Element).closest('.tree-item, .tree-editor')) return;
          setEditing(null);
          setSelection({ parts: [], directory: true });
        }}
        onContextMenu={(event) => {
          // The empty area below the tree stands for the workspace root: new entries only.
          if ((event.target as Element).closest('.tree-item')) return;
          tree.onContextMenu(event, [], true);
        }}>
        {folder?.entries?.length || (editing && !editing.parent.length)
          // The root list carries the class too: the indentation rule matches `.tree-list
          // .tree-list`, so without it the first level of children lines up with its parent.
          ? <ul className="tree-list"><Entries key={refresh} entries={folder?.entries ?? []} parent={[]} /></ul>
          : folder && <p className="tree-hint">{t('noFiles')}</p>}
        {editing && !editing.parent.length && <ul className="tree-list">
          <NameEditor initial={editing.initial} directory={editing.directory}
            onCommit={tree.onCommitEdit} onCancel={tree.onCancelEdit} />
        </ul>}
      </div>
      <footer className="sidebar-footer">{footer}</footer>
    </aside>
    {items && menu && <div className="context-menu" role="menu" aria-label={t('treeActions')}
      style={{ left: menu.x, top: menu.y }}>
      {items.map(({ label, icon, action, danger }) => <button key={label} type="button" role="menuitem"
        data-danger={danger || undefined} onClick={() => { setMenu(null); if (danger) setPendingDelete({
          parts: menu.parts, name: menu.parts.at(-1) ?? '', directory: menu.directory,
        }); else action(); }}>
        {icon}{t(label)}
      </button>)}
    </div>}
    <dialog ref={confirm} aria-labelledby="delete-title" onClose={(event) => {
      const choice = event.currentTarget.returnValue;
      const target_ = pendingDelete;
      setPendingDelete(null);
      if (choice === 'delete' && target_) void deleteEntry(target_.parts);
    }}>
      <form method="dialog">
        <h2 id="delete-title">{t('deleteEntry')}</h2>
        <p>{pendingDelete && t(pendingDelete.directory ? 'deleteFolder' : 'deleteFile', { name: pendingDelete.name })}</p>
        <p className="tree-hint">{t('deleteCannotUndo')}</p>
        <div className="dialog-actions">
          <button value="cancel" autoFocus>{t('cancel')}</button>
          <button className="danger" value="delete">{t('deleteEntry')}</button>
        </div>
      </form>
    </dialog>
  </TreeContext.Provider>;
}
