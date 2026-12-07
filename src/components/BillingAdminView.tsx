import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CreditCard, KeyRound, Settings2 } from 'lucide-react';
import type { BillingSettings, Gateway, GatewayStatus, PaymentMode, PaymentWorkflow } from '../data/billing';
import { GATEWAYS, GATEWAY_CURRENCIES, GATEWAY_NAMES, PAYMENT_MESSAGE_MAX_LENGTH } from '../data/billing';
import { AdminDialog } from './AdminDialog';
import { PaymentCredentialsDialog } from './PaymentConnections';

type AdminGateway = GatewayStatus & { standaloneReady: boolean };
type AdminBilling = { settings: BillingSettings; gateways: AdminGateway[] };

const inputClass = 'block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal focus-visible:outline-2 focus-visible:outline-[#EA4B2B] dark:border-[#262D3D] dark:bg-[#0D1017]';
const labelClass = 'block space-y-1.5 text-xs font-semibold';
const mutedClass = 'text-xs leading-relaxed text-slate-500 dark:text-slate-400';

function GatewaySettings({ gateway, config, status, siteOrigin, onChange }: {
  gateway: Gateway;
  config: PaymentWorkflow;
  status?: GatewayStatus;
  siteOrigin: string;
  onChange: (patch: Partial<PaymentWorkflow>) => void;
}) {
  const name = GATEWAY_NAMES[gateway];
  const currency = GATEWAY_CURRENCIES[gateway];

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs font-semibold">
          <input type="checkbox" checked={config.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} />
          Enable {name} for usage plans
        </label>
      </div>

      <label className="flex items-start gap-2 text-xs font-semibold">
        <input type="checkbox" checked={config.standaloneEnabled ?? false} onChange={(event) => onChange({ standaloneEnabled: event.target.checked })} />
        Enable {name} for standalone workflow payments
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>Mode
          <select aria-label={`${name} mode`} className={inputClass} value={config.mode} onChange={(event) => onChange({ mode: event.target.value as PaymentMode })}>
            <option value="test">Test</option>
            <option value="live">Live</option>
          </select>
        </label>
        <label className={labelClass}>Display order
          <input className={inputClass} type="number" required min={0} max={1000} value={Number.isNaN(config.displayOrder) ? '' : config.displayOrder}
            onChange={(event) => onChange({ displayOrder: event.target.valueAsNumber })} />
        </label>
      </div>

      <label className={labelClass}>Checkout label
        <input className={inputClass} required maxLength={60} value={config.label} onChange={(event) => onChange({ label: event.target.value })} />
      </label>
      <label className="flex items-start gap-2 text-xs leading-relaxed">
        <input type="checkbox" checked={config.autoCheck} onChange={(event) => onChange({ autoCheck: event.target.checked })} className="mt-0.5" />
        Automatically check payment on the checkout page
      </label>

      <details className="border-t border-slate-200 pt-3 dark:border-[#262D3D]">
        <summary className="cursor-pointer text-xs font-semibold">Customer messages</summary>
        <div className="mt-3 space-y-3">
          <label className={labelClass}>Customer instructions
            <textarea className={inputClass} rows={2} maxLength={240} value={config.instructions} onChange={(event) => onChange({ instructions: event.target.value })} />
          </label>
          <label className={labelClass}>Checkout notice
            <textarea className={inputClass} rows={2} maxLength={PAYMENT_MESSAGE_MAX_LENGTH} value={config.messages?.checkout_notice ?? ''}
              onChange={(event) => onChange({ messages: { ...config.messages, checkout_notice: event.target.value } })} />
          </label>
          <label className={labelClass}>Verified receipt message
            <textarea className={inputClass} rows={2} maxLength={PAYMENT_MESSAGE_MAX_LENGTH} value={config.messages?.receipt_message ?? ''}
              onChange={(event) => onChange({ messages: { ...config.messages, receipt_message: event.target.value } })} />
          </label>
        </div>
      </details>

      <div className="space-y-1 text-xs">
        <h3 className="font-semibold">Payment notifications</h3>
        {currency === 'MNT' ? (
          <p className={mutedClass}>{siteOrigin.startsWith('https://') ? 'AQYM supplies a unique callback URL with each invoice.' : 'Use manual verification with a loopback origin.'}</p>
        ) : (
          <>
            <p className={mutedClass}>{status?.webhookReady ? 'Webhook credentials detected.' : 'Webhook credentials pending.'}</p>
            <code className="block break-all text-[11px]">{siteOrigin.replace(/\/$/, '')}/api/billing/webhooks/{gateway}/{config.mode}</code>
            <p className={mutedClass}>{gateway === 'stripe' ? 'checkout.session.completed, checkout.session.async_payment_succeeded' : 'CHECKOUT.ORDER.APPROVED, PAYMENT.CAPTURE.COMPLETED'}</p>
          </>
        )}
      </div>
    </div>
  );
}

