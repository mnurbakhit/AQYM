import React, { useEffect, useState } from 'react';
import { Check, CreditCard } from 'lucide-react';
import type { BillingOffers, BillingReceipt, Gateway } from '../data/billing';
import { ACCESS_DAYS, GATEWAY_NAMES } from '../data/billing';
import { SUPPORT_TIER_LABELS } from '../data/support';
import type { AuthUser, UsagePlanDefinition } from '../types/workflow';

const actionClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#EA4B2B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#d84125] disabled:opacity-50';
const panelClass = 'rounded-xl border border-slate-200 bg-white p-5 dark:border-[#242B3A] dark:bg-[#12161F]';
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

interface PlanCheckoutProps {
  authToken: string | null;
  user: AuthUser | null;
  onSignInForBilling: () => void;
  onRegister: () => void;
}

async function billingRequest<T>(path: string, token?: string | null, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/billing/${path}`, {
    ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not load billing.');
  return result as T;
}

export function PlanCheckout({ authToken, user, onSignInForBilling, onRegister }: PlanCheckoutProps) {
  const [offers, setOffers] = useState<BillingOffers>();
  const [orders, setOrders] = useState<BillingReceipt[]>([]);
  const [selection, setSelection] = useState<UsagePlanDefinition>();
  const [gateway, setGateway] = useState<Gateway>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [returnOrder, setReturnOrder] = useState(() => new URLSearchParams(window.location.search).get('checkout'));
  const cancelled = new URLSearchParams(window.location.search).has('cancelled');

  useEffect(() => {
    const controller = new AbortController();
    billingRequest<BillingOffers>('offers', null, { signal: controller.signal })
      .then(setOffers)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (returnOrder) document.getElementById('plans')?.scrollIntoView({ block: 'start' });
  }, [returnOrder]);

  useEffect(() => {
    if (!authToken) return;
    const controller = new AbortController();
    billingRequest<BillingReceipt[]>('orders', authToken, { signal: controller.signal })
      .then(setOrders)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [authToken]);

  const verify = async (id: string) => {
    if (!authToken) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const receipt = await billingRequest<BillingReceipt>(`orders/${encodeURIComponent(id)}/verify`, authToken, { method: 'POST' });
      setOrders((previous) => previous.some((item) => item.id === id) ? previous.map((item) => item.id === id ? receipt : item) : [receipt, ...previous]);
      if (!receipt.paidAt) setNotice('Payment is awaiting confirmation. You can verify it again from this page.');
      else if (!receipt.accessExpiresAt) setNotice('Test payment verified. Your plan has not changed.');
      else if (Date.parse(receipt.accessStartsAt ?? '') > Date.now() + 60000) setNotice(`Payment confirmed. ${receipt.planName} access starts ${new Date(receipt.accessStartsAt!).toLocaleString()}.`);
      else setNotice(`${receipt.planName} access is active through ${new Date(receipt.accessExpiresAt).toLocaleDateString()}.`);
      if (returnOrder === id) {
        const url = new URL(window.location.href);
        for (const key of ['checkout', 'cancelled', 'token', 'PayerID']) url.searchParams.delete(key);
        window.history.replaceState(null, '', url);
        setReturnOrder(null);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not verify payment.'); }
    finally { setBusy(false); }
  };

  const begin = async () => {
    if (!selection || (selection.monthlyPriceUsd > 0 && !gateway) || busy) return;
    if (!authToken) {
      if (selection.monthlyPriceUsd === 0) onRegister();
      else onSignInForBilling();
      return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      if (selection.monthlyPriceUsd === 0) {
        const result = await billingRequest<{ plan: string; startsAfter?: string }>('free-plan', authToken, {
          method: 'POST', body: JSON.stringify({ planId: selection.id }),
        });
        setNotice(result.startsAfter ? `${result.plan} starts after your current paid access.` : `${result.plan} is selected.`);
        setSelection(undefined);
        setBusy(false);
        return;
      }
      const checkout = await billingRequest<{ id: string; url: string }>('checkout', authToken, {
        method: 'POST', body: JSON.stringify({ planId: selection.id, gateway }),
      });
      window.location.assign(checkout.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start checkout.');
      setBusy(false);
    }
  };

  return (
    <section id="plans" className="mx-auto max-w-7xl scroll-mt-20 space-y-6 border-t border-slate-200 px-6 py-12 dark:border-[#242B3A]">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Usage plans</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Paid plans include {ACCESS_DAYS} days of access per purchase. Prices are in USD.</p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 p-3 text-sm text-red-700 dark:border-red-900 dark:text-red-400">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 p-3 text-sm text-emerald-700 dark:border-emerald-900 dark:text-emerald-400">{notice}</p>}
      {returnOrder && (
        <div className={panelClass}>
          <h3 className="font-semibold">{cancelled ? 'Checkout cancelled' : 'Confirm your payment'}</h3>
          <p className="mb-3 mt-1 text-sm text-slate-500">{authToken ? 'Check the payment on this AQYM account.' : 'Sign in with the AQYM account that started checkout.'}</p>
          <button type="button" disabled={busy} className={actionClass} onClick={() => authToken ? void verify(returnOrder) : onSignInForBilling()}>{authToken ? 'Verify payment' : 'Sign in to verify'}</button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {offers?.plans.map((plan) => (
          <article key={plan.id} className={`${panelClass} flex flex-col gap-4 ${selection?.id === plan.id ? 'ring-2 ring-[#EA4B2B]' : ''}`}>
            <div>
              <h3 className="text-lg font-semibold">{plan.name}</h3>
              <div className="mt-2 text-2xl font-bold">{dollars.format(plan.monthlyPriceUsd)}{plan.monthlyPriceUsd > 0 && <span className="text-xs font-medium text-slate-500"> / {ACCESS_DAYS} days</span>}</div>
              <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{plan.description}</p>
            </div>
            <ul className="flex-1 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              {[`${plan.limits.maxWorkflows.toLocaleString()} workflows`, `${plan.limits.dailyExecutionsLimit.toLocaleString()} runs per day`, SUPPORT_TIER_LABELS[plan.supportTier ?? 'standard']].map((label) => <li key={label} className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />{label}</li>)}
            </ul>
            {user?.role === 'super_admin' ? <span className="text-xs text-slate-500">Unlimited Super Admin access</span> : (
              <button type="button" disabled={(plan.monthlyPriceUsd > 0 && !offers?.gateways.length) || busy} className={actionClass} onClick={() => { setSelection(plan); setGateway(offers?.gateways[0]?.gateway); setError(''); }}>{selection?.id === plan.id ? 'Selected' : `Select ${plan.name}`}</button>
            )}
          </article>
        ))}
        {!offers && !error && <p className="text-sm text-slate-500">Loading plans…</p>}
      </div>
      {offers && !offers.gateways.length && offers.plans.some((plan) => plan.monthlyPriceUsd > 0) && <p className="text-sm text-slate-500">Online checkout is currently unavailable.</p>}
      {selection && (
        <div className={`${panelClass} space-y-4`}>
          <div><h3 className="font-semibold">{selection.monthlyPriceUsd ? 'Checkout for' : 'Select'} {selection.name}</h3><p className="mt-1 text-sm text-slate-500">{selection.monthlyPriceUsd ? `${dollars.format(selection.monthlyPriceUsd)} USD for ${ACCESS_DAYS} days. Purchases add an access period after any already paid for.` : 'No payment required.'}</p></div>
          {selection.monthlyPriceUsd > 0 && <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-2 text-xs font-semibold">Payment gateway</legend>
            {offers?.gateways.map((method) => <label key={method.gateway} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-[#242B3A]"><input type="radio" name="gateway" checked={gateway === method.gateway} onChange={() => setGateway(method.gateway)} />{GATEWAY_NAMES[method.gateway]}{method.mode === 'test' && ' (test)'}</label>)}
          </fieldset>}
          <button type="button" disabled={busy || (selection.monthlyPriceUsd > 0 && !gateway)} className={actionClass} onClick={begin}>
            {selection.monthlyPriceUsd > 0 && <CreditCard className="h-4 w-4" />}
            {busy ? 'Please wait…' : selection.monthlyPriceUsd === 0 ? authToken ? 'Activate free plan' : 'Create account to continue' : authToken ? `Continue to ${gateway ? GATEWAY_NAMES[gateway] : 'payment'}` : 'Sign in to continue'}
          </button>
        </div>
      )}
      {authToken && orders.length > 0 && (
        <div className={`${panelClass} space-y-2`}>
          <h3 className="font-semibold">Your checkout history</h3>
          {orders.map((order) => <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-2 text-sm dark:border-[#242B3A]">
            <span>{order.planName} · {GATEWAY_NAMES[order.gateway]} · {dollars.format(order.amountCents / 100)}</span>
            {order.paidAt ? <span className="text-xs text-emerald-600 dark:text-emerald-400">{order.accessExpiresAt ? `Verified · through ${new Date(order.accessExpiresAt).toLocaleDateString()}` : 'Test payment verified'}</span> : <button type="button" disabled={busy} className="text-xs font-semibold text-[#EA4B2B] disabled:opacity-50" onClick={() => verify(order.id)}>Verify payment</button>}
          </div>)}
        </div>
      )}
    </section>
  );
}
