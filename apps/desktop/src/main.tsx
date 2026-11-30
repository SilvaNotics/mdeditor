import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { decodeDocument, defaultFormat, encodeDocument } from './document-format';
import { editorState, type EditorStatus } from './editor';
import { buildPreview } from './preview';
import { PreviewQueue } from './preview-queue';
import { createDiagramRenderer } from './diagrams';
import './style.css';

interface FileInfo { name: string; revision: number }
interface OpenedFile { file: FileInfo; text: string }
type Choice = 'save' | 'discard' | 'cancel';

function App() {
  const editorHost = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const previewHost = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLDialogElement>(null);
  const resolvePrompt = useRef<((choice: Choice) => void) | null>(null);
  const busy = useRef(false);
  const [previewQueue] = useState(() => new PreviewQueue());
  const [renderDiagrams] = useState(createDiagramRenderer);
  const previewAbort = useRef<AbortController>(null);
  const [working, setWorking] = useState(false);
  const [file, setFile] = useState<FileInfo | null>(null);
  const [format, setFormat] = useState(defaultFormat);
  const [status, setStatus] = useState<EditorStatus>({ document: Text.empty, line: 1, column: 1 });
  const [savedDocument, setSavedDocument] = useState(Text.empty);
  const [fileError, setFileError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const dirty = !status.document.eq(savedDocument);
  const name = file?.name ?? 'Untitled.md';

  useEffect(() => {
    if (!editorHost.current) return;
    const view = new EditorView({ parent: editorHost.current, state: editorState('', setStatus) });
    editor.current = view;
    view.focus();
    return () => view.destroy();
  }, []);

  const revision = file?.revision;
  useEffect(() => {
    const controller = new AbortController();
    previewAbort.current = controller;
    const { signal } = controller;
    setPreviewError('');
    if (!status.document.length) {
      previewHost.current?.replaceChildren();
      return () => controller.abort();
    }
    const timeout = window.setTimeout(() => previewQueue.enqueue(async () => {
      if (signal.aborted) return;
      try {
        const html = await invoke<string>('render_markdown', { text: status.document.toString() });
        if (signal.aborted) return;
        const load = revision === undefined ? null : (relativePath: string) =>
          invoke<ArrayBuffer>('read_preview_image', { revision, relativePath });
        const fragment = await buildPreview(html, load, signal, renderDiagrams);
        if (!signal.aborted) previewHost.current?.replaceChildren(fragment);
      } catch (error) {
        if (!signal.aborted) setPreviewError(String(error));
      }
    }), 200);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [status.document, revision, previewQueue, renderDiagrams]);

  function askToSave(): Promise<Choice> {
    return new Promise((resolve) => {
      const dialog = prompt.current;
      if (!dialog) return resolve('cancel');
      resolvePrompt.current = resolve;
      dialog.returnValue = '';
      dialog.showModal();
    });
  }

  async function save(saveAs: boolean) {
    const document = editor.current?.state.doc ?? Text.empty;
    const result = await invoke<FileInfo | null>('save_document', {
      text: encodeDocument(document.toString(), format), saveAs,
    });
    if (!result) return false;
    setFile(result);
    setSavedDocument(document);
    return true;
  }

  async function canLeave() {
    if (!dirty) return true;
    const choice = await askToSave();
    return choice === 'discard' || (choice === 'save' && await save(false));
  }

  function setDocument(opened: OpenedFile | null) {
    const next = opened ? decodeDocument(opened.text) : { text: '', format: defaultFormat };
    previewAbort.current?.abort();
    previewHost.current?.replaceChildren();
    const state = editorState(next.text, setStatus);
    editor.current?.setState(state);
    setStatus({ document: state.doc, line: 1, column: 1 });
    setSavedDocument(state.doc);
    setFormat(next.format);
    setFile(opened?.file ?? null);
    editor.current?.focus();
  }

  async function perform(action: 'new' | 'open' | 'save' | 'saveAs' | 'close') {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setFileError('');
    // Prevent the source from changing while a save or document switch is in flight.
    if (editorHost.current) editorHost.current.inert = true;
    try {
      if (action === 'save' || action === 'saveAs') {
        await save(action === 'saveAs');
      } else if (await canLeave()) {
        if (action === 'close') {
          await getCurrentWindow().destroy();
        } else if (action === 'new') {
          await invoke('new_document');
          setDocument(null);
        } else {
          const opened = await invoke<OpenedFile | null>('open_document');
          if (opened) setDocument(opened);
        }
      }
    } catch (error) {
      setFileError(String(error));
    } finally {
      if (editorHost.current) editorHost.current.inert = false;
      busy.current = false;
      setWorking(false);
      editor.current?.focus();
    }
  }

  const performRef = useRef(perform);
  performRef.current = perform;
  useEffect(() => {
    const hotkey = (event: KeyboardEvent) => {
      if ((!event.metaKey && !event.ctrlKey) || event.altKey || prompt.current?.open) return;
      const key = event.key.toLowerCase();
      const action = key === 's' ? (event.shiftKey ? 'saveAs' : 'save')
        : key === 'o' ? 'open' : key === 'n' ? 'new' : null;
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
      void performRef.current('close');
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
        <strong title={name}>{name}</strong>{dirty && <span className="dirty" aria-label="Unsaved changes" title="Unsaved changes" />}</div>
      <nav aria-label="File actions">
        <button disabled={working} onClick={() => void perform('new')}>New</button>
        <button disabled={working} onClick={() => void perform('open')}>Open</button>
        <button disabled={working} onClick={() => void perform('saveAs')}>Save As</button>
        <button className="primary" disabled={working} onClick={() => void perform('save')}>Save</button>
      </nav>
    </header>
    {fileError && <div className="banner" role="alert"><span>{fileError}</span>
      <button onClick={() => setFileError('')} aria-label="Dismiss error">×</button></div>}
    <main className="workspace">
      <section className="pane source" aria-label="Markdown editor">
        <div className="pane-label">Markdown</div>
        <div className="editor-host" ref={editorHost} />
      </section>
      <section className="pane preview" aria-label="Preview">
        <div className="pane-label">Preview</div>
        <div className="preview-scroll">
          {previewError && <p className="preview-error" role="alert">{previewError}</p>}
          <article className="rendered" ref={previewHost} />
        </div>
      </section>
    </main>
    <footer className="statusbar">
      <span>{dirty ? 'Modified' : file ? 'Saved' : 'New document'}</span>
      <span>Ln {status.line}, Col {status.column}<span className="status-divider" />UTF-8{format.bom ? ' BOM' : ''}
        <span className="status-divider" />{format.ending === '\r\n' ? 'CRLF' : 'LF'}</span>
    </footer>
    <dialog ref={prompt} aria-labelledby="save-title" onClose={(event) => {
      const value = event.currentTarget.returnValue;
      resolvePrompt.current?.(value === 'save' || value === 'discard' ? value : 'cancel');
      resolvePrompt.current = null;
    }}>
      <form method="dialog">
        <h2 id="save-title">Save changes?</h2>
        <p>{name} has unsaved changes.</p>
        <div className="dialog-actions">
          <button value="cancel" autoFocus>Cancel</button>
          <button value="discard">Discard</button>
          <button className="primary" value="save">Save</button>
        </div>
      </form>
    </dialog>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
