import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type {
  BillingCurrency,
  BillingOffers,
  BillingPeriod,
  BillingReceipt,
  CheckoutSession,
  Gateway,
  LocalPlanPreview,
} from '../data/billing';
import {
  ACCESS_DAYS,
  BILLING_ACCESS_DAYS,
  BILLING_PERIOD_LABELS,
  BILLING_PERIODS,
  GATEWAY_NAMES,
  WORKSPACE_GATEWAY_NAMES,
  planPrice,
} from '../data/billing';
import { formatCurrencyAmount } from '../data/currencies';
import { convertMntToUsd, convertUsdToMnt, type PlanExchangeRate } from '../data/planExchangeRate';
import { AdminDialog } from './AdminDialog';
import { SUPPORT_TIER_LABELS } from '../data/support';
import type { AuthUser, UsagePlanDefinition } from '../types/workflow';

const actionClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors cursor-pointer';
const panelClass = 'rounded-xl border border-slate-200 bg-white p-5 dark:border-[#1D222E] dark:bg-[#101318]';
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const tugriks = new Intl.NumberFormat('mn-MN', { style: 'currency', currency: 'MNT', maximumFractionDigits: 0 });
const formatAmount = (amountCents: number, currency: string) => formatCurrencyAmount(amountCents, currency);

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
  const [liveRate, setLiveRate] = useState<PlanExchangeRate>();
  const [displayCurrency, setDisplayCurrency] = useState<BillingCurrency>('USD');
  const [orders, setOrders] = useState<BillingReceipt[]>([]);
  const [selection, setSelection] = useState<UsagePlanDefinition>();
  const [gateway, setGateway] = useState<Gateway>();
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const [waitingForAuth, setWaitingForAuth] = useState(false);
  const dialogOpen = !!selection && user?.role !== 'super_admin' && (!waitingForAuth || !!authToken);
  const [invoice, setInvoice] = useState<CheckoutSession>();
  const autoCheckedReturn = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [returnOrder, setReturnOrder] = useState(() => new URLSearchParams(window.location.search).get('checkout'));
  const params = new URLSearchParams(window.location.search);
  const cancelled = params.has('cancelled');
  const standaloneReturn = params.get('payment');

  const ratePerUsd = liveRate?.mntPerUsd ?? offers?.exchangeRate?.mntPerUsd;
  const matchesPlan = (method: BillingOffers['gateways'][number], plan?: UsagePlanDefinition) =>
    method.currency === 'USD' || Boolean(plan?.priceMnt) || Boolean(ratePerUsd && (plan?.monthlyPriceUsd ?? 0) > 0);

  const availableMethods = offers?.gateways.filter((method) => matchesPlan(method, selection)) ?? [];
  const selectedMethod = availableMethods.find((method) => method.gateway === gateway);
  const autoCheckReturnedOrder = returnOrder && offers?.gateways.some((method) => method.autoCheck &&
    orders.some((order) => order.id === returnOrder && order.gateway === method.gateway));

  useEffect(() => {
    const controller = new AbortController();
    billingRequest<BillingOffers>('offers', null, { signal: controller.signal })
      .then((data) => {
        setOffers(data);
        if (data.exchangeRate) setLiveRate(data.exchangeRate);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, []);

  // Keep USD <-> MNT FX rate automatically updated on a 60s cadence & focus
  useEffect(() => {
    const syncRate = async () => {
      try {
        const rate = await billingRequest<PlanExchangeRate>('exchange-rate');
        setLiveRate(rate);
      } catch {
        // Retain last known rate silently
      }
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncRate();
    }, 60_000);
    window.addEventListener('focus', syncRate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncRate);
    };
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

  const activeCurrency: BillingCurrency = selectedMethod?.currency ?? displayCurrency;
  const activeTotalCents = selection ? planPrice(selection, period, activeCurrency, ratePerUsd) : 0;
  const counterpartTotalCents = selection
    ? planPrice(selection, period, activeCurrency === 'MNT' ? 'USD' : 'MNT', ratePerUsd)
    : 0;

  const testPlan = async (planId: string | null) => {
    if (busy || !offers?.localPlanTesting) return;
    if (!authToken) { setWaitingForAuth(true); onSignInForBilling(); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const preview = await billingRequest<LocalPlanPreview>('test-plan', authToken, {
        method: 'POST', body: JSON.stringify({ planId }),
      });
      onTestPlanChanged(preview);
      setNotice(preview.testing ? `${preview.plan.name} test plan is active. Open A2U to try its limits.` : `${preview.plan.name} restored.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the test plan.');
    } finally { setBusy(false); }
  };

  return (
    <section id="plans" className="mx-auto max-w-7xl scroll-mt-20 space-y-6 border-t border-slate-200 px-6 py-12 dark:border-[#1B202C]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
            Licensing
          </div>
          <h2 className="mt-1 text-2xl font-bold font-display tracking-tight">Usage plans</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Choose monthly or yearly prepaid access with automatic USD ⇄ MNT conversion.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {ratePerUsd && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 dark:border-[#1D222E] dark:bg-[#101318] dark:text-slate-300 tabular-nums">
              <ArrowLeftRight className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              1 USD = {ratePerUsd.toLocaleString()} MNT
            </span>
          )}
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 text-xs font-medium dark:border-[#242B3A] dark:bg-[#141821]">
            {(['USD', 'MNT'] as const).map((curr) => (
              <button
                key={curr}
                type="button"
                onClick={() => setDisplayCurrency(curr)}
                className={`rounded-md px-2.5 py-1 transition-colors cursor-pointer ${
                  displayCurrency === curr
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1E2433] dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {curr === 'USD' ? 'USD ($)' : 'MNT (₮)'}
              </button>
            ))}
          </div>
        </div>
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
          <p className="mb-3 mt-1 text-sm text-slate-500">{authToken ? 'Check the payment on this A2U account.' : 'Sign in with the A2U account that started checkout.'}</p>
          <button type="button" disabled={busy} className={actionClass} onClick={() => authToken ? void verify(returnOrder) : onSignInForBilling()}>{authToken ? 'Verify payment' : 'Sign in to verify'}</button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {offers?.plans.map((plan) => {
          const autoMnt = plan.priceMnt || (ratePerUsd && plan.monthlyPriceUsd > 0 ? convertUsdToMnt(plan.monthlyPriceUsd, ratePerUsd) : 0);
          const autoUsd = plan.monthlyPriceUsd || (ratePerUsd && autoMnt > 0 ? convertMntToUsd(autoMnt, ratePerUsd) : 0);
          const primaryLabel = displayCurrency === 'MNT'
            ? (autoMnt > 0 ? tugriks.format(autoMnt) : 'Free')
            : (autoUsd > 0 ? dollars.format(autoUsd) : 'Free');
          const secondaryLabel = displayCurrency === 'MNT'
            ? (autoUsd > 0 ? `${dollars.format(autoUsd)} / ${ACCESS_DAYS} days` : '')
            : (autoMnt > 0 ? `${tugriks.format(autoMnt)} / ${ACCESS_DAYS} days` : '');
          return (
            <article key={plan.id} className={`${panelClass} flex flex-col gap-4 ${selection?.id === plan.id ? 'ring-2 ring-[#2563EB]' : ''}`}>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">{plan.name}</h3>
                  {plan.monthlyPriceUsd > 0 && plan.yearlyEnabled !== false && (plan.yearlyDiscountPercent ?? 0) > 0 && (
                    <span className="rounded-md bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Save {plan.yearlyDiscountPercent}%
                    </span>
                  )}
                </div>
                <div className="mt-2 text-2xl font-bold tabular-nums">
                  {primaryLabel}
                  {(autoUsd > 0 || autoMnt > 0) && <span className="text-xs font-medium text-slate-500"> / {ACCESS_DAYS} days</span>}
                </div>
                {secondaryLabel && <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">{secondaryLabel}</p>}
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{plan.description}</p>
              </div>
              <ul className="flex-1 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                {[`${plan.limits.maxWorkflows.toLocaleString()} workflows`, `${plan.limits.dailyExecutionsLimit.toLocaleString()} runs per day`, SUPPORT_TIER_LABELS[plan.supportTier ?? 'standard']].map((label) => <li key={label} className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />{label}</li>)}
              </ul>
              {user?.role === 'super_admin' ? <span className="text-xs text-slate-500">Unlimited Super Admin access</span> : (
                <button type="button" disabled={busy} className={actionClass} onClick={() => {
                  setSelection(plan);
                  setPeriod('monthly');
                  setWaitingForAuth(false);
                  setNotice('');
                  setGateway(offers?.gateways.find((method) => matchesPlan(method, plan) && method.currency === displayCurrency)?.gateway
                    ?? offers?.gateways.find((method) => matchesPlan(method, plan))?.gateway);
                  setInvoice(undefined);
                  setError('');
                }}>{`Select ${plan.name}`}</button>
              )}
            </article>
          );
        })}
        {!offers && !error && <p className="text-sm text-slate-500">Loading plans…</p>}
      </div>
      {offers && !offers.localPlanTesting && !offers.gateways.length && offers.plans.some((plan) => plan.monthlyPriceUsd > 0) && <p className="text-sm text-slate-500">Online checkout is currently unavailable.</p>}

      {selection && dialogOpen && (
        <AdminDialog
          wide
          title={selection.monthlyPriceUsd ? `Checkout · ${selection.name}` : `Activate ${selection.name}`}
          subtitle={selection.monthlyPriceUsd ? 'One-time prepaid cycle. Access activates immediately upon verification.' : 'No payment required for this plan.'}
          busy={busy}
          onClose={() => { setSelection(undefined); setInvoice(undefined); setError(''); }}
        >
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Order Summary Column */}
            <aside className="lg:col-span-5 flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-[#262D3D] dark:bg-[#0D1017]">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Selected plan</p>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{selection.name}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{selection.audience || 'Standard workspace access'}</p>
                  </div>
                  <span className="rounded-md bg-[#2563EB]/12 px-2 py-1 text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                    {BILLING_ACCESS_DAYS[period]} days
                  </span>
                </div>

                {selection.monthlyPriceUsd > 0 && (
                  <div className="space-y-1.5 border-y border-slate-200 py-3 dark:border-[#262D3D] tabular-nums">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">Due today ({activeCurrency})</span>
                      <span className="text-xl font-bold text-slate-900 dark:text-white">
                        {formatAmount(activeTotalCents, activeCurrency)}
                      </span>
                    </div>
                    {counterpartTotalCents > 0 && ratePerUsd && (
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>Converted equivalent</span>
                        <span>≈ {formatAmount(counterpartTotalCents, activeCurrency === 'MNT' ? 'USD' : 'MNT')}</span>
                      </div>
                    )}
                    {ratePerUsd && (
                      <p className="pt-1 text-[11px] text-slate-400">
                        Auto FX rate: 1 USD = {ratePerUsd.toLocaleString()} MNT ({liveRate?.date || offers?.exchangeRate?.date})
                      </p>
                    )}
                  </div>
                )}

                <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                  <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />Up to {selection.limits.maxWorkflows.toLocaleString()} workflows</li>
                  <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />{selection.limits.dailyExecutionsLimit.toLocaleString()} daily runs</li>
                  <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />{selection.limits.dailyAiRequestsLimit.toLocaleString()} AI requests / day</li>
                  <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />{SUPPORT_TIER_LABELS[selection.supportTier ?? 'standard']}</li>
                </ul>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                <span>Verified server-side billing with automatic settlement.</span>
              </div>
            </aside>

            {/* Interactive Payment / Invoice Column */}
            <div className="lg:col-span-7 space-y-4">
              {selection.monthlyPriceUsd > 0 && !invoice && (
                <>
                  <fieldset disabled={busy} className="space-y-2">
                    <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200">1. Billing period</legend>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {BILLING_PERIODS.filter((option) => option === 'monthly' || selection.yearlyEnabled !== false).map((option) => {
                        const isActive = period === option;
                        const totalCents = planPrice(selection, option, activeCurrency, ratePerUsd);
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => setPeriod(option)}
                            className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-all cursor-pointer ${
                              isActive
                                ? 'border-[#2563EB] bg-[#2563EB]/8 ring-1 ring-[#2563EB]'
                                : 'border-slate-200 hover:border-slate-300 dark:border-[#262D3D] dark:hover:border-slate-600'
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="text-sm font-semibold">{BILLING_PERIOD_LABELS[option]}</span>
                              {option === 'yearly' && (selection.yearlyDiscountPercent ?? 0) > 0 && (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
                                  -{selection.yearlyDiscountPercent}%
                                </span>
                              )}
                            </div>
                            <span className="mt-1 text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                              {formatAmount(totalCents, activeCurrency)}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {BILLING_ACCESS_DAYS[option]} days access
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {!!availableMethods.length && (
                    <fieldset disabled={busy} className="space-y-2">
                      <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200">2. Payment gateway</legend>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {availableMethods.map((method) => {
                          const selected = gateway === method.gateway;
                          return (
                            <button
                              key={method.gateway}
                              type="button"
                              onClick={() => { setGateway(method.gateway); setInvoice(undefined); }}
                              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs transition-all cursor-pointer ${
                                selected
                                  ? 'border-[#2563EB] bg-[#2563EB]/8 ring-1 ring-[#2563EB]'
                                  : 'border-slate-200 hover:border-slate-300 dark:border-[#262D3D] dark:hover:border-slate-600'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <CreditCard className={`h-4 w-4 shrink-0 ${selected ? 'text-[#2563EB] dark:text-[#60A5FA]' : 'text-slate-400'}`} />
                                <div className="min-w-0">
                                  <p className="font-semibold truncate">{method.label}</p>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {method.currency}{method.mode === 'test' ? ' · Sandbox' : ''}
                                  </p>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </fieldset>
                  )}
                </>
              )}

              {error && <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
              {notice && <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>}

              {!invoice && selectedMethod?.instructions && (
                <p className="text-xs text-slate-500 dark:text-slate-400">{selectedMethod.instructions}</p>
              )}
              {!invoice && selectedMethod?.checkoutNotice && (
                <p className="whitespace-pre-line break-words rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700 dark:bg-[#0D1017] dark:text-slate-300">
                  {selectedMethod.checkoutNotice}
                </p>
              )}
              {selection.monthlyPriceUsd > 0 && !availableMethods.length && !offers?.localPlanTesting && (
                <p className="text-xs text-slate-500">Online checkout is currently unavailable for this plan.</p>
              )}

              {!invoice && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {offers?.localPlanTesting && user?.role !== 'super_admin' && (
                    <button type="button" disabled={busy} className="rounded-lg border border-slate-300 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-100 dark:border-[#283042] dark:hover:bg-[#1E2433] cursor-pointer" onClick={() => testPlan(selection.id)}>
                      {authToken ? `Test ${selection.name} locally` : 'Sign in to test plan'}
                    </button>
                  )}
                  {(selection.monthlyPriceUsd === 0 || gateway) && (
                    <button type="button" disabled={busy} className={`${actionClass} flex-1 sm:flex-none`} onClick={begin}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : selection.monthlyPriceUsd > 0 ? <CreditCard className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                      {busy
                        ? 'Preparing checkout…'
                        : selection.monthlyPriceUsd === 0
                        ? authToken ? 'Activate free plan' : 'Create account to continue'
                        : authToken && gateway
                        ? `Pay ${formatAmount(activeTotalCents, activeCurrency)} via ${selectedMethod?.label ?? GATEWAY_NAMES[gateway]}`
                        : 'Sign in to continue'}
                    </button>
                  )}
                </div>
              )}

              {authToken && invoice && (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#262D3D] dark:bg-[#0D1017]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <QrCode className="h-4 w-4 text-[#2563EB] dark:text-[#60A5FA]" />
                      <h3 className="text-sm font-bold">Pay {formatAmount(invoice.amountCents, invoice.currency)} with QPay</h3>
                    </div>
                    {selectedMethod?.autoCheck && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <RefreshCw className="h-3 w-3 animate-spin" />
                        Auto-checking status
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {invoice.mode === 'test'
                      ? 'Sandbox invoice generated. Scan with test banking wallet or open the link below.'
                      : 'Scan the QR invoice using your banking app (Khan Bank, Golomt, TDB, etc.) or open the QPay link.'}
                  </p>

                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    {invoice.qrImage && (
                      <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs shrink-0">
                        <img
                          className="h-44 w-44 rounded-lg"
                          src={`data:image/png;base64,${invoice.qrImage}`}
                          alt="QPay invoice QR code"
                        />
                      </div>
                    )}
                    <div className="flex-1 space-y-2.5 w-full">
                      {invoice.url && (
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            href={invoice.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:border-[#2563EB] dark:border-[#262D3D] dark:bg-[#141821]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Open QPay link
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(invoice.url!);
                              setCopiedLink(true);
                              setTimeout(() => setCopiedLink(false), 1800);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 dark:border-[#262D3D] dark:bg-[#141821] dark:text-slate-300 cursor-pointer"
                          >
                            {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                            {copiedLink ? 'Copied' : 'Copy link'}
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        className={`${actionClass} w-full`}
                        disabled={busy}
                        onClick={() => verify(invoice.id)}
                      >
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                        Verify payment
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setInvoice(undefined)}
                        className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      >
                        ← Change period or gateway
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </AdminDialog>
      )}

      {authToken && orders.length > 0 && (
        <div className={`${panelClass} space-y-2`}>
          <h3 className="font-semibold">Your checkout history</h3>
          {orders.map((order) => (
            <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-2 text-sm dark:border-[#242B3A]">
              <div className="min-w-0">
                <p className="tabular-nums">
                  {order.planName} · {BILLING_PERIOD_LABELS[order.period ?? 'monthly']} · {WORKSPACE_GATEWAY_NAMES[order.gateway]} · {formatAmount(order.amountCents, order.currency ?? 'USD')}
                </p>
                {order.receiptMessage && <p className="mt-1 whitespace-pre-line break-words text-xs text-slate-500">{order.receiptMessage}</p>}
              </div>
              {order.paidAt ? (
                <span className="text-xs text-emerald-600 dark:text-emerald-400">
                  {order.accessExpiresAt ? `Verified · through ${new Date(order.accessExpiresAt).toLocaleDateString()}` : 'Test payment verified'}
                </span>
              ) : (
                <button type="button" disabled={busy} className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] disabled:opacity-50 cursor-pointer" onClick={() => verify(order.id)}>
                  Verify payment
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
