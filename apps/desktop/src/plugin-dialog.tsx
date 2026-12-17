import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { useTranslation } from './locale';
import { changedLines, type Options, type OptionValue, type PluginLabel, type PluginOption, type PluginSelection } from './plugins';
import { PluginErrorNotice } from './plugin-settings';
import './plugins.css';

export default function PluginDialog({ selection, locale, onClose }: {
  selection: PluginSelection; locale: string; onClose: () => void;
}) {
  const t = useTranslation();
  const { plugin, action } = selection;
  const dialog = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Options>({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(true);
  const [stale, setStale] = useState(true);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<number>();
  const [preparingEnvironment, setPreparingEnvironment] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [image, setImage] = useState('');
  const [zoom, setZoom] = useState(100);
  const [result, setResult] = useState<string>();
  const [savedArtifact, setSavedArtifact] = useState(false);
  const job = useRef<number | undefined>(undefined);
  const stopped = useRef(false);
  const url = useRef('');

  function release() {
    stopped.current = true;
    if (job.current !== undefined) void invoke('plugin_close', { id: job.current }).catch(() => {});
    if (url.current) URL.revokeObjectURL(url.current);
  }
  function close() { release(); onClose(); }
  const report = (failure: unknown) => { if (!stopped.current) setError(String(failure)); };
  async function execute(op: 'prepare' | 'run', options: Options) {
    const onProgress = new Channel<{ percent?: number; stage?: string }>();
    onProgress.onmessage = ({ percent, stage }) => {
      if (stopped.current) return;
      setPreparingEnvironment(stage === 'environment');
      setProgress(percent);
    };
    return invoke<{ options?: Options; text?: string; pages?: number; warnings?: string[] }>('plugin_execute', {
      id: job.current, op, options, onProgress,
    });
  }
  async function showPage(number: number, options: Options) {
    const png = await invoke<ArrayBuffer>('plugin_page', { id: job.current, page: number, options });
    if (stopped.current) return;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
    setImage(url.current);
    setPage(number);
  }
  async function generate(options: Options) {
    setError(''); setWarnings([]); setProgress(undefined); setStale(true); setSavedArtifact(false); setResult(undefined);
    const data = await execute('run', options);
    if (stopped.current) return;
    if (data.pages) {
      await showPage(1, options);
      setCount(data.pages);
    }
    setResult(data.text);
    setWarnings(data.warnings ?? []);
    setSavedArtifact(action.kind === 'export');
    setStale(false);
  }
  async function initialize() {
    try {
      const id = job.current ?? await invoke<number | null>('plugin_open', { request: {
        id: plugin.id, version: plugin.version, action: action.id, text: selection.text,
        file: selection.file, name: selection.name, locale,
      } });
      if (id == null) { if (!stopped.current) close(); return; }
      if (stopped.current) { await invoke('plugin_close', { id }); return; }
      job.current = id;
      const defaults = Object.fromEntries((action.options ?? []).filter((item) => item.default !== undefined).map((item) => [item.id, item.default!])) as Options;
      setValues(defaults);
      const options = action.prepare ? (await execute('prepare', {})).options ?? defaults : defaults;
      if (stopped.current) return;
      setValues(options);
      setReady(true);
      if (action.preview) await generate(options);
    } catch (failure) { report(failure); }
    finally { if (!stopped.current) setBusy(false); }
  }
  useEffect(() => {
    dialog.current?.showModal();
    void initialize();
    return release;
    // The parent mounts a fresh dialog for each captured selection.
  }, []);

  async function task(work: () => Promise<unknown>) {
    setBusy(true); setProgress(undefined); setPreparingEnvironment(false); setError('');
    try { await work(); } catch (failure) { report(failure); }
    finally { if (!stopped.current) setBusy(false); }
  }
  function change(key: string, value: OptionValue | undefined) {
    const next = { ...values };
    if (value === undefined) delete next[key]; else next[key] = value;
    setValues(next); setStale(true);
  }
  const options = action.options ?? [];
  const fields = new Map(options.map((field) => [field.id, field]));
  const groups = action.optionGroups ?? [];
  const grouped = new Set(groups.flatMap((group) => group.fields));
  const label = (item: PluginLabel) => item.labels?.[locale] ?? item.label;
  function optionField(field: PluginOption) {
    const value = values[field.id];
    const setValue = (next: OptionValue | undefined) => change(field.id, next);
    return <label className="plugin-field" data-type={field.type} key={field.id}>
      <span>{label(field)}</span>
      {field.type === 'boolean' ? <input type="checkbox" disabled={busy} checked={value === true} onChange={(e) => setValue(e.target.checked)} /> :
      field.type === 'multiline' ? <textarea disabled={busy} rows={3} value={String(value ?? '')} onChange={(e) => setValue(e.target.value)} /> :
      field.type === 'choice' ? <select disabled={busy} value={String(value ?? '')} onChange={(e) => setValue(e.target.value || undefined)}>
        {value === undefined && <option value="">—</option>}
        {field.choices.map((choice) => <option key={choice.value} value={choice.value}>{label(choice)}</option>)}
      </select> : <input disabled={busy} type={field.type === 'integer' ? 'number' : 'text'}
        value={String(value ?? '')} min={field.type === 'integer' ? field.min : undefined} max={field.type === 'integer' ? field.max : undefined}
        onChange={(e) => setValue(field.type === 'integer'
          ? (e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber)
          : e.target.value)} />}
    </label>;
  }

  const diff = result !== undefined && action.kind === 'transform' ? changedLines(selection.text ?? '', result) : null;
  return <dialog ref={dialog} className="plugin-dialog" data-preview={!!action.preview} aria-labelledby="plugin-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <h2 id="plugin-title">{action.title}</h2>
    <div className="plugin-body">
      <div className="plugin-options">
        {groups.map((group) => <fieldset className="plugin-group" key={group.fields[0]}>
          <legend>{label(group)}</legend>
          {group.fields.map((id) => optionField(fields.get(id)!))}
        </fieldset>)}
        {options.filter(({ id }) => !grouped.has(id)).map(optionField)}
        {warnings.length > 0 && <ul>{warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
      </div>
      {action.preview && <section className="plugin-preview" aria-label={t('pluginPreview')}>
        <div className="plugin-pages">
          <div className="plugin-page-controls">
            <button type="button" aria-label={t('pluginPrevious')} disabled={busy || stale || page <= 1} onClick={() => void task(() => showPage(page - 1, values))}>←</button>
            <output>{count ? `${page} / ${count}` : '—'}</output>
            <button type="button" aria-label={t('pluginNext')} disabled={busy || stale || page >= count} onClick={() => void task(() => showPage(page + 1, values))}>→</button>
          </div>
          <div className="plugin-zoom-controls">
            <input aria-label={t('pluginZoom')} type="range" min={50} max={200} step={25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
            <output>{zoom}%</output>
          </div>
          {stale && image && <span role="status">{t('pluginStale')}</span>}
        </div>
        <div className="plugin-paper">{image && <img src={image} alt={`${t('pluginPreview')} ${page}`} style={{ width: `${zoom}%` }} />}</div>
      </section>}
    </div>
    {busy && <div className="plugin-runtime-progress">
      {preparingEnvironment && <p className="plugin-note" role="status">{t('pluginEnvironmentPreparing')}</p>}
      <progress aria-label={t('pluginProgress')} value={progress} max={100} />
    </div>}
    {error && <PluginErrorNotice detail={error} />}
    {diff && !stale && <div className="plugin-diff" aria-label={t('pluginChanges')}><pre data-change="remove">{diff[0]}</pre><pre data-change="add">{diff[1]}</pre></div>}
    <div className="dialog-actions">
      <button type="button" onClick={close}>{t(busy ? 'cancel' : 'close')}</button>
      {error && !ready && <button type="button" onClick={() => void task(initialize)}>{t('pluginEnableRetry')}</button>}
      <button type="button" disabled={!ready || busy} onClick={() => void task(() => generate(values))}>{t(action.preview ? 'pluginRefresh' : 'pluginRun')}</button>
      {savedArtifact && !stale && <button type="button" className="plugin-primary" disabled={busy} onClick={() => void task(async () => {
        if (await invoke<boolean>('plugin_save', { id: job.current })) close();
      })}>{t('saveAs')}</button>}
      {result !== undefined && !stale && <button type="button" disabled={busy} onClick={() => {
        try { selection.apply(result); close(); } catch (failure) { report(failure); }
      }}>{t(action.kind === 'transform' ? 'pluginApply' : 'newNote')}</button>}
    </div>
  </dialog>;
}
