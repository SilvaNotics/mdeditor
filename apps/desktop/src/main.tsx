import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { decodeDocument, defaultFormat, encodeDocument, type DocumentFormat } from './document-format';
import { editorState, presentation, sourcePresentation } from './editor';
import { buildPreview } from './preview';
import { PreviewQueue } from './preview-queue';
import { createDiagramRenderer } from './diagrams';
import { FileTree, type FileInfo, type Folder, type OpenedFile } from './workspace';
import { collectHeadings, type Heading } from './markdown-structure';
import { livePreview } from './live-preview';
import { Autosave } from './autosave';
import { ThemeMenu } from './theme-menu';
import './style.css';

type Choice = 'save' | 'saveAs' | 'discard' | 'cancel';
type Action = 'new' | 'open' | 'folder' | 'refresh' | 'save' | 'saveAs' | 'closeTab' | 'quit';

type Mode = 'live' | 'source' | 'reading';
const modes = { live: 'Live preview', source: 'Source', reading: 'Reading' } as const;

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

  constructor(notify: () => void, opened?: OpenedFile) {
    const document = opened ? decodeDocument(opened.text) : { text: '', format: defaultFormat };
    this.state = editorState(document.text);
    this.saved = this.state.doc;
    this.format = document.format;
    this.file = opened?.file ?? null;
    this.autosave = new Autosave(() => this.file !== null && this.dirty, () => this.write(false), notify);
  }

  get name() { return this.file?.name ?? 'Untitled.md'; }
  get dirty() { return !this.state.doc.eq(this.saved); }

  async write(saveAs: boolean) {
    const snapshot = this.state.doc;
    if (this.file && !saveAs && !this.dirty) return true;
    const result = await invoke<FileInfo | null>('save_document', {
      id: this.file?.id ?? null, text: encodeDocument(snapshot.toString(), this.format), saveAs,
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

function App() {
  const editorHost = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const previewHost = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLDialogElement>(null);
  const resolvePrompt = useRef<((choice: Choice) => void) | null>(null);
  const busy = useRef(false);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [tabs, setTabs] = useState(() => [new Tab(redraw)]);
  const [active, setActive] = useState(tabs[0]!);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [refresh, bumpRefresh] = useReducer((count: number) => count + 1, 0);
  const [previewQueue] = useState(() => new PreviewQueue());
  const [renderDiagrams] = useState(createDiagramRenderer);
  const [working, setWorking] = useState(false);
  const [fileError, setFileError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [promptTab, setPromptTab] = useState<Tab | null>(null);
  const [showOutline, setShowOutline] = useState(true);
  const [outline, setOutline] = useState<{ tab: Tab; headings: Heading[] }>();
  const reading = active.mode === 'reading';
  const position = active.state.selection.main.head;
  const document = active.state.doc;
  const line = document.lineAt(position);
  const fileId = active.file?.id;

  useLayoutEffect(() => {
    if (reading || !editorHost.current) return;
    const view = new EditorView({ parent: editorHost.current, state: active.state, dispatchTransactions: (transactions, instance) => {
      const before = instance.state;
      instance.update(transactions);
      active.state = instance.state;
      if (before.doc !== instance.state.doc) active.autosave.changed();
      if (before.doc !== instance.state.doc || !before.selection.eq(instance.state.selection)) redraw();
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
    const extension = active.mode === 'source' ? sourcePresentation : [
      EditorView.contentAttributes.of({ 'aria-label': 'Live Markdown editor' }),
      livePreview(async (text, signal) => {
        const html = await invoke<string>('render_markdown', { text });
        signal.throwIfAborted();
        return buildPreview(html, imageLoader(fileId), signal, renderDiagrams);
      }),
    ];
    editor.current?.dispatch({ effects: presentation.reconfigure(extension) });
  }, [active, active.mode, fileId, reading, renderDiagrams]);

  useEffect(() => {
    if (!showOutline) return;
    const timer = window.setTimeout(() => setOutline({ tab: active, headings: collectHeadings(document) }), 120);
    return () => window.clearTimeout(timer);
  }, [active, document, showOutline]);

  useLayoutEffect(() => {
    previewHost.current?.replaceChildren();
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
    const timeout = window.setTimeout(() => previewQueue.enqueue(async () => {
      if (signal.aborted) return;
      try {
        const html = await invoke<string>('render_markdown', { text: document.toString() });
        if (signal.aborted) return;
        const fragment = await buildPreview(html, imageLoader(fileId), signal, renderDiagrams);
        if (!signal.aborted) {
          setPreviewError('');
          previewHost.current?.replaceChildren(fragment);
          if (previewHost.current?.parentElement) previewHost.current.parentElement.scrollTop = active.readingScrollTop;
        }
      } catch (error) {
        if (!signal.aborted) setPreviewError(String(error));
      }
    }), 200);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [document, fileId, active, reading, previewQueue, renderDiagrams]);

  function jump(heading: Heading, index: number) {
    if (reading) {
      previewHost.current?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]?.scrollIntoView({ block: 'start' });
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
    if (tab.file && await tab.autosave.flush()) return true;
    if (!tab.dirty) return true;
    const choice = await askToSave(tab);
    if (choice === 'discard') return true;
    if (choice === 'cancel') return false;
    return tab.autosave.run(() => tab.write(choice === 'saveAs'));
  }

  function openTab(opened?: OpenedFile) {
    const existing = opened && tabs.find((tab) => tab.file?.id === opened.file.id);
    if (existing) {
      setActive(existing);
      return;
    }
    const tab = new Tab(redraw, opened);
    const placeholder = opened && tabs.length === 1 && !active.file && !active.state.doc.length && !active.dirty;
    setTabs(placeholder ? [tab] : [...tabs, tab]);
    setActive(tab);
  }

  async function perform(action: Action | string[], tab = active) {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setFileError('');
    if (editorHost.current) editorHost.current.inert = true;
    try {
      if (Array.isArray(action)) {
        openTab(await invoke<OpenedFile>('open_workspace_document', { parts: action }));
      } else if (action === 'save' || action === 'saveAs') {
        await tab.autosave.run(() => tab.write(action === 'saveAs'));
      } else if (action === 'open') {
        const opened = await invoke<OpenedFile | null>('open_document');
        if (opened) openTab(opened);
      } else if (action === 'folder') {
        const result = await invoke<Folder | null>('pick_workspace');
        if (result) { setFolder(result); bumpRefresh(); }
      } else if (action === 'refresh' && folder) {
        setFolder({ ...folder, entries: await invoke<Folder['entries']>('list_workspace', { parts: [] }) });
        bumpRefresh();
      } else if (action === 'new') {
        openTab();
      } else if (action === 'closeTab' && await canLeave(tab)) {
        if (tab.file) await invoke('close_document', { id: tab.file.id });
        const next = tabs.filter((item) => item !== tab);
        if (!next.length) next.push(new Tab(redraw));
        setTabs(next);
        if (tab === active) setActive(next[Math.min(tabs.indexOf(tab), next.length - 1)]!);
      } else if (action === 'quit') {
        for (const item of tabs) if (!(await canLeave(item))) return;
        await getCurrentWindow().destroy();
      }
    } catch (error) {
      setFileError(String(error));
    } finally {
      if (editorHost.current) editorHost.current.inert = false;
      busy.current = false;
      setWorking(false);
    }
  }

  const performRef = useRef(perform);
  performRef.current = perform;
  useEffect(() => {
    const hotkey = (event: KeyboardEvent) => {
      if ((!event.metaKey && !event.ctrlKey) || event.altKey || prompt.current?.open) return;
      const key = event.key.toLowerCase();
      const action = key === 's' ? (event.shiftKey ? 'saveAs' : 'save')
        : key === 'o' ? (event.shiftKey ? 'folder' : 'open') : key === 'n' ? 'new' : key === 'w' ? 'closeTab' : null;
      if (action) {
        event.preventDefault();
        void performRef.current(action);
      }
    };
    window.addEventListener('keydown', hotkey);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      void performRef.current('quit');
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

  return <div className="app">
    <header className="toolbar">
      <div className="document-name"><span className="mark" aria-hidden="true">M<span>↓</span></span>
        <strong title={active.file?.path}>{active.name}</strong></div>
      <nav aria-label="File actions">
        <button disabled={working} onClick={() => void perform('new')}>New</button>
        <button disabled={working} onClick={() => void perform('open')}>Open…</button>
        <button disabled={working} onClick={() => void perform('saveAs')}>Save As…</button>
        <button className="primary" disabled={working} onClick={() => void perform('save')}>Save</button>
        <ThemeMenu />
      </nav>
    </header>
    <nav className="tabs" aria-label="Open documents">
      {tabs.map((tab) => <div key={tab.key} className="tab" data-active={tab === active}>
        <button aria-current={tab === active ? 'true' : undefined} title={tab.autosave.error || tab.file?.path || tab.name}
          disabled={working} onClick={() => setActive(tab)}>{tab.name}
          {tab.dirty && <span className="dirty" data-failed={Boolean(tab.autosave.error)} aria-label={tab.autosave.error ? 'Save failed' : 'Unsaved changes'} />}</button>
        <button className="tab-close" aria-label={`Close ${tab.name}`} disabled={working}
          onClick={() => void perform('closeTab', tab)}>×</button>
      </div>)}
    </nav>
    {(fileError || active.autosave.error) && <div className="banner" role="alert"><span>{fileError || active.autosave.error}</span>
      {fileError ? <button onClick={() => setFileError('')} aria-label="Dismiss error">×</button>
        : <button disabled={working} onClick={() => void perform('save')}>Retry save</button>}</div>}
    <main className="workspace" data-outline={showOutline}>
      <FileTree {...{ folder, refresh }} disabled={working} onError={setFileError} onPick={() => void perform('folder')}
        onRefresh={() => void perform('refresh')} onOpen={(parts) => void perform(parts)} />
      <section className="pane document-pane" aria-label="Document">
        <div className="pane-label document-tools">
          <div className="modes" role="group" aria-label="Document mode">
            {(Object.keys(modes) as Mode[]).map((mode) => <button key={mode} disabled={working}
              aria-pressed={active.mode === mode} onClick={() => { active.mode = mode; redraw(); }}>{modes[mode]}</button>)}
          </div>
          <button type="button" aria-pressed={showOutline} onClick={() => setShowOutline(!showOutline)}>Outline</button>
        </div>
        <div className="editor-host" ref={editorHost} data-mode={active.mode} hidden={reading} />
        <div className="preview-scroll" hidden={!reading} onScroll={(event) => {
          if (event.currentTarget.querySelector('.rendered')?.hasChildNodes()) active.readingScrollTop = event.currentTarget.scrollTop;
        }}>
          {previewError && <p className="preview-error" role="alert">{previewError}</p>}
          <article className="rendered" aria-label="Read-only Markdown" ref={previewHost} />
        </div>
      </section>
      {showOutline && <aside className="outline" aria-label="Document outline">
        <header className="sidebar-header"><strong>Outline</strong></header>
        {outline?.tab === active && <div className="tree-scroll">{outline.headings.length ? <ul className="tree-list">
          {outline.headings.map((heading, index) => <li key={heading.from}>
            <button className="tree-item outline-item" disabled={working}
              style={{ paddingInlineStart: `${0.45 + (heading.level - 1) * 0.55}rem` }}
              aria-label={`Heading level ${heading.level}: ${heading.label || 'Untitled heading'}`}
              title={heading.label} onClick={() => jump(heading, index)}>{heading.label || 'Untitled heading'}</button>
          </li>)}
        </ul> : <p className="tree-hint">No headings</p>}</div>}
      </aside>}
    </main>
    <footer className="statusbar">
      <span>{active.autosave.writing ? 'Saving…' : active.autosave.error ? 'Save failed'
        : active.dirty ? (active.file ? 'Autosave pending' : 'Unsaved draft') : active.file ? 'Saved' : 'New document'}</span>
      <span>Ln {line.number}, Col {position - line.from + 1}<span className="status-divider" />UTF-8{active.format.bom ? ' BOM' : ''}
        <span className="status-divider" />{active.format.ending === '\r\n' ? 'CRLF' : 'LF'}</span>
    </footer>
    <dialog ref={prompt} aria-labelledby="save-title" onClose={(event) => {
      const value = event.currentTarget.returnValue;
      resolvePrompt.current?.(value === 'save' || value === 'saveAs' || value === 'discard' ? value : 'cancel');
      resolvePrompt.current = null;
    }}>
      <form method="dialog">
        <h2 id="save-title">Save changes?</h2>
        <p>{promptTab?.name} has unsaved changes.</p>
        {promptTab?.autosave.error && <p className="preview-error">{promptTab.autosave.error}</p>}
        <div className="dialog-actions">
          <button value="cancel" autoFocus>Cancel</button>
          <button value="discard">Discard</button>
          {promptTab?.autosave.error && <button value="saveAs">Save As…</button>}
          <button className="primary" value="save">Save</button>
        </div>
      </form>
    </dialog>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
