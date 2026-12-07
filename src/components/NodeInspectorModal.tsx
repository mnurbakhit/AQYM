import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { BILLING_PERIODS, BILLING_PERIOD_LABELS, checkoutNodeGateway, GATEWAYS, GATEWAY_CURRENCIES, GATEWAY_NAMES, paymentTriggerMode, standaloneNodeGateway } from '../data/billing';
import type { BillingOffers, Gateway } from '../data/billing';
import { AI_MODEL_OPTIONS, NODE_CATALOG_MAP } from '../data/nodeCatalog';
import {
  ConditionOperator,
  Credential,
  DataItem,
  KeyValuePair,
  NodeExecutionResult,
  SetFieldAssignment,
  Workflow,
  WorkflowNode,
} from '../types/workflow';
import { usePaymentConnections } from './PaymentConnections';
import { DataPaneViewer } from './DataPaneViewer';
import { getCategoryAccent, NodeIcon } from './NodeIcon';
import { fetchJsonSafe } from '../utils/apiClient';

interface NodeInspectorModalProps {
  node: WorkflowNode;
  workflow: Workflow;
  allWorkflows: Workflow[];
  credentials: Credential[];
  paymentConnectionToken: string | null;
  onOpenPaymentConnections: (gateway: Gateway) => void;
  nodeResults: Record<string, NodeExecutionResult>;
  isExecuting: boolean;
  onClose: () => void;
  onUpdateNode: (updated: WorkflowNode) => void;
  manualRunsEnabled?: boolean;
  onRunUpToNode: (nodeId: string, webhookOverride?: unknown) => Promise<void>;
  onFixWithAi?: (nodeId: string) => void;
}

const OPERATORS: { value: ConditionOperator; label: string }[] = [
  { value: 'equals', label: 'is equal to' },
  { value: 'not_equals', label: 'is not equal to' },
  { value: 'contains', label: 'contains' },
  { value: 'not_contains', label: 'does not contain' },
  { value: 'gt', label: 'is greater than' },
  { value: 'gte', label: 'is greater or equal' },
  { value: 'lt', label: 'is less than' },
  { value: 'lte', label: 'is less or equal' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'not_empty', label: 'is not empty' },
  { value: 'regex', label: 'matches regex' },
];

