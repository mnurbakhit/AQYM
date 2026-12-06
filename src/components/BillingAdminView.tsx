import React, { useEffect, useState } from 'react';
import { CreditCard } from 'lucide-react';
import type { BillingSettings, GatewayStatus, PaymentMode } from '../data/billing';
import { GATEWAY_NAMES } from '../data/billing';

type AdminBilling = { settings: BillingSettings; gateways: GatewayStatus[] };

export function BillingAdminView({ token }: { token: string }) {
  const [draft, setDraft] = useState<BillingSettings>();
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/billing', { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load gateway settings.');
        const config = data as AdminBilling;
        setDraft(config.settings); setGatewayStatus(config.gateways);
      }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [token]);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/admin/billing', { method: 'PUT', headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${token}`,
      }, body: JSON.stringify(draft) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save gateway settings.');
      setDraft(data.settings); setGatewayStatus(data.gateways); setNotice('Payment gateway settings saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save gateway settings.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-[#262D3D] dark:bg-[#141821]">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><CreditCard className="h-4 w-4 text-[#EA4B2B]" />Payment gateways</h2>
      {error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {notice && <p role="status" className="mt-3 text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
      {!draft && !error && <p className="mt-3 text-sm text-slate-500">Loading payment settings…</p>}
      {draft && <form onSubmit={save} className="mt-4 space-y-5">
        <label className="block space-y-1 text-xs font-semibold">AQYM site origin
          <input type="url" required value={draft.siteOrigin} onChange={(event) => setDraft({ ...draft, siteOrigin: event.target.value })} className="block w-full max-w-lg rounded-lg border border-slate-200 bg-transparent px-3 py-2 dark:border-[#262D3D]" />
        </label>
        <p className="text-xs text-slate-500">Live mode requires a public HTTPS origin. Store the gateway credentials in the server environment.</p>
        <div className="grid gap-4 md:grid-cols-2">
          {(['stripe', 'paypal'] as const).map((gateway) => {
            const config = draft[gateway];
            const status = gatewayStatus.find((item) => item.gateway === gateway && item.mode === config.mode);
            const prefix = `${gateway.toUpperCase()}_${config.mode.toUpperCase()}`;
            const secretNames = gateway === 'stripe' ? [`${prefix}_SECRET_KEY`, `${prefix}_WEBHOOK_SECRET`] : [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`, `${prefix}_WEBHOOK_ID`];
            return <fieldset key={gateway} className="space-y-3 rounded-lg border border-slate-200 p-4 text-xs dark:border-[#262D3D]">
              <legend className="px-1 font-semibold">{GATEWAY_NAMES[gateway]}</legend>
              <label className="flex items-center gap-2"><input type="checkbox" checked={config.enabled} onChange={(event) => setDraft({ ...draft, [gateway]: { ...config, enabled: event.target.checked } })} />Enable {GATEWAY_NAMES[gateway]}</label>
              <label className="flex items-center gap-2">Mode
                <select aria-label={`${GATEWAY_NAMES[gateway]} mode`} value={config.mode} onChange={(event) => setDraft({ ...draft, [gateway]: { ...config, mode: event.target.value as PaymentMode } })} className="rounded border border-slate-200 bg-transparent px-2 py-1 dark:border-[#262D3D]">
                  <option value="test">Test</option><option value="live">Live</option>
                </select>
              </label>
              <p className="text-slate-500">{status?.credentialsReady ? 'Credentials detected.' : 'Credentials required or mode change unsaved.'} {status?.webhookReady ? 'Webhook configured.' : 'Webhook credentials pending.'}</p>
              <ul className="space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">{secretNames.map((name) => <li key={name}>{name}</li>)}</ul>
              <div className="space-y-1"><p className="font-semibold">Webhook destination</p><code className="block break-all text-[11px]">{draft.siteOrigin.replace(/\/$/, '')}/api/billing/webhooks/{gateway}/{config.mode}</code><p className="text-slate-500">{gateway === 'stripe' ? 'checkout.session.completed, checkout.session.async_payment_succeeded' : 'CHECKOUT.ORDER.APPROVED, PAYMENT.CAPTURE.COMPLETED'}</p></div>
            </fieldset>;
          })}
        </div>
        <button type="submit" disabled={busy} className="rounded-lg bg-[#EA4B2B] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save payment settings'}</button>
      </form>}
    </div>
  );
}
