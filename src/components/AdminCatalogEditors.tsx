import React, { useState } from 'react';
import { formatQuota, USAGE_PLAN_CATALOG } from '../data/usagePlans';
import { SUPPORT_TIER_LABELS } from '../data/support';
import type { PlanLimits, SupportTier, UsagePlanDefinition, WorkspaceLanguage } from '../types/workflow';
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

export function UsagePlanEditor({ plans, busy, onSave, onRemove }: {
  plans: UsagePlanDefinition[];
  busy: boolean;
  onSave: (plan: UsagePlanDefinition) => Promise<boolean>;
  onRemove: (id: string, replacementId: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(newPlan);
  const [editing, setEditing] = useState(false);
  const [removal, setRemoval] = useState<{ id: string; replacementId: string }>();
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
          <label>Ticket support
            <select className={fieldClass} value={draft.supportTier ?? 'standard'} onChange={(event) => setDraft({ ...draft, supportTier: event.target.value as SupportTier })}>
              {Object.entries(SUPPORT_TIER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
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
        {plans.map((plan) => (
          <div key={plan.id} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 dark:border-[#262D3D]">
            <div><p className="font-medium">{plan.name}</p><p className="text-xs text-slate-500">{formatQuota(plan.limits.dailyExecutionsLimit)} runs/day · {formatQuota(plan.limits.dailyAiRequestsLimit)} AI requests/day</p><p className="text-xs text-slate-500">{SUPPORT_TIER_LABELS[plan.supportTier ?? 'standard']}</p></div>
            <div className="flex flex-wrap justify-end gap-3 text-xs font-semibold">
              <button type="button" className="text-[#EA4B2B]" onClick={() => { setDraft(plan); setEditing(true); }}>Edit {plan.name}</button>
              <button type="button" className="text-red-600 disabled:opacity-50" disabled={busy || plans.length < 2}
                onClick={() => setRemoval({ id: plan.id, replacementId: '' })}>Remove {plan.name}</button>
            </div>
          </div>
        ))}
        {removal && (
          <div className="space-y-3 rounded-lg border border-red-200 p-3 text-xs dark:border-red-900">
            <p>Remove {plans.find(({ id }) => id === removal.id)?.name}? Any assigned users move to the replacement plan.</p>
            <label className="block">Replacement plan
              <select className={fieldClass} value={removal.replacementId} onChange={(event) => setRemoval({ ...removal, replacementId: event.target.value })}>
                <option value="">Choose a replacement</option>
                {plans.filter(({ id }) => id !== removal.id).map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
              </select>
            </label>
            <div className="flex gap-3">
              <button type="button" className="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50" disabled={busy || !removal.replacementId} onClick={async () => {
                if (await onRemove(removal.id, removal.replacementId)) {
                  if (draft.id === removal.id) reset();
                  setRemoval(undefined);
                }
              }}>Confirm plan removal</button>
              <button type="button" onClick={() => setRemoval(undefined)}>Cancel</button>
            </div>
          </div>
        )}
      </section>
    </div>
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
              <button type="button" disabled={generating} className="text-[#EA4B2B]" onClick={() => {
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
