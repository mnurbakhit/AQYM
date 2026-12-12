import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  Rocket,
  Search,
  ShieldAlert,
  Sparkles,
  Wand2,
} from 'lucide-react';
import {
  AI_MODEL_OPTIONS,
  AiProviderId,
  FLOW_TYPE_OPTIONS,
  NODE_CATALOG,
  NODE_CATALOG_MAP,
} from '../data/nodeCatalog';
import { formatResetCountdown, type FreeAiPoolSnapshot } from '../data/freeAiModels';
import { checkoutNodeGateway } from '../data/billing';
import { fetchJsonSafe } from '../utils/apiClient';
import { Credential, NodeTypeId, Workflow, WorkflowFlowType } from '../types/workflow';
import { getCategoryAccent, NodeIcon } from './NodeIcon';

interface AiWorkflowBuilderViewProps {
  authToken: string | null;
  credentials?: Credential[];
  disabledConnectorTypes?: string[];
  builderEnabled?: boolean;
  workflowsCount: number;
  maxWorkflows: number;
  onOpenGeneratedWorkflow: (workflow: Workflow) => void;
  onUpgradePlan: () => void;
  onOpenCredentials: () => void;
}

interface GenerateWorkflowResponse {
  workflow: Workflow;
  summary: string;
  provider?: string;
  model?: string;
  modelLabel?: string;
  switchedFrom?: string[];
  freeAiPool?: FreeAiPoolSnapshot;
  usage?: { promptTokens: number; outputTokens: number; totalTokens: number };
  durationMs?: number;
}

type BuilderProviderSelection = 'free_auto' | AiProviderId;

const QUICK_PROMPTS: {
  title: string;
  flowType: WorkflowFlowType;
  platforms: NodeTypeId[];
  prompt: string;
}[] = [
  {
    title: 'QPay Order & Telegram Alert',
    flowType: 'webhook_event',
    platforms: ['webhook', 'qpay_payment', 'verify_payment', 'telegram'],
    prompt:
      'Receive an incoming order webhook, extract customer name, amount and reference, create a QPay QR invoice with a short description, verify payment status, and send a Telegram notification.',
  },
  {
    title: 'Support Triage with AI Classifier',
    flowType: 'ai_agent',
    platforms: ['webhook', 'ai_classifier', 'slack', 'notion'],
    prompt:
      'Listen on a webhook for customer support messages, classify urgency and topic into billing vs technical using AI Text Classifier, and route technical issues to Slack while billing tickets log to Notion.',
  },
  {
    title: 'Daily Metrics & Digest Email',
    flowType: 'scheduled_batch',
    platforms: ['schedule', 'shopify', 'ai_text', 'resend'],
    prompt:
      'Run every 6 hours on a schedule, fetch recent Shopify orders, summarize revenue and top items with AI Text, and send an executive email via Resend.',
  },
  {
    title: 'Stripe Invoice Guard & HubSpot Sync',
    flowType: 'standard',
    platforms: ['manual_trigger', 'stripe', 'error_branch', 'hubspot'],
    prompt:
      'Start with a manual trigger, list recent Stripe invoices, filter unpaid records, validate email fields with Try / Error Guard, and create or sync contacts in HubSpot CRM.',
  },
];

