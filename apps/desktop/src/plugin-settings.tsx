import { useState } from 'react';
import { useTranslation } from './locale';
import { managePlugins, pluginEnvironmentError, type Inventory, type Management } from './plugins';
import './plugins.css';

export function PluginErrorNotice({ detail }: { detail: string }) {
  const t = useTranslation();
  const environment = pluginEnvironmentError(detail);
  return <div role="alert" className="plugin-error">
    {environment ? <>
      <strong>{t('pluginEnvironmentFailed')}</strong>
      <p>{t(environment === 'missing-dependency' ? 'pluginRepairHint' : 'pluginRetryHint')}</p>
      <details><summary>{t('pluginErrorDetails')}</summary><p>{detail.slice(detail.indexOf(':') + 2)}</p></details>
    </> : <p>{detail}</p>}
  </div>;
}

export function PluginSettings({ inventory, refresh }: { inventory: Inventory; refresh: () => Promise<void> }) {
  const t = useTranslation();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Management['op'] | 'reload'>();
  const [confirm, setConfirm] = useState<Management>();

  async function manage(request?: Management) {
    setBusy(request?.op ?? 'reload');
    setError('');
    setConfirm(undefined);
    try {
      if (request) await managePlugins(request);
      await refresh();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(undefined);
    }
  }

  return <section className="plugin-settings">
    <div className="plugin-toolbar">
      <button type="button" className="plugin-primary" disabled={!!busy} onClick={() => void manage({ op: 'install', replace: false })}>{t('pluginInstall')}</button>
      {inventory.plugins.length > 0 && <button type="button" disabled={!!busy} onClick={() => setConfirm({ op: 'install', replace: true })}>{t('pluginUpdate')}</button>}
      <button type="button" disabled={!!busy} onClick={() => void manage()}>{t('pluginReload')}</button>
    </div>
    <p className="plugin-note">{t('pluginManagedEnvironment')}</p>
    {busy && <p className="plugin-note" role="status">{t(['install', 'enable', 'repair'].includes(busy) ? 'pluginEnvironmentPreparing' : 'pluginWorking')}</p>}
    {confirm && <div className="plugin-confirm" role="group" aria-label={t('pluginConfirm')}>
      <p>{t(confirm.op === 'enable' ? 'pluginTrust' : confirm.op === 'remove' ? 'pluginRemoveConfirm' : 'pluginUpdateConfirm')}</p>
      <div className="plugin-toolbar">
        <button type="button" onClick={() => void manage(confirm)}>{t('pluginConfirm')}</button>
        <button type="button" onClick={() => setConfirm(undefined)}>{t('cancel')}</button>
      </div>
    </div>}
    {error && <PluginErrorNotice detail={error} />}
    {inventory.errors.length > 0 && <ul className="theme-errors" role="alert">{inventory.errors.map((item) => <li key={item}>{item}</li>)}</ul>}
    {inventory.plugins.length === 0 && <p className="plugin-empty">{t('pluginNoneInstalled')}</p>}
    <ul className="plugin-installed">{inventory.plugins.map(({ manifest, enabled, customPython, environment }) => <li key={manifest.id}>
      <div className="plugin-row">
        <div className="plugin-identity">
          <strong>{manifest.name}</strong>
          <span className="plugin-state">v{manifest.version} · {t(enabled ? 'pluginEnabled' : 'pluginDisabled')}</span>
        </div>
        <button type="button" disabled={!!busy} onClick={() => enabled ? void manage({ op: 'disable', id: manifest.id }) : setConfirm({ op: 'enable', id: manifest.id })}>{t(enabled ? 'pluginDisable' : 'pluginEnable')}</button>
      </div>
      {enabled && !customPython && environment === 'pending' && <p className="plugin-note">{t('pluginEnvironmentPending')}</p>}
      <details className="plugin-details">
        <summary>{t('pluginManage')}</summary>
        <p className="plugin-note">{manifest.id}</p>
        <div className="plugin-toolbar">
          {customPython ? <button type="button" disabled={!!busy} onClick={() => void manage({ op: 'interpreter', id: manifest.id, reset: true })}>{t('pluginResetPython')}</button> :
            <button type="button" disabled={!!busy} onClick={() => void manage({ op: 'repair', id: manifest.id })}>{t('pluginRepair')}</button>}
          <button type="button" disabled={!!busy} onClick={() => setConfirm({ op: 'remove', id: manifest.id })}>{t('pluginRemove')}</button>
        </div>
      </details>
    </li>)}</ul>
  </section>;
}
