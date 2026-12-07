import { useEffect, useRef, useState } from 'react';
import { KeyRound, Plus } from 'lucide-react';
import { GATEWAYS, GATEWAY_NAMES, paymentCredentialFields, type Gateway, type PaymentMode, type WorkspacePaymentConnection } from '../data/billing';
import { fetchJsonSafe } from '../utils/apiClient';
import { AdminDialog } from './AdminDialog';

const field = 'block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]';
const button = 'rounded-lg bg-[#EA4B2B] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';

export function useWorkspacePayments(token: string | null) {
  const [connections, setConnections] = useState<WorkspacePaymentConnection[]>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    fetchJsonSafe<WorkspacePaymentConnection[]>('/api/billing/workspace-connections', {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    }, { retries: 0 }).then(({ data }) => {
      if (!controller.signal.aborted) { setConnections(data); setError(''); }
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [token, revision]);
  return { connections, error, refresh: () => setRevision((value) => value + 1) };
}

type Draft = { id?: string; gateway: Gateway; mode: PaymentMode; name: string; values: Record<string, string> };

export function WorkspacePaymentConnections({ token, initialGateway, onBack }: { token: string; initialGateway?: Gateway; onBack?: () => void }) {
  const { connections, error, refresh } = useWorkspacePayments(token);
  const [draft, setDraft] = useState<Draft>();
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => { if (initialGateway) section.current?.scrollIntoView({ block: 'nearest' }); }, [initialGateway]);

  const open = (connection?: WorkspacePaymentConnection) => {
    const gateway = connection?.gateway ?? initialGateway ?? 'qpay';
    setDraft({ id: connection?.id, gateway, mode: connection?.mode ?? 'test', name: connection?.name ?? GATEWAY_NAMES[gateway], values: {} });
    setFormError('');
    setNotice('');
  };
  const configured = connections?.find(({ id }) => id === draft?.id)?.configured;
  const secure = window.isSecureContext && /^https?:$/.test(location.protocol);
  const save = async () => {
    if (!draft || !secure || busy) return;
    setBusy(true);
    setFormError('');
    try {
      await fetchJsonSafe('/api/billing/workspace-connections', {
        method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      }, { retries: 0 });
      setDraft(undefined);
      setNotice('Workflow payment connection saved.');
      refresh();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not save the connection.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section ref={section} aria-label="Workflow payment connections" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#262D3D] dark:bg-[#141821]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4 text-[#EA4B2B]" />Workflow payment connections</h2>
        <div className="flex items-center gap-3">
          {onBack && <button type="button" className="text-xs font-semibold text-[#EA4B2B]" onClick={onBack}>Back to payment node</button>}
          <button type="button" className={`${button} inline-flex items-center gap-1.5`} onClick={() => open()}><Plus className="h-3.5 w-3.5" />Add payment connection</button>
        </div>
      </div>
      <p className="text-xs text-slate-500">Save your merchant credentials here, then select the connection in a workflow payment node.</p>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-600">{notice}</p>}
      {connections?.length === 0 && <p className="text-xs text-slate-500">You have no workflow payment connections.</p>}
      {connections?.map((connection) => (
        <div key={connection.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-2 dark:border-[#262D3D]">
          <div className="min-w-0">
            <p className="text-sm font-medium">{connection.name}</p>
            <p className="text-xs text-slate-500">{GATEWAY_NAMES[connection.gateway]} · {connection.mode === 'test' ? 'Test' : 'Live'}</p>
            {connection.webhookUrl && <p className="mt-1 break-all text-xs text-slate-500">Webhook URL <code>{connection.webhookUrl}</code></p>}
          </div>
          <button type="button" onClick={() => open(connection)} className="text-xs font-semibold text-[#EA4B2B]">Edit credentials</button>
        </div>
      ))}
      {draft && (
        <AdminDialog title={draft.id ? 'Edit workflow payment connection' : 'Add workflow payment connection'} busy={busy} onClose={() => setDraft(undefined)}>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <fieldset disabled={!secure || busy} className="space-y-3 text-xs font-medium">
              <label className="block">Connection name<input className={field} required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
              <div className="grid grid-cols-2 gap-3">
                <label>Gateway<select className={field} disabled={Boolean(draft.id)} value={draft.gateway} onChange={(event) => {
                  const gateway = event.target.value as Gateway;
                  setDraft({ ...draft, gateway, name: GATEWAY_NAMES[gateway], values: {} });
                }}>{GATEWAYS.map((gateway) => <option key={gateway} value={gateway}>{GATEWAY_NAMES[gateway]}</option>)}</select></label>
                <label>Mode<select className={field} disabled={Boolean(draft.id)} value={draft.mode} onChange={(event) => setDraft({ ...draft, mode: event.target.value as PaymentMode, values: {} })}>
                  <option value="test">Test</option><option value="live">Live</option>
                </select></label>
              </div>
              {paymentCredentialFields(draft.gateway, draft.mode).map(({ key, label }) => (
                <label className="block" key={key}>{label}{key.includes('_WEBHOOK_') && ' (optional)'}
                  <input type="password" autoComplete="new-password" spellCheck={false} maxLength={1024}
                    className={field} value={draft.values[key] ?? ''} placeholder={configured?.[key] ? '••••••••' : undefined}
                    required={!configured?.[key] && !key.includes('_WEBHOOK_')}
                    onChange={(event) => setDraft({ ...draft, values: { ...draft.values, [key]: event.target.value } })} />
                </label>
              ))}
            </fieldset>
            {!secure && <p role="alert" className="text-xs text-red-500">Open AQYM over HTTPS or localhost to save credentials.</p>}
            {formError && <p role="alert" className="text-xs text-red-500">{formError}</p>}
            <button type="submit" className={button} disabled={!secure || busy}>{busy ? 'Saving…' : 'Save connection'}</button>
          </form>
        </AdminDialog>
      )}
    </section>
  );
}
