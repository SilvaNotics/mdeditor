import { lazy, Suspense, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import './boot';
import { createRoot } from 'react-dom/client';
import { Bold, BookOpen, Check, ChevronRight, CircleAlert, Clipboard, ClipboardPaste, Code2, CodeXml, FileCode2, FileDown, FilePenLine, FilePlus2, FileText, FileUp, FolderMinus, FolderOpen, Heading1, Heading2, Heading3, Highlighter, Image, Italic, Link2, List, ListOrdered, ListTodo, ListTree, Minus, NotebookPen, PanelLeft, PenLine, Plus, Power, Quote, Save, Scissors, Settings, Strikethrough, Table2, TextSelect, X } from 'lucide-react';
import { isolateHistory, redoDepth, undoDepth } from '@codemirror/commands';
import { EditorState, Text, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { exit } from '@tauri-apps/api/app';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { decodeDocument, defaultFormat, encodeDocument, type DocumentFormat } from './document-format';
import { editorState, editorPreferences, editorOptions, presentation, sourcePresentation } from './editor';
import type { PreviewOptions } from './preview';
import { linkTarget } from './external-link';
import { taskToggle } from './tasks';
import { PreviewQueue } from './preview-queue';
import { createDiagramRenderer } from './diagrams';
import { accelerator, appHotkey, setAppMenu, type MenuEntry } from './app-menu';
import { nativeChrome, WindowControls, WindowResizers, windowDrag } from './window-chrome';
import { displayName, FileTree, workspaceParts, type FileInfo, type Folder, type MutationResult, type OpenedFile } from './workspace';
import { foldsChanged, foldsOf, parseSession, restoreFolds, type Session, type SessionFolds } from './session';
import { collectHeadings, type Heading } from './markdown-structure';
import { outlineRows, outlineTree } from './outline';
import { jumpToLiveFootnote, livePreview } from './live-preview';
import { scrollToFootnote } from './footnotes';
import { Autosave } from './autosave';
import { useSettings, type SettingsState } from './settings-state';
import { defaultEditorPreferences, type EditorPreferences } from './preferences';

import { languageContext, localError, useTranslation } from './locale';
import { bulletCommand, codeBlockCommand, dividerCommand, editItems, editorLanguage, editorPhrases, formatState, headingCommands, imageCommand, inlineCommands, insertTable, numberCommand, quoteCommand, taskCommand, type FormatState } from './editing-actions';
import { Menu } from './menu';
import { panelLimit, SidebarResize } from './sidebar-resize';
import { previewSlot } from './tabs';
import { ContextMenu, type MenuRow } from './context-menu';
import { emptyInventory, managePlugins, type Inventory, type Plugin, type PluginAction, type PluginSelection } from './plugins';
import './style.css';

const PluginDialog = lazy(() => import('./plugin-dialog'));
const SettingsDialog = lazy(() => import('./settings'));
const buildPreview: typeof import('./preview')['buildPreview'] = async (...args) => (await import('./preview')).buildPreview(...args);

type Choice = 'save' | 'saveAs' | 'discard' | 'cancel';
type Action = 'new' | 'open' | 'folder' | 'closeFolder' | 'refresh' | 'save' | 'saveAs' | 'closeTab' | 'closeWindow' | 'quit';

type Mode = 'live' | 'source' | 'reading';
const modes = { live: PenLine, source: CodeXml, reading: BookOpen } as const;
const headingIcons = { 1: Heading1, 2: Heading2, 3: Heading3 } as const;
const headingSelector = 'h1,h2,h3,h4,h5,h6';
type ReadingHeading = { element: HTMLHeadingElement; level: number; label: string };

let nextTab = 0;
class Tab {
  readonly key = ++nextTab;
  readonly format: DocumentFormat;
  state: EditorState;
  saved: Text;
  file: FileInfo | null;
  readonly autosave: Autosave;
  scrollTop = 0;
  readingScrollTop = 0;
  mode: Mode = 'live';
  welcome = false;
  /** A name for an imported draft that has no file yet; `name` appends the Markdown extension. */
  label = '';
  // A preview tab is the transient one a single click replaces. It turns permanent on a double
  // click, on the first edit, or when it is the tab a new note opens beside.
  preview: boolean;

  constructor(notify: () => void, opened?: OpenedFile, preview = true, preferences = defaultEditorPreferences) {
    const document = opened ? decodeDocument(opened.text) : { text: '', format: defaultFormat };
    this.state = editorState(document.text);
    this.saved = this.state.doc;
    this.format = document.format;
    this.file = opened?.file ?? null;
    this.preview = preview;
    this.mode = preferences.defaultMode;
    this.autosave = new Autosave(() => this.file !== null && this.dirty, () => this.write(false), notify);
    this.autosave.configure(preferences.autosave, preferences.autosaveDelay);
  }

  get name() { return this.file?.name ?? (this.label ? `${this.label}.md` : 'Untitled.md'); }
  get dirty() { return !this.state.doc.eq(this.saved); }

  async write(saveAs: boolean, suggestedName = this.name) {
    const snapshot = this.state.doc;
    if (this.file && !saveAs && !this.dirty) return true;
    const result = await invoke<FileInfo | null>('save_document', {
      id: this.file?.id ?? null, text: encodeDocument(snapshot.toString(), this.format), saveAs,
      suggested: this.file ? null : suggestedName,
    });
    if (!result) return false;
    this.file = result;
    this.saved = snapshot;
    return true;
  }
}

function imageLoader(id: number | undefined) {
  return id === undefined ? null : (relativePath: string) => invoke<ArrayBuffer>('read_preview_image', { id, relativePath });
}

function App({ settings }: { settings: SettingsState }) {
  const t = useTranslation();
  const { language } = settings.preferences;
  const localName = (tab: Tab) => displayName(tab.file?.name ?? (tab.label || t('untitled')));
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessionReady, setSessionReady] = useState(() => !isTauri());
  const normalWindow = useRef({ width: 0, height: 0 });
  const openSettings = () => setSettingsOpen(true);
  const preferencesRef = useRef<EditorPreferences>(settings.preferences.editor);
  preferencesRef.current = settings.preferences.editor;
  const editorHost = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const previewHost = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLDialogElement>(null);
  const resolvePrompt = useRef<((choice: Choice) => void) | null>(null);
  const busy = useRef(false);
  // A double click asks for the tab a busy single click is still opening.
  const keepNext = useRef<string | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [tabs, setTabs] = useState(() => {
    const first = new Tab(redraw, undefined, true, preferencesRef.current);
    first.welcome = true;
    return [first];
  });
  const [active, setActive] = useState(tabs[0]!);
  const currentTabs = useRef({ tabs, active });
  currentTabs.current = { tabs, active };
  const [inventory, setInventory] = useState(emptyInventory);
  const [pluginSelection, setPluginSelection] = useState<PluginSelection>();
  async function refreshPlugins() {
    const result = await managePlugins<Inventory>({ op: 'list' });
    if (result?.plugins) setInventory(result);
  }
  useEffect(() => {
    if (isTauri()) void refreshPlugins().catch(() => {});
  }, []);
  const pluginActions = inventory.plugins.filter(({ enabled }) => enabled).flatMap(({ manifest }) =>
    manifest.actions.map((action) => ({ plugin: manifest, action })));

  const [folder, setFolder] = useState<Folder | null>(null);
  const [refresh, bumpRefresh] = useReducer((count: number) => count + 1, 0);
  const [previewQueue] = useState(() => new PreviewQueue());
  const [renderDiagrams] = useState(createDiagramRenderer);
  const [working, setWorking] = useState(false);
  const [fileError, setFileError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [notice, setNotice] = useState('');
  const [context, setContext] = useState<{ x: number; y: number; selection: boolean; format: FormatState } | null>(null);
  // The File menu's Export flyout opens on hover through CSS; this state also lets a keyboard user
  // press Enter on the trigger and walk into the panel.
  const [fileExportOpen, setFileExportOpen] = useState(false);
  const [importProgress, setImportProgress] = useState<{ stage: string; extractedPages: number; totalPages: number } | null>(null);
  // The folder the tree has focused, which is where an import writes when a workspace is open.
  const importFolder = useRef<string[]>([]);
  const [nativeMenu, setNativeMenu] = useState(nativeChrome);
  const [promptTab, setPromptTab] = useState<Tab | null>(null);
  const [showFiles, setShowFiles] = useState(() => !window.matchMedia('(max-width: 640px)').matches);
  const [showOutline, setShowOutline] = useState(() => !window.matchMedia('(max-width: 900px)').matches);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [filesWidth, setFilesWidth] = useState<number>();
  const [outlineWidth, setOutlineWidth] = useState<number>();
  const dockFiles = showFiles && viewport > 640;
  const dockOutline = showOutline && viewport > 900;
  const limit = panelLimit(viewport, dockFiles && dockOutline);
  const dockedFilesWidth = Math.min(limit, filesWidth ?? Math.round(Math.max(192, Math.min(256, viewport * 0.19))));
  const dockedOutlineWidth = Math.min(limit, outlineWidth ?? Math.round(Math.max(160, Math.min(224, viewport * 0.16))));
  const [outline, setOutline] = useState<{ tab: Tab; headings: Heading[] }>();
  const [readingHeadings, setReadingHeadings] = useState<ReadingHeading[]>([]);
  const [collapsedOutline, setCollapsedOutline] = useState<ReadonlySet<string>>(() => new Set());
  // Folder branches live here so the session can remember which ones were open.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [foldEpoch, bumpFoldEpoch] = useState(0);
  // The page may finish restoring after an unmount in tests; never set state then.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const reading = active.mode === 'reading';
  const currentFormat = formatState(active.state);
  const position = active.state.selection.main.head;
  const hasSelection = !active.state.selection.main.empty;
  const canUndo = !reading && undoDepth(active.state) > 0;
  const canRedo = !reading && redoDepth(active.state) > 0;
  const document = active.state.doc;
  const line = document.lineAt(position);
  const fileId = active.file?.id;
  const welcome = active.welcome && !reading;
  const activeParts = active.file && folder ? workspaceParts(folder.path, active.file.path) : null;
  const sourceHeadings = outline?.tab === active ? outline.headings : [];
  const headings = reading ? readingHeadings : sourceHeadings;
  // Collapsing an outline entry hides what it contains, so the outline follows the document's own
  // hierarchy instead of printing a flat list with indentation.
  const outlineRowsHere = outlineRows(outlineTree<Heading | ReadingHeading>(headings), collapsedOutline);
  const toggleOutline = (path: string) => setCollapsedOutline((current) => {
    const next = new Set(current);
    if (next.has(path)) next.delete(path); else next.add(path);
    return next;
  });
  const currentHeading = !reading && sourceHeadings.find((heading, index) =>
    heading.from <= position && (sourceHeadings[index + 1]?.from ?? Infinity) > position);
  const saveStatus = t(active.autosave.writing ? 'saving' : active.autosave.error ? 'saveFailed'
    : active.dirty ? (active.file ? 'savePending' : 'unsavedDraft') : active.file ? 'saved' : 'newNote');

  // Outside the editor's own menus nothing may show a platform menu (Inspect, Reload, Back), but a
  // text field keeps its native menu so the MinerU key can still be pasted with the mouse.
  useEffect(() => {
    const suppress = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]') &&
          !target.closest('.cm-editor')) return;
      event.preventDefault();
    };
    window.addEventListener('contextmenu', suppress);
    return () => window.removeEventListener('contextmenu', suppress);
  }, []);

  useEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  // A different document has its own structure, so outline folds do not carry over.
  useEffect(() => { setCollapsedOutline(new Set()); }, [active]);

  // The export flyout hangs off a disabled button when there is no document. Hovering must not
  // leave it open, and later opening a document must not inherit the old open state.
  useEffect(() => { if (welcome || working) setFileExportOpen(false); }, [welcome, working]);

  useLayoutEffect(() => {
    if (reading || !editorHost.current) return;
    const view = new EditorView({ parent: editorHost.current, state: active.state, dispatchTransactions: (transactions, instance) => {
      const before = instance.state;
      instance.update(transactions);
      active.state = instance.state;
      if (before.doc !== instance.state.doc) {
        active.welcome = false;
        // A tab the user has edited is no longer a preview: replacing it would discard the edit.
        active.preview = false;
        active.autosave.changed();
      }
      if (before.doc !== instance.state.doc || !before.selection.eq(instance.state.selection)) redraw();
      // A fold changes neither text nor selection, so it needs its own signal for the session.
      if (foldsChanged(transactions)) bumpFoldEpoch((count) => count + 1);
    } });
    editor.current = view;
    view.scrollDOM.scrollTop = active.scrollTop;
    view.focus();
    return () => {
      active.scrollTop = view.scrollDOM.scrollTop;
      editor.current = null;
      view.destroy();
    };
  }, [active, reading]);

  useLayoutEffect(() => {
    if (reading) return;
    const extension = active.mode === 'source' ? [sourcePresentation, EditorView.contentAttributes.of({ 'aria-label': t('source') })] : [
      EditorView.contentAttributes.of({ 'aria-label': t('live') }),
      livePreview(async (text, signal) => {
        const html = await invoke<string>('render_markdown', { text });
        signal.throwIfAborted();
        return buildPreview(html, imageLoader(fileId), signal, renderDiagrams, previewLabels);
      }),
    ];
    editor.current?.dispatch({ effects: presentation.reconfigure(extension) });
  }, [active, active.mode, fileId, reading, renderDiagrams, language, settings.themeEpoch]);

  useLayoutEffect(() => {
    editor.current?.dispatch({ effects: editorLanguage.reconfigure(editorPhrases(language)) });
  }, [active, language, reading]);

  useLayoutEffect(() => {
    editor.current?.dispatch({ effects: editorPreferences.reconfigure(editorOptions(settings.preferences.editor, active.mode === 'source')) });
  }, [active, active.mode, reading, settings.preferences.editor]);

  useEffect(() => {
    for (const tab of tabs) tab.autosave.configure(settings.preferences.editor.autosave, settings.preferences.editor.autosaveDelay);
  }, [tabs, settings.preferences.editor.autosave, settings.preferences.editor.autosaveDelay]);

  useEffect(() => {
    if (!settings.ready) return;
    const first = tabs[0];
    if (tabs.length === 1 && first?.welcome && !first.dirty) {
      first.mode = settings.preferences.editor.defaultMode;
      redraw();
    }
  }, [settings.ready]);

  useEffect(() => {
    if (reading || !showOutline) return;
    const timer = window.setTimeout(() => setOutline({ tab: active, headings: collectHeadings(document) }), 120);
    return () => window.clearTimeout(timer);
  }, [active, document, reading, showOutline]);

  useLayoutEffect(() => {
    previewHost.current?.replaceChildren();
    setReadingHeadings([]);
    setPreviewError('');
  }, [active, fileId, reading]);

  useEffect(() => {
    if (!reading) return;
    const controller = new AbortController();
    const { signal } = controller;
    if (!document.length) {
      previewHost.current?.replaceChildren();
      return () => controller.abort();
    }
    previewQueue.enqueue(async () => {
      if (signal.aborted) return;
      try {
        const html = await invoke<string>('render_markdown', { text: document.toString() });
        if (signal.aborted) return;
        const fragment = await buildPreview(html, imageLoader(fileId), signal, renderDiagrams, previewOptions);
        if (!signal.aborted) {
          setPreviewError('');
          setReadingHeadings(Array.from(fragment.querySelectorAll<HTMLHeadingElement>(headingSelector), (element) => ({
            element, level: Number(element.tagName.slice(1)), label: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
          })));
          previewHost.current?.replaceChildren(fragment);
          if (previewHost.current?.parentElement) previewHost.current.parentElement.scrollTop = active.readingScrollTop;
        }
      } catch (error) {
        if (!signal.aborted) setPreviewError(error instanceof Error ? error.message : String(error));
      }
    });
    return () => controller.abort();
  }, [document, fileId, active, reading, language, previewQueue, renderDiagrams, settings.themeEpoch]);

  function toggleTask(index: number) {
    const change = taskToggle(active.state, index);
    if (!change) return;
    if (editor.current) {
      editor.current.dispatch({ changes: change });
      return;
    }
    // Reading mode has no view to dispatch into, so the state is replaced directly.
    active.state = active.state.update({ changes: change }).state;
    active.preview = false;
    active.autosave.changed();
    redraw();
  }

  const previewLabels = { copyLabel: t('copyCode'), copiedLabel: t('copiedCode') };
  // Only the reading pane can map a checkbox back to the document, so live widgets keep theirs inert.
  const previewOptions: PreviewOptions = { ...previewLabels, onToggleTask: toggleTask };

  function jump(heading: Heading | ReadingHeading) {
    if ('element' in heading) {
      heading.element.scrollIntoView({ block: 'start' });
      return;
    }
    const view = editor.current;
    if (!view) return;
    const target = Math.min(heading.from, view.state.doc.length);
    view.dispatch({ selection: { anchor: target }, effects: EditorView.scrollIntoView(target, { y: 'start' }) });
    view.focus();
  }

  function askToSave(tab: Tab): Promise<Choice> {
    setPromptTab(tab);
    return new Promise((resolve) => {
      const dialog = prompt.current;
      if (!dialog) return resolve('cancel');
      resolvePrompt.current = resolve;
      dialog.returnValue = '';
      dialog.showModal();
    });
  }

  async function canLeave(tab: Tab) {
    if (tab.file && preferencesRef.current.autosave && await tab.autosave.flush()) return true;
    if (!tab.dirty) return true;
    const choice = await askToSave(tab);
    if (choice === 'discard') return true;
    if (choice === 'cancel') return false;
    const saved = await tab.autosave.run(() => tab.write(choice === 'saveAs', `${localName(tab)}.md`));
    // The reading pane can still change tasks while the write is pending.
    return saved && await tab.autosave.flush();
  }

  /** Save every dirty tab (asking as needed) and record the session before a window action. */
  async function saveBeforeLeaving() {
    for (const item of tabs) if (!(await canLeave(item))) return false;
    await persistSession();
    return true;
  }

  function openTab(opened?: OpenedFile, preview = true) {
    const existing = opened && tabs.find((tab) => tab.file?.id === opened.file.id);
    if (existing) {
      // A double click on the file keeps the document it already opened.
      if (!preview) {
        existing.preview = false;
        redraw();
      }
      setActive(existing);
      return;
    }
    const tab = new Tab(redraw, opened, preview, preferencesRef.current);
    const slot = opened && preview ? previewSlot(tabs) : -1;
    if (slot !== -1) {
      const replaced = tabs[slot]!;
      const next = tabs.slice();
      next[slot] = tab;
      setTabs(next);
      if (replaced.file) {
        void invoke('close_document', { id: replaced.file.id }).catch((error) => setFileError(String(error)));
      }
    } else {
      // Only one tab is transient at a time, so a new note keeps the tab it opens beside.
      if (preview) for (const item of tabs) item.preview = false;
      setTabs([...tabs, tab]);
    }
    setActive(tab);
  }

  // A tree mutation can rename or delete a document that is open. A renamed tab follows its file; a
  // deleted file keeps its text as an untitled draft, so unsaved edits are never lost silently.
  function applyMutation(result: MutationResult) {
    let changed = false;
    // A folder rename or move can rebase several tabs at once, not just the row that was dragged.
    for (const file of result.affectedTabs) {
      const tab = tabs.find((item) => item.file?.id === file.id);
      if (tab) {
        tab.file = file;
        changed = true;
      }
    }
    if (result.closedIds.length) {
      const closed = new Set(result.closedIds);
      const next: Tab[] = [];
      for (const tab of tabs) {
        if (!tab.file || !closed.has(tab.file.id)) {
          next.push(tab);
          continue;
        }
        if (tab.dirty) {
          tab.file = null;
          next.push(tab);
        }
      }
      if (!next.length) {
        const first = new Tab(redraw, undefined, true, preferencesRef.current);
        first.welcome = true;
        next.push(first);
      }
      setTabs(next);
      if (!next.includes(active)) setActive(next[0]!);
      changed = true;
    }
    if (changed) redraw();
  }

  async function perform(action: Action | string[], tab = active, preview = true) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setFileError('');
    if (editorHost.current) editorHost.current.inert = true;
    try {
      if (Array.isArray(action)) {
        const key = action.join('\u0000');
        const opened = await invoke<OpenedFile>('open_workspace_document', { parts: action });
        const keep = keepNext.current === key;
        if (keep) keepNext.current = null;
        openTab(opened, preview && !keep);
      } else if (action === 'save' || action === 'saveAs') {
        await tab.autosave.run(() => tab.write(action === 'saveAs', `${localName(tab)}.md`));
      } else if (action === 'open') {
        const opened = await invoke<OpenedFile | null>('open_document');
        if (opened) openTab(opened);
      } else if (action === 'folder') {
        const result = await invoke<Folder | null>('pick_workspace');
        if (result) { setFolder(result); setExpanded(new Set()); setShowFiles(true); bumpRefresh(); }
      } else if (action === 'closeFolder' && folder) {
        await invoke('close_workspace');
        setFolder(null);
        setExpanded(new Set());
      } else if (action === 'refresh' && folder) {
        setFolder({ ...folder, entries: await invoke<Folder['entries']>('list_workspace', { parts: [] }) });
        bumpRefresh();
      } else if (action === 'new') {
        openTab();
      } else if (action === 'closeTab' && await canLeave(tab)) {
        if (tab.file) await invoke('close_document', { id: tab.file.id });
        const next = tabs.filter((item) => item !== tab);
        if (!next.length) {
          const first = new Tab(redraw, undefined, true, preferencesRef.current);
          first.welcome = true;
          next.push(first);
        }
        setTabs(next);
        if (tab === active) setActive(next[Math.min(tabs.indexOf(tab), next.length - 1)]!);
      } else if (action === 'closeWindow') {
        if (!(await saveBeforeLeaving())) return;
        // Closing the last window on macOS hides the app instead of quitting it; the Dock icon
        // reopens it, and Quit in the application menu still ends the process.
        if (nativeChrome) await getCurrentWindow().hide();
        else await getCurrentWindow().destroy();
      } else if (action === 'quit') {
        if (!(await saveBeforeLeaving())) return;
        if (nativeChrome) await exit(0);
        else await getCurrentWindow().destroy();
      }
    } catch (error) {
      setFileError(String(error));
    } finally {
      if (editorHost.current) editorHost.current.inert = false;
      busy.current = false;
      setWorking(false);
    }
  }

  function run(command: (view: EditorView) => boolean) {
    const view = editor.current;
    if (!view || active.mode === 'reading') return;
    view.focus();
    command(view);
  }

  function draft(title: string, markdown: string) {
    const tab = new Tab(redraw, undefined, true, preferencesRef.current);
    tab.label = title;
    tab.state = editorState(markdown);
    // The saved snapshot stays empty, so a draft the user never names still asks to be saved.
    tab.saved = EditorState.create({}).doc;
    tab.preview = false;
    setTabs((current) => current.length === 1 && current[0]!.welcome ? [tab] : [...current, tab]);
    setActive(tab);
  }

  function openPlugin(plugin: Plugin, action: PluginAction) {
    if (working || pluginSelection || settingsOpen || (action.kind !== 'import' && active.welcome)) return;
    const original = active.state.doc;
    const tab = active;
    setPluginSelection({ plugin, action, text: action.kind === 'import' ? null : original.toString(),
      file: tab.file?.id ?? null, name: tab.file?.name ?? localName(tab), apply: (text) => {
        const markdown = decodeDocument(text).text;
        if (action.kind === 'import') { draft(action.title, markdown); return; }
        if (currentTabs.current.active !== tab || !tab.state.doc.eq(original)) throw new Error(t('pluginDocumentChanged'));
        if (markdown === original.toString()) return;
        const update = { changes: { from: 0, to: original.length, insert: markdown },
          annotations: [Transaction.userEvent.of('input.plugin'), isolateHistory.of('full')] };
        if (editor.current && tab.mode !== 'reading') editor.current.dispatch(update);
        else { tab.state = tab.state.update(update).state; tab.preview = false; tab.autosave.changed(); redraw(); }
      },
    });
  }
  const openPluginRef = useRef(openPlugin);
  openPluginRef.current = openPlugin;

  function exportError(error: unknown) {
    const message = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error);
    // Export failures must not offer the save retry the file banner shows.
    setNotice(`${t('exportFailed')}: ${message}`);
  }

  async function exportMarkdown(kind: 'epub' | 'word') {
    if (working) return;
    if (active.welcome) { setNotice(t('exportFailed')); return; }
    setWorking(true);
    setFileError('');
    try {
      const result = await invoke<{ path: string; remoteImages: number; missingImages: number } | null>('export_document', {
        kind,
        markdown: active.state.doc.toString(),
        source: active.file?.path ?? null,
        suggested: `${localName(active)}.md`,
      });
      if (!result) return;
      const name = result.path.split(/[\\/]/).pop() ?? result.path;
      setNotice(t('exported', { name }) + (result.remoteImages > 0
        ? ` ${t('exportRemoteImages', { count: result.remoteImages })}` : '') + (result.missingImages > 0
        ? ` ${t('exportMissingImages', { count: result.missingImages })}` : ''));
    } catch (error) {
      exportError(error);
    } finally {
      setWorking(false);
    }
  }

  async function exportPdf() {
    if (working) return;
    if (active.welcome) { setNotice(t('exportFailed')); return; }
    setWorking(true);
    setFileError('');
    try {
      const html = await invoke<string>('render_markdown', { text: active.state.doc.toString() });
      const fragment = await buildPreview(html, imageLoader(active.file?.id), new AbortController().signal, renderDiagrams);
      const root = window.document.getElementById('print-root');
      if (!root) throw new Error('The print container is missing');
      root.className = 'rendered print-root';
      root.dataset.title = localName(active);
      root.replaceChildren(fragment);
      const images = Array.from(root.querySelectorAll('img'));
      await Promise.all(images.map((image) => image.complete ? Promise.resolve() : new Promise<void>((resolve) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => resolve(), { once: true });
      })));
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      try {
        if (await invoke<boolean>('pdf_support')) {
          const path = await invoke<string | null>('export_pdf', {
            suggested: `${localName(active)}.pdf`,
          });
          if (path) setNotice(t('exported', { name: path.split(/[\\/]/).pop() ?? path }));
        } else {
          // macOS and Linux have no WebView print-to-PDF, so the native renderer (rdocx) writes the
          // PDF directly. It is less theme-faithful than the Windows print path but works everywhere.
          const result = await invoke<{ path: string; remoteImages: number; missingImages: number } | null>('export_document', {
            kind: 'pdf',
            markdown: active.state.doc.toString(),
            source: active.file?.path ?? null,
            suggested: `${localName(active)}.pdf`,
          });
          if (result) {
            const name = result.path.split(/[\\/]/).pop() ?? result.path;
            setNotice(t('exported', { name }) + (result.remoteImages > 0
              ? ` ${t('exportRemoteImages', { count: result.remoteImages })}` : '') + (result.missingImages > 0
              ? ` ${t('exportMissingImages', { count: result.missingImages })}` : ''));
          }
        }
      } finally {
        root.replaceChildren();
        root.removeAttribute('data-title');
      }
    } catch (error) {
      exportError(error);
    } finally {
      setWorking(false);
    }
  }

  async function copySelection(cut: boolean) {
    const view = editor.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const text = view.state.sliceDoc(from, to);
    if (!text) return;
    try {
      await invoke('write_clipboard', { text });
      if (cut) {
        view.focus();
        view.dispatch(view.state.replaceSelection(''));
      }
    } catch (error) {
      exportError(error);
    }
  }

  async function pasteClipboard() {
    const view = editor.current;
    if (!view) return;
    try {
      const text = await invoke<string>('read_clipboard');
      view.focus();
      view.dispatch(view.state.replaceSelection(text), { userEvent: 'input' });
    } catch (error) {
      exportError(error);
    }
  }

  async function importFile() {
    if (working) return;
    setWorking(true);
    setFileError('');
    setImportProgress({ stage: 'preparing', extractedPages: 0, totalPages: 0 });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<{ stage: string; extractedPages: number; totalPages: number }>('import-progress', (event) => {
        setImportProgress(event.payload);
      });
      const result = await invoke<{ title: string; markdown: string; file: FileInfo | null } | null>('import_document', {
        folder: importFolder.current,
      });
      if (!result) return;
      if (result.file) {
        openTab({ file: result.file, text: result.markdown }, false);
        // The Rust side wrote the note (and its image folder) straight to disk, so the tree has to
        // re-list the folder or the imported document only exists as a tab.
        if (folder) setFolder({ ...folder, entries: await invoke<Folder['entries']>('list_workspace', { parts: [] }) });
        bumpRefresh();
      } else draft(result.title, result.markdown);
      setNotice(t('importDone', { name: result.title }));
    } catch (error) {
      const raw = error as { code?: string; message?: string } | string;
      const code = typeof raw === 'object' ? raw.code : '';
      const detail = typeof raw === 'object' ? raw.message : String(raw);
      const key = code === 'cancelled' ? 'importCancelled'
        : code === 'notConfigured' ? 'importNeedsKey'
        : code === 'unauthorized' ? 'importUnauthorized'
        : code === 'network' ? 'importNetwork'
        : code === 'tooLarge' ? 'importTooLarge'
        : code === 'unsupported' ? 'importUnsupported'
        : 'importRejected';
      if (code === 'cancelled') setNotice(t('importCancelled'));
      else setFileError(t(key, { message: detail ?? '' }));
    } finally {
      unlisten?.();
      setImportProgress(null);
      setWorking(false);
    }
  }

  function openContext(event: { clientX: number; clientY: number; preventDefault: () => void }) {
    const view = editor.current;
    if (!view || reading) return;
    event.preventDefault();
    // WebView2 does not move the caret on a right click by itself. Insert and Paste are inserted at
    // the caret, so put it where the user pointed unless the click lands inside the current selection.
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (position !== null) {
      const current = view.state.selection.main;
      if (position < current.from || position > current.to) {
        view.dispatch({ selection: { anchor: position } });
      }
    }
    view.focus();
    setContext({
      x: event.clientX,
      y: event.clientY,
      selection: !view.state.selection.main.empty,
      format: formatState(view.state),
    });
  }

  const contextItems: MenuRow[] = context ? [
    { label: t('cut'), icon: Scissors, disabled: !context.selection || working, onSelect: () => void copySelection(true) },
    { label: t('copy'), icon: Clipboard, disabled: !context.selection || working, onSelect: () => void copySelection(false) },
    { label: t('paste'), icon: ClipboardPaste, disabled: working, onSelect: () => void pasteClipboard() },
    { kind: 'separator' },
    {
      kind: 'submenu', label: t('insert'), icon: Plus, disabled: context.selection, items: [
        ...[1, 2, 3].map((level) => ({ label: t('heading', { level }), icon: headingIcons[level as 1 | 2 | 3], onSelect: () => run(headingCommands[level as 1 | 2 | 3]) })),
        { label: t('quote'), icon: Quote, onSelect: () => run(quoteCommand) },
        { label: t('bullets'), icon: List, onSelect: () => run(bulletCommand) },
        { label: t('numbers'), icon: ListOrdered, onSelect: () => run(numberCommand) },
        { label: t('tasks'), icon: ListTodo, onSelect: () => run(taskCommand) },
        { label: t('codeBlock'), icon: FileCode2, onSelect: () => run(codeBlockCommand) },
        { label: t('divider'), icon: Minus, onSelect: () => run(dividerCommand) },
        { label: t('link'), icon: Link2, onSelect: () => run(inlineCommands.link) },
        { label: t('image'), icon: Image, onSelect: () => run(imageCommand) },
        { kind: 'separator' },
        { kind: 'submenu', label: t('table'), icon: Table2, items: [
          { kind: 'table', label: t('insertTable'), onPick: (rows, cols) => run(insertTable(rows, cols)) },
          { kind: 'table-custom', label: t('customTable'), confirm: t('create'), rowsLabel: t('rows'), columnsLabel: t('columns'), onPick: (rows, cols) => run(insertTable(rows, cols)) },
        ] },
      ],
    },
    {
      kind: 'submenu', label: t('format'), icon: CodeXml, disabled: !context.selection, items: [
        ...[1, 2, 3].map((level) => ({
          label: t('heading', { level }), icon: headingIcons[level as 1 | 2 | 3], checked: context.format.heading === level,
          onSelect: () => run(headingCommands[level as 1 | 2 | 3]),
        })),
        { kind: 'separator' },
        { label: t('quote'), icon: Quote, checked: context.format.quote, onSelect: () => run(quoteCommand) },
        { label: t('bullets'), icon: List, checked: context.format.list === 'bullets', onSelect: () => run(bulletCommand) },
        { label: t('numbers'), icon: ListOrdered, checked: context.format.list === 'numbers', onSelect: () => run(numberCommand) },
        { label: t('tasks'), icon: ListTodo, checked: context.format.list === 'tasks', onSelect: () => run(taskCommand) },
        { kind: 'separator' },
        { label: t('bold'), icon: Bold, checked: context.format.bold, onSelect: () => run(inlineCommands.bold) },
        { label: t('italic'), icon: Italic, checked: context.format.italic, onSelect: () => run(inlineCommands.italic) },
        { label: t('highlight'), icon: Highlighter, checked: context.format.highlight, onSelect: () => run(inlineCommands.highlight) },
        { label: t('strikethrough'), icon: Strikethrough, checked: context.format.strikethrough, onSelect: () => run(inlineCommands.strikethrough) },
        { label: t('inlineCode'), icon: Code2, checked: context.format.code, onSelect: () => run(inlineCommands.code) },
        { label: t('link'), icon: Link2, checked: context.format.link, onSelect: () => run(inlineCommands.link) },
      ],
    },
    {
      kind: 'submenu', label: t('export'), icon: FileDown, disabled: working || welcome, items: [
        { label: t('exportPdf'), icon: FileText, disabled: working || welcome, onSelect: () => void exportPdf() },
        { label: t('exportEpub'), icon: BookOpen, disabled: working || welcome, onSelect: () => void exportMarkdown('epub') },
        { label: t('exportWord'), icon: FilePenLine, disabled: working || welcome, onSelect: () => void exportMarkdown('word') },
        ...pluginActions.filter(({ action }) => action.kind === 'export').map(({ plugin, action }) => ({
          label: action.title, disabled: working || welcome || Boolean(pluginSelection),
          onSelect: () => openPlugin(plugin, action),
        })),
      ],
    },
  ] : [];

  const importRef = useRef(importFile);
  importRef.current = importFile;
  const exportMarkdownRef = useRef(exportMarkdown);
  exportMarkdownRef.current = exportMarkdown;
  const exportPdfRef = useRef(exportPdf);
  exportPdfRef.current = exportPdf;

  const performRef = useRef(perform);
  performRef.current = perform;

  // A document handed to the application — from a file association, a drag onto the executable,
  // or macOS "Open With" — replaces the welcome tab and stays permanently open.
  function openDefault(opened: OpenedFile[]) {
    const only = tabs.length === 1 ? tabs[0] : undefined;
    const next = only && only.welcome && !only.file && !only.dirty ? [] : [...tabs];
    let selected = active;
    for (const file of opened) {
      const existing = next.find((tab) => tab.file?.id === file.file.id);
      if (existing) {
        existing.preview = false;
        selected = existing;
      } else {
        const tab = new Tab(redraw, file, false, preferencesRef.current);
        next.push(tab);
        selected = tab;
      }
    }
    setTabs(next);
    setActive(selected);
  }
  const openDefaultRef = useRef(openDefault);
  openDefaultRef.current = openDefault;

  // The remembered layout (sidebars and widths) also applies when a file was named on the command
  // line: only the remembered documents and folder are skipped in that case.
  function applyLayout(remembered: Session) {
    setShowFiles(remembered.showFiles);
    setShowOutline(remembered.showOutline);
    if (remembered.filesWidth) setFilesWidth(remembered.filesWidth);
    if (remembered.outlineWidth) setOutlineWidth(remembered.outlineWidth);
  }

  // Reopens the folder and documents of the last session. The layout is applied by the caller even
  // when no document could be reopened, so only the documents here are allowed to fail quietly.
  async function restoreDocuments(remembered: Session) {
    let restoredFolder: Folder | null = null;
    if (remembered.folder) {
      try {
        restoredFolder = await invoke<Folder>('open_workspace', { path: remembered.folder });
      } catch {
        restoredFolder = null;
      }
    }
    const restored: Tab[] = [];
    for (const path of remembered.tabs) {
      try {
        const opened = await invoke<OpenedFile>('open_path', { path });
        const tab = new Tab(redraw, opened, false, preferencesRef.current);
        tab.state = restoreFolds(tab.state, remembered.folds[path]);
        restored.push(tab);
      } catch {
        // A file that moved since the last session is simply not reopened.
      }
    }
    if (!mounted.current) return false;
    if (restoredFolder) {
      // A folder that lost its listing must not take the window down with it.
      setFolder({
        name: restoredFolder.name,
        path: restoredFolder.path,
        entries: Array.isArray(restoredFolder.entries) ? restoredFolder.entries : [],
      });
      setExpanded(new Set(remembered.expanded));
      bumpRefresh();
    }
    if (!restored.length) return false;
    // Startup I/O must not replace a draft edited or a file opened in the meantime.
    const current = currentTabs.current;
    const kept = current.tabs.filter((tab) => !tab.welcome || tab.dirty);
    const next = [...kept, ...restored.filter((tab) => !kept.some((existing) => existing.file?.id === tab.file!.id))];
    const selected = restored.find((tab) => tab.file!.path === remembered.tabs[remembered.active]) ?? restored[0]!;
    setTabs(next);
    setActive(kept.includes(current.active) ? current.active
      : next.find((tab) => tab.file?.id === selected.file!.id)!);
    return true;
  }

  // Written on a debounce and again before quitting. The window is part of it; settings.json stays
  // untouched so a tab or window move never rewrites the user's preferences.
  async function persistSession() {
    if (!isTauri() || !sessionReady) return;
    try {
      const remembered = getCurrentWindow();
      const wasMaximized = await remembered.isMaximized();
      const measured = wasMaximized ? null : await remembered.innerSize();
      const maximized = await remembered.isMaximized();
      if (!wasMaximized && !maximized && measured && measured.width >= 520 && measured.height >= 400) {
        normalWindow.current = { width: measured.width, height: measured.height };
      }
      const size = normalWindow.current;
      const openTabs = tabs.filter((tab) => tab.file);
      const folds: Record<string, SessionFolds[]> = {};
      for (const tab of openTabs) folds[tab.file!.path] = foldsOf(tab.state);
      const state: Session = {
        version: 1,
        folder: folder?.path ?? null,
        expanded: folder ? Array.from(expanded) : [],
        showFiles,
        showOutline,
        filesWidth: filesWidth ?? null,
        outlineWidth: outlineWidth ?? null,
        tabs: openTabs.map((tab) => tab.file!.path),
        active: Math.max(0, openTabs.indexOf(active)),
        window: { width: size.width, height: size.height, maximized, normal: true },
        folds,
      };
      await invoke('save_session', { state: JSON.stringify(state) });
    } catch {
      // Remembering the last session is a convenience; it must never interrupt the editing.
    }
  }

  useEffect(() => {
    if (!isTauri() || !settings.ready) return;
    let stop: (() => void) | undefined;
    let disposed = false;
    const registering = listen<OpenedFile>('open-file', (event) => {
      openDefaultRef.current([event.payload]);
      // The event already carried this file, and the page will not read the queue again: drain it
      // so a later second launch does not keep queueing documents nothing takes.
      void invoke('take_pending_files').catch(() => {});
    })
      .then((unlisten) => { if (disposed) unlisten(); else stop = unlisten; })
      .catch((error) => setFileError(String(error)));
    // Restore after the listener is registered, so a macOS open event that arrives during the
    // launch is queued in PendingFiles and not lost. A file named on the command line wins over the
    // remembered documents: the app opens that file and keeps only the layout.
    void (async () => {
      await registering;
      const [raw, startup, pending] = await Promise.all([
        invoke<string | null>('load_session').catch(() => null),
        invoke<OpenedFile | null>('open_startup_file').catch(() => null),
        invoke<OpenedFile[]>('take_pending_files').catch(() => [] as OpenedFile[]),
      ]);
      if (disposed) return;
      const remembered = parseSession(raw);
      if (remembered && (!remembered.window.maximized || remembered.window.normal)) {
        normalWindow.current = { width: remembered.window.width, height: remembered.window.height };
      }
      const handed = startup ? [startup, ...pending] : pending;
      if (handed.length) {
        openDefaultRef.current(handed);
        if (remembered) applyLayout(remembered);
        return;
      }
      if (!remembered) return;
      if (preferencesRef.current.restoreSession) await restoreDocuments(remembered);
      applyLayout(remembered);
    })().catch((error) => setFileError(String(error))).finally(() => { if (!disposed) setSessionReady(true); });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [settings.ready]);

  // Remember the last session shortly after anything that belongs to it changes. The window size
  // has its own signal because resizing changes no React state.
  const persistRef = useRef(persistSession);
  persistRef.current = persistSession;
  useEffect(() => {
    if (!isTauri() || !sessionReady) return;
    const timer = window.setTimeout(() => { void persistSession(); }, 500);
    return () => window.clearTimeout(timer);
  }, [tabs, active, folder, expanded, showFiles, showOutline, filesWidth, outlineWidth, foldEpoch, sessionReady]);
  useEffect(() => {
    if (!isTauri() || !sessionReady) return;
    let stop: (() => void) | undefined;
    void getCurrentWindow().onResized(() => { void persistRef.current(); })
      .then((unlisten) => { stop = unlisten; })
      .catch(() => {});
    return () => stop?.();
  }, [sessionReady]);

  // A frameless window cannot borrow the OS title bar colour, so the app draws its own. If the
  // platform refuses, the native frame stays and the app keeps its own chrome out of the way.
  const [frameless, setFrameless] = useState(!nativeChrome);
  useEffect(() => {
    if (nativeChrome) return;
    void getCurrentWindow().setDecorations(false).catch((error) => {
      setFrameless(false);
      setFileError(String(error));
    });
  }, []);

  // Links never navigate the webview: rendered links open on click, editor links on Ctrl/Cmd
  // click, because a plain click in the editor has to place the caret.
  useEffect(() => {
    const open = (url: string | null) => {
      if (!url) return;
      void invoke('open_external', { url }).catch((error) => setFileError(String(error)));
    };
    const linkIn = (target: EventTarget | null) => target instanceof Element ? target.closest('a[data-href]') : null;
    // A press inside CodeMirror moves its selection before click. A rendered live-preview link
    // would turn back into Markdown source and a footnote would expose its source, so both keep
    // the DOM and their click until release instead of letting the editor take the press.
    const mousedown = (event: MouseEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      if (event.target.closest('a[data-footnote-target]')) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const live = event.target.closest<HTMLElement>('.live-link[data-rendered="true"][data-href]');
      if (live && linkTarget(live.getAttribute('data-href'))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const footnote = (target: EventTarget | null) => {
      const anchor = target instanceof Element ? target.closest<HTMLElement>('a[data-footnote-target]') : null;
      const id = anchor?.dataset.footnoteTarget;
      if (!anchor || !id) return false;
      if (previewHost.current?.contains(anchor) && previewHost.current.parentElement) {
        scrollToFootnote(previewHost.current, previewHost.current.parentElement, id);
      } else if (editor.current?.dom.contains(anchor)) jumpToLiveFootnote(editor.current, id);
      return true;
    };
    // A rendered link is a finished element, so a plain click opens it. Links still being edited in
    // live preview are `.live-link` spans in the text without data-rendered; those keep the
    // modifier so a plain click can still place the caret inside them.
    const click = (event: MouseEvent) => {
      if (footnote(event.target)) { event.preventDefault(); return; }
      const anchor = linkIn(event.target);
      if (anchor) {
        event.preventDefault();
        open(linkTarget(anchor.getAttribute('data-href')));
        return;
      }
      const live = event.target instanceof Element ? event.target.closest<HTMLElement>('.live-link[data-href]') : null;
      if (!live) return;
      const url = linkTarget(live.getAttribute('data-href'));
      if (url && (event.ctrlKey || event.metaKey || live.dataset.rendered === 'true')) {
        event.preventDefault();
        event.stopPropagation();
        open(url);
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && footnote(event.target)) { event.preventDefault(); return; }
      const anchor = event.key === 'Enter' ? linkIn(event.target) : null;
      if (anchor) { event.preventDefault(); open(linkTarget(anchor.getAttribute('data-href'))); }
    };
    window.document.addEventListener('mousedown', mousedown, true);
    window.document.addEventListener('click', click, true);
    window.document.addEventListener('keydown', keydown, true);
    return () => {
      window.document.removeEventListener('mousedown', mousedown, true);
      window.document.removeEventListener('click', click, true);
      window.document.removeEventListener('keydown', keydown, true);
    };
  }, []);

  // The tab strip doubles as the window frame, so the taskbar and the window switcher take the
  // document name from the page title.
  const windowTitle = `${localName(active)} — MDEditor`;
  useEffect(() => { window.document.title = windowTitle; }, [windowTitle]);

  // macOS keeps the menu bar in the system bar, like other native applications. The in-app menus
  // stay as a fallback when the native menu cannot be installed.
  const translateRef = useRef(t);
  translateRef.current = t;
  useEffect(() => {
    if (!nativeChrome) return;
    const text = translateRef.current;
    let disposed = false;
    // A modal page dialog owns input while it is open. The macOS system menu bar stays reachable
    // even when an HTML <dialog> is modal, so its actions need the same guard as in-page controls.
    const modal = settingsOpen || Boolean(pluginSelection);
    const file: MenuEntry[] = [
      { id: 'new', text: text('newNote'), accelerator: 'CmdOrCtrl+N', enabled: !modal && !working, action: () => performRef.current('new') },
      { id: 'open', text: `${text('openFile')}…`, accelerator: 'CmdOrCtrl+O', enabled: !modal && !working, action: () => performRef.current('open') },
      { id: 'folder', text: `${text('openFolder')}…`, accelerator: 'CmdOrCtrl+Shift+O', enabled: !modal && !working, action: () => performRef.current('folder') },
      { id: 'closeFolder', text: text('closeFolder'), enabled: !modal && !working && folder !== null, action: () => performRef.current('closeFolder') },
      { id: 'closeTab', text: text('closeTab', { name: localName(active) }), accelerator: 'CmdOrCtrl+W', enabled: !modal && !working, action: () => performRef.current('closeTab') },
      { item: 'Separator' },
      { id: 'save', text: text('save'), accelerator: 'CmdOrCtrl+S', enabled: !modal && !working, action: () => performRef.current('save') },
      { id: 'saveAs', text: text('saveAs'), accelerator: 'CmdOrCtrl+Shift+S', enabled: !modal && !working, action: () => performRef.current('saveAs') },
      { item: 'Separator' },
      { id: 'import', text: text('importMenu'), enabled: !modal && !working, action: () => void importRef.current() },
      ...pluginActions.filter(({ action }) => action.kind !== 'export').map(({ plugin, action }) => ({
        id: `${plugin.id}:${action.id}`, text: action.title, enabled: !modal && !working && (action.kind === 'import' || !active.welcome), action: () => openPluginRef.current(plugin, action),
      })),
      { text: text('export'), enabled: !modal && !active.welcome && !working, items: [
        { id: 'exportPdf', text: text('exportPdf'), enabled: !modal && !working && !active.welcome, action: () => void exportPdfRef.current() },
        { id: 'exportEpub', text: text('exportEpub'), enabled: !modal && !working && !active.welcome, action: () => void exportMarkdownRef.current('epub') },
        { id: 'exportWord', text: text('exportWord'), enabled: !modal && !working && !active.welcome, action: () => void exportMarkdownRef.current('word') },
        ...pluginActions.filter(({ action }) => action.kind === 'export').map(({ plugin, action }) => ({ id: `${plugin.id}:${action.id}`, text: action.title, enabled: !modal && !working && !active.welcome, action: () => openPluginRef.current(plugin, action) })),
      ] },
      { item: 'Separator' },
      { id: 'settings', text: text('settings'), accelerator: 'CmdOrCtrl+,', enabled: !modal && !working, action: () => openSettings() },
    ];
    const edit: MenuEntry[] = [];
    for (const section of editItems) {
      if (edit.length) edit.push({ item: 'Separator' });
      for (const { label, level, shortcut, command } of section) {
        edit.push({
          text: text(label, level ? { level } : undefined),
          enabled: !modal && !working && !reading && (label !== 'undo' || canUndo) && (label !== 'redo' || canRedo),
          accelerator: accelerator(shortcut),
          action: () => { const view = editor.current; if (view) { view.focus(); command(view); } },
        });
      }
    }
    edit.push({ item: 'Separator' }, { item: 'Cut' }, { item: 'Copy' }, { item: 'Paste' }, { item: 'SelectAll' });
    const items: MenuEntry[] = [
      { text: 'MDEditor', items: [{ item: { About: null } }, { item: 'Separator' }, { item: 'Hide' },
        { item: 'HideOthers' }, { item: 'ShowAll' }, { item: 'Separator' },
        // The predefined Quit ends the process without asking, so the menu runs the same save
        // confirmation as closing the window.
        { id: 'quit', text: text('quit'), accelerator: 'CmdOrCtrl+Q', action: () => void performRef.current('quit') }] },
      { text: text('fileMenu'), items: file },
      { text: text('editMenu'), items: edit },
      { text: 'Window', items: [{ item: 'Minimize' }, { item: 'Maximize' }, { item: 'Separator' },
        { id: 'closeWindow', text: text('close'), accelerator: 'CmdOrCtrl+Shift+W', action: () => performRef.current('closeWindow') }] },
    ];
    void setAppMenu(items).then(() => {
      if (!disposed) setNativeMenu(true);
    }).catch(() => {
      if (!disposed) setNativeMenu(false);
    });
    return () => { disposed = true; };
  }, [language, folder, reading, active, working, inventory, welcome, canUndo, canRedo, settingsOpen, pluginSelection]);
  const workingRef = useRef(working);
  workingRef.current = working;
  useEffect(() => {
    const hotkey = (event: KeyboardEvent) => {
      if (prompt.current?.open || settingsDialog.current?.open || window.document.querySelector('.plugin-dialog[open]')) return;
      const action = appHotkey(event, nativeChrome);
      if (!action) return;
      event.preventDefault();
      if (workingRef.current) return;
      if (action === 'settings') openSettings();
      else void performRef.current(action);
    };
    window.addEventListener('keydown', hotkey);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      void performRef.current('closeWindow');
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => setFileError(String(error)));
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener('keydown', hotkey);
    };
  }, []);

  return <div className="app" data-files={showFiles} data-outline={showOutline}
    data-statusbar={settings.preferences.editor.showStatusBar}
    data-platform={nativeChrome ? 'mac' : 'desktop'} data-menubar={nativeChrome && nativeMenu ? 'native' : 'app'}
    style={{ '--files-width': `${dockedFilesWidth}px`, '--outline-width': `${dockedOutlineWidth}px` } as CSSProperties}>
    <header className="tab-strip" onPointerDown={windowDrag.onPointerDown}
      onDoubleClick={nativeChrome ? undefined : windowDrag.onDoubleClick}>
      <div className="bar-leading">
        <button className="icon-button file-toggle" type="button" title={t('fileSidebar')} aria-label={t('fileSidebar')}
          aria-controls="file-sidebar" aria-expanded={showFiles} onClick={() => setShowFiles(!showFiles)}>
          <PanelLeft size={17} aria-hidden="true" />
        </button>
        <div className="menu-bar">
          <Menu className="file-menu" label={t('fileMenu')} onOpenChange={(open) => { if (!open) setFileExportOpen(false); }}>
            {(close) => <div className="menu-panel command-list" aria-label={t('fileMenu')}>
              {([
                ['new', FilePlus2, 'newNote', 'N'], ['open', FileText, 'openFile', 'O'], ['folder', FolderOpen, 'openFolder', '⇧ O'],
                ['closeFolder', FolderMinus, 'closeFolder', ''], ['save', Save, 'save', 'S'], ['saveAs', Save, 'saveAs', '⇧ S'],
              ] as const).map(([action, Icon, label, shortcut]) => <button type="button" key={action} disabled={working || (action === 'closeFolder' && !folder)}
                onClick={() => { close(); void perform(action); }}>
                <Icon size={15} aria-hidden="true" />{t(label)}{['open', 'folder'].includes(action) ? '…' : ''}
                {shortcut && <kbd>{shortcutLabel(shortcut)}</kbd>}
              </button>)}
              <button type="button" disabled={working} onClick={() => { close(); void importFile(); }}>
                <FileUp size={15} aria-hidden="true" />{t('importMenu')}
              </button>
              {pluginActions.filter(({ action }) => action.kind !== 'export').map(({ plugin, action }) =>
                <button type="button" key={`${plugin.id}:${action.id}`} disabled={working || (action.kind !== 'import' && welcome)}
                  onClick={() => { close(); openPlugin(plugin, action); }}>{action.title}</button>)}
              <div className="menu-submenu" data-disabled={working || welcome ? 'true' : undefined}
                data-open={fileExportOpen && !working && !welcome} onPointerLeave={() => setFileExportOpen(false)}>
                <button type="button" disabled={working || welcome} aria-haspopup="menu" aria-expanded={fileExportOpen && !working && !welcome}
                  onClick={() => setFileExportOpen((open) => !open)}>
                  <FileDown size={15} aria-hidden="true" />{t('export')}<ChevronRight size={14} aria-hidden="true" className="menu-submenu-arrow" />
                </button>
                <div className="menu-panel submenu-panel" role="menu" aria-label={t('export')}>
                  <button type="button" disabled={working || welcome} onClick={() => { close(); void exportPdf(); }}>
                    <FileText size={15} aria-hidden="true" />{t('exportPdf')}
                  </button>
                  <button type="button" disabled={working || welcome} onClick={() => { close(); void exportMarkdown('epub'); }}>
                    <BookOpen size={15} aria-hidden="true" />{t('exportEpub')}
                  </button>
                  <button type="button" disabled={working || welcome} onClick={() => { close(); void exportMarkdown('word'); }}>
                    <FilePenLine size={15} aria-hidden="true" />{t('exportWord')}
                  </button>
                  {pluginActions.filter(({ action }) => action.kind === 'export').map(({ plugin, action }) =>
                    <button type="button" key={`${plugin.id}:${action.id}`} disabled={working || welcome}
                      onClick={() => { close(); openPlugin(plugin, action); }}>
                      <span className="menu-icon" aria-hidden="true" />{action.title}
                    </button>)}
                </div>
              </div>
              <hr />
              <button type="button" disabled={working} onClick={() => { close(); openSettings(); }}>
                <Settings size={15} aria-hidden="true" />{t('settings')}<kbd>{shortcutLabel(',')}</kbd>
              </button>
              {nativeChrome && <>
                <hr />
                {/* Only seen when the macOS native menu could not be installed. Without this the
                    fallback had no way to quit: closing the window hides it, it does not exit. */}
                <button type="button" disabled={working} onClick={() => { close(); void perform('quit'); }}>
                  <Power size={15} aria-hidden="true" />{t('quit')}<kbd>{shortcutLabel('Q')}</kbd>
                </button>
              </>}
            </div>}
          </Menu>
          <Menu className="edit-menu" label={t('editMenu')}>
            {(close) => <div className="menu-panel command-list" aria-label={t('editMenu')}>
              <div className="command-section">
                <button type="button" disabled={working || reading || !hasSelection} onClick={() => { close(); void copySelection(true); }}>
                  <Scissors size={15} aria-hidden="true" />{t('cut')}<kbd>{shortcutLabel('X')}</kbd>
                </button>
                <button type="button" disabled={working || reading || !hasSelection} onClick={() => { close(); void copySelection(false); }}>
                  <Clipboard size={15} aria-hidden="true" />{t('copy')}<kbd>{shortcutLabel('C')}</kbd>
                </button>
                <button type="button" disabled={working || reading} onClick={() => { close(); void pasteClipboard(); }}>
                  <ClipboardPaste size={15} aria-hidden="true" />{t('paste')}<kbd>{shortcutLabel('V')}</kbd>
                </button>
                <button type="button" disabled={working || reading} onClick={() => {
                  close();
                  const view = editor.current;
                  if (!view) return;
                  view.focus();
                  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
                }}>
                  <TextSelect size={15} aria-hidden="true" />{t('selectAll')}<kbd>{shortcutLabel('A')}</kbd>
                </button>
              </div>
              {editItems.map((section, index) => <div key={index} className="command-section">
                {section.map(({ label, level, shortcut, command, icon: Icon }) => <button key={label + (level ?? '')} type="button"
                  disabled={working || reading || (label === 'undo' && !canUndo) || (label === 'redo' && !canRedo)} onClick={() => {
                    close();
                    const view = editor.current;
                    if (view) { view.focus(); command(view); }
                  }}>
                  <Icon size={15} aria-hidden="true" />{t(label, level ? { level } : undefined)}
                  {shortcut && <kbd>{shortcutLabel(shortcut.replace('Mod-', '').replace('Shift-', '⇧ ').toUpperCase())}</kbd>}
                </button>)}
              </div>)}
            </div>}
          </Menu>
        </div>
      </div>
      <div className="bar-tabs">
        <nav className="tabs" aria-label={t('tabs')}>
          {tabs.map((tab) => <div key={tab.key} className="tab" data-active={tab === active} data-preview={tab.preview}
            onDoubleClick={(event) => {
              // Keeping a tab must not also toggle the window, which is the strip's own gesture.
              event.stopPropagation();
              if (!tab.preview) return;
              tab.preview = false;
              redraw();
            }}>
            <button className="tab-name" aria-current={tab === active ? 'true' : undefined}
              title={tab.autosave.error || tab.file?.path || localName(tab)} disabled={working} onClick={() => setActive(tab)}>
              <FileText size={14} aria-hidden="true" /><span>{localName(tab)}</span>
              {tab.dirty && <span className="dirty" data-failed={Boolean(tab.autosave.error)} aria-label={t(tab.autosave.error ? 'saveFailed' : 'unsavedChanges')} />}
            </button>
            <button className="icon-button tab-close" title={t('closeTab', { name: localName(tab) })} aria-label={t('closeTab', { name: localName(tab) })} disabled={working}
              onClick={() => void perform('closeTab', tab)}><X size={13} aria-hidden="true" /></button>
          </div>)}
        </nav>
        <button className="icon-button tab-add" type="button" title={t('newTab')} aria-label={t('newTab')} disabled={working} onClick={() => void perform('new')}>
          <Plus size={17} aria-hidden="true" />
        </button>
      </div>
      <div className="bar-trailing">
        {frameless && <WindowControls labels={{ minimize: t('minimize'), maximize: t('maximize'), restore: t('restore'), close: t('close') }} />}
      </div>
    </header>
    <div className="shell">
    <FileTree {...{ folder, refresh, activeParts }} hidden={!showFiles} disabled={working} onError={setFileError} onFocusFolder={(parts) => { importFolder.current = parts; }}
      onMutated={applyMutation}
      expanded={expanded}
      onToggleFolder={(parts) => setExpanded((current) => {
        const next = new Set(current);
        const key = parts.join('\u0000');
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
      })}
      onPick={() => void perform('folder')} onNew={() => void perform('new')}
      onClose={() => void perform('closeFolder')} onRefresh={() => perform('refresh')}
      resize={dockFiles && <SidebarResize side="left" label={t('resizeFiles')} controls="file-sidebar"
        width={dockedFilesWidth} limit={limit} onResize={setFilesWidth} />}
      onOpen={(parts, preview = true) => {
        if (window.matchMedia('(max-width: 640px)').matches) setShowFiles(false);
        // The single click that precedes a double click may still be opening;
        // remember the request so that open keeps the tab instead.
        if (!preview) keepNext.current = parts.join('\u0000');
        void perform(parts, active, preview);
      }} footer={<button className="settings-trigger" type="button" disabled={working} onClick={() => openSettings()}>
        <Settings size={16} aria-hidden="true" />{t('settings')}
      </button>} />
    <main className="workspace">
      <section className="document-pane" aria-label={t('document')}>
        <header className="document-tools">
          <div className="breadcrumbs" title={active.file?.path ?? localName(active)}>
            {activeParts && <><span>{folder?.name}</span>{activeParts.slice(0, -1).map((part, index) => <span className="crumb" key={index}>
              <ChevronRight size={12} aria-hidden="true" />{part}</span>)}<ChevronRight size={12} aria-hidden="true" /></>}
            <strong>{localName(active)}</strong>
          </div>
          <div className="document-actions">
            <div className="modes" role="group" aria-label={t('documentMode')}>
              {(Object.keys(modes) as Mode[]).map((mode) => {
                const Icon = modes[mode];
                const label = t(mode);
                return <button key={mode} title={label} aria-label={label} disabled={working}
                  aria-pressed={active.mode === mode} onClick={() => { active.mode = mode; redraw(); }}>
                  <Icon size={15} aria-hidden="true" /><span>{label}</span>
                </button>;
              })}
            </div>
            <button className="icon-button outline-toggle" type="button" title={t('outline')} aria-label={t('outline')} aria-expanded={showOutline}
              onClick={() => setShowOutline(!showOutline)}><ListTree size={17} aria-hidden="true" /></button>
          </div>
        </header>
        {(fileError || active.autosave.error) && <div className="banner" role="alert"><CircleAlert size={16} aria-hidden="true" />
          <span>{localError(fileError || active.autosave.error, language)}</span>
          {fileError ? <button className="icon-button" onClick={() => setFileError('')} aria-label={t('dismissError')}><X size={15} aria-hidden="true" /></button>
            : <button disabled={working} onClick={() => void perform('save')}>{t('retrySave')}</button>}</div>}
        {notice && <div className="banner notice" role="status"><Check size={16} aria-hidden="true" />
          <span>{notice}</span><button className="icon-button" onClick={() => setNotice('')} aria-label={t('dismissError')}><X size={15} aria-hidden="true" /></button></div>}
        {importProgress && <div className="banner notice" role="status">
          <span>{t(importProgress.stage === 'preparing' ? 'importPreparing'
            : importProgress.stage === 'uploading' ? 'importUploading'
            : importProgress.stage === 'reading' ? 'importReading'
            : importProgress.stage === 'downloading' ? 'importDownloading' : 'importProcessing')}</span>
          {importProgress.totalPages > 0 && <span>{t('importPages', { done: importProgress.extractedPages, total: importProgress.totalPages })}</span>}
          <button type="button" onClick={() => { void invoke('cancel_import').catch(() => {}); }}>{t('cancel')}</button>
        </div>}
        {settings.preferences.editor.showToolbar && !reading && <div className="format-toolbar" role="toolbar" aria-label={t('showToolbar')}>
          {editItems.flat().filter(({ label }) => !['undo', 'redo', 'findReplace'].includes(label)).map(({ label, command, icon: Icon, level }) => {
            const pressed = label === 'heading' ? currentFormat.heading === level
              : label === 'bullets' || label === 'numbers' || label === 'tasks' ? currentFormat.list === label
              : label === 'inlineCode' ? currentFormat.code
              : label === 'bold' || label === 'italic' || label === 'strikethrough' || label === 'highlight' || label === 'link' || label === 'quote' ? currentFormat[label] : undefined;
            return <button type="button" className="icon-button" key={`${label}-${level ?? ''}`} aria-pressed={pressed}
            title={label === 'heading' ? t(label, { level: level ?? 1 }) : t(label)} aria-label={label === 'heading' ? t(label, { level: level ?? 1 }) : t(label)}
            disabled={working} onMouseDown={(event) => event.preventDefault()} onClick={() => run(command)}><Icon size={15} aria-hidden="true" /></button>;
          })}
        </div>}
        <div className="document-body" data-welcome={welcome}>
          <div className="editor-host" ref={editorHost} data-mode={active.mode} hidden={reading} onContextMenu={openContext} />
          {welcome && <div className="welcome">
            <div className="welcome-icon"><NotebookPen size={25} strokeWidth={1.6} aria-hidden="true" /></div>
            <h1>{t('newNote')}</h1>
            <div className="welcome-actions">
              <button className="primary" disabled={working} onClick={() => { active.welcome = false; redraw(); editor.current?.focus(); }}>{t('startWriting')}</button>
              <button disabled={working} onClick={() => void perform('open')}>{t('openFile')}</button>
              <button disabled={working} onClick={() => void perform('folder')}>{t('openFolder')}</button>
            </div>
          </div>}
          <div className="preview-scroll" hidden={!reading} onScroll={(event) => {
            if (previewHost.current?.hasChildNodes()) active.readingScrollTop = event.currentTarget.scrollTop;
          }}>
            {previewError && <p className="preview-error" role="alert">{localError(previewError, language)}</p>}
            <article className="rendered reading" aria-label={t('readOnly')} ref={previewHost} />
          </div>
        </div>
      </section>
      {showOutline && <aside id="outline-sidebar" className="outline" aria-label={t('outline')}>
        {dockOutline && <SidebarResize side="right" label={t('resizeOutline')} controls="outline-sidebar"
          width={dockedOutlineWidth} limit={limit} onResize={setOutlineWidth} />}
        <header className="sidebar-header"><ListTree size={15} aria-hidden="true" /><h2>{t('outline')}</h2>
        </header>
        <div className="tree-scroll">{outlineRowsHere.length ? <ul className="tree-list outline-list">
          {outlineRowsHere.map(({ heading, depth, path, hasChildren }) => <li key={path} className="outline-row"
            style={{ paddingInlineStart: `${0.35 + depth * 0.7}rem` }}
            onDoubleClick={() => jump(heading)}>
            <button className="tree-item outline-item" disabled={working} aria-current={!reading && currentHeading === heading ? 'location' : undefined}
              aria-expanded={hasChildren ? !collapsedOutline.has(path) : undefined}
              aria-label={t('outlineHeading', { level: heading.level, name: heading.label || t('untitledHeading') })}
              title={t('jumpToHeading')}
              onClick={() => { if (hasChildren) toggleOutline(path); else jump(heading); }}>
              {hasChildren
                ? <span className="outline-arrow" aria-hidden="true">▸</span>
                : <span className="outline-arrow" aria-hidden="true" />}
              {heading.label || t('untitledHeading')}
            </button>
          </li>)}
        </ul> : <p className="tree-hint">{t('noHeadings')}</p>}</div>
      </aside>}
    </main>
    </div>
    <footer className="statusbar" hidden={!settings.preferences.editor.showStatusBar}>
      <span className="save-status" role="status" data-error={Boolean(active.autosave.error)}>
        {active.autosave.error ? <CircleAlert size={13} aria-hidden="true" /> : active.file && !active.dirty && <Check size={13} aria-hidden="true" />}{saveStatus}
      </span>
      <span>{!reading && <>{t('cursorPosition', { line: line.number, column: position - line.from + 1 })}<span className="status-divider" /></>}UTF-8{active.format.bom ? ' BOM' : ''}
        <span className="status-divider" />{active.format.ending === '\r\n' ? 'CRLF' : 'LF'}</span>
    </footer>
    {frameless && <WindowResizers />}
    {context && <ContextMenu x={context.x} y={context.y} label={t('editorMenu')} items={contextItems} onClose={() => setContext(null)} />}
    <Suspense fallback={null}>{settingsOpen && <SettingsDialog dialog={settingsDialog} state={settings} plugins={inventory} refreshPlugins={refreshPlugins} onClose={() => setSettingsOpen(false)} />}</Suspense>
    <Suspense fallback={null}>{pluginSelection && <PluginDialog selection={pluginSelection} locale={language} onClose={() => setPluginSelection(undefined)} />}</Suspense>
    <dialog ref={prompt} aria-labelledby="save-title" onClose={(event) => {
      const value = event.currentTarget.returnValue;
      resolvePrompt.current?.(value === 'save' || value === 'saveAs' || value === 'discard' ? value : 'cancel');
      resolvePrompt.current = null;
    }}>
      <form method="dialog">
        <h2 id="save-title">{t('saveChanges')}</h2>
        <p>{promptTab && t('unsavedFile', { name: localName(promptTab) })}</p>
        {promptTab?.autosave.error && <p className="preview-error">{localError(promptTab.autosave.error, language)}</p>}
        <div className="dialog-actions">
          <button value="cancel" autoFocus>{t('cancel')}</button>
          <button value="discard">{t('discard')}</button>
          {promptTab?.autosave.error && <button value="saveAs">{t('saveAs')}</button>}
          <button className="primary" value="save">{t('save')}</button>
        </div>
      </form>
    </dialog>
  </div>;
}

function shortcutLabel(key: string) {
  const parts = key.split(' ');
  const shifted = parts[0] === '⇧';
  const value = shifted ? parts.slice(1).join(' ') : key;
  return [navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl', ...(shifted ? ['Shift'] : []), value].join('+');
}

function Root() {
  const settings = useSettings();
  useEffect(() => {
    // The window starts hidden so the WebView never shows an unpainted frame; show it once the
    // first commit is on screen.
    if (isTauri()) void getCurrentWindow().show().catch(() => {});
  }, []);
  return <languageContext.Provider value={settings.preferences.language}>
    <App settings={settings} />
  </languageContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<Root />);
