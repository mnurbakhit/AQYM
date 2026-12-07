import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CreditCard } from 'lucide-react';
import type { BillingCurrency, BillingOffers, BillingPeriod, BillingReceipt, CheckoutSession, Gateway, LocalPlanPreview } from '../data/billing';
import { ACCESS_DAYS, BILLING_ACCESS_DAYS, BILLING_PERIOD_LABELS, BILLING_PERIODS, GATEWAY_NAMES, planPrice } from '../data/billing';
import { AdminDialog } from './AdminDialog';
import { SUPPORT_TIER_LABELS } from '../data/support';
import type { AuthUser, UsagePlanDefinition } from '../types/workflow';

const actionClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#EA4B2B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#d84125] disabled:opacity-50';
const panelClass = 'rounded-xl border border-slate-200 bg-white p-5 dark:border-[#242B3A] dark:bg-[#12161F]';
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const tugriks = new Intl.NumberFormat('mn-MN', { style: 'currency', currency: 'MNT', maximumFractionDigits: 0 });
const formatAmount = (amountCents: number, currency: BillingCurrency) => (currency === 'MNT' ? tugriks : dollars).format(amountCents / 100);

interface PlanCheckoutProps {
  authToken: string | null;
  user: AuthUser | null;
  onSignInForBilling: () => void;
  onRegister: () => void;
  onTestPlanChanged: (preview: LocalPlanPreview) => void;
}