export const NodeInspectorModal: React.FC<NodeInspectorModalProps> = ({
  node,
  workflow,
  allWorkflows,
  credentials,
  paymentConnectionToken,
  onOpenPaymentConnections,
  nodeResults,
  isExecuting,
  onClose,
  onUpdateNode,
  manualRunsEnabled = true,
  onRunUpToNode,
  onFixWithAi,
}) => {
  const def = NODE_CATALOG_MAP[node.type];
  const accent = getCategoryAccent(def?.category || 'network');
  const result = nodeResults[node.id];

  const [selectedOutputHandle, setSelectedOutputHandle] = useState<string>(
    def?.outputs[0]?.id || 'main'
  );
  const [copiedHookUrl, setCopiedHookUrl] = useState(false);
  const [webhookEvents, setWebhookEvents] = useState<
    { id: string; method: string; receivedAt: string; body: unknown }[]
  >([]);
  const [sendingTestHook, setSendingTestHook] = useState(false);
  const [tgDetecting, setTgDetecting] = useState(false);
  const [tgBotInfo, setTgBotInfo] = useState<{
    username?: string;
    chats: { id: string; label: string; type: string }[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    setSelectedOutputHandle(def?.outputs[0]?.id || 'main');
  }, [node.id, def]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const hookId = String(node.parameters.hookId || 'order-events');
  const liveWebhookUrl = `${window.location.origin}/api/webhook/${encodeURIComponent(hookId)}`;

  const refreshWebhookEvents = async () => {
    try {
      const { data } = await fetchJsonSafe<{ events?: unknown[] }>(
        `/api/webhook/${encodeURIComponent(hookId)}/events`,
        {},
        { retries: 1 }
      );
      setWebhookEvents((data.events || []) as typeof webhookEvents);
    } catch {
      // Ignore transient poll failures
    }
  };

  useEffect(() => {
    if (node.type === 'webhook') {
      refreshWebhookEvents();
    }
  }, [node.type, hookId]);

  const handleSendTestWebhook = async () => {
    if (!manualRunsEnabled) return;
    setSendingTestHook(true);
    try {
      let bodyToSend: unknown = {};
      try {
        bodyToSend = JSON.parse(String(node.parameters.testBody || '{}'));
      } catch {
        bodyToSend = { raw: String(node.parameters.testBody || '') };
      }
      await fetch(`/api/webhook/${encodeURIComponent(hookId)}`, {
        method: String(node.parameters.method || 'POST'),
        headers: { 'Content-Type': 'application/json' },
        body:
          String(node.parameters.method || 'POST') === 'GET'
            ? undefined
            : JSON.stringify(bodyToSend),
      });
      await refreshWebhookEvents();
      await onRunUpToNode(node.id, bodyToSend);
    } finally {
      setSendingTestHook(false);
    }
  };

  const handleDetectTelegramBot = async () => {
    const credId = String(node.parameters?.credentialId || '');
    const cred = credentials.find((c) => c.id === credId);
    if (!cred?.value?.trim()) {
      setTgBotInfo({ chats: [], error: 'Select a Telegram Bot Token credential first.' });
      return;
    }
    setTgDetecting(true);
    setTgBotInfo(null);
    try {
      const token = cred.value.trim();
      const [{ data: meRes }, { data: updRes }] = await Promise.all([
        fetchJsonSafe<{ data?: { result?: { username?: string } } }>(
          '/api/http-proxy',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: `https://api.telegram.org/bot${token}/getMe`, method: 'GET' }),
          },
          { attachAuth: false }
        ),
        fetchJsonSafe<{ data?: { result?: Array<{
          message?: { chat?: { id?: number | string; type?: string; username?: string; first_name?: string; title?: string } };
          edited_message?: { chat?: { id?: number | string; type?: string; username?: string; first_name?: string; title?: string } };
        }> } }>(
          '/api/http-proxy',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: `https://api.telegram.org/bot${token}/getUpdates`, method: 'GET' }),
          },
          { attachAuth: false }
        ),
      ]);

      const username = meRes?.data?.result?.username;
      const updates = updRes?.data?.result || [];

      const seen = new Set<string>();
      const chats: { id: string; label: string; type: string }[] = [];
      for (let i = updates.length - 1; i >= 0; i--) {
        const chat = updates[i].message?.chat || updates[i].edited_message?.chat;
        if (chat?.id !== undefined) {
          const cid = String(chat.id);
          if (!seen.has(cid)) {
            seen.add(cid);
            const label =
              chat.username
                ? `@${chat.username}`
                : chat.first_name || chat.title || `Chat ${cid}`;
            chats.push({ id: cid, label, type: chat.type || 'private' });
          }
        }
      }
      setTgBotInfo({ username, chats });
    } catch (err) {
      setTgBotInfo({
        chats: [],
        error: err instanceof Error ? err.message : 'Failed to query Telegram Bot API.',
      });
    } finally {
      setTgDetecting(false);
    }
  };

  const inputItems: DataItem[] = useMemo(() => {
    if (result?.inputItems && result.inputItems.length > 0) {
      return result.inputItems;
    }
    const incoming = workflow.edges.filter((e) => e.target === node.id);
    const gathered: DataItem[] = [];
    for (const edge of incoming) {
      const up = nodeResults[edge.source];
      if (up && up.outputByHandle[edge.sourceHandle]) {
        gathered.push(...up.outputByHandle[edge.sourceHandle]);
      }
    }
    return gathered;
  }, [result, workflow.edges, node.id, nodeResults]);

  const outputItems: DataItem[] = useMemo(() => {
    if (!result) return [];
    return result.outputByHandle[selectedOutputHandle] ?? [];
  }, [result, selectedOutputHandle]);

  const setParam = (key: string, value: unknown) => {
    onUpdateNode({
      ...node,
      parameters: {
        ...node.parameters,
        [key]: value,
      },
    });
  };

  const setParamsBatch = (patch: Record<string, unknown>) => {
    onUpdateNode({
      ...node,
      parameters: {
        ...node.parameters,
        ...patch,
      },
    });
  };

  const params = node.parameters || {};
  const fixedCheckoutGateway = checkoutNodeGateway(node.type);
  const standaloneGateway = standaloneNodeGateway(node.type);
  const triggerMode = paymentTriggerMode(node.type);
  const isCheckoutNode = !!fixedCheckoutGateway || node.type === 'payment_checkout';
  const checkoutPlanList = useId();
  const [checkoutPlans, setCheckoutPlans] = useState<BillingOffers['plans']>([]);
  const selectedGateway = fixedCheckoutGateway ?? GATEWAYS.find((gateway) => gateway === params.gateway);
  const offeredPlans = checkoutPlans.filter((plan) => plan.monthlyPriceUsd > 0 &&
    (params.period !== 'yearly' || plan.yearlyEnabled !== false) &&
    (!selectedGateway || GATEWAY_CURRENCIES[selectedGateway] === 'USD' || (plan.priceMnt ?? 0) > 0));

  useEffect(() => {
    if (!isCheckoutNode) return;
    const controller = new AbortController();
    fetchJsonSafe<BillingOffers>('/api/billing/offers', { signal: controller.signal }, { retries: 0 })
      .then(({ data }) => { if (!controller.signal.aborted) setCheckoutPlans(data.plans); })
      .catch(() => { /* a plan ID or expression can also be entered directly */ });
    return () => controller.abort();
  }, [isCheckoutNode]);
  const isAiNode =
    node.type === 'ai_text' || node.type === 'ai_classifier' || node.type === 'ai_extractor';
  const currentAiProvider = String(params.provider || 'gemini');
  const activeAiProviderDef =
    AI_MODEL_OPTIONS.find((p) => p.provider === currentAiProvider) || AI_MODEL_OPTIONS[0];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 md:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1340px] h-[86vh] rounded-xl bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#283042] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between gap-4 bg-slate-50/70 dark:bg-[#11151E]">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${accent.bg} ${accent.text} ${accent.border}`}
            >
              <NodeIcon type={node.type} className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1 max-w-md">
              <input
                type="text"
                value={node.name}
                onChange={(e) => onUpdateNode({ ...node, name: e.target.value })}
                className="w-full bg-transparent text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none border-b border-transparent focus:border-[#EA4B2B] py-0.5"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {def?.name} · {def?.description}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => onRunUpToNode(node.id)}
              disabled={isExecuting}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isExecuting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Test step
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 3-Pane Body */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-[#262D3D]">
          {/* LEFT PANE: INPUT */}
          <div className="lg:col-span-4 flex flex-col min-h-0 bg-white dark:bg-[#141821]">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Input
              </span>
              <span className="text-[11px] text-slate-400">Upstream data</span>
            </div>
            <DataPaneViewer
              items={inputItems}
              enableExpressionCopy={true}
              emptyMessage={
                def?.isTrigger
                  ? 'Trigger nodes originate data and do not take upstream inputs.'
                  : 'No upstream data yet. Click "Test step" to run upstream nodes and inspect fields.'
              }
            />
          </div>

          {/* CENTER PANE: PARAMETERS */}
          <div className="lg:col-span-4 flex flex-col min-h-0 bg-slate-50/40 dark:bg-[#11151E]">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Parameters
              </span>
              <span className="text-[11px] text-slate-400">{def?.name}</span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* AI MODEL PROVIDER SELECTOR (Shared across ai_text, ai_classifier, ai_extractor) */}
              {isAiNode && (
                <div className="space-y-3 pb-3 border-b border-slate-200 dark:border-[#262D3D]">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        AI Provider
                      </label>
                      <select
                        value={currentAiProvider}
                        onChange={(e) => {
                          const nextProv = e.target.value;
                          const provObj =
                            AI_MODEL_OPTIONS.find((p) => p.provider === nextProv) ||
                            AI_MODEL_OPTIONS[0];
                          setParamsBatch({
                            provider: nextProv,
                            model: provObj.models[0].id,
                          });
                        }}
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      >
                        {AI_MODEL_OPTIONS.map((p) => (
                          <option key={p.provider} value={p.provider}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Model
                      </label>
                      <select
                        value={String(params.model || activeAiProviderDef.models[0].id)}
                        onChange={(e) => setParam('model', e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      >
                        {activeAiProviderDef.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {activeAiProviderDef.requiresCredential ? (
                    <CredentialPicker
                      credentials={credentials}
                      value={String(params.credentialId || '')}
                      onChange={(val) => setParam('credentialId', val)}
                      label={`${activeAiProviderDef.label} Credential`}
                    />
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Connected automatically using your workspace Gemini configuration.
                    </p>
                  )}
                </div>
              )}

              {node.type === 'ai_text' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      System Instruction
                    </label>
                    <textarea
                      rows={2}
                      value={String(params.systemPrompt || '')}
                      onChange={(e) => setParam('systemPrompt', e.target.value)}
                      className="w-full p-2.5 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Prompt (Supports {'{{ $json.* }}'} expressions)
                    </label>
                    <textarea
                      rows={5}
                      value={String(params.prompt || '')}
                      onChange={(e) => setParam('prompt', e.target.value)}
                      className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Output Format
                      </label>
                      <select
                        value={String(params.outputFormat || 'text')}
                        onChange={(e) => setParam('outputFormat', e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      >
                        <option value="text">Text</option>
                        <option value="json">Structured JSON</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Output Field Name
                      </label>
                      <input
                        type="text"
                        value={String(params.outputField || 'aiResponse')}
                        onChange={(e) => setParam('outputField', e.target.value)}
                        className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      />
                    </div>
                  </div>
                </div>
              )}

              {node.type === 'ai_classifier' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Input Text to Classify
                    </label>
                    <input
                      type="text"
                      value={String(params.inputText || '')}
                      onChange={(e) => setParam('inputText', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017] space-y-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Category 1 Label & Criteria (Port: Cat 1)
                    </label>
                    <input
                      type="text"
                      value={String(params.category0 || '')}
                      onChange={(e) => setParam('category0', e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded"
                    />
                    <input
                      type="text"
                      value={String(params.category0Desc || '')}
                      onChange={(e) => setParam('category0Desc', e.target.value)}
                      placeholder="Description of Category 1..."
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded"
                    />
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017] space-y-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Category 2 Label & Criteria (Port: Cat 2)
                    </label>
                    <input
                      type="text"
                      value={String(params.category1 || '')}
                      onChange={(e) => setParam('category1', e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded"
                    />
                    <input
                      type="text"
                      value={String(params.category1Desc || '')}
                      onChange={(e) => setParam('category1Desc', e.target.value)}
                      placeholder="Description of Category 2..."
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded"
                    />
                  </div>
                </div>
              )}

              {node.type === 'ai_extractor' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Source Text Expression
                    </label>
                    <input
                      type="text"
                      value={String(params.inputText || '')}
                      onChange={(e) => setParam('inputText', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Fields & Types to Extract
                    </label>
                    <textarea
                      rows={5}
                      value={String(params.schemaDescription || '')}
                      onChange={(e) => setParam('schemaDescription', e.target.value)}
                      className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                </div>
              )}

              {/* THIRD-PARTY PLATFORM INSPECTORS */}
              {node.type === 'github' && (
                <div className="space-y-3">
                  <CredentialPicker
                    credentials={credentials}
                    value={String(params.credentialId || '')}
                    onChange={(val) => setParam('credentialId', val)}
                    label="GitHub Credential (Optional for public repos)"
                  />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Action
                    </label>
                    <select
                      value={String(params.action || 'get_repo')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="get_repo">Get Repository Info</option>
                      <option value="list_issues">List Repository Issues</option>
                      <option value="list_prs">List Pull Requests</option>
                      <option value="create_issue">Create Issue</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <FieldInput label="Owner" value={String(params.owner || '')} onChange={(v) => setParam('owner', v)} mono />
                    <FieldInput label="Repository" value={String(params.repo || '')} onChange={(v) => setParam('repo', v)} mono />
                  </div>
                  {params.action === 'create_issue' && (
                    <>
                      <FieldInput label="Issue Title" value={String(params.title || '')} onChange={(v) => setParam('title', v)} mono />
                      <FieldTextarea label="Issue Body" value={String(params.body || '')} onChange={(v) => setParam('body', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'slack' && (
                <div className="space-y-3">
                  <CredentialPicker
                    credentials={credentials}
                    value={String(params.credentialId || '')}
                    onChange={(val) => setParam('credentialId', val)}
                    label="Slack Bot Token (Or use Webhook URL below)"
                  />
                  <FieldInput label="Channel" value={String(params.channel || '#ops-alerts')} onChange={(v) => setParam('channel', v)} mono />
                  <FieldInput label="Incoming Webhook URL (Optional)" value={String(params.webhookUrl || '')} onChange={(v) => setParam('webhookUrl', v)} mono placeholder="https://hooks.slack.com/services/..." />
                  <FieldTextarea label="Message" value={String(params.message || '')} onChange={(v) => setParam('message', v)} />
                </div>
              )}

              {node.type === 'discord' && (
                <div className="space-y-3">
                  <FieldInput label="Discord Webhook URL" value={String(params.webhookUrl || '')} onChange={(v) => setParam('webhookUrl', v)} mono placeholder="https://discord.com/api/webhooks/..." />
                  <FieldInput label="Bot Username" value={String(params.username || 'AQYM Bot')} onChange={(v) => setParam('username', v)} />
                  <FieldTextarea label="Message Content" value={String(params.content || '')} onChange={(v) => setParam('content', v)} />
                </div>
              )}

              {node.type === 'notion' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Notion Integration Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'search')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="search">Search Workspace</option>
                      <option value="query_database">Query Database</option>
                      <option value="create_page">Create Database Page</option>
                    </select>
                  </div>
                  {params.action === 'search' ? (
                    <FieldInput label="Search Query" value={String(params.query || '')} onChange={(v) => setParam('query', v)} />
                  ) : (
                    <>
                      <FieldInput label="Database ID" value={String(params.databaseId || '')} onChange={(v) => setParam('databaseId', v)} mono />
                      {params.action === 'create_page' && (
                        <FieldInput label="Page Title" value={String(params.title || '')} onChange={(v) => setParam('title', v)} mono />
                      )}
                    </>
                  )}
                </div>
              )}

              {node.type === 'airtable' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Airtable PAT Credential" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_records')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_records">List Records</option>
                      <option value="create_record">Create Record</option>
                    </select>
                  </div>
                  <FieldInput label="Base ID" value={String(params.baseId || '')} onChange={(v) => setParam('baseId', v)} mono placeholder="appXXXXXXXXXXXXXX" />
                  <FieldInput label="Table Name" value={String(params.tableName || '')} onChange={(v) => setParam('tableName', v)} />
                  {params.action === 'create_record' && (
                    <FieldTextarea label="Fields JSON" value={String(params.fieldsJson || '{}')} onChange={(v) => setParam('fieldsJson', v)} />
                  )}
                </div>
              )}

              {standaloneGateway && (
                <div className="space-y-3">
                  <PaymentConnectionField token={paymentConnectionToken} gateway={standaloneGateway} standalone onOpen={onOpenPaymentConnections} />
                  <FieldInput label={`Amount (${GATEWAY_CURRENCIES[standaloneGateway]})`} value={String(params.amount ?? '')}
                    onChange={(value) => setParam('amount', value)} mono placeholder="{{ $json.amount }}" />
                  <FieldInput label="Payment description" value={String(params.description ?? '')}
                    onChange={(value) => setParam('description', value)} placeholder="Invoice description or expression" />
                  <FieldInput label="Unique payment reference" value={String(params.reference ?? '')}
                    onChange={(value) => setParam('reference', value)} mono placeholder="{{ $json.reference }}" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">Run manually as Super Admin. A matching reference reuses the same checkout for this gateway and mode. The provider link or QR invoice is returned in <code>checkout</code>.</p>
                </div>
              )}

              {triggerMode && (
                <div className="space-y-3">
                  <label className="block space-y-1 text-xs font-medium">
                    <span>Payment gateway filter</span>
                    <select value={String(params.gateway ?? '')} onChange={(event) => setParam('gateway', event.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]">
                      <option value="">All gateways</option>
                      {GATEWAYS.map((gateway) => <option key={gateway} value={gateway}>{GATEWAY_NAMES[gateway]}</option>)}
                    </select>
                  </label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Publish this workflow as Super Admin to receive verified {triggerMode === 'test' ? 'sandbox' : 'live'} payments. The receipt is returned in <code>payment</code>.</p>
                </div>
              )}

              {isCheckoutNode && (
                <div className="space-y-3">
                  {!fixedCheckoutGateway && (
                    <label className="block space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <span>Payment gateway</span>
                      <select
                        value={String(params.gateway || '')}
                        onChange={(e) => setParam('gateway', e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                      >
                        <option value="">Choose a gateway</option>
                        {GATEWAYS.map((gateway) => <option key={gateway} value={gateway}>{GATEWAY_NAMES[gateway]}</option>)}
                      </select>
                    </label>
                  )}
                  {selectedGateway && <PaymentConnectionField token={paymentConnectionToken} gateway={selectedGateway} onOpen={onOpenPaymentConnections} />}
                  <FieldInput label="Plan ID" value={String(params.planId || '')} onChange={(v) => setParam('planId', v)}
                    list={checkoutPlanList} mono placeholder="Select a paid plan or enter an expression" />
                  <label className="block space-y-1 text-xs font-medium">
                    <span>Billing period</span>
                    <select value={String(params.period ?? 'monthly')} onChange={(event) => setParam('period', event.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]">
                      {BILLING_PERIODS.map((period) => <option key={period} value={period}>{BILLING_PERIOD_LABELS[period]}</option>)}
                    </select>
                  </label>
                  <datalist id={checkoutPlanList}>
                    {offeredPlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
                  </datalist>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Run manually from the editor to get an order ID and hosted link or QR code in <code>checkout</code>. The customer completes payment with the provider.</p>
                </div>
              )}

              {(node.type === 'payment_status' || node.type === 'verify_payment') && (
                <div className="space-y-3">
                  <FieldInput label="Checkout order ID" value={String(params.orderId || '')} onChange={(v) => setParam('orderId', v)} mono placeholder="{{ $json.checkout.id }}" />
                  {node.type === 'verify_payment' && <p className="text-xs text-slate-500 dark:text-slate-400">Run manually to ask the provider for confirmation. PayPal captures approved orders during verification.</p>}
                  <p className="text-xs text-slate-500 dark:text-slate-400">Returns the signed-in account’s saved receipt in <code>payment</code>, with status <code>pending</code> or <code>paid</code> and mode <code>test</code> or <code>live</code>.</p>
                </div>
              )}

              {node.type === 'stripe' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Stripe Secret Key Credential" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_customers')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_customers">List Customers</option>
                      <option value="list_payment_intents">List Payment Intents</option>
                      <option value="list_invoices">List Invoices</option>
                    </select>
                  </div>
                  <FieldInput label="Limit" value={String(params.limit || 10)} onChange={(v) => setParam('limit', Number(v))} mono />
                </div>
              )}

              {node.type === 'hubspot' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="HubSpot Private App Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_contacts')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_contacts">List Contacts</option>
                      <option value="create_contact">Create Contact</option>
                      <option value="list_deals">List Deals</option>
                    </select>
                  </div>
                  {params.action === 'create_contact' && (
                    <>
                      <FieldInput label="Email" value={String(params.email || '')} onChange={(v) => setParam('email', v)} mono />
                      <FieldInput label="First Name" value={String(params.firstName || '')} onChange={(v) => setParam('firstName', v)} mono />
                    </>
                  )}
                </div>
              )}

              {node.type === 'linear' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Linear API Key Credential" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_issues')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_issues">List Issues</option>
                      <option value="create_issue">Create Issue</option>
                    </select>
                  </div>
                  {params.action === 'create_issue' && (
                    <>
                      <FieldInput label="Team ID" value={String(params.teamId || '')} onChange={(v) => setParam('teamId', v)} mono />
                      <FieldInput label="Title" value={String(params.title || '')} onChange={(v) => setParam('title', v)} mono />
                      <FieldTextarea label="Description" value={String(params.description || '')} onChange={(v) => setParam('description', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'telegram' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Telegram Bot Token Credential" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'send_message')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="send_message">Send Notification / Message</option>
                      <option value="get_updates">Get Recent Updates</option>
                    </select>
                  </div>
                  {params.action !== 'get_updates' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Delivery Target
                        </label>
                        <select
                          value={String(
                            params.targetMode ||
                              (String(params.chatId || '').trim() ? 'specific_chat' : 'bot_dm_latest')
                          )}
                          onChange={(e) => setParam('targetMode', e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                        >
                          <option value="bot_dm_latest">
                            Bot DM (Auto-detect latest user — no group/channel)
                          </option>
                          <option value="bot_dm_all">
                            All Bot DM Users (Broadcast to bot subscribers)
                          </option>
                          <option value="specific_chat">
                            Specific Chat / Group / Channel ID
                          </option>
                        </select>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          Notifies users directly via your Telegram Bot without requiring a group or channel.
                        </p>
                      </div>

                      <div className="p-3 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#0D1017] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                            Bot DM Discovery
                          </span>
                          <button
                            type="button"
                            onClick={handleDetectTelegramBot}
                            disabled={tgDetecting}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-[#283042] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#EA4B2B] hover:text-[#EA4B2B] disabled:opacity-60 cursor-pointer"
                          >
                            <RefreshCw className={`w-3 h-3 ${tgDetecting ? 'animate-spin' : ''}`} />
                            {tgDetecting ? 'Checking...' : 'Detect Bot Chats'}
                          </button>
                        </div>

                        {tgBotInfo?.error && (
                          <p className="text-[11px] text-red-500">{tgBotInfo.error}</p>
                        )}

                        {tgBotInfo && !tgBotInfo.error && (
                          <div className="space-y-1.5 text-[11px]">
                            {tgBotInfo.username && (
                              <div className="text-slate-600 dark:text-slate-300">
                                Bot: <span className="font-mono font-medium">@{tgBotInfo.username}</span>
                              </div>
                            )}
                            {tgBotInfo.chats.length === 0 ? (
                              <p className="text-slate-500 dark:text-slate-400">
                                No private DM chats yet. Open @{tgBotInfo.username || 'your_bot'} in Telegram and send /start.
                              </p>
                            ) : (
                              <div className="space-y-1">
                                <div className="text-slate-500 dark:text-slate-400">
                                  Detected chats (click to target ID):
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {tgBotInfo.chats.map((c) => (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() =>
                                        setParamsBatch({
                                          targetMode: 'specific_chat',
                                          chatId: c.id,
                                        })
                                      }
                                      className="px-2 py-1 rounded-md text-[11px] font-mono border border-slate-200 dark:border-[#283042] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#EA4B2B] cursor-pointer"
                                    >
                                      {c.label} ({c.type}: {c.id})
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {String(
                        params.targetMode ||
                          (String(params.chatId || '').trim() ? 'specific_chat' : 'bot_dm_latest')
                      ) === 'specific_chat' && (
                        <FieldInput
                          label="Chat / User / Channel ID"
                          value={String(params.chatId || '')}
                          onChange={(v) => setParam('chatId', v)}
                          placeholder="e.g. 123456789 or @channel"
                          mono
                        />
                      )}

                      <FieldTextarea label="Message Text" value={String(params.text || '')} onChange={(v) => setParam('text', v)} />

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Formatting
                          </label>
                          <select
                            value={String(params.parseMode || 'plain')}
                            onChange={(e) => setParam('parseMode', e.target.value)}
                            className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                          >
                            <option value="plain">Plain Text</option>
                            <option value="Markdown">Markdown</option>
                            <option value="HTML">HTML</option>
                          </select>
                        </div>
                        <label className="flex items-center gap-2 pt-5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(params.silent)}
                            onChange={(e) => setParam('silent', e.target.checked)}
                          />
                          Silent notification
                        </label>
                      </div>
                    </>
                  )}
                </div>
              )}

              {node.type === 'sendgrid' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="SendGrid API Key Credential" />
                  <FieldInput label="From Email" value={String(params.fromEmail || '')} onChange={(v) => setParam('fromEmail', v)} mono />
                  <FieldInput label="To Email" value={String(params.toEmail || '')} onChange={(v) => setParam('toEmail', v)} mono />
                  <FieldInput label="Subject" value={String(params.subject || '')} onChange={(v) => setParam('subject', v)} mono />
                  <FieldTextarea label="Email Body" value={String(params.bodyText || '')} onChange={(v) => setParam('bodyText', v)} />
                </div>
              )}

              {node.type === 'google_sheets' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Google OAuth Bearer Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'read_range')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="read_range">Read Range</option>
                      <option value="append_rows">Append Rows</option>
                    </select>
                  </div>
                  <FieldInput label="Spreadsheet ID" value={String(params.spreadsheetId || '')} onChange={(v) => setParam('spreadsheetId', v)} mono />
                  <FieldInput label="Range (A1 notation)" value={String(params.range || 'Sheet1!A1:E20')} onChange={(v) => setParam('range', v)} mono />
                  {params.action === 'append_rows' && (
                    <FieldTextarea label="Values 2D Array JSON" value={String(params.valuesJson || '[[]]')} onChange={(v) => setParam('valuesJson', v)} />
                  )}
                </div>
              )}

              {node.type === 'shopify' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Shopify Admin Access Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Resource</label>
                    <select
                      value={String(params.action || 'list_orders')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_orders">List Orders</option>
                      <option value="list_products">List Products</option>
                    </select>
                  </div>
                  <FieldInput label="Store Domain" value={String(params.storeDomain || '')} onChange={(v) => setParam('storeDomain', v)} mono placeholder="store.myshopify.com" />
                  <FieldInput label="Limit" value={String(params.limit || 10)} onChange={(v) => setParam('limit', Number(v))} mono />
                </div>
              )}

              {/* CORE & TRIGGER NODES */}
              {node.type === 'manual_trigger' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Initial JSON Payload (Array or Object)
                  </label>
                  <textarea
                    rows={8}
                    value={String(params.samplePayload || '')}
                    onChange={(e) => setParam('samplePayload', e.target.value)}
                    className="w-full p-3 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
                  />
                </div>
              )}

              {node.type === 'webhook' && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Webhook Path ID
                    </label>
                    <input
                      type="text"
                      value={hookId}
                      onChange={(e) => setParam('hookId', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Live Endpoint URL
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        readOnly
                        value={liveWebhookUrl}
                        className="flex-1 px-2.5 py-2 text-[11px] font-mono bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-600 dark:text-slate-300"
                      />
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(liveWebhookUrl);
                          setCopiedHookUrl(true);
                          setTimeout(() => setCopiedHookUrl(false), 1400);
                        }}
                        className="p-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#171C27] text-slate-600 dark:text-slate-300 hover:border-[#EA4B2B] cursor-pointer"
                        title="Copy Webhook URL"
                      >
                        {copiedHookUrl ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      HTTP Method
                    </label>
                    <select
                      value={String(params.method || 'POST')}
                      onChange={(e) => setParam('method', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
                    >
                      <option value="POST">POST</option>
                      <option value="GET">GET</option>
                      <option value="PUT">PUT</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Test Payload Body (JSON)
                      </label>
                      <button
                        onClick={handleSendTestWebhook}
                        disabled={sendingTestHook || !manualRunsEnabled}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#EA4B2B] hover:bg-[#EA4B2B]/10 rounded cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        {sendingTestHook ? 'Sending...' : 'Send & Run'}
                      </button>
                    </div>
                    <textarea
                      rows={6}
                      value={String(params.testBody || '')}
                      onChange={(e) => setParam('testBody', e.target.value)}
                      className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
                    />
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-[#262D3D] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Recent Captured Requests ({webhookEvents.length})
                      </span>
                      <button
                        onClick={refreshWebhookEvents}
                        className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                        title="Refresh captured events"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {webhookEvents.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        No requests received yet. Send a POST request to the URL above or click "Send & Run".
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto">
                        {webhookEvents.map((ev) => (
                          <button
                            key={ev.id}
                            onClick={() => onRunUpToNode(node.id, ev.body)}
                            className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017] hover:border-[#EA4B2B] text-[11px] flex items-center justify-between cursor-pointer"
                          >
                            <span className="font-mono text-slate-700 dark:text-slate-200">
                              {ev.method} · {new Date(ev.receivedAt).toLocaleTimeString()}
                            </span>
                            <span className="text-[#EA4B2B] font-medium">Replay</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {node.type === 'schedule' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Every
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={Number(params.intervalValue || 15)}
                        onChange={(e) => setParam('intervalValue', Number(e.target.value))}
                        className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Unit
                      </label>
                      <select
                        value={String(params.intervalUnit || 'minutes')}
                        onChange={(e) => setParam('intervalUnit', e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      >
                        <option value="seconds">Seconds</option>
                        <option value="minutes">Minutes</option>
                        <option value="hours">Hours</option>
                        <option value="days">Days</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Cron Expression
                    </label>
                    <input
                      type="text"
                      value={String(params.cronExpression || '*/15 * * * *')}
                      onChange={(e) => setParam('cronExpression', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    />
                  </div>
                </div>
              )}

              {node.type === 'http_request' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Method
                      </label>
                      <select
                        value={String(params.method || 'GET')}
                        onChange={(e) => setParam('method', e.target.value)}
                        className="w-full px-2.5 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                        <option value="DELETE">DELETE</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <CredentialPicker
                        credentials={credentials}
                        value={String(params.credentialId || '')}
                        onChange={(val) => setParam('credentialId', val)}
                        label="Authentication Credential"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      URL
                    </label>
                    <input
                      type="text"
                      value={String(params.url || '')}
                      onChange={(e) => setParam('url', e.target.value)}
                      placeholder="https://api.example.com/v1/items"
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
                    />
                  </div>

                  <KeyValueListEditor
                    label="Query Parameters"
                    pairs={Array.isArray(params.queryParams) ? (params.queryParams as KeyValuePair[]) : []}
                    onChange={(next) => setParam('queryParams', next)}
                  />

                  <KeyValueListEditor
                    label="Headers"
                    pairs={Array.isArray(params.headers) ? (params.headers as KeyValuePair[]) : []}
                    onChange={(next) => setParam('headers', next)}
                  />

                  {String(params.method || 'GET') !== 'GET' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        JSON Body
                      </label>
                      <textarea
                        rows={5}
                        value={String(params.body || '')}
                        onChange={(e) => setParam('body', e.target.value)}
                        placeholder='{ "name": "{{ $json.name }}" }'
                        className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
                      />
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.wrapArrayAsItems !== false}
                      onChange={(e) => setParam('wrapArrayAsItems', e.target.checked)}
                      className="accent-[#EA4B2B]"
                    />
                    Expand JSON array response into individual items
                  </label>
                </div>
              )}

              {node.type === 'slack_webhook' && (
                <div className="space-y-4">
                  <FieldInput label="Channel" value={String(params.channel || '#ops-alerts')} onChange={(v) => setParam('channel', v)} mono />
                  <FieldInput label="Incoming Webhook URL (Optional)" value={String(params.webhookUrl || '')} onChange={(v) => setParam('webhookUrl', v)} mono />
                  <FieldTextarea label="Message Template" value={String(params.message || '')} onChange={(v) => setParam('message', v)} />
                </div>
              )}

              {node.type === 'set_fields' && (
                <div className="space-y-4">
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(params.keepOnlySet)}
                      onChange={(e) => setParam('keepOnlySet', e.target.checked)}
                      className="accent-[#EA4B2B]"
                    />
                    Keep only the fields defined below
                  </label>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Fields to Set
                      </span>
                      <button
                        onClick={() => {
                          const existing = Array.isArray(params.assignments)
                            ? (params.assignments as SetFieldAssignment[])
                            : [];
                          setParam('assignments', [
                            ...existing,
                            {
                              id: `f_${Date.now()}`,
                              name: 'newField',
                              type: 'string',
                              value: '',
                            },
                          ]);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#EA4B2B] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Field
                      </button>
                    </div>

                    {(Array.isArray(params.assignments)
                      ? (params.assignments as SetFieldAssignment[])
                      : []
                    ).map((field) => (
                      <div
                        key={field.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017] space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={field.name}
                            placeholder="Field name"
                            onChange={(e) => {
                              const next = (params.assignments as SetFieldAssignment[]).map((f) =>
                                f.id === field.id ? { ...f, name: e.target.value } : f
                              );
                              setParam('assignments', next);
                            }}
                            className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded text-slate-800 dark:text-slate-200"
                          />
                          <select
                            value={field.type}
                            onChange={(e) => {
                              const next = (params.assignments as SetFieldAssignment[]).map((f) =>
                                f.id === field.id
                                  ? { ...f, type: e.target.value as SetFieldAssignment['type'] }
                                  : f
                              );
                              setParam('assignments', next);
                            }}
                            className="px-2 py-1.5 text-xs bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded text-slate-800 dark:text-slate-200"
                          >
                            <option value="string">String</option>
                            <option value="number">Number</option>
                            <option value="boolean">Boolean</option>
                            <option value="json">JSON</option>
                          </select>
                          <button
                            onClick={() => {
                              const next = (params.assignments as SetFieldAssignment[]).filter(
                                (f) => f.id !== field.id
                              );
                              setParam('assignments', next);
                            }}
                            className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={field.value}
                          placeholder="Value or {{ $json.field }}"
                          onChange={(e) => {
                            const next = (params.assignments as SetFieldAssignment[]).map((f) =>
                              f.id === field.id ? { ...f, value: e.target.value } : f
                            );
                            setParam('assignments', next);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded text-slate-800 dark:text-slate-200"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {node.type === 'code' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      JavaScript (Run Once for All Items)
                    </label>
                    <span className="text-[11px] font-mono text-slate-400">
                      items · $input · $now
                    </span>
                  </div>
                  <textarea
                    rows={14}
                    spellCheck={false}
                    value={String(params.jsCode || '')}
                    onChange={(e) => setParam('jsCode', e.target.value)}
                    className="w-full p-3 text-xs font-mono leading-relaxed bg-[#0D1017] text-slate-100 border border-slate-200 dark:border-[#262D3D] rounded-lg focus:outline-none focus:border-[#EA4B2B]"
                  />
                </div>
              )}

              {(node.type === 'if' || node.type === 'filter') && (
                <div className="space-y-3">
                  <FieldInput label="Value 1 (Expression)" value={String(params.leftValue || '')} onChange={(v) => setParam('leftValue', v)} mono placeholder="{{ $json.status }}" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Condition
                    </label>
                    <select
                      value={String(params.operator || 'equals')}
                      onChange={(e) => setParam('operator', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    >
                      {OPERATORS.map((op) => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {params.operator !== 'is_empty' && params.operator !== 'not_empty' && (
                    <FieldInput label="Value 2" value={String(params.rightValue || '')} onChange={(v) => setParam('rightValue', v)} mono />
                  )}
                </div>
              )}

              {node.type === 'switch' && (
                <div className="space-y-3">
                  <FieldInput label="Expression to Match" value={String(params.expression || '')} onChange={(v) => setParam('expression', v)} mono />
                  <FieldInput label="Case 1 Value" value={String(params.case0Value || '')} onChange={(v) => setParam('case0Value', v)} mono />
                  <FieldInput label="Case 2 Value" value={String(params.case1Value || '')} onChange={(v) => setParam('case1Value', v)} mono />
                </div>
              )}

              {node.type === 'split_out' && (
                <FieldInput label="Array Field Path" value={String(params.fieldToSplitOut || 'data')} onChange={(v) => setParam('fieldToSplitOut', v)} mono />
              )}

              {node.type === 'aggregate' && (
                <FieldInput label="Destination Array Field Name" value={String(params.destinationField || 'records')} onChange={(v) => setParam('destinationField', v)} mono />
              )}

              {node.type === 'merge' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Merge Mode
                  </label>
                  <select
                    value={String(params.mode || 'append')}
                    onChange={(e) => setParam('mode', e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                  >
                    <option value="append">Append (All items from Input 1 then Input 2)</option>
                    <option value="combine">Combine by Position (Merge JSON keys)</option>
                  </select>
                </div>
              )}

              {node.type === 'wait' && (
                <FieldInput
                  label="Delay Duration (milliseconds)"
                  value={String(params.durationMs || 600)}
                  onChange={(v) => setParam('durationMs', Number(v))}
                  mono
                />
              )}

              {node.type === 'loop_batches' && (
                <div className="space-y-3">
                  <FieldInput
                    label="Batch Size"
                    value={String(params.batchSize || 5)}
                    onChange={(v) => setParam('batchSize', Math.max(1, Number(v) || 1))}
                    mono
                  />
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.includeBatchMeta !== false}
                      onChange={(e) => setParam('includeBatchMeta', e.target.checked)}
                      className="accent-[#EA4B2B]"
                    />
                    Attach _batch metadata (batchIndex, totalBatches)
                  </label>
                </div>
              )}

              {node.type === 'parallel_fork' && (
                <div className="space-y-3">
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.tagBranchName !== false}
                      onChange={(e) => setParam('tagBranchName', e.target.checked)}
                      className="accent-[#EA4B2B]"
                    />
                    Tag output items with _branch identifier
                  </label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Duplicates incoming items simultaneously to Branch A and Branch B output ports.
                  </p>
                </div>
              )}

              {node.type === 'error_branch' && (
                <div className="space-y-3">
                  <FieldInput
                    label="Required Fields (comma-separated)"
                    value={String(params.requiredFields || 'id, email')}
                    onChange={(v) => setParam('requiredFields', v)}
                    mono
                  />
                  <FieldInput
                    label="Fallback Error Message"
                    value={String(params.fallbackMessage || 'Missing required fields')}
                    onChange={(v) => setParam('fallbackMessage', v)}
                  />
                </div>
              )}

              {node.type === 'sub_workflow' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Target Workflow to Execute
                    </label>
                    <select
                      value={String(params.targetWorkflowId || '')}
                      onChange={(e) => setParam('targetWorkflowId', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
                    >
                      <option value="">Select a workflow...</option>
                      {allWorkflows
                        .filter((w) => w.id !== workflow.id)
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Passes incoming items into the selected workflow and returns its final step output.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT PANE: OUTPUT */}
          <div className="lg:col-span-4 flex flex-col min-h-0 bg-white dark:bg-[#141821]">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Output
                </span>
                {result && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    · {result.durationMs} ms
                  </span>
                )}
              </div>

              {def && def.outputs.length > 1 && (
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-[#0D1017] rounded-md">
                  {def.outputs.map((out) => {
                    const count = result?.outputByHandle[out.id]?.length;
                    return (
                      <button
                        key={out.id}
                        onClick={() => setSelectedOutputHandle(out.id)}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                          selectedOutputHandle === out.id
                            ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {out.label || out.id}
                        {typeof count === 'number' ? ` (${count})` : ''}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {result?.status === 'error' ? (
              <div className="p-4">
                <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                      Execution Error
                    </p>
                    <p className="text-xs font-mono text-red-700 dark:text-red-300 mt-1 break-words">
                      {result.error}
                    </p>
                    {onFixWithAi && (
                      <button
                        onClick={() => {
                          onFixWithAi(node.id);
                          onClose();
                        }}
                        className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Fix Error with AI (Free)
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <DataPaneViewer
                items={outputItems}
                emptyMessage='Click "Test step" above to execute this node and inspect live output data.'
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const CredentialPicker: React.FC<{
  credentials: Credential[];
  value: string;
  onChange: (val: string) => void;
  label: string;
}> = ({ credentials, value, onChange, label }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
      {label}
    </label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200"
    >
      <option value="">None selected</option>
      {credentials.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name} {c.provider ? `(${c.provider})` : ''}
        </option>
      ))}
    </select>
  </div>
);

function PaymentConnectionField({ token, gateway, standalone, onOpen }: {
  token: string | null;
  gateway: Gateway;
  standalone?: boolean;
  onOpen: (gateway: Gateway) => void;
}) {
  const { connections, error } = usePaymentConnections(token);
  const connection = connections?.find((item) => item.gateway === gateway);
  const ready = standalone ? connection?.standaloneReady : connection?.checkoutReady;
  let status = error ? 'Could not load status' : connection ? ready ? 'Ready' : 'Unavailable' : 'Checking…';
  if (connection && standalone && connection.standaloneReady === undefined) status = 'Super Admin only';
  if (connection?.credentialsReady === false && !ready) status = 'Credentials needed';
  return (
    <section aria-label="Server credentials" className="space-y-1.5 text-xs">
      <h3 className="font-medium">Server credentials</h3>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-[#262D3D] dark:bg-[#0D1017]">
        <span className="font-medium">{GATEWAY_NAMES[gateway]}{connection && ` · ${connection.mode === 'test' ? 'Test' : 'Live'}`}</span>
        <span role="status" className={ready ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'}>{status}</span>
      </div>
      <button type="button" onClick={() => onOpen(gateway)} className="text-left font-semibold text-[#EA4B2B] hover:underline">
        Credentials &amp; Platform Connections
      </button>
    </section>
  );
}

const FieldInput: React.FC<{
  label: string;
  value: string;
  onChange: (val: string) => void;
  mono?: boolean;
  placeholder?: string;
  list?: string;
}> = ({ label, value, onChange, mono, placeholder, list }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
      {label}
    </label>
    <input
      type="text"
      aria-label={label}
      list={list}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B] ${
        mono ? 'font-mono' : ''
      }`}
    />
  </div>
);

const FieldTextarea: React.FC<{
  label: string;
  value: string;
  onChange: (val: string) => void;
}> = ({ label, value, onChange }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
      {label}
    </label>
    <textarea
      rows={3}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#EA4B2B]"
    />
  </div>
);

const KeyValueListEditor: React.FC<{
  label: string;
  pairs: KeyValuePair[];
  onChange: (next: KeyValuePair[]) => void;
}> = ({ label, pairs, onChange }) => {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">{label}</span>
        <button
          onClick={() =>
            onChange([...pairs, { id: `kv_${Date.now()}`, key: '', value: '' }])
          }
          className="inline-flex items-center gap-1 text-xs font-medium text-[#EA4B2B] hover:underline cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add
        </button>
      </div>
      {pairs.map((p) => (
        <div key={p.id} className="flex items-center gap-1.5">
          <input
            type="text"
            value={p.key}
            placeholder="Key"
            onChange={(e) =>
              onChange(pairs.map((item) => (item.id === p.id ? { ...item, key: e.target.value } : item)))
            }
            className="w-2/5 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded text-slate-800 dark:text-slate-200"
          />
          <input
            type="text"
            value={p.value}
            placeholder="Value"
            onChange={(e) =>
              onChange(pairs.map((item) => (item.id === p.id ? { ...item, value: e.target.value } : item)))
            }
            className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded text-slate-800 dark:text-slate-200"
          />
          <button
            onClick={() => onChange(pairs.filter((item) => item.id !== p.id))}
            className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
