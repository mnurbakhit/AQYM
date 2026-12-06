import React, { useState } from 'react';
import { formatQuota, USAGE_PLAN_CATALOG } from '../data/usagePlans';
import type { PlanLimits, PlatformModuleSettings, UsagePlanDefinition, WorkspaceLanguage } from '../types/workflow';
import { STATIC_TRANSLATIONS } from '../i18n/translations';

const fieldClass = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]';
const buttonClass = 'rounded-lg bg-[#EA4B2B] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const panelClass = 'space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm dark:border-[#262D3D] dark:bg-[#141821]';
const limitFields: { key: keyof PlanLimits; label: string; minimum?: number }[] = [
  { key: 'maxWorkflows', label: 'Maximum workflows' },
  { key: 'maxPublishedWorkflows', label: 'Maximum published workflows' },
  { key: 'dailyExecutionsLimit', label: 'Daily runs' },
  { key: 'dailyAiRequestsLimit', label: 'Daily AI requests' },
  { key: 'monthlyAiTokensLimit', label: 'Monthly AI tokens' },
  { key: 'minScheduleIntervalSeconds', label: 'Minimum schedule interval (seconds)', minimum: 10 },
];
const newPlan: UsagePlanDefinition = { ...USAGE_PLAN_CATALOG[0], id: '', name: '', audience: '', description: '' };
const newLanguage = { code: '', englishName: '', nativeName: '', dictionary: '' };

export function UsagePlanEditor({ plans, busy, onSave }: {
  plans: UsagePlanDefinition[];
  busy: boolean;
  onSave: (plan: UsagePlanDefinition) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(newPlan);
  const [editing, setEditing] = useState(false);
  const reset = () => { setDraft(newPlan); setEditing(false); };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <form className={panelClass} onSubmit={async (event) => {
        event.preventDefault();
        if (await onSave(draft)) reset();
      }}>
        <h2 className="font-semibold">{editing ? 'Edit usage plan' : 'Create usage plan'}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>Plan ID<input className={fieldClass} required readOnly={editing} pattern="[a-z][a-z0-9\-]{1,31}" value={draft.id} placeholder="team-plus" onChange={(event) => setDraft({ ...draft, id: event.target.value.toLowerCase() })} /></label>
          <label>Plan name<input className={fieldClass} required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>Audience<input className={fieldClass} maxLength={120} value={draft.audience} onChange={(event) => setDraft({ ...draft, audience: event.target.value })} /></label>
          <label>Monthly price (USD)<input className={fieldClass} type="number" required min={0} max={1000000} step="0.01" value={draft.monthlyPriceUsd} onChange={(event) => setDraft({ ...draft, monthlyPriceUsd: event.target.valueAsNumber })} /></label>
          <label className="sm:col-span-2">Description<textarea className={fieldClass} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
          {limitFields.map(({ key, label, minimum }) => <label key={key}>{label}<input className={fieldClass} type="number" required min={minimum ?? 1} value={Number.isNaN(draft.limits[key]) ? '' : draft.limits[key]} onChange={(event) => setDraft({ ...draft, limits: { ...draft.limits, [key]: event.target.valueAsNumber } })} /></label>)}
        </div>
        <div className="flex gap-3">
          <button disabled={busy} className={buttonClass}>Save plan</button>
          {editing && <button type="button" onClick={reset} className="text-xs text-slate-500">Cancel</button>}
        </div>
      </form>
      <section className={panelClass}>
        <h2 className="font-semibold">Plan catalog</h2>
        {[...USAGE_PLAN_CATALOG, ...plans].map((plan) => (
          <div key={plan.id} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 dark:border-[#262D3D]">
            <div><p className="font-medium">{plan.name}</p><p className="text-xs text-slate-500">{formatQuota(plan.limits.dailyExecutionsLimit)} runs/day · {formatQuota(plan.limits.dailyAiRequestsLimit)} AI requests/day</p></div>
            {plans.includes(plan) && <button type="button" className="text-xs font-semibold text-[#EA4B2B]" onClick={() => { setDraft(plan); setEditing(true); }}>Edit {plan.name}</button>}
          </div>
        ))}
      </section>
    </div>
  );
}

export function WorkspaceLanguageEditor({ settings, busy, onSave }: {
  settings: PlatformModuleSettings;
  busy: boolean;
  onSave: (language: Omit<WorkspaceLanguage, 'short'>) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(newLanguage);
  const [error, setError] = useState('');
  return (
    <form className={panelClass} onSubmit={async (event) => {
      event.preventDefault();
      setError('');
      let translations: Record<string, string> | undefined;
      try { translations = draft.dictionary.trim() ? JSON.parse(draft.dictionary) : undefined; }
      catch { setError('Enter a valid JSON object for interface translations.'); return; }
      if (await onSave({ code: draft.code, englishName: draft.englishName, nativeName: draft.nativeName, translations })) setDraft(newLanguage);
    }}>
      <h2 className="font-semibold">Add or update a workspace language</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Language code<input className={fieldClass} required maxLength={21} placeholder="ja" value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value.toLowerCase() })} /></label>
        <label>English name<input className={fieldClass} required maxLength={80} value={draft.englishName} onChange={(event) => setDraft({ ...draft, englishName: event.target.value })} /></label>
        <label>Native name<input className={fieldClass} required maxLength={80} value={draft.nativeName} onChange={(event) => setDraft({ ...draft, nativeName: event.target.value })} /></label>
      </div>
      <label className="block">Interface translations (JSON)<textarea className={`${fieldClass} font-mono`} rows={5} value={draft.dictionary} placeholder={'{ "home.cta.signin": "Sign In" }'} onChange={(event) => setDraft({ ...draft, dictionary: event.target.value })} /></label>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <button disabled={busy} className={buttonClass}>Save language</button>
        <button type="button" className="text-slate-500" onClick={() => setDraft({ ...draft, dictionary: JSON.stringify(STATIC_TRANSLATIONS.en, null, 2) })}>Load English keys</button>
        {settings.customLanguages?.map((language) => <button type="button" key={language.code} className="text-[#EA4B2B]" onClick={() => setDraft({ ...language, dictionary: JSON.stringify(language.translations ?? {}, null, 2) })}>Edit {language.nativeName}</button>)}
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </form>
  );
}