async function billingRequest<T>(path: string, token?: string | null, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/billing/${path}`, {
    ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Could not load billing.');
  return result as T;
}

export function PlanCheckout({ authToken, user, onSignInForBilling, onRegister, onTestPlanChanged }: PlanCheckoutProps) {
  const [offers, setOffers] = useState<BillingOffers>();
  const [orders, setOrders] = useState<BillingReceipt[]>([]);
  const [selection, setSelection] = useState<UsagePlanDefinition>();
  const [gateway, setGateway] = useState<Gateway>();
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [waitingForAuth, setWaitingForAuth] = useState(false);
  const dialogOpen = !!selection && user?.role !== 'super_admin' && (!waitingForAuth || !!authToken);
  const [invoice, setInvoice] = useState<CheckoutSession>();
  const autoCheckedReturn = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [returnOrder, setReturnOrder] = useState(() => new URLSearchParams(window.location.search).get('checkout'));
  const params = new URLSearchParams(window.location.search);
  const cancelled = params.has('cancelled');
  const standaloneReturn = params.get('payment');
  const matchesPlan = (method: BillingOffers['gateways'][number], plan?: UsagePlanDefinition) => method.currency === 'USD' || Boolean(plan?.priceMnt);
  const availableMethods = offers?.gateways.filter((method) => matchesPlan(method, selection)) ?? [];
  const selectedMethod = availableMethods.find((method) => method.gateway === gateway);
  const autoCheckReturnedOrder = returnOrder && offers?.gateways.some((method) => method.autoCheck &&
    orders.some((order) => order.id === returnOrder && order.gateway === method.gateway));

  useEffect(() => {
    const controller = new AbortController();
    billingRequest<BillingOffers>('offers', null, { signal: controller.signal })
      .then(setOffers)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (returnOrder || standaloneReturn) document.getElementById('plans')?.scrollIntoView({ block: 'start' });
  }, [returnOrder, standaloneReturn]);

  useEffect(() => {
    if (!authToken) return;
    const controller = new AbortController();
    billingRequest<BillingReceipt[]>('orders', authToken, { signal: controller.signal })
      .then(setOrders)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [authToken]);

  const verify = useCallback(async (id: string, quiet = false) => {
    if (!authToken) return;
    if (!quiet) { setBusy(true); setError(''); setNotice(''); }
    try {
      const receipt = await billingRequest<BillingReceipt>(`orders/${encodeURIComponent(id)}/verify`, authToken, { method: 'POST' });
      setOrders((previous) => previous.some((item) => item.id === id) ? previous.map((item) => item.id === id ? receipt : item) : [receipt, ...previous]);
      if (receipt.paidAt) setInvoice((open) => open?.id === id ? undefined : open);
      if (!receipt.paidAt && quiet) return;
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
    } catch (cause) { if (!quiet) setError(cause instanceof Error ? cause.message : 'Could not verify payment.'); }
    finally { if (!quiet) setBusy(false); }
  }, [authToken, returnOrder]);

  useEffect(() => {
    if (!invoice || !selectedMethod?.autoCheck || busy) return;
    const timer = window.setInterval(() => { void verify(invoice.id, true); }, 10000);
    const timeout = window.setTimeout(() => window.clearInterval(timer), 120000);
    return () => { window.clearInterval(timer); window.clearTimeout(timeout); };
  }, [invoice, selectedMethod?.autoCheck, busy, verify]);

  useEffect(() => {
    if (!authToken || !returnOrder || cancelled || !autoCheckReturnedOrder || autoCheckedReturn.current === returnOrder) return;
    autoCheckedReturn.current = returnOrder;
    void verify(returnOrder);
  }, [authToken, returnOrder, cancelled, autoCheckReturnedOrder, verify]);

  const begin = async () => {
    if (!selection || (selection.monthlyPriceUsd > 0 && !gateway) || busy) return;
    if (!authToken) {
      setWaitingForAuth(true);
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
      const checkout = await billingRequest<CheckoutSession>('checkout', authToken, {
        method: 'POST', body: JSON.stringify({ planId: selection.id, gateway, period }),
      });
      if (gateway === 'qpay') {
        setInvoice(checkout);
        setBusy(false);
      } else if (checkout.url) window.location.assign(checkout.url);
      else throw new Error('The gateway did not return a payable checkout.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start checkout.');
      setBusy(false);
    }
  };

  const testPlan = async (planId: string | null) => {
    if (busy || !offers?.localPlanTesting) return;
    if (!authToken) { setWaitingForAuth(true); onSignInForBilling(); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const preview = await billingRequest<LocalPlanPreview>('test-plan', authToken, {
        method: 'POST', body: JSON.stringify({ planId }),
      });
      onTestPlanChanged(preview);
      setNotice(preview.testing ? `${preview.plan.name} test plan is active. Open AQYM to try its limits.` : `${preview.plan.name} restored.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the test plan.');
    } finally { setBusy(false); }
  };

  return (
    <section id="plans" className="mx-auto max-w-7xl scroll-mt-20 space-y-6 border-t border-slate-200 px-6 py-12 dark:border-[#242B3A]">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Usage plans</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Choose monthly or yearly prepaid access on eligible plans.</p>
      </div>
      {offers?.localPlanTesting && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <p><strong>Local plan testing.</strong> Try plan limits for this session. Test selections reset when the server restarts.</p>
          {authToken && user?.role !== 'super_admin' && <button type="button" disabled={busy} onClick={() => testPlan(null)} className="shrink-0 font-semibold underline disabled:opacity-50">Reset test plan</button>}
        </div>
      )}
      {!dialogOpen && error && <p role="alert" className="rounded-lg border border-red-200 p-3 text-sm text-red-700 dark:border-red-900 dark:text-red-400">{error}</p>}
      {!dialogOpen && notice && <p role="status" className="rounded-lg border border-emerald-200 p-3 text-sm text-emerald-700 dark:border-emerald-900 dark:text-emerald-400">{notice}</p>}
      {(standaloneReturn === 'returned' || standaloneReturn === 'cancelled') && (
        <div className={panelClass}>
          <h3 className="font-semibold">{standaloneReturn === 'cancelled' ? 'Payment checkout cancelled' : 'Returned from the payment provider'}</h3>
          <p className="mt-1 text-sm text-slate-500">Use your provider receipt or contact the merchant for confirmation.</p>
        </div>
      )}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">{plan.name}</h3>
                {plan.monthlyPriceUsd > 0 && plan.yearlyEnabled !== false && (plan.yearlyDiscountPercent ?? 0) > 0 && (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    Save {plan.yearlyDiscountPercent}% yearly
                  </span>
                )}
              </div>
              <div className="mt-2 text-2xl font-bold">{dollars.format(plan.monthlyPriceUsd)}{plan.monthlyPriceUsd > 0 && <span className="text-xs font-medium text-slate-500"> / {ACCESS_DAYS} days</span>}</div>
              {!!plan.priceMnt && <p className="mt-1 text-sm font-medium">{tugriks.format(plan.priceMnt)} / {ACCESS_DAYS} days</p>}
              <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{plan.description}</p>
            </div>
            <ul className="flex-1 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              {[`${plan.limits.maxWorkflows.toLocaleString()} workflows`, `${plan.limits.dailyExecutionsLimit.toLocaleString()} runs per day`, SUPPORT_TIER_LABELS[plan.supportTier ?? 'standard']].map((label) => <li key={label} className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />{label}</li>)}
            </ul>
            {user?.role === 'super_admin' ? <span className="text-xs text-slate-500">Unlimited Super Admin access</span> : (
              <button type="button" disabled={busy} className={actionClass} onClick={() => { setSelection(plan); setPeriod('monthly'); setWaitingForAuth(false); setNotice(''); setGateway(offers?.gateways.find((method) => matchesPlan(method, plan))?.gateway); setInvoice(undefined); setError(''); }}>{`Select ${plan.name}`}</button>
            )}
          </article>
        ))}
        {!offers && !error && <p className="text-sm text-slate-500">Loading plans…</p>}
      </div>
      {offers && !offers.localPlanTesting && !offers.gateways.length && offers.plans.some((plan) => plan.monthlyPriceUsd > 0) && <p className="text-sm text-slate-500">Online checkout is currently unavailable.</p>}
      {selection && dialogOpen && (
        <AdminDialog title={selection.monthlyPriceUsd ? `Checkout for ${selection.name}` : `Select ${selection.name}`}
          subtitle={selection.monthlyPriceUsd ? 'Purchases extend your paid access. Payment is due once per selected period.' : 'No payment required.'}
          busy={busy} onClose={() => { setSelection(undefined); setInvoice(undefined); setError(''); }}>
          <div className="space-y-4">
            {selection.monthlyPriceUsd > 0 && (
              <fieldset disabled={busy || !!invoice} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <legend className="mb-2 text-xs font-semibold">Billing period</legend>
                {BILLING_PERIODS.filter((option) => option === 'monthly' || selection.yearlyEnabled !== false).map((option) => {
                  const currency = selectedMethod?.currency ?? 'USD';
                  return (
                    <label key={option} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${period === option
                      ? 'border-[#EA4B2B] bg-orange-50 dark:bg-orange-950/30' : 'border-slate-200 dark:border-[#242B3A]'}`}>
                      <input type="radio" name="billing-period" checked={period === option} onChange={() => setPeriod(option)} className="mt-1" />
                      <span>
                        <span className="block font-semibold">{BILLING_PERIOD_LABELS[option]}</span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">{formatAmount(planPrice(selection, option, currency), currency)} for {BILLING_ACCESS_DAYS[option]} days</span>
                        {option === 'yearly' && (selection.yearlyDiscountPercent ?? 0) > 0 && (
                          <span className="mt-1 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            Save {selection.yearlyDiscountPercent}% on 12 monthly payments
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            )}
            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{notice}</p>}
            {selection.monthlyPriceUsd > 0 && !!availableMethods.length && <fieldset disabled={busy || !!invoice} className="flex flex-wrap gap-3">
              <legend className="mb-2 text-xs font-semibold">Payment gateway</legend>
              {availableMethods.map((method) => <label key={method.gateway} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-[#242B3A]"><input type="radio" name="gateway" checked={gateway === method.gateway} onChange={() => { setGateway(method.gateway); setInvoice(undefined); }} />{method.label}{method.mode === 'test' && ' (test)'}</label>)}
            </fieldset>}
            {selectedMethod?.instructions && <p className="text-sm text-slate-500">{selectedMethod.instructions}</p>}
            {selectedMethod?.checkoutNotice && <p className="whitespace-pre-line break-words rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-[#202636]">{selectedMethod.checkoutNotice}</p>}
            {selection.monthlyPriceUsd > 0 && !availableMethods.length && !offers?.localPlanTesting && <p className="text-sm text-slate-500">Checkout is unavailable for this plan.</p>}
            {!invoice && <div className="flex flex-wrap gap-3">
              {offers?.localPlanTesting && user?.role !== 'super_admin' && (
                <button type="button" disabled={busy} className={actionClass} onClick={() => testPlan(selection.id)}>{authToken ? `Test ${selection.name} locally` : 'Sign in to test plan'}</button>
              )}
              {(selection.monthlyPriceUsd === 0 || gateway) && (
                <button type="button" disabled={busy} className={actionClass} onClick={begin}>
                  {selection.monthlyPriceUsd > 0 && <CreditCard className="h-4 w-4" />}
                  {busy ? 'Please wait…' : selection.monthlyPriceUsd === 0 ? authToken ? 'Activate free plan' : 'Create account to continue' : authToken && gateway ? `Continue to ${selectedMethod?.label ?? GATEWAY_NAMES[gateway]}` : 'Sign in to continue'}
                </button>
              )}
            </div>}
            {authToken && invoice && (
              <div className="space-y-3 rounded-lg border border-slate-200 p-4 dark:border-[#242B3A]">
                <h3 className="font-semibold">Pay {formatAmount(invoice.amountCents, invoice.currency)} with QPay</h3>
                <p className="text-sm text-slate-500">{invoice.mode === 'test' ? 'Sandbox invoice.' : 'Scan the invoice with your banking app or open the QPay payment link.'}</p>
                {invoice.qrImage && <img className="h-52 w-52 rounded-lg bg-white p-2" src={`data:image/png;base64,${invoice.qrImage}`} alt="QPay invoice QR code" />}
                <div className="flex flex-wrap items-center gap-3">
                  {invoice.url && <a href={invoice.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[#EA4B2B]">Open QPay payment link</a>}
                  <button type="button" className={actionClass} disabled={busy} onClick={() => verify(invoice.id)}>Verify payment</button>
                </div>
              </div>
            )}
          </div>
        </AdminDialog>
      )}
      {authToken && orders.length > 0 && (
        <div className={`${panelClass} space-y-2`}>
          <h3 className="font-semibold">Your checkout history</h3>
          {orders.map((order) => <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-2 text-sm dark:border-[#242B3A]">
            <div className="min-w-0">
              <p>{order.planName} · {BILLING_PERIOD_LABELS[order.period ?? 'monthly']} · {GATEWAY_NAMES[order.gateway]} · {formatAmount(order.amountCents, order.currency ?? 'USD')}</p>
              {order.receiptMessage && <p className="mt-1 whitespace-pre-line break-words text-xs text-slate-500">{order.receiptMessage}</p>}
            </div>
            {order.paidAt ? <span className="text-xs text-emerald-600 dark:text-emerald-400">{order.accessExpiresAt ? `Verified · through ${new Date(order.accessExpiresAt).toLocaleDateString()}` : 'Test payment verified'}</span> : <button type="button" disabled={busy} className="text-xs font-semibold text-[#EA4B2B] disabled:opacity-50" onClick={() => verify(order.id)}>Verify payment</button>}
          </div>)}
        </div>
      )}
    </section>
  );
}
