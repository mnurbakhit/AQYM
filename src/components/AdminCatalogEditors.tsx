import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { fetchJsonSafe } from '../utils/apiClient';
import { convertMntToUsd, convertPlanPrice, convertUsdToMnt, type PlanExchangeRate } from '../data/planExchangeRate';
import { AdminDialog } from './AdminDialog';
import { BILLING_ACCESS_DAYS, MAX_YEARLY_DISCOUNT, planPrice } from '../data/billing';
import { formatQuota, USAGE_PLAN_CATALOG } from '../data/usagePlans';
import { SUPPORT_TIER_LABELS } from '../data/support';
import type { PlanLimits, SupportTier, UsagePlanDefinition, WorkspaceLanguage } from '../types/workflow';
import { STATIC_TRANSLATIONS } from '../i18n/translations';

const fieldClass = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]';
const buttonClass = 'rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer';
const panelClass = 'space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm dark:border-[#262D3D] dark:bg-[#141821]';
const limitFields: { key: keyof PlanLimits; label: string; minimum?: number }[] = [
  { key: 'maxWorkflows', label: 'Maximum workflows' },
  { key: 'maxPublishedWorkflows', label: 'Maximum published workflows' },
  { key: 'dailyExecutionsLimit', label: 'Daily runs' },
  { key: 'dailyJavaScriptExecutionsLimit', label: 'Daily JavaScript attempts (all plans, max 100000; 0 inherits runs)', minimum: 0 },
  { key: 'dailyAiRequestsLimit', label: 'Daily AI requests' },
  { key: 'monthlyAiTokensLimit', label: 'Monthly AI tokens' },
  { key: 'minScheduleIntervalSeconds', label: 'Minimum schedule interval (seconds)', minimum: 10 },
];
const newPlan: UsagePlanDefinition = { ...USAGE_PLAN_CATALOG[0], id: '', name: '', audience: '', description: '' };
const newLanguage = { code: '', englishName: '', nativeName: '', dictionary: '' };

const usdPrice = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const mntPrice = new Intl.NumberFormat('mn-MN', { style: 'currency', currency: 'MNT', maximumFractionDigits: 0 });