const primaryButton = 'rounded-lg bg-[#EA4B2B] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const secondaryButton = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-[#262D3D] dark:hover:bg-[#202636]';

export function BillingAdminView({ token }: { token: string }) {
  const [data, setData] = useState<AdminBilling>();
  const [selection, setSelection] = useState<{ gateway: Gateway; view: 'settings' | 'credentials' }>();
  const [draft, setDraft] = useState<PaymentWorkflow>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const browserOrigin = window.location.origin;

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/billing', {
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, 'X-AQYM-Site-Origin': browserOrigin },
    }).then(async (response) => {
      const next = await response.json();
      if (!response.ok) throw new Error(next.error || 'Could not load gateway settings.');
      setData(next);
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [token, browserOrigin, revision]);

  const open = (gateway: Gateway, view: 'settings' | 'credentials') => {
    const config = data?.settings.workflows[gateway];
    if (!config) return;
    setSelection({ gateway, view });
    setDraft(config);
    setError('');
    setNotice('');
  };

  const close = () => {
    setSelection(undefined);
    setDraft(undefined);
    setError('');
  };

  const save = async () => {
    if (busy || !selection || !draft || !data) return;
    const { gateway } = selection;
    const body = { siteOrigin: data.settings.siteOrigin, workflows: { [gateway]: draft } };
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/billing', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-AQYM-Site-Origin': browserOrigin },
        body: JSON.stringify(body),
      });
      const next = await response.json();
      if (!response.ok) throw new Error(next.error || 'Could not save payment gateway settings.');
      setData(next);
      close();
      setNotice('Payment gateway settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save payment gateway settings.');
    } finally {
      setBusy(false);
    }
  };

  const selectedStatus = data?.gateways.find((item) => item.gateway === selection?.gateway);
  return (
    <section aria-label="Payment gateways" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-[#262D3D] dark:bg-[#141821]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold"><CreditCard className="h-4 w-4 text-[#EA4B2B]" />Payment gateways</h2>
        {data && (
          <div className="min-w-0 text-xs">
            <span className="text-slate-500 dark:text-slate-400">AQYM site origin</span>
            <p className="break-all font-medium">{data.settings.siteOrigin}</p>
          </div>
        )}
      </div>
      {!data && error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {!data && !error && <p className={mutedClass}>Loading payment settings…</p>}
      {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">{notice}</p>}
      {data && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-[#262D3D] dark:border-[#262D3D]">
          {data.gateways.map((status) => {
            const { gateway } = status;
            const standaloneEnabled = data.settings.workflows[gateway].standaloneEnabled;
            const ready = status.ready || status.standaloneReady;
            const enabled = status.enabled || standaloneEnabled;
            return (
              <li key={gateway} className="grid items-center gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold">{GATEWAY_NAMES[gateway]}</h3>
                  <p className={mutedClass}>{GATEWAY_CURRENCIES[gateway]} · {status.mode === 'test' ? 'Test mode' : 'Live mode'}{data.settings.workflows[gateway].standaloneEnabled && ' · Standalone on'}</p>
                </div>
                <div><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${ready
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : enabled ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-[#202636] dark:text-slate-300'}`}>
                  {ready ? 'Ready' : enabled ? 'Setup required' : 'Disabled'}
                </span></div>
                <div className="flex flex-wrap gap-2 sm:justify-end">
                  <button type="button" aria-label={`Configure ${GATEWAY_NAMES[gateway]}`} className={secondaryButton} onClick={() => open(gateway, 'settings')}>
                    <Settings2 className="h-3.5 w-3.5" /> Configure
                  </button>
                  <button type="button" aria-label={`${GATEWAY_NAMES[gateway]} server credentials`} className={secondaryButton} onClick={() => open(gateway, 'credentials')}>
                    <KeyRound className="h-3.5 w-3.5" /> Credentials
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {selection?.view === 'credentials' && selectedStatus && (
        <PaymentCredentialsDialog token={token} gateway={selection.gateway} initialMode={selectedStatus.mode}
          onClose={close} onSaved={() => { close(); setNotice('Server credentials updated in .env.'); setRevision((value) => value + 1); }} />
      )}
      {selection?.view === 'settings' && data && draft && (
        <AdminDialog title={`Configure ${GATEWAY_NAMES[selection.gateway]}`} busy={busy} onClose={close}>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              <GatewaySettings gateway={selection.gateway} config={draft}
                status={selectedStatus?.mode === draft.mode ? selectedStatus : undefined}
                siteOrigin={data.settings.siteOrigin} onChange={(patch) => setDraft({ ...draft, ...patch })} />
            </fieldset>
            {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-3 border-t border-slate-200 pt-3 dark:border-[#262D3D]">
              <button type="button" disabled={busy} onClick={close} className="px-2 text-xs text-slate-500">Cancel</button>
              <button type="submit" className={primaryButton} disabled={busy}>
                {busy ? 'Saving…' : 'Save gateway settings'}
              </button>
            </div>
          </form>
        </AdminDialog>
      )}
    </section>
  );
}
