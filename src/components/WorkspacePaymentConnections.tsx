import { useEffect, useRef, useState } from 'react';
import { Globe, KeyRound, Plus } from 'lucide-react';
import {
  WORKSPACE_GATEWAYS,
  WORKSPACE_GATEWAY_NAMES,
  paymentCredentialFields,
  type PaymentMode,
  type WorkspaceGateway,
  type WorkspacePaymentConnection,
} from '../data/billing';
import { WORLD_CURRENCIES } from '../data/currencies';
import { fetchJsonSafe } from '../utils/apiClient';
import { AdminDialog } from './AdminDialog';

const field = 'block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 dark:border-[#262D3D] dark:bg-[#0D1017] dark:text-slate-100 focus:outline-none focus:border-[#2563EB]';
const button = 'rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer';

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

type Draft = { id?: string; gateway: WorkspaceGateway; mode: PaymentMode; name: string; values: Record<string, string> };

export function WorkspacePaymentConnections({ token, initialGateway, onBack }: {
  token: string;
  initialGateway?: WorkspaceGateway;
  onBack?: () => void;
}) {
  const { connections, error, refresh } = useWorkspacePayments(token);
  const [draft, setDraft] = useState<Draft>();
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => { if (initialGateway) section.current?.scrollIntoView({ block: 'nearest' }); }, [initialGateway]);

  const buildInitialCustomValues = (connection?: WorkspacePaymentConnection, mode: PaymentMode = 'test') => {
    if (!connection || connection.gateway !== 'custom') return {};
    const prefix = `CUSTOM_${mode.toUpperCase()}`;
    return {
      ...(connection.customMeta?.endpointUrl ? { [`${prefix}_ENDPOINT_URL`]: connection.customMeta.endpointUrl } : {}),
      ...(connection.customMeta?.verifyUrl ? { [`${prefix}_VERIFY_URL`]: connection.customMeta.verifyUrl } : {}),
      [`${prefix}_CURRENCY`]: connection.customMeta?.currency || 'USD',
      [`${prefix}_AUTH_HEADER`]: connection.customMeta?.authHeader || 'Authorization',
    };
  };

  const open = (connection?: WorkspacePaymentConnection, preferredGateway?: WorkspaceGateway) => {
    const gateway = connection?.gateway ?? preferredGateway ?? initialGateway ?? 'qpay';
    const mode = connection?.mode ?? 'test';
    const defaultCustom = gateway === 'custom' && !connection ? {
      [`CUSTOM_${mode.toUpperCase()}_CURRENCY`]: 'USD',
      [`CUSTOM_${mode.toUpperCase()}_AUTH_HEADER`]: 'Authorization',
    } : {};
    setDraft({
      id: connection?.id,
      gateway,
      mode,
      name: connection?.name ?? WORKSPACE_GATEWAY_NAMES[gateway],
      values: { ...defaultCustom, ...buildInitialCustomValues(connection, mode) },
    });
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
        <h2 className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />Workflow payment connections</h2>
        <div className="flex flex-wrap items-center gap-2.5">
          {onBack && <button type="button" className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] cursor-pointer" onClick={onBack}>Back to payment node</button>}
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#262D3D] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
            onClick={() => open(undefined, 'custom')}
          >
            <Globe className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
            Add custom payment
          </button>
          <button type="button" className={`${button} inline-flex items-center gap-1.5`} onClick={() => open()}>
            <Plus className="h-3.5 w-3.5" />Add workflow payment connection
          </button>
        </div>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Save merchant credentials (Stripe, PayPal, QPay, Hipay, or any custom HTTPS payment endpoint) here, then pick them inside your workflow payment nodes.
      </p>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{notice}</p>}
      {connections?.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">You have no workflow payment connections yet.</p>}
      {connections?.map((connection) => (
        <div key={connection.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-2.5 dark:border-[#262D3D]">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{connection.name}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {WORKSPACE_GATEWAY_NAMES[connection.gateway]} · {connection.mode === 'test' ? 'Test' : 'Live'}
              {connection.customMeta ? ` · ${connection.customMeta.currency}` : ''}
            </p>
            {connection.customMeta?.endpointUrl && (
              <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">
                Endpoint <code className="font-mono">{connection.customMeta.endpointUrl}</code>
              </p>
            )}
            {connection.webhookUrl && (
              <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">
                Webhook URL <code className="font-mono">{connection.webhookUrl}</code>
              </p>
            )}
          </div>
          <button type="button" onClick={() => open(connection)} className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] cursor-pointer">
            Edit credentials
          </button>
        </div>
      ))}
      {draft && (
        <AdminDialog title={draft.id ? 'Edit workflow payment connection' : 'Add workflow payment connection'} busy={busy} onClose={() => setDraft(undefined)}>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <fieldset disabled={!secure || busy} className="space-y-3 text-xs font-medium">
              <label className="block space-y-1">
                <span>Connection name</span>
                <input className={field} required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span>Gateway</span>
                  <select className={field} disabled={Boolean(draft.id)} value={draft.gateway} onChange={(event) => {
                    const gateway = event.target.value as WorkspaceGateway;
                    const mode = draft.mode;
                    const defaultCustom = gateway === 'custom' ? {
                      [`CUSTOM_${mode.toUpperCase()}_CURRENCY`]: 'USD',
                      [`CUSTOM_${mode.toUpperCase()}_AUTH_HEADER`]: 'Authorization',
                    } : {};
                    setDraft({ ...draft, gateway, name: WORKSPACE_GATEWAY_NAMES[gateway], values: defaultCustom });
                  }}>
                    {WORKSPACE_GATEWAYS.map((gateway) => (
                      <option key={gateway} value={gateway}>{WORKSPACE_GATEWAY_NAMES[gateway]}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span>Mode</span>
                  <select className={field} disabled={Boolean(draft.id)} value={draft.mode} onChange={(event) => {
                    const mode = event.target.value as PaymentMode;
                    const defaultCustom = draft.gateway === 'custom' ? {
                      [`CUSTOM_${mode.toUpperCase()}_CURRENCY`]: 'USD',
                      [`CUSTOM_${mode.toUpperCase()}_AUTH_HEADER`]: 'Authorization',
                    } : {};
                    setDraft({ ...draft, mode, values: defaultCustom });
                  }}>
                    <option value="test">Test</option>
                    <option value="live">Live</option>
                  </select>
                </label>
              </div>
              {draft.gateway === 'custom' && (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-normal text-slate-600 dark:border-[#262D3D] dark:bg-[#0D1017] dark:text-slate-400">
                  A2U sends a signed JSON POST to your Checkout URL with <code className="font-mono">{'{ orderId, reference, amount, currency, description, mode }'}</code> and expects <code className="font-mono">{'{ providerId, checkoutUrl }'}</code> or <code className="font-mono">qrImage</code>.
                </p>
              )}
              {paymentCredentialFields(draft.gateway, draft.mode).map(({ key, label, secret, optional, placeholder }) => {
                if (draft.gateway === 'custom' && key.endsWith('_CURRENCY')) {
                  return (
                    <label className="block space-y-1" key={key}>
                      <span>{label}</span>
                      <select
                        data-no-translate
                        className={field}
                        value={draft.values[key] ?? 'USD'}
                        onChange={(event) => setDraft({ ...draft, values: { ...draft.values, [key]: event.target.value } })}
                      >
                        <optgroup label="Featured">
                          {WORLD_CURRENCIES.slice(0, 15).map((cur) => (
                            <option key={`feat-${cur.code}`} value={cur.code}>
                              {cur.code} ({cur.symbol}) — {cur.name} · {cur.country}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="All Countries (ISO 4217)">
                          {WORLD_CURRENCIES.slice(15).map((cur) => (
                            <option key={cur.code} value={cur.code}>
                              {cur.code} ({cur.symbol}) — {cur.name} · {cur.country}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </label>
                  );
                }
                return (
                  <label className="block space-y-1" key={key}>
                    <span>{label}{optional ? ' (optional)' : ''}</span>
                    <input
                      type={secret === false ? 'text' : 'password'}
                      autoComplete={secret === false ? 'off' : 'new-password'}
                      spellCheck={false}
                      maxLength={1024}
                      className={`${field} ${secret === false ? 'font-mono' : ''}`}
                      value={draft.values[key] ?? ''}
                      placeholder={configured?.[key] && secret !== false ? '••••••••' : placeholder}
                      required={!configured?.[key] && !optional}
                      onChange={(event) => setDraft({ ...draft, values: { ...draft.values, [key]: event.target.value } })}
                    />
                  </label>
                );
              })}
            </fieldset>
            {!secure && <p role="alert" className="text-xs text-red-500">Open A2U over HTTPS or localhost to save credentials.</p>}
            {formError && <p role="alert" className="text-xs text-red-500">{formError}</p>}
            <button type="submit" className={button} disabled={!secure || busy}>{busy ? 'Saving…' : 'Save connection'}</button>
          </form>
        </AdminDialog>
      )}
    </section>
  );
}