export function UsagePlanEditor({ plans, busy, error, onSave, onRemove }: {
  plans: UsagePlanDefinition[];
  busy: boolean;
  error?: string | null;
  onSave: (plan: UsagePlanDefinition & { priceCurrency?: 'USD' | 'MNT' }) => Promise<boolean>;
  onRemove: (id: string, replacementId: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(newPlan);
  const [dialog, setDialog] = useState<'create' | 'edit' | 'remove'>();
  const [replacementId, setReplacementId] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const editing = dialog === 'edit';
  const [rate, setRate] = useState<PlanExchangeRate>();
  const [rateError, setRateError] = useState('');
  const [rateRefreshing, setRateRefreshing] = useState(false);
  const [priceCurrency, setPriceCurrency] = useState<'USD' | 'MNT'>('USD');

  const fetchRate = async (signal?: AbortSignal) => {
    setRateRefreshing(true);
    try {
      const { data } = await fetchJsonSafe<PlanExchangeRate>('/api/admin/usage-plans/exchange-rate', { signal }, { retries: 0 });
      if (!signal?.aborted) {
        setRate(data);
        setRateError('');
      }
    } catch (cause) {
      if (!signal?.aborted) {
        setRateError(cause instanceof Error ? cause.message : 'Unable to sync exchange rate.');
      }
    } finally {
      if (!signal?.aborted) setRateRefreshing(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void fetchRate(controller.signal);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchRate(controller.signal);
    }, 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [dialog]);

  const sourcePrice = priceCurrency === 'MNT' ? draft.priceMnt : draft.monthlyPriceUsd;
  const prices = rate && typeof sourcePrice === 'number' && Number.isFinite(sourcePrice)
    ? convertPlanPrice(sourcePrice, priceCurrency, rate.mntPerUsd)
    : draft;

  const setPrice = (amount: number, currency: 'USD' | 'MNT') => {
    setPriceCurrency(currency);
    if (rate && Number.isFinite(amount)) {
      if (currency === 'USD') {
        setDraft((plan) => ({
          ...plan,
          monthlyPriceUsd: amount,
          priceMnt: amount > 0 ? convertUsdToMnt(amount, rate.mntPerUsd) : undefined,
        }));
      } else {
        setDraft((plan) => ({
          ...plan,
          priceMnt: amount,
          monthlyPriceUsd: amount > 0 ? convertMntToUsd(amount, rate.mntPerUsd) : 0,
        }));
      }
    } else {
      setDraft((plan) => ({ ...plan, ...(currency === 'USD' ? { monthlyPriceUsd: amount } : { priceMnt: amount }) }));
    }
  };

  const open = (kind: 'create' | 'edit' | 'remove', plan = newPlan) => {
    setDraft(plan);
    setPriceCurrency(plan.priceMnt && !plan.monthlyPriceUsd ? 'MNT' : 'USD');
    setReplacementId('');
    setSubmitted(false);
    setDialog(kind);
  };
  const close = () => setDialog(undefined);

  return (
    <section aria-label="Plan catalog" className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-base font-semibold">Plan catalog</h2>
          {rate && (
            <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <ArrowLeftRight className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              <span>Auto FX: 1 USD = {rate.mntPerUsd.toLocaleString()} MNT ({rate.source || 'Live'} · {rate.date})</span>
              <button
                type="button"
                onClick={() => void fetchRate()}
                disabled={rateRefreshing}
                className="inline-flex items-center gap-1 text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-50 cursor-pointer"
                title="Refresh live rate now"
              >
                <RefreshCw className={`h-3 w-3 ${rateRefreshing ? 'animate-spin' : ''}`} />
              </button>
            </p>
          )}
        </div>
        <button type="button" className={`${buttonClass} inline-flex items-center gap-2`} onClick={() => open('create')}>
          <Plus className="h-4 w-4" /> Create usage plan
        </button>
      </div>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-[#262D3D] dark:border-[#262D3D]">
        {plans.map((plan) => {
          const liveMnt = plan.priceMnt || (rate && plan.monthlyPriceUsd > 0 ? convertUsdToMnt(plan.monthlyPriceUsd, rate.mntPerUsd) : undefined);
          return (
            <li key={plan.id} className="grid items-center gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
              <div className="min-w-0">
                <p className="break-words font-semibold">{plan.name}</p>
                <p className="break-words text-xs text-slate-500 dark:text-slate-400">{plan.audience || plan.id}</p>
              </div>
              <div className="space-y-1 text-xs tabular-nums">
                <p className="font-medium">
                  {plan.monthlyPriceUsd ? `${usdPrice.format(plan.monthlyPriceUsd)} / 30 days` : 'Free'}
                  {liveMnt ? ` · ${mntPrice.format(liveMnt)}${!plan.priceMnt ? ' (auto)' : ''}` : ''}
                </p>
                {plan.monthlyPriceUsd > 0 && plan.yearlyEnabled !== false && (
                  <p className="text-slate-500 dark:text-slate-400">
                    {usdPrice.format(planPrice(plan, 'yearly', 'USD') / 100)}
                    {rate ? ` · ${mntPrice.format(planPrice(plan, 'yearly', 'MNT', rate.mntPerUsd) / 100)}` : ''} / {BILLING_ACCESS_DAYS.yearly} days
                    {plan.yearlyDiscountPercent ? ` · ${plan.yearlyDiscountPercent}% yearly discount` : ''}
                  </p>
                )}
                <p className="text-slate-500 dark:text-slate-400">{formatQuota(plan.limits.dailyExecutionsLimit)} runs/day · {formatQuota(plan.limits.dailyAiRequestsLimit)} AI requests/day</p>
                <p className="text-slate-500 dark:text-slate-400">{SUPPORT_TIER_LABELS[plan.supportTier ?? 'standard']}</p>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                <button type="button" aria-label={`Edit ${plan.name}`} onClick={() => open('edit', plan)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-[#262D3D] dark:hover:bg-[#202636]"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                <button type="button" aria-label={`Remove ${plan.name}`} disabled={plans.length < 2} onClick={() => open('remove', plan)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/30"><Trash2 className="h-3.5 w-3.5" /> Remove</button>
              </div>
            </li>
          );
        })}
      </ul>
      {(dialog === 'create' || dialog === 'edit') && (
        <AdminDialog title={editing ? 'Edit usage plan' : 'Create usage plan'} subtitle={editing ? draft.name : undefined} busy={busy} onClose={close}>
          <form className="space-y-4" onSubmit={async (event) => {
            event.preventDefault();
            if (!editing && plans.some((plan) => plan.id === draft.id)) { setSubmitted(true); return; }
            setSubmitted(true);
            if (await onSave({
              ...draft,
              monthlyPriceUsd: prices.monthlyPriceUsd,
              priceMnt: priceCurrency === 'MNT' ? draft.priceMnt : prices.priceMnt,
              priceCurrency,
            })) close();
          }}>
            <fieldset disabled={busy} className="min-w-0">
              <div className="grid gap-3 sm:grid-cols-2">
                <label>Plan ID<input className={fieldClass} required readOnly={editing} pattern="[a-z][a-z0-9\-]{1,31}" value={draft.id} placeholder="team-plus" onChange={(event) => setDraft({ ...draft, id: event.target.value.toLowerCase() })} /></label>
                <label>Plan name<input className={fieldClass} required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
                <label>Audience<input className={fieldClass} maxLength={120} value={draft.audience} onChange={(event) => setDraft({ ...draft, audience: event.target.value })} /></label>
                <label>Primary pricing currency
                  <select className={fieldClass} value={priceCurrency} onChange={(event) => setPriceCurrency(event.target.value as 'USD' | 'MNT')}>
                    <option value="USD">USD ($) → Auto-converts to MNT</option>
                    <option value="MNT">MNT (₮) → Auto-converts to USD</option>
                  </select>
                </label>
                <label>Monthly price (USD)<input className={fieldClass} type="number" required min={0} max={1000000} step="0.01" value={Number.isFinite(prices.monthlyPriceUsd) ? prices.monthlyPriceUsd : ''} onChange={(event) => setPrice(event.target.valueAsNumber, 'USD')} /></label>
                <label>30-day price (MNT)
                  <input className={fieldClass} type="number" min={0} max={1000000000} step={1} required={priceCurrency === 'MNT'} value={priceCurrency === 'MNT' && Number.isFinite(draft.priceMnt) ? draft.priceMnt : Number.isFinite(prices.priceMnt) ? prices.priceMnt : ''}
                    placeholder="Auto-calculated from live FX" onChange={(event) => setPrice(event.target.valueAsNumber, 'MNT')} />
                </label>
                <p role="status" className="flex items-center justify-between gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 sm:col-span-2 dark:bg-[#0D1017] dark:text-slate-300 tabular-nums">
                  <span>{rateError || (rate
                    ? `Live FX (${rate.source || 'MongolBank'} · ${rate.date}): 1 USD = ${rate.mntPerUsd.toLocaleString()} MNT · Bidirectional auto-sync active`
                    : 'Syncing USD ⇄ MNT exchange rate…')}</span>
                  <button type="button" onClick={() => void fetchRate()} className="text-[#2563EB] dark:text-[#60A5FA] font-semibold hover:underline cursor-pointer shrink-0">Sync</button>
                </p>
                <label>Ticket support
                  <select className={fieldClass} value={draft.supportTier ?? 'standard'} onChange={(event) => setDraft({ ...draft, supportTier: event.target.value as SupportTier })}>
                    {Object.entries(SUPPORT_TIER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                {prices.monthlyPriceUsd > 0 && (
                  <div className="space-y-3 rounded-lg border border-slate-200 p-3 sm:col-span-2 dark:border-[#262D3D]">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={draft.yearlyEnabled !== false}
                      onChange={(event) => setDraft({ ...draft, yearlyEnabled: event.target.checked })} /> Offer yearly billing</label>
                    {draft.yearlyEnabled !== false && (
                      <div className="grid items-end gap-3 sm:grid-cols-2">
                        <label>Yearly discount (%)
                          <input className={fieldClass} type="number" step={1} min={0} max={MAX_YEARLY_DISCOUNT} required
                            value={Number.isNaN(draft.yearlyDiscountPercent) ? '' : draft.yearlyDiscountPercent ?? 0}
                            onChange={(event) => setDraft({ ...draft, yearlyDiscountPercent: event.target.valueAsNumber })} />
                        </label>
                        <output className="pb-2 text-xs text-slate-500 tabular-nums" aria-live="polite">
                          {Number.isInteger(draft.yearlyDiscountPercent ?? 0) && (draft.yearlyDiscountPercent ?? 0) >= 0 && (draft.yearlyDiscountPercent ?? 0) <= MAX_YEARLY_DISCOUNT &&
                            <>{usdPrice.format(planPrice({ ...draft, monthlyPriceUsd: prices.monthlyPriceUsd, priceMnt: prices.priceMnt }, 'yearly', 'USD') / 100)}{prices.priceMnt ? ` · ${mntPrice.format(planPrice({ ...draft, monthlyPriceUsd: prices.monthlyPriceUsd, priceMnt: prices.priceMnt }, 'yearly', 'MNT', rate?.mntPerUsd) / 100)}` : ''} for {BILLING_ACCESS_DAYS.yearly} days</>}
                        </output>
                      </div>
                    )}
                  </div>
                )}
                <label className="sm:col-span-2">Description<textarea className={fieldClass} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
                {limitFields.map(({ key, label, minimum }) => <label key={key}>{label}<input className={fieldClass} type="number" required min={minimum ?? 1} value={Number.isNaN(draft.limits[key]) ? '' : (draft.limits[key] ?? (draft.monthlyPriceUsd > 0 ? Math.min(draft.limits.dailyExecutionsLimit,100000) : 0))} onChange={(event) => setDraft({ ...draft, limits: { ...draft.limits, [key]: event.target.valueAsNumber } })} /></label>)}
              </div>
            </fieldset>
            {submitted && !editing && plans.some((plan) => plan.id === draft.id) ? (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">A plan already uses this ID. Enter a different ID.</p>
            ) : submitted && error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-3 border-t border-slate-200 pt-3 dark:border-[#262D3D]">
              <button type="button" disabled={busy} onClick={close} className="px-2 text-xs text-slate-500">Cancel</button>
              <button type="submit" disabled={busy || Boolean(priceCurrency && (!Number.isFinite(sourcePrice) || (!rate && sourcePrice !== 0)))}
                className={buttonClass}>{busy ? 'Saving…' : 'Save plan'}</button>
            </div>
          </form>
        </AdminDialog>
      )}
      {dialog === 'remove' && (
        <AdminDialog title={`Remove ${draft.name}`} busy={busy} onClose={close}>
          <form className="space-y-4" onSubmit={async (event) => {
            event.preventDefault();
            setSubmitted(true);
            if (await onRemove(draft.id, replacementId)) close();
          }}>
            <p className="text-sm text-slate-500 dark:text-slate-400">Users assigned to this plan will move to the replacement plan.</p>
            <label className="block space-y-1">Replacement plan
              <select required disabled={busy} className={fieldClass} value={replacementId} onChange={(event) => setReplacementId(event.target.value)}>
                <option value="">Choose a replacement</option>
                {plans.filter(({ id }) => id !== draft.id).map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
              </select>
            </label>
            {submitted && error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" disabled={busy} onClick={close} className="px-2 text-xs text-slate-500">Cancel</button>
              <button type="submit" className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                disabled={busy || !replacementId}>{busy ? 'Removing…' : 'Confirm plan removal'}</button>
            </div>
          </form>
        </AdminDialog>
      )}
    </section>
  );
}

export function WorkspaceLanguageEditor({ languages, busy, onSave, onRemove, onTranslate }: {
  languages: WorkspaceLanguage[];
  busy: boolean;
  onSave: (language: Omit<WorkspaceLanguage, 'short'>) => Promise<boolean>;
  onRemove: (code: string) => Promise<boolean>;
  onTranslate: (code: string) => Promise<WorkspaceLanguage | undefined>;
}) {
  const [draft, setDraft] = useState(newLanguage);
  const [error, setError] = useState('');
  const [editingCode, setEditingCode] = useState('');
  const [removeCode, setRemoveCode] = useState('');
  const [generating, setGenerating] = useState(false);
  const reset = () => { setDraft(newLanguage); setEditingCode(''); };
  const translate = async () => {
    setError('');
    setGenerating(true);
    try {
      const language = await onTranslate(draft.code);
      if (language) setDraft((current) => ({
        ...current,
        englishName: current.englishName || language.englishName,
        nativeName: current.nativeName || language.nativeName,
        dictionary: JSON.stringify(language.translations ?? {}, null, 2),
      }));
    } finally {
      setGenerating(false);
    }
  };
  return (
    <form className={panelClass} onSubmit={async (event) => {
      event.preventDefault();
      setError('');
      let translations: Record<string, string> | undefined;
      try { translations = draft.dictionary.trim() ? JSON.parse(draft.dictionary) : undefined; }
      catch { setError('Enter a valid JSON object for interface translations.'); return; }
      if (await onSave({ code: draft.code, englishName: draft.englishName, nativeName: draft.nativeName, translations })) reset();
    }}>
      <h2 className="font-semibold">{editingCode ? 'Edit workspace language' : 'Add a workspace language'}</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Language code<input className={fieldClass} required disabled={generating} readOnly={Boolean(editingCode)} maxLength={21} placeholder="ja" value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value.toLowerCase() })} /></label>
        <label>English name<input className={fieldClass} required maxLength={80} value={draft.englishName} onChange={(event) => setDraft({ ...draft, englishName: event.target.value })} /></label>
        <label>Native name<input className={fieldClass} required maxLength={80} value={draft.nativeName} onChange={(event) => setDraft({ ...draft, nativeName: event.target.value })} /></label>
      </div>
      <label className="block">Interface translations (JSON)<textarea className={`${fieldClass} font-mono`} rows={5} value={draft.dictionary} placeholder={'{ "home.cta.signin": "Sign In" }'} onChange={(event) => setDraft({ ...draft, dictionary: event.target.value })} /></label>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <button disabled={busy || generating} className={buttonClass}>Save language</button>
        <button type="button" disabled={busy || generating || !draft.code.trim()} className="font-semibold text-violet-600 disabled:opacity-50 dark:text-violet-400" onClick={translate}>
          {generating ? 'Generating translations…' : 'Auto-translate with AI'}
        </button>
        {editingCode && <button type="button" onClick={reset} disabled={generating}>Cancel edit</button>}
        <button type="button" className="text-slate-500" onClick={() => setDraft({ ...draft, dictionary: JSON.stringify(STATIC_TRANSLATIONS.en, null, 2) })}>Load English keys</button>
      </div>
      <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-[#262D3D]">
        <h3 className="text-xs font-semibold">Manage supported languages</h3>
        {languages.map((language) => (
          <div key={language.code} className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>{language.nativeName} · {language.code}</span>
            <div className="flex gap-3">
              <button type="button" disabled={generating} className="text-[#2563EB] dark:text-[#60A5FA]" onClick={() => {
                setEditingCode(language.code);
                setDraft({ ...language, dictionary: JSON.stringify(language.translations ?? STATIC_TRANSLATIONS[language.code] ?? {}, null, 2) });
              }}>Edit {language.nativeName}</button>
              <button type="button" disabled={busy || generating || languages.length < 2} className="text-red-600 disabled:opacity-50" onClick={() => setRemoveCode(language.code)}>Remove {language.nativeName}</button>
            </div>
          </div>
        ))}
        {removeCode && (
          <div className="space-y-2 rounded-lg border border-red-200 p-3 text-xs dark:border-red-900">
            <p>Remove {languages.find(({ code }) => code === removeCode)?.nativeName}? Users with this language move to the workspace default.</p>
            <div className="flex gap-3">
              <button type="button" className="text-red-600" disabled={busy} onClick={async () => {
                if (await onRemove(removeCode)) {
                  if (draft.code === removeCode) reset();
                  setRemoveCode('');
                }
              }}>Confirm language removal</button>
              <button type="button" onClick={() => setRemoveCode('')}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </form>
  );
}
