import { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import type { Gateway, PaymentConnection, PaymentMode } from '../data/billing';
import { GATEWAY_NAMES, paymentCredentialFields } from '../data/billing';
import { fetchJsonSafe } from '../utils/apiClient';
import { AdminDialog } from './AdminDialog';

type CredentialStatus = Record<PaymentMode, Record<string, boolean>>;
const inputClass = 'block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal dark:border-[#262D3D] dark:bg-[#0D1017]';
const actionClass = 'rounded-lg bg-[#EA4B2B] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const mutedClass = 'text-xs text-slate-500 dark:text-slate-400';

export function usePaymentConnections(token: string | null, enabled = true) {
  const [connections, setConnections] = useState<PaymentConnection[]>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!token || !enabled) return;
    const controller = new AbortController();
    setError('');
    fetchJsonSafe<PaymentConnection[]>('/api/billing/connections', {
      signal: controller.signal, headers: { Authorization: `Bearer ${token}` },
    }, { retries: 0 }).then(({ data }) => {
      if (!controller.signal.aborted) setConnections(data);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(cause.message);
    });
    return () => controller.abort();
  }, [enabled, token, revision]);

  return { connections, error, refresh: () => setRevision((value) => value + 1) };
}

export function PaymentCredentialsDialog({ token, gateway, initialMode, onClose, onSaved }: {
  token: string;
  gateway: Gateway;
  initialMode: PaymentMode;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const [configured, setConfigured] = useState<CredentialStatus>();
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const origin = window.location.origin;
  const secure = window.isSecureContext && /^https?:/.test(origin);

  useEffect(() => {
    const controller = new AbortController();
    fetchJsonSafe<{ gateways: { gateway: Gateway; credentials: CredentialStatus }[] }>('/api/admin/billing', {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, 'X-AQYM-Site-Origin': origin },
    }, { retries: 0 }).then(({ data }) => {
      if (!controller.signal.aborted) setConfigured(data.gateways.find((item) => item.gateway === gateway)?.credentials);
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [gateway, origin, token]);

  const save = async () => {
    if (busy || !secure || !Object.values(credentials).some((value) => value.trim())) return;
    setBusy(true);
    setError('');
    try {
      await fetchJsonSafe(`/api/admin/billing/credentials/${gateway}/${mode}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-AQYM-Site-Origin': origin },
        body: JSON.stringify(credentials),
      }, { retries: 0 });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the server credentials.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminDialog title={`${GATEWAY_NAMES[gateway]} server credentials`}
      subtitle="Enter replacement values. Blank fields keep their current values." busy={busy} onClose={onClose}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy || !secure} className="min-w-0 space-y-4">
          <label className="block space-y-1.5 text-xs font-semibold">Mode
            <select className={inputClass} value={mode} onChange={(event) => { setMode(event.target.value as PaymentMode); setCredentials({}); setError(''); }}>
              <option value="test">Test</option>
              <option value="live">Live</option>
            </select>
          </label>
          {paymentCredentialFields(gateway, mode).map(({ key, label }) => (
            <label key={key} className="block space-y-1.5 text-xs font-semibold">
              <span className="flex flex-wrap items-center justify-between gap-1">
                {label}
                {configured && <span className="text-[11px] font-normal text-slate-500">{configured[mode][key] ? 'Configured' : 'Missing'}</span>}
              </span>
              <input type="password" aria-label={label} autoComplete="new-password" className={inputClass} maxLength={1024}
                spellCheck={false} value={credentials[key] ?? ''} onChange={(event) => setCredentials({ ...credentials, [key]: event.target.value })} />
              <span className="break-all font-mono text-[11px] font-normal text-slate-500">{key}</span>
            </label>
          ))}
        </fieldset>
        {!secure && <p role="alert" className={mutedClass}>Open AQYM over HTTPS or on localhost to update credentials.</p>}
        {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-3 border-t border-slate-200 pt-3 dark:border-[#262D3D]">
          <button type="button" disabled={busy} onClick={onClose} className="px-2 text-xs text-slate-500">Cancel</button>
          <button type="submit" className={actionClass} disabled={busy || !secure || !Object.values(credentials).some((value) => value.trim())}>
            {busy ? 'Saving…' : 'Save server credentials'}
          </button>
        </div>
      </form>
    </AdminDialog>
  );
}

export function PaymentConnections({ token, canManage, initialGateway, onBack }: {
  token: string;
  canManage: boolean;
  initialGateway?: Gateway;
  onBack?: () => void;
}) {
  const { connections, error, refresh } = usePaymentConnections(token);
  const [editing, setEditing] = useState<PaymentConnection>();
  const [notice, setNotice] = useState('');
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (initialGateway) section.current?.scrollIntoView({ block: 'nearest' });
  }, [initialGateway]);

  return (
    <section ref={section} aria-label="Payment connections" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#262D3D] dark:bg-[#141821]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4 text-[#EA4B2B]" />Payment connections</h2>
        {onBack && <button type="button" className="text-xs font-semibold text-[#EA4B2B] hover:underline" onClick={onBack}>Back to payment node</button>}
      </div>
      <p className={mutedClass}>Payment nodes use the active server connection for their gateway.</p>
      {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {!connections && !error && <p className={mutedClass}>Loading payment connections…</p>}
      {connections && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-[#262D3D] dark:border-[#262D3D]">
          {connections.map((connection) => {
            const { gateway, checkoutReady, standaloneReady, credentialsReady, mode } = connection;
            return (
              <li key={gateway} className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 ${initialGateway === gateway ? 'bg-orange-50 dark:bg-orange-950/30' : ''}`}>
                <div>
                  <p className="text-sm font-medium">{GATEWAY_NAMES[gateway]} <span className="ml-1 text-xs font-normal text-slate-500">{mode === 'test' ? 'Test' : 'Live'}</span></p>
                  <p className={mutedClass}>
                    {canManage && <>{credentialsReady ? 'Credentials configured' : 'Credentials needed'} · </>}
                    {checkoutReady ? 'Plan checkout ready' : 'Plan checkout unavailable'}
                    {canManage && <> · {standaloneReady ? 'Standalone ready' : 'Standalone unavailable'}</>}
                  </p>
                </div>
                {canManage && <button type="button" aria-label={`Edit ${GATEWAY_NAMES[gateway]} server credentials`} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-[#262D3D]" onClick={() => { setEditing(connection); setNotice(''); }}>Edit credentials</button>}
              </li>
            );
          })}
        </ul>
      )}
      {editing && <PaymentCredentialsDialog token={token} gateway={editing.gateway} initialMode={editing.mode}
        onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); setNotice('Server credentials updated in .env.'); refresh(); }} />}
    </section>
  );
}
