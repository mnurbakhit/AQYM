import { useEffect, useState } from 'react';
import type { Gateway, PaymentMode } from '../data/billing';
import { GATEWAY_NAMES, paymentCredentialFields } from '../data/billing';
import { fetchJsonSafe } from '../utils/apiClient';
import { AdminDialog } from './AdminDialog';

type CredentialStatus = Record<PaymentMode, Record<string, boolean>>;
const inputClass = 'block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal dark:border-[#262D3D] dark:bg-[#0D1017]';
const actionClass = 'rounded-lg bg-[#EA4B2B] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const mutedClass = 'text-xs text-slate-500 dark:text-slate-400';

export function PaymentCredentialsDialog({ token, gateway, initialMode, onClose, onSaved }: {
  token: string;
  gateway: Gateway;
  initialMode: PaymentMode;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const [configured, setConfigured] = useState<CredentialStatus>();
  const [liveOriginReady, setLiveOriginReady] = useState<boolean>();
  const [activate, setActivate] = useState(true);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const origin = window.location.origin;
  const secure = window.isSecureContext && /^https?:/.test(origin);
  const modeChanged = mode !== initialMode;
  const canActivate = mode === 'test' || liveOriginReady === true;
  const makeActive = modeChanged && activate && canActivate;
  const hasUpdates = Object.values(credentials).some((value) => value.trim() !== '');

  useEffect(() => {
    const controller = new AbortController();
    fetchJsonSafe<{ liveOriginReady: boolean; gateways: { gateway: Gateway; credentials: CredentialStatus }[] }>('/api/admin/billing', {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, 'X-AQYM-Site-Origin': origin },
    }, { retries: 0 }).then(({ data }) => {
      if (!controller.signal.aborted) {
        const selected = data.gateways.find((item) => item.gateway === gateway);
        setConfigured(selected?.credentials);
        setLiveOriginReady(data.liveOriginReady);
      }
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [gateway, origin, token]);

  const save = async () => {
    if (busy || !secure || (!hasUpdates && !makeActive)) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await fetchJsonSafe<{ modeWarning?: string }>(`/api/admin/billing/credentials/${gateway}/${mode}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-AQYM-Site-Origin': origin },
        body: JSON.stringify(makeActive ? { values: credentials, makeActive: true } : credentials),
      }, { retries: 0 });
      if (data.modeWarning && !hasUpdates) { setError(data.modeWarning); return; }
      const modeLabel = mode === 'test' ? 'Test' : 'Live';
      const result = hasUpdates ? `${modeLabel} credentials saved.` : '';
      const modeMessage = data.modeWarning ?? (makeActive ? `${modeLabel} is now active.` : '');
      onSaved([result, modeMessage].filter(Boolean).join(' '));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the server credentials.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminDialog title={`${GATEWAY_NAMES[gateway]} server credentials`}
      subtitle="Masked fields have saved credentials. Enter a replacement to update a value." busy={busy} onClose={onClose}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy || !secure} className="min-w-0 space-y-4">
          <label className="block space-y-1.5 text-xs font-semibold">Mode
            <select className={inputClass} value={mode} onChange={(event) => { setMode(event.target.value as PaymentMode); setCredentials({}); setActivate(true); setError(''); }}>
              <option value="test">Test</option>
              <option value="live">Live</option>
            </select>
          </label>
          {modeChanged && (
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={makeActive} disabled={!canActivate} onChange={(event) => setActivate(event.target.checked)} />
              <span>
                Make {mode === 'test' ? 'Test' : 'Live'} the active mode
                {mode === 'live' && liveOriginReady === false && <span className={`block ${mutedClass}`}>Live needs a public HTTPS AQYM site origin. You can save credentials now and activate Live later.</span>}
              </span>
            </label>
          )}
          {paymentCredentialFields(gateway, mode).map(({ key, label }) => (
            <label key={key} className="block space-y-1.5 text-xs font-semibold">
              <span className="flex flex-wrap items-center justify-between gap-1">
                {label}
                {configured && <span className="text-[11px] font-normal text-slate-500">{configured[mode][key] ? 'Configured' : 'Missing'}</span>}
              </span>
              <input type="password" aria-label={label} autoComplete="new-password" className={inputClass} maxLength={1024}
                placeholder={configured?.[mode]?.[key] ? '••••••••' : undefined}
                spellCheck={false} value={credentials[key] ?? ''} onChange={(event) => setCredentials({ ...credentials, [key]: event.target.value })} />
              <span className="break-all font-mono text-[11px] font-normal text-slate-500">{key}</span>
            </label>
          ))}
        </fieldset>
        {!secure && <p role="alert" className={mutedClass}>Open AQYM over HTTPS or on localhost to update credentials.</p>}
        {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-slate-200 pt-3 dark:border-[#262D3D]">
          <button type="button" disabled={busy} onClick={onClose} className="px-2 text-xs text-slate-500">Cancel</button>
          <button type="submit" className={actionClass} disabled={busy || !secure || (!hasUpdates && !makeActive)}>
            {busy ? 'Saving…' : !hasUpdates && makeActive ? 'Save active mode' : 'Save server credentials'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}
