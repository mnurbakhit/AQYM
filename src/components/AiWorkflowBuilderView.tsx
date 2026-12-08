import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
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
}

interface GenerateWorkflowResponse {
  workflow: Workflow;
  summary: string;
  provider?: string;
  model?: string;
  usage?: { promptTokens: number; outputTokens: number; totalTokens: number };
  durationMs?: number;
}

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
}) => {
  const [prompt, setPrompt] = useState('');
  const [flowTypeHint, setFlowTypeHint] = useState<WorkflowFlowType | 'auto'>('auto');
  const [selectedProvider, setSelectedProvider] = useState<AiProviderId>('gemini');
  const [selectedModel, setSelectedModel] = useState<string>('gemini-4-hydrogen');
  const [selectedCredentialId, setSelectedCredentialId] = useState<string>('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<NodeTypeId[]>([]);
  const [platformSearch, setPlatformSearch] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GenerateWorkflowResponse | null>(null);

  const atWorkflowLimit = maxWorkflows > 0 && workflowsCount >= maxWorkflows;
  const disabledSet = useMemo(() => new Set(disabledConnectorTypes), [disabledConnectorTypes]);

  const providerConfig = useMemo(
    () => AI_MODEL_OPTIONS.find((opt) => opt.provider === selectedProvider) ?? AI_MODEL_OPTIONS[0],
    [selectedProvider]
  );

  const matchingCredentials = useMemo(() => {
    const exact = credentials.filter(
      (c) => (c.provider || '').toLowerCase() === selectedProvider
    );
    return exact.length > 0 ? exact : credentials;
  }, [credentials, selectedProvider]);

  const activeCredential = useMemo(() => {
    if (!providerConfig.requiresCredential) return undefined;
    if (selectedCredentialId) {
      return credentials.find((c) => c.id === selectedCredentialId);
    }
    const exact = credentials.find(
      (c) => (c.provider || '').toLowerCase() === selectedProvider
    );
    return exact ?? credentials[0];
  }, [providerConfig.requiresCredential, selectedCredentialId, credentials, selectedProvider]);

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

  const handleSelectProvider = (provider: AiProviderId) => {
    setSelectedProvider(provider);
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
    if (providerConfig.requiresCredential && !activeCredential?.value?.trim()) {
      setError(`Select or save a ${providerConfig.label} API credential under Credentials first.`);
      return;
    }

    setGenerating(true);
    setError('');
    try {
      const { data } = await fetchJsonSafe<GenerateWorkflowResponse>(
        '/api/ai/generate-workflow',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            prompt: clean,
            flowTypeHint,
            provider: selectedProvider,
            model: selectedModel,
            credentialId: activeCredential?.id,
            apiKey: activeCredential?.value,
            selectedPlatforms,
          }),
        },
        { retries: 0 }
      );
      setResult(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to generate workflow with AI.');
    } finally {
      setGenerating(false);
    }
  };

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
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#EA4B2B]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Workflow Architect</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Create Workflow with AI
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
              Choose your AI provider and target platforms, describe the automation, and generate a ready-to-run workflow graph.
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

        {/* Limit Warning */}
        {atWorkflowLimit && (
          <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-amber-900 dark:text-amber-200">
              You have reached your plan limit ({workflowsCount}/{maxWorkflows} workflows). Upgrade your usage plan or delete an unused workflow before importing a new one.
            </p>
            <button
              type="button"
              onClick={onUpgradePlan}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] cursor-pointer"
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
                <Bot className="w-3.5 h-3.5 text-[#EA4B2B]" />
                Select AI Provider & Model
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {providerConfig.requiresCredential
                  ? 'Uses your saved API key from Credentials'
                  : 'Built-in workspace Gemini'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  AI Provider
                </label>
                <select
                  value={selectedProvider}
                  onChange={(e) => handleSelectProvider(e.target.value as AiProviderId)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#EA4B2B]"
                >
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
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#EA4B2B]"
                >
                  {providerConfig.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  API Credential
                </label>
                {!providerConfig.requiresCredential ? (
                  <div className="px-3 py-2 text-xs rounded-lg border border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Shared Server Gemini Active</span>
                  </div>
                ) : matchingCredentials.length === 0 ? (
                  <div className="px-3 py-2 text-xs rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Add key in Credentials</span>
                  </div>
                ) : (
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      value={activeCredential?.id ?? ''}
                      onChange={(e) => setSelectedCredentialId(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#EA4B2B]"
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
                <Layers className="w-3.5 h-3.5 text-[#EA4B2B]" />
                Select Platforms & Connectors ({selectedPlatforms.length} selected)
              </span>
              <div className="flex items-center gap-2">
                {selectedPlatforms.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPlatforms([])}
                    className="text-[11px] font-medium text-slate-500 hover:text-[#EA4B2B] cursor-pointer"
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
                    className="pl-7 pr-2.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#EA4B2B]"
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
                          ? 'border-[#EA4B2B] bg-[#EA4B2B]/10 text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className={`w-6 h-6 rounded-md flex items-center justify-center border shrink-0 ${accent.bg} ${accent.text} ${accent.border}`}>
                        <NodeIcon type={item.type} className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-[11px] font-medium truncate flex-1">{item.name}</span>
                      {selected && <Check className="w-3 h-3 text-[#EA4B2B] shrink-0" />}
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
              className="w-full rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#0D1017] p-3.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#EA4B2B] leading-relaxed"
            />
          </div>

          {/* Pipeline style preference */}
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
              <GitBranch className="w-3.5 h-3.5 text-[#EA4B2B]" />
              Preferred Pipeline Architecture
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <button
                type="button"
                onClick={() => setFlowTypeHint('auto')}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  flowTypeHint === 'auto'
                    ? 'border-[#EA4B2B] bg-[#EA4B2B]/10 text-[#EA4B2B]'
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
                      ? 'border-[#EA4B2B] bg-[#EA4B2B]/10 text-[#EA4B2B]'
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
              Designing with <strong>{providerConfig.label}</strong> ({selectedModel})
              {selectedPlatforms.length > 0 ? ` · ${selectedPlatforms.length} preferred connectors` : ''}
            </span>
            <button
              type="submit"
              disabled={generating || !prompt.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-50 transition-colors cursor-pointer"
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
                className="text-left p-4 rounded-xl border border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] hover:border-[#EA4B2B]/60 transition-colors space-y-1.5 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {item.title}
                  </span>
                  <span className="text-[11px] font-medium text-[#EA4B2B]">Use prompt</span>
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
              </div>

              <button
                type="button"
                disabled={atWorkflowLimit}
                onClick={() => onOpenGeneratedWorkflow(result.workflow)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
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
                Generated in {result.durationMs ?? 0} ms · {result.usage.totalTokens} tokens · Provider: {result.provider || selectedProvider} ({result.model || selectedModel}) · Flow type: {FLOW_TYPE_OPTIONS.find((f) => f.id === result.workflow.flowType)?.label || result.workflow.flowType}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