export const AiWorkflowBuilderView: React.FC<AiWorkflowBuilderViewProps> = ({
  authToken,
  credentials = [],
  disabledConnectorTypes = [],
  builderEnabled = true,
  workflowsCount,
  maxWorkflows,
  onOpenGeneratedWorkflow,
  onUpgradePlan,
  onOpenCredentials,
}) => {
  const [prompt, setPrompt] = useState('');
  const [flowTypeHint, setFlowTypeHint] = useState<WorkflowFlowType | 'auto'>('auto');
  const [selectedProvider, setSelectedProvider] = useState<BuilderProviderSelection>('free_auto');
  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [selectedCredentialId, setSelectedCredentialId] = useState<string>('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<NodeTypeId[]>([]);
  const [platformSearch, setPlatformSearch] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [poolExhaustedNotice, setPoolExhaustedNotice] = useState(false);
  const [freeAiPool, setFreeAiPool] = useState<FreeAiPoolSnapshot | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [result, setResult] = useState<GenerateWorkflowResponse | null>(null);

  const atWorkflowLimit = maxWorkflows > 0 && workflowsCount >= maxWorkflows;
  const disabledSet = useMemo(() => new Set(disabledConnectorTypes), [disabledConnectorTypes]);

  const loadFreePool = useCallback(async () => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/ai/free-pool', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        const json = (await res.json()) as { freeAiPool?: FreeAiPoolSnapshot };
        if (json.freeAiPool) {
          setFreeAiPool(json.freeAiPool);
          setPoolExhaustedNotice(Boolean(json.freeAiPool.allExhausted));
        }
      }
    } catch {
      // Non-blocking status fetch
    }
  }, [authToken]);

  useEffect(() => {
    setFreeAiPool(null);setPoolExhaustedNotice(false);
    void loadFreePool();
    const timer=window.setInterval(()=>void loadFreePool(),15000);
    return ()=>window.clearInterval(timer);
  }, [loadFreePool]);

  const isFreeAutoMode = selectedProvider === 'free_auto';
  const showExhaustedBanner =
    isFreeAutoMode && Boolean(poolExhaustedNotice || freeAiPool?.allExhausted);
  const personalStatus=!freeAiPool?'Checking personal connection…':freeAiPool.configuredCount===0?'Connect personal OpenRouter':freeAiPool.planQuotaExhausted?'A2U AI quota reached':freeAiPool.allExhausted?'Personal free route unavailable':'Personal key saved (not live-tested)';

  useEffect(() => {
    if (!showExhaustedBanner && !freeAiPool) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [showExhaustedBanner, freeAiPool]);

  const resetCountdown = freeAiPool?.nextResetAt
    ? formatResetCountdown(freeAiPool.nextResetAt, nowMs)
    : '24h 0m';
  const nextResetClock = freeAiPool?.nextResetAt
    ? new Date(freeAiPool.nextResetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '00:00';
  const activePoolModelLabel = freeAiPool?.activeModel?.label;

  const providerConfig = useMemo(() => {
    if (selectedProvider === 'free_auto') return null;
    return AI_MODEL_OPTIONS.find((opt) => opt.provider === selectedProvider) ?? AI_MODEL_OPTIONS[0];
  }, [selectedProvider]);

  const matchingCredentials = useMemo(() => {
    if (selectedProvider === 'free_auto') return [];
    const exact = credentials.filter(
      (c) => ((c.provider || '').toLowerCase() === selectedProvider || (selectedProvider==='gemini' && (c.provider||'').toLowerCase()==='google gemini') || (selectedProvider==='anthropic' && (c.provider||'').toLowerCase()==='anthropic claude') || (selectedProvider==='xai' && (c.provider||'').toLowerCase()==='xai grok') || (selectedProvider==='mistral' && (c.provider||'').toLowerCase()==='mistral ai') || (selectedProvider==='perplexity' && (c.provider||'').toLowerCase()==='perplexity sonar'))
    );
    return exact;
  }, [credentials, selectedProvider]);

  const activeCredential = useMemo(() => {
    if (!providerConfig || !providerConfig.requiresCredential) return undefined;
    if (selectedCredentialId) {
      return matchingCredentials.find((c) => c.id === selectedCredentialId);
    }
    const exact = credentials.find(
      (c) => ((c.provider || '').toLowerCase() === selectedProvider || (selectedProvider==='gemini' && (c.provider||'').toLowerCase()==='google gemini') || (selectedProvider==='anthropic' && (c.provider||'').toLowerCase()==='anthropic claude') || (selectedProvider==='xai' && (c.provider||'').toLowerCase()==='xai grok') || (selectedProvider==='mistral' && (c.provider||'').toLowerCase()==='mistral ai') || (selectedProvider==='perplexity' && (c.provider||'').toLowerCase()==='perplexity sonar'))
    );
    return exact;
  }, [providerConfig, selectedCredentialId, credentials, selectedProvider, matchingCredentials]);

  const selectablePlatforms = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return NODE_CATALOG.filter((n) => {
      if (n.type === 'payment_checkout' || checkoutNodeGateway(n.type) || n.type === 'sticky_note') {
        return false;
      }
      if (disabledSet.has(n.type)) return false;
      const isHighlightCategory =
        n.category === 'integration' ||
        n.category === 'ai' ||
        n.type === 'http_request' ||
        n.type === 'webhook' ||
        n.type === 'schedule' ||
        n.type === 'manual_trigger';
      if (!isHighlightCategory) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        n.subtitle.toLowerCase().includes(q) ||
        n.type.toLowerCase().includes(q)
      );
    });
  }, [disabledSet, platformSearch]);

  const handleSelectProvider = (provider: BuilderProviderSelection) => {
    setSelectedProvider(provider);
    setError('');
    if (provider === 'free_auto') {
      setSelectedModel('auto');
      setSelectedCredentialId('');
      return;
    }
    const nextCfg = AI_MODEL_OPTIONS.find((opt) => opt.provider === provider);
    if (nextCfg && nextCfg.models[0]) {
      setSelectedModel(nextCfg.models[0].id);
    }
    const exactCred = credentials.find((c) => (c.provider || '').toLowerCase() === provider);
    setSelectedCredentialId(exactCred?.id ?? '');
  };

  const togglePlatform = (type: NodeTypeId) => {
    setSelectedPlatforms((prev) =>
      prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type].slice(0, 12)
    );
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!builderEnabled) {
      setError('Create Workflow with AI is disabled by the Super Admin.');
      return;
    }
    if (!authToken) {
      setError('Sign in first to generate workflows with AI.');
      return;
    }
    const clean = prompt.trim();
    if (clean.length < 4) {
      setError('Describe your goal in at least a few words.');
      return;
    }
    if (providerConfig && providerConfig.requiresCredential && !(activeCredential?.hasValue || activeCredential?.value?.trim())) {
      setError(`Select or save a ${providerConfig.label} API credential under Credentials first.`);
      return;
    }

    setGenerating(true);
    setError('');
    try {
      const response = await fetch('/api/ai/generate-workflow', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          prompt: clean,
          flowTypeHint,
          provider: selectedProvider,
          model: selectedProvider === 'free_auto' ? 'auto' : selectedModel,
          credentialId: activeCredential?.id,
          selectedPlatforms,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as GenerateWorkflowResponse & {
        error?: string;
        allExhausted?: boolean;
        freeAiPool?: FreeAiPoolSnapshot;
      };

      if (payload.freeAiPool) {
        setFreeAiPool(payload.freeAiPool);
      }

      if (!response.ok) {
        if (response.status === 429 && payload.allExhausted) {
          setPoolExhaustedNotice(true);
          setError(payload.error || 'Your personal AI quota or route is unavailable.');
          return;
        }
        throw new Error(payload.error || 'Failed to generate workflow with AI.');
      }

      setPoolExhaustedNotice(false);
      setResult(payload);
    } catch (cause) {
      // Fallback check via fetchJsonSafe not needed since we handle JSON directly
      setError(cause instanceof Error ? cause.message : 'Failed to generate workflow with AI.');
    } finally {
      setGenerating(false);
      void loadFreePool();
    }
  };

  // Keep reference to fetchJsonSafe unused warning clean
  void fetchJsonSafe;

  if (!builderEnabled) {
    return (
      <div className="flex-1 overflow-y-auto p-6 md:p-8">
        <div className="max-w-3xl mx-auto rounded-2xl border border-amber-500/35 bg-amber-500/10 p-6 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
              AI Workflow Builder Disabled
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              The Create Workflow with AI module is currently turned off by the Super Admin under Core Runtime & Security Modules.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-7">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Workflow Architect</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Create Workflow with AI
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
              Uses your personal OpenRouter free models or your explicitly selected personal provider credential.
            </p>
          </div>

          <div className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] text-xs">
            <span className="text-slate-500 dark:text-slate-400">Workspace capacity · </span>
            <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {workflowsCount}
              {maxWorkflows > 0 ? ` / ${maxWorkflows}` : ' / Unlimited'}
            </span>
          </div>
        </div>

        {/* Multi-Model Free-Tier Pool Banner / Exhaustion Prompt */}
        {showExhaustedBanner ? (
          <div className="p-4 md:p-5 rounded-2xl border border-amber-500/45 bg-amber-500/10 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-300">
                <Clock className="w-4 h-4 shrink-0" />
                <span>
                  {personalStatus} · Local reset estimate{' '}
                  <span className="tabular-nums">{resetCountdown}</span> ({nextResetClock})
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                Check your personal connection, A2U AI quota or temporary provider cooldown. No shared or paid fallback is used.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenCredentials}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors cursor-pointer shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Configure API Credential
            </button>
          </div>
        ) : (
          isFreeAutoMode &&
          freeAiPool && (
            <div className="p-3.5 rounded-xl border border-violet-500/25 bg-violet-500/8 dark:bg-violet-950/20 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <Sparkles className="w-4 h-4 text-violet-500 shrink-0" />
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Personal OpenRouter route
                </span>
                <span className="text-slate-600 dark:text-slate-300">
                  Current model:{' '}
                  <strong>{activePoolModelLabel || 'Auto'}</strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                  · {freeAiPool.totalUsed} / {freeAiPool.totalLimit} today ·{' '}
                  {freeAiPool.availableCount} free models ready
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenCredentials}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                <KeyRound className="w-3 h-3" />
                Add own API Credential
              </button>
            </div>
          )
        )}

        {/* Limit Warning */}
        {atWorkflowLimit && (
          <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-amber-900 dark:text-amber-200">
              You have reached your plan limit ({workflowsCount}/{maxWorkflows} workflows). Upgrade your usage plan or delete an unused workflow before importing a new one.
            </p>
            <button
              type="button"
              onClick={onUpgradePlan}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] cursor-pointer"
            >
              View Plans
            </button>
          </div>
        )}

        {/* Composer Form */}
        <form
          onSubmit={handleGenerate}
          className="rounded-2xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] p-5 md:p-6 space-y-6 shadow-xs"
        >
          {/* Step 1: Select AI Provider & Model */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Bot className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                Select AI Provider & Model
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {isFreeAutoMode
                  ? 'Free-only routing using your own OpenRouter account'
                  : providerConfig?.requiresCredential
                  ? 'Uses your saved API key from Credentials'
                  : 'Uses free-tier pool or your saved API key'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  AI Provider
                </label>
                <select
                  value={selectedProvider}
                  onChange={(e) => handleSelectProvider(e.target.value as BuilderProviderSelection)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="free_auto">Personal OpenRouter (Free only)</option>
                  {AI_MODEL_OPTIONS.map((opt) => (
                    <option key={opt.provider} value={opt.provider}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Model
                </label>
                {isFreeAutoMode ? (
                  <div className="px-3 py-2 text-xs rounded-lg border border-violet-500/30 bg-violet-500/8 text-violet-800 dark:text-violet-300 truncate">
                    {activePoolModelLabel
                      ? `Auto · ${activePoolModelLabel}`
                      : 'Your OpenRouter account routes free models'}
                  </div>
                ) : (
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  >
                    {(providerConfig?.models ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  API Credential
                </label>
                {isFreeAutoMode ? (
                  <div
                    className={`px-3 py-2 text-xs rounded-lg border flex items-center justify-between gap-1.5 ${
                      showExhaustedBanner
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                        : 'border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      {showExhaustedBanner ? (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {personalStatus}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={onOpenCredentials}
                      className="text-[10px] font-semibold underline shrink-0 cursor-pointer"
                    >
                      Configure
                    </button>
                  </div>
                ) : !providerConfig?.requiresCredential ? (
                  <div className="px-3 py-2 text-xs rounded-lg border border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Personal OpenRouter Free only</span>
                  </div>
                ) : matchingCredentials.length === 0 ? (
                  <button
                    type="button"
                    onClick={onOpenCredentials}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 flex items-center gap-1.5 hover:border-[#2563EB] cursor-pointer"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Configure API Credential</span>
                  </button>
                ) : (
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      value={activeCredential?.id ?? ''}
                      onChange={(e) => setSelectedCredentialId(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                    >
                      {matchingCredentials.map((cred) => (
                        <option key={cred.id} value={cred.id}>
                          {cred.name} {cred.provider ? `(${cred.provider})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Step 2: Select Platforms / Connectors */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Layers className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                Select Platforms & Connectors ({selectedPlatforms.length} selected)
              </span>
              <div className="flex items-center gap-2">
                {selectedPlatforms.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPlatforms([])}
                    className="text-[11px] font-medium text-slate-500 hover:text-[#2563EB] dark:hover:text-[#60A5FA] cursor-pointer"
                  >
                    Clear selection
                  </button>
                )}
                <div className="relative">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={platformSearch}
                    onChange={(e) => setPlatformSearch(e.target.value)}
                    placeholder="Filter platforms..."
                    className="pl-7 pr-2.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
            </div>

            <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#0D1017] p-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {selectablePlatforms.map((item) => {
                  const selected = selectedPlatforms.includes(item.type);
                  const accent = getCategoryAccent(item.category);
                  return (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => togglePlatform(item.type)}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#2563EB] bg-[#2563EB]/10 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className={`w-6 h-6 rounded-md flex items-center justify-center border shrink-0 ${accent.bg} ${accent.text} ${accent.border}`}>
                        <NodeIcon type={item.type} className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-[11px] font-medium truncate flex-1">{item.name}</span>
                      {selected && <Check className="w-3 h-3 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Step 3: Prompt Description */}
          <div className="space-y-2">
            <label htmlFor="ai-wf-prompt" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
              Describe your workflow
            </label>
            <textarea
              id="ai-wf-prompt"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Example: Listen for incoming order webhooks, verify customer email, generate a QPay QR invoice, and send a confirmation message to Telegram and Slack."
              className="w-full rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] p-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] leading-relaxed"
            />
          </div>

          {/* Pipeline style preference */}
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              <GitBranch className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
              Preferred Pipeline Architecture
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <button
                type="button"
                onClick={() => setFlowTypeHint('auto')}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  flowTypeHint === 'auto'
                    ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                    : 'border-slate-200 dark:border-[#262D3D] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="text-xs font-semibold">Auto-Detect</div>
                <div className="text-[10px] opacity-75 mt-0.5">Match goal</div>
              </button>
              {FLOW_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFlowTypeHint(opt.id)}
                  className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                    flowTypeHint === opt.id
                      ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'border-slate-200 dark:border-[#262D3D] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="text-xs font-semibold truncate">{opt.label}</div>
                  <div className="text-[10px] opacity-75 mt-0.5 truncate">{opt.description}</div>
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Designing with{' '}
              <strong>
                {isFreeAutoMode ? 'Personal OpenRouter Free' : providerConfig?.label}
              </strong>{' '}
              ({isFreeAutoMode ? activePoolModelLabel || 'Auto' : selectedModel})
              {selectedPlatforms.length > 0 ? ` · ${selectedPlatforms.length} preferred connectors` : ''}
            </span>
            <button
              type="submit"
              disabled={generating || !prompt.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Designing Workflow...
                </>
              ) : (
                <>
                  <Wand2 className="w-4 h-4" />
                  Generate Workflow
                </>
              )}
            </button>
          </div>
        </form>

        {/* Quick-Start Examples */}
        <div className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quick Recipes
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item.title}
                type="button"
                onClick={() => {
                  setPrompt(item.prompt);
                  setFlowTypeHint(item.flowType);
                  setSelectedPlatforms(item.platforms.filter((p) => !disabledSet.has(p)));
                }}
                className="text-left p-4 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] hover:border-[#2563EB]/60 transition-colors space-y-1.5 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {item.title}
                  </span>
                  <span className="text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA]">Use prompt</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">
                  {item.prompt}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Generated Workflow Preview */}
        {result && (
          <div className="rounded-2xl border border-emerald-500/35 bg-white dark:bg-[#141821] p-5 md:p-6 space-y-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-[#242B3A] pb-4">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Workflow Ready · {result.workflow.nodes.length} nodes · {result.workflow.edges.length} links</span>
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {result.workflow.name}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {result.summary || result.workflow.description}
                </p>
                {result.switchedFrom && result.switchedFrom.length > 0 && (
                  <p className="text-[11px] text-violet-600 dark:text-violet-400">
                    Auto-switched to <strong>{result.modelLabel || result.model}</strong> after daily limit on: {result.switchedFrom.join(', ')}
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={atWorkflowLimit}
                onClick={() => onOpenGeneratedWorkflow(result.workflow)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
              >
                <Rocket className="w-4 h-4" />
                Open in Canvas Editor
              </button>
            </div>

            {/* Visual Flow Preview */}
            <div className="flex flex-wrap items-center gap-2.5">
              {result.workflow.nodes.map((node, index) => {
                const def = NODE_CATALOG_MAP[node.type];
                const accent = getCategoryAccent(def?.category || 'network');
                return (
                  <React.Fragment key={node.id}>
                    <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017]">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center border shrink-0 ${accent.bg} ${accent.text} ${accent.border}`}>
                        <NodeIcon type={node.type} className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[160px]">
                          {node.name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                          {def?.name || node.type}
                        </div>
                      </div>
                    </div>
                    {index < result.workflow.nodes.length - 1 && (
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {result.usage && (
              <div className="text-[11px] text-slate-400 font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-[#202736]">
                Generated in {result.durationMs ?? 0} ms · {result.usage.totalTokens} tokens · Provider: {result.provider || selectedProvider} ({result.modelLabel || result.model || selectedModel}) · Flow type: {FLOW_TYPE_OPTIONS.find((f) => f.id === result.workflow.flowType)?.label || result.workflow.flowType}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
