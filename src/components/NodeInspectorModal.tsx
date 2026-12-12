import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  checkoutNodeGateway,
  GATEWAYS,
  GATEWAY_CURRENCIES,
  GATEWAY_NAMES,
  paymentTriggerMode,
  requiresPaymentWebhookSecret,
  standaloneNodeGateway,
} from '../data/billing';
import type { WorkspaceGateway } from '../data/billing';
import { AI_MODEL_OPTIONS, NODE_CATALOG_MAP } from '../data/nodeCatalog';
import { getNodeDocumentation } from '../data/nodeDocs';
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
import { useWorkspacePayments } from './WorkspacePaymentConnections';
import { DataPaneViewer } from './DataPaneViewer';
import { getCategoryAccent, NodeIcon } from './NodeIcon';
import { fetchJsonSafe } from '../utils/apiClient';
import {JavaScriptCodeField} from './JavaScriptCodeField';
import {ExpressionField} from './ExpressionField';

interface NodeInspectorModalProps {
  node: WorkflowNode;
  workflow: Workflow;
  allWorkflows: Workflow[];
  credentials: Credential[];
  paymentConnectionToken: string | null;
  onOpenPaymentConnections: (gateway: WorkspaceGateway) => void;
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

  const [mobilePane, setMobilePane] = useState<'input' | 'configure' | 'output'>('configure');
  const [centerTab, setCenterTab] = useState<'parameters' | 'settings'>('parameters');
  const [selectedOutputHandle, setSelectedOutputHandle] = useState<string>(
    def?.outputs[0]?.id || 'main'
  );
  const [copiedHookUrl, setCopiedHookUrl] = useState(false);
  const [webhookEvents, setWebhookEvents] = useState<
    { id: string; method: string; receivedAt: string; body: unknown }[]
  >([]);
  const [sendingTestHook, setSendingTestHook] = useState(false);
  const telegramRequest = useRef(0);
  const [tgDetecting, setTgDetecting] = useState(false);
  const [tgBotInfo, setTgBotInfo] = useState<{
    username?: string;
    chats: { id: string; label: string; type: string }[];
    error?: string;
  } | null>(null);

  useEffect(() => {
    setSelectedOutputHandle(def?.outputs[0]?.id || 'main');
    setCenterTab('parameters');
    setMobilePane('configure');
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
        headers: { 'Content-Type': 'application/json',
          ...(node.parameters.paymentWebhookSecret ? { 'X-A2U-Webhook-Secret': String(node.parameters.paymentWebhookSecret) } : {}) },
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

  const handleDetectTelegramBot = async (discoverChats = false) => {
    const request = ++telegramRequest.current;
    const current = () => request === telegramRequest.current;
    const credId = String(node.parameters?.credentialId || '');
    const cred = credentials.find((c) => c.id === credId);
    if (!cred || (!cred.value?.trim() && !cred.hasValue)) {
      setTgDetecting(false);
      setTgBotInfo({ chats: [], error: 'Select a Telegram Bot Token credential first.' });
      return;
    }
    setTgDetecting(true);
    setTgBotInfo(null);
    try {
      const botSegment = '__BOT_TOKEN__';
      const proxyHeaders: Record<string, string> = { __A2U_TELEGRAM_BOT__: '1' };
      const { data: meRes } = await
        fetchJsonSafe<{ data?: { result?: { username?: string } } }>(
          '/api/http-proxy',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: `https://api.telegram.org/bot${botSegment}/getMe`,
              method: 'GET',
              headers: proxyHeaders,
              credentialId: cred.id,
            }),
          },
          { attachAuth: true }
        );
      if (!current()) return;
      const username = meRes?.data?.result?.username;
      if (!username) throw new Error('Bot token verification failed.');
      setTgBotInfo({ username, chats: [] });
      if (!discoverChats) return;
      const { data: updRes } = await fetchJsonSafe<{ data?: { result?: Array<{
          message?: { chat?: { id?: number | string; type?: string; username?: string; first_name?: string; title?: string } };
          edited_message?: { chat?: { id?: number | string; type?: string; username?: string; first_name?: string; title?: string } };
        }> } }>(
          '/api/http-proxy',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: `https://api.telegram.org/bot${botSegment}/getUpdates`,
              method: 'GET',
              headers: proxyHeaders,
              credentialId: cred.id,
            }),
          },
          { attachAuth: true }
        );
      if (!current()) return;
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
      if (!current()) return;
      setTgBotInfo({
        chats: [],
        error: 'Telegram request failed. Verify the saved BotFather token. Chat discovery requires polling mode; use a specific chat ID if a webhook is configured.',
      });
    } finally {
      if (current()) setTgDetecting(false);
    }
  };

  useEffect(() => {
    ++telegramRequest.current;
    setTgBotInfo(null);
    setTgDetecting(false);
    if (node.type === 'telegram' && node.parameters?.credentialId) void handleDetectTelegramBot(false);
    return () => { ++telegramRequest.current; };
  }, [node.id, node.type, node.parameters?.credentialId]);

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
  const { connections: triggerConnections } = useWorkspacePayments(
    triggerMode || standaloneGateway === 'custom' ? paymentConnectionToken : null
  );
  const selectedCustomConnection = standaloneGateway === 'custom'
    ? triggerConnections?.find((c) => c.id === String(params.connectionId ?? ''))
    : undefined;
  const standaloneCurrencyLabel = standaloneGateway
    ? standaloneGateway === 'custom'
      ? selectedCustomConnection?.customMeta?.currency || 'USD / MNT'
      : GATEWAY_CURRENCIES[standaloneGateway]
    : '';
  const nodeDoc = useMemo(() => getNodeDocumentation(node.type), [node.type]);
  const isCheckoutNode = !!fixedCheckoutGateway || node.type === 'payment_checkout';
  const isAiNode =
    node.type === 'ai_text' || node.type === 'ai_classifier' || node.type === 'ai_extractor';
  const currentAiProvider = String(params.provider || 'gemini');
  const activeAiProviderDef =
    AI_MODEL_OPTIONS.find((p) => p.provider === currentAiProvider) || AI_MODEL_OPTIONS[0];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-[3px] flex items-center justify-center p-2 md:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-label="Node configuration studio"
        className="w-full max-w-[1600px] h-[94dvh] rounded-2xl bg-slate-200/85 dark:bg-[#090C12] border border-slate-300 dark:border-[#22293A] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Studio navigation */}
        <div className="px-4 py-2 border-b border-slate-200 dark:border-[#1E2433] flex items-center justify-between gap-4 bg-white/90 dark:bg-[#0E121B] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors cursor-pointer whitespace-nowrap"
            >
              ← Back to canvas
            </button>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              {workflow.name}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500">
              {def?.name}
            </span>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Responsive configuration studio */}
        <nav aria-label="Inspector panels" className="lg:hidden flex gap-2 px-3 py-2 bg-white dark:bg-[#10151F]">
          {(['input', 'configure', 'output'] as const).map(pane => <button key={pane} type="button" aria-pressed={mobilePane === pane} onClick={() => setMobilePane(pane)} className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold capitalize ${mobilePane === pane ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}>{pane}</button>)}
        </nav>
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] min-h-0 gap-2.5 p-2.5 md:p-3 overflow-hidden">
          {/* LEFT WING: INPUT */}
          <div className={`${mobilePane === 'input' ? 'flex' : 'hidden'} lg:flex flex-col min-w-0 min-h-0 rounded-xl border border-slate-200 dark:border-[#1F2636] bg-white/90 dark:bg-[#0E121A] overflow-hidden`}>
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#1F2636] flex items-center justify-between shrink-0">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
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

          {/* CENTER ELEVATED CARD: PARAMETERS & SETTINGS */}
          <div className={`${mobilePane === 'configure' ? 'flex' : 'hidden'} lg:flex flex-col min-w-0 min-h-0 rounded-xl border border-slate-300 dark:border-[#323C52] bg-white dark:bg-[#161B26] overflow-hidden`}>
            {/* Node Card Header */}
            <div className="px-4 pt-3 pb-0 border-b border-slate-200 dark:border-[#262E40] bg-slate-50/90 dark:bg-[#1A202D] shrink-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${accent.bg} ${accent.text} ${accent.border}`}
                  >
                    <NodeIcon type={node.type} className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      aria-label="Node name"
                      value={node.name}
                      onChange={(e) => onUpdateNode({ ...node, name: e.target.value })}
                      className="w-full bg-transparent text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none border-b border-transparent focus:border-[#2563EB] py-0.5 truncate"
                    />
                  </div>
                </div>

                <button
                  onClick={() => onRunUpToNode(node.id)}
                  disabled={isExecuting || !manualRunsEnabled}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isExecuting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  Test step
                </button>
              </div>

              {/* Parameters | Settings Tab Switcher */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    aria-pressed={centerTab === 'parameters'}
                    onClick={() => setCenterTab('parameters')}
                    className={`pb-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      centerTab === 'parameters'
                        ? 'border-[#2563EB] text-[#2563EB] dark:text-[#60A5FA]'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    Parameters
                  </button>
                  <button
                    type="button"
                    aria-pressed={centerTab === 'settings'}
                    onClick={() => setCenterTab('settings')}
                    className={`inline-flex items-center gap-1 pb-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      centerTab === 'settings'
                        ? 'border-[#2563EB] text-[#2563EB] dark:text-[#60A5FA]'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    Settings
                  </button>
                </div>
                <span className="pb-2 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {def?.name}
                </span>
              </div>
            </div>

            {centerTab === 'settings' ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="rounded-xl border border-slate-200 dark:border-[#262E40] bg-slate-50/70 dark:bg-[#10151F] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Disable Step
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Skip execution when running or testing the workflow.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(params.disabled)}
                      onChange={(e) => setParam('disabled', e.target.checked)}
                      className="h-4 w-4 accent-[#2563EB] cursor-pointer"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Node Notes
                  </label>
                  <textarea
                    rows={4}
                    value={String(params._nodeNote || '')}
                    onChange={(e) => setParam('_nodeNote', e.target.value)}
                    placeholder="Document why this node exists, expected payload fields, or edge cases..."
                    className="w-full p-2.5 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-[#262E40] bg-slate-50/70 dark:bg-[#10151F] p-3.5 space-y-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex justify-between gap-2">
                    <span>Node Type</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">{node.type}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Node ID</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[180px]">{node.id}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Outputs</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {def?.outputs.map((o) => o.label || o.id).join(', ') || 'none'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
            <div className="flex-1 min-h-0 flex flex-col">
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
                            credentialId: '',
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

                  {activeAiProviderDef.requiresCredential && <p className="text-[11px] text-slate-500">Explicit personal API models may incur charges on your provider account.</p>}
                  {activeAiProviderDef.requiresCredential ? (
                    <CredentialPicker
                      credentials={credentials}
                      value={String(params.credentialId || '')}
                      onChange={(val) => setParam('credentialId', val)}
                      label={`${activeAiProviderDef.label} Credential`}
                    />
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Connect your own OpenRouter account under Credentials. Only free models are used; no shared key.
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
                  <FieldInput label="Bot Username" value={String(params.username || 'A2U Bot')} onChange={(v) => setParam('username', v)} />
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
                  <WorkspacePaymentPicker token={paymentConnectionToken} gateway={standaloneGateway} connectionId={String(params.connectionId ?? '')}
                    onChange={(value) => setParam('connectionId', value)} onOpen={onOpenPaymentConnections} />
                  <FieldInput label={`Amount (${standaloneCurrencyLabel})`} value={String(params.amount ?? '')}
                    onChange={(value) => setParam('amount', value)} mono placeholder="{{ $json.amount }}" />
                  <FieldInput label="Payment description" value={String(params.description ?? '')}
                    onChange={(value) => setParam('description', value)} placeholder="Invoice description or expression" />
                  <FieldInput label="Unique payment reference" value={String(params.reference ?? '')}
                    onChange={(value) => setParam('reference', value)} mono placeholder="{{ $json.reference }}" />
                  <p className="text-xs text-slate-500 dark:text-slate-400">A matching reference reuses the checkout for the selected merchant connection. The provider link or QR invoice is returned in <code>checkout</code>.</p>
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
                  <label className="block space-y-1 text-xs font-medium">
                    <span>Merchant connection filter</span>
                    <select value={String(params.connectionId ?? '')} onChange={(event) => setParam('connectionId', event.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]">
                      <option value="">All matching connections</option>
                      {triggerConnections?.filter(({ mode }) => mode === triggerMode).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Publish this workflow to receive your verified {triggerMode === 'test' ? 'sandbox' : 'live'} payments. The receipt is returned in <code>payment</code>.</p>
                </div>
              )}

              {isCheckoutNode && <p className="text-xs text-slate-500 dark:text-slate-400">
                Usage-plan checkout runs on the A2U website. Replace this node with a merchant Payment node and select your own credentials.
              </p>}

              {(node.type === 'payment_status' || node.type === 'verify_payment') && (
                <div className="space-y-3">
                  <FieldInput label="Checkout order ID" value={String(params.orderId || '')} onChange={(v) => setParam('orderId', v)} mono placeholder="{{ $json.checkout.id }}" />
                  {node.type === 'verify_payment' && <p className="text-xs text-slate-500 dark:text-slate-400">Ask the provider to confirm a workflow payment. PayPal captures approved orders during verification.</p>}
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
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => { setTgBotInfo(null); setParam('credentialId', v); }} label="Telegram Bot Token Credential" />
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-300 underline">Open BotFather</a>
                    <button type="button" disabled={tgDetecting || !params.credentialId} onClick={() => handleDetectTelegramBot(false)} className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50">Verify bot connection</button>
                    {tgBotInfo?.username && !tgBotInfo.error && <span role="status" className="text-emerald-600 dark:text-emerald-300">Connected: @{tgBotInfo.username}</span>}
                  </div>
                  {tgBotInfo?.error && <p role="alert" className="text-xs text-red-500">{tgBotInfo.error}</p>}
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
                            onClick={() => handleDetectTelegramBot(true)}
                            disabled={tgDetecting}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-[#283042] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-[#60A5FA] disabled:opacity-60 cursor-pointer"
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
                                      className="px-2 py-1 rounded-md text-[11px] font-mono border border-slate-200 dark:border-[#283042] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] cursor-pointer"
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

              {node.type === 'whatsapp' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="WhatsApp Cloud API Bearer Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'send_text')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="send_text">Send Text Message</option>
                      <option value="send_template">Send Template Message</option>
                    </select>
                  </div>
                  <FieldInput label="Phone Number ID" value={String(params.phoneNumberId || '')} onChange={(v) => setParam('phoneNumberId', v)} mono placeholder="10459..." />
                  <FieldInput label="Recipient Phone (E.164)" value={String(params.toPhone || '')} onChange={(v) => setParam('toPhone', v)} mono placeholder="+15551234567 or {{ $json.phone }}" />
                  {params.action === 'send_template' ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      <FieldInput label="Template Name" value={String(params.templateName || 'hello_world')} onChange={(v) => setParam('templateName', v)} mono />
                      <FieldInput label="Language Code" value={String(params.languageCode || 'en_US')} onChange={(v) => setParam('languageCode', v)} mono />
                    </div>
                  ) : (
                    <FieldTextarea label="Message Body" value={String(params.bodyText || '')} onChange={(v) => setParam('bodyText', v)} />
                  )}
                </div>
              )}

              {node.type === 'microsoft_teams' && (
                <div className="space-y-3">
                  <FieldInput label="Teams Incoming Webhook URL" value={String(params.webhookUrl || '')} onChange={(v) => setParam('webhookUrl', v)} mono placeholder="https://outlook.office.com/webhook/..." />
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="col-span-2">
                      <FieldInput label="Card Title" value={String(params.title || 'A2U Workflow Notification')} onChange={(v) => setParam('title', v)} />
                    </div>
                    <FieldInput label="Accent Hex" value={String(params.themeColor || '2563EB')} onChange={(v) => setParam('themeColor', v)} mono />
                  </div>
                  <FieldTextarea label="Message Content" value={String(params.message || '')} onChange={(v) => setParam('message', v)} />
                </div>
              )}

              {node.type === 'resend' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Resend API Key Credential" />
                  <FieldInput label="From Email" value={String(params.fromEmail || '')} onChange={(v) => setParam('fromEmail', v)} mono placeholder="Alerts <onboarding@resend.dev>" />
                  <FieldInput label="To Email" value={String(params.toEmail || '')} onChange={(v) => setParam('toEmail', v)} mono placeholder="{{ $json.email }}" />
                  <FieldInput label="Subject" value={String(params.subject || '')} onChange={(v) => setParam('subject', v)} mono />
                  <FieldTextarea label="HTML Body" value={String(params.htmlBody || '')} onChange={(v) => setParam('htmlBody', v)} />
                </div>
              )}

              {node.type === 'twilio' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Twilio Basic Auth Credential" />
                  <FieldInput label="Account SID (Optional if set as Username)" value={String(params.accountSid || '')} onChange={(v) => setParam('accountSid', v)} mono placeholder="ACxxxxxxxxxxxxxxxx" />
                  <div className="grid grid-cols-2 gap-2.5">
                    <FieldInput label="From Number" value={String(params.fromPhone || '')} onChange={(v) => setParam('fromPhone', v)} mono placeholder="+15550001111" />
                    <FieldInput label="To Number" value={String(params.toPhone || '')} onChange={(v) => setParam('toPhone', v)} mono placeholder="{{ $json.phone }}" />
                  </div>
                  <FieldTextarea label="SMS Message" value={String(params.body || '')} onChange={(v) => setParam('body', v)} />
                </div>
              )}

              {node.type === 'gitlab' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="GitLab Access Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'get_project')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="get_project">Get Project Info</option>
                      <option value="list_issues">List Project Issues</option>
                      <option value="list_mrs">List Merge Requests</option>
                      <option value="create_issue">Create Issue</option>
                    </select>
                  </div>
                  <FieldInput label="GitLab Instance URL" value={String(params.baseUrl || 'https://gitlab.com')} onChange={(v) => setParam('baseUrl', v)} mono />
                  <FieldInput label="Project Path or ID" value={String(params.projectPath || '')} onChange={(v) => setParam('projectPath', v)} mono placeholder="group/project" />
                  {params.action === 'create_issue' && (
                    <>
                      <FieldInput label="Issue Title" value={String(params.title || '')} onChange={(v) => setParam('title', v)} mono />
                      <FieldTextarea label="Description" value={String(params.description || '')} onChange={(v) => setParam('description', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'jira' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Jira Cloud Credential (Basic Auth)" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'search_issues')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="search_issues">Search Issues (JQL)</option>
                      <option value="create_issue">Create Issue</option>
                    </select>
                  </div>
                  <FieldInput label="Jira Cloud Domain" value={String(params.domain || '')} onChange={(v) => setParam('domain', v)} mono placeholder="team.atlassian.net" />
                  {params.action === 'create_issue' ? (
                    <>
                      <div className="grid grid-cols-2 gap-2.5">
                        <FieldInput label="Project Key" value={String(params.projectKey || 'OPS')} onChange={(v) => setParam('projectKey', v)} mono />
                        <FieldInput label="Issue Type" value={String(params.issueType || 'Task')} onChange={(v) => setParam('issueType', v)} />
                      </div>
                      <FieldInput label="Summary" value={String(params.summary || '')} onChange={(v) => setParam('summary', v)} mono />
                      <FieldTextarea label="Description" value={String(params.description || '')} onChange={(v) => setParam('description', v)} />
                    </>
                  ) : (
                    <FieldInput label="JQL Query" value={String(params.jql || 'ORDER BY updated DESC')} onChange={(v) => setParam('jql', v)} mono />
                  )}
                </div>
              )}

              {node.type === 'asana' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Asana Personal Access Token" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_tasks')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_tasks">List Project Tasks</option>
                      <option value="create_task">Create Task</option>
                    </select>
                  </div>
                  <FieldInput label="Project ID" value={String(params.projectId || '')} onChange={(v) => setParam('projectId', v)} mono />
                  {params.action === 'create_task' && (
                    <>
                      <FieldInput label="Task Name" value={String(params.name || '')} onChange={(v) => setParam('name', v)} mono />
                      <FieldTextarea label="Notes" value={String(params.notes || '')} onChange={(v) => setParam('notes', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'trello' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Trello API Key & Token Credential" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_cards')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_cards">List Cards in List</option>
                      <option value="create_card">Create Card</option>
                    </select>
                  </div>
                  <FieldInput label="Trello List ID" value={String(params.listId || '')} onChange={(v) => setParam('listId', v)} mono />
                  {params.action === 'create_card' && (
                    <>
                      <FieldInput label="Card Title" value={String(params.name || '')} onChange={(v) => setParam('name', v)} mono />
                      <FieldTextarea label="Card Description" value={String(params.desc || '')} onChange={(v) => setParam('desc', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'zendesk' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Zendesk API Credential" />
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_tickets')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_tickets">List Tickets</option>
                      <option value="create_ticket">Create Ticket</option>
                    </select>
                  </div>
                  <FieldInput label="Zendesk Subdomain" value={String(params.subdomain || '')} onChange={(v) => setParam('subdomain', v)} mono placeholder="your-company" />
                  {params.action === 'create_ticket' && (
                    <>
                      <FieldInput label="Subject" value={String(params.subject || '')} onChange={(v) => setParam('subject', v)} mono />
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Priority</label>
                        <select
                          value={String(params.priority || 'normal')}
                          onChange={(e) => setParam('priority', e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                        >
                          <option value="low">Low</option>
                          <option value="normal">Normal</option>
                          <option value="high">High</option>
                          <option value="urgent">Urgent</option>
                        </select>
                      </div>
                      <FieldTextarea label="Initial Comment" value={String(params.comment || '')} onChange={(v) => setParam('comment', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'bluesky' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Bluesky Credential (Basic Auth or Bearer JWT)" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    AT Protocol / HTTP API · Standard account, free instant access via Bluesky App Password (no review).
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'create_post')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="create_post">Create Post</option>
                      <option value="get_profile">Get Profile</option>
                      <option value="get_author_feed">Get Author Feed</option>
                    </select>
                  </div>
                  <FieldInput label="PDS Base URL" value={String(params.pdsUrl || 'https://bsky.social')} onChange={(v) => setParam('pdsUrl', v)} mono placeholder="https://bsky.social" />
                  <FieldInput
                    label={params.action === 'create_post' ? 'Handle / DID (Optional if set as Credential Username)' : 'Target Actor Handle or DID'}
                    value={String(params.handle || '')}
                    onChange={(v) => setParam('handle', v)}
                    mono
                    placeholder="alice.bsky.social"
                  />
                  {params.action === 'create_post' && (
                    <>
                      <FieldTextarea label="Post Text (max 300 chars)" value={String(params.text || '')} onChange={(v) => setParam('text', v)} />
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="col-span-2">
                          <FieldInput label="Optional Link Card URL" value={String(params.linkUrl || '')} onChange={(v) => setParam('linkUrl', v)} mono placeholder="https://example.com" />
                        </div>
                        <FieldInput label="Language" value={String(params.langs || 'en')} onChange={(v) => setParam('langs', v)} mono placeholder="en" />
                      </div>
                    </>
                  )}
                  {params.action === 'get_author_feed' && (
                    <FieldInput label="Feed Limit (1-100)" value={String(params.limit || 10)} onChange={(v) => setParam('limit', Number(v))} mono />
                  )}
                </div>
              )}

              {node.type === 'youtube' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="YouTube Data API v3 Credential (OAuth Bearer / API Key)" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    YouTube Data API v3 · Google Cloud Project · Free quota (OAuth Bearer required for comments & video updates; API key header X-Goog-Api-Key works for public reads).
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_channel')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_channel">Get Channel Info</option>
                      <option value="list_videos">Search / List Videos</option>
                      <option value="post_comment">Post Video Comment</option>
                      <option value="update_video">Update Video Metadata</option>
                    </select>
                  </div>
                  {(params.action === 'list_channel' || params.action === 'list_videos') && (
                    <FieldInput label="Channel ID (Leave blank on Get Channel for mine=true)" value={String(params.channelId || '')} onChange={(v) => setParam('channelId', v)} mono placeholder="UC..." />
                  )}
                  {params.action === 'list_videos' && (
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="col-span-2">
                        <FieldInput label="Search Query (Optional)" value={String(params.query || '')} onChange={(v) => setParam('query', v)} placeholder="workflow tutorial" />
                      </div>
                      <FieldInput label="Max Results" value={String(params.maxResults || 10)} onChange={(v) => setParam('maxResults', Number(v))} mono />
                    </div>
                  )}
                  {(params.action === 'post_comment' || params.action === 'update_video') && (
                    <FieldInput label="Video ID" value={String(params.videoId || '')} onChange={(v) => setParam('videoId', v)} mono placeholder="dQw4w9WgXcQ or {{ $json.videoId }}" />
                  )}
                  {params.action === 'post_comment' && (
                    <FieldTextarea label="Comment Text" value={String(params.commentText || '')} onChange={(v) => setParam('commentText', v)} />
                  )}
                  {params.action === 'update_video' && (
                    <>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="col-span-2">
                          <FieldInput label="Video Title" value={String(params.title || '')} onChange={(v) => setParam('title', v)} mono />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Privacy</label>
                          <select
                            value={String(params.privacyStatus || 'public')}
                            onChange={(e) => setParam('privacyStatus', e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                          >
                            <option value="public">Public</option>
                            <option value="unlisted">Unlisted</option>
                            <option value="private">Private</option>
                          </select>
                        </div>
                      </div>
                      <FieldTextarea label="Video Description" value={String(params.description || '')} onChange={(v) => setParam('description', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'instagram' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Instagram Graph API Token" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    Instagram Graph API · Business or Creator account · Free, requires Meta App Review for live publishing.
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'list_media')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="list_media">List Media Posts</option>
                      <option value="publish_media">Publish Media (Image / Reels)</option>
                      <option value="get_account">Get Account Profile</option>
                    </select>
                  </div>
                  <FieldInput label="Instagram Graph User ID" value={String(params.igUserId || '')} onChange={(v) => setParam('igUserId', v)} mono placeholder="178414..." />
                  {params.action === 'list_media' && (
                    <FieldInput label="Limit (1-50)" value={String(params.limit || 10)} onChange={(v) => setParam('limit', Number(v))} mono />
                  )}
                  {params.action === 'publish_media' && (
                    <>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Media Type</label>
                          <select
                            value={String(params.mediaType || 'IMAGE')}
                            onChange={(e) => setParam('mediaType', e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                          >
                            <option value="IMAGE">Image</option>
                            <option value="REELS">Reels Video</option>
                          </select>
                        </div>
                        <div className="col-span-2">
                          <FieldInput label="Public HTTPS Media URL" value={String(params.mediaUrl || '')} onChange={(v) => setParam('mediaUrl', v)} mono placeholder="https://cdn.example.com/post.jpg" />
                        </div>
                      </div>
                      <FieldTextarea label="Caption" value={String(params.caption || '')} onChange={(v) => setParam('caption', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'facebook' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Facebook Page Access Token" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    Facebook Pages API · Requires a Facebook Page & Meta App Review (pages_manage_posts, pages_read_engagement).
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'create_post')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="create_post">Publish Feed Post</option>
                      <option value="post_photo">Post Photo by URL</option>
                      <option value="list_posts">List Page Posts</option>
                    </select>
                  </div>
                  <FieldInput label="Facebook Page ID" value={String(params.pageId || '')} onChange={(v) => setParam('pageId', v)} mono placeholder="1029384756..." />
                  {params.action === 'list_posts' && (
                    <FieldInput label="Limit (1-50)" value={String(params.limit || 10)} onChange={(v) => setParam('limit', Number(v))} mono />
                  )}
                  {params.action === 'create_post' && (
                    <>
                      <FieldTextarea label="Post Message" value={String(params.message || '')} onChange={(v) => setParam('message', v)} />
                      <FieldInput label="Optional Link URL" value={String(params.linkUrl || '')} onChange={(v) => setParam('linkUrl', v)} mono placeholder="https://example.com" />
                    </>
                  )}
                  {params.action === 'post_photo' && (
                    <>
                      <FieldInput label="Public HTTPS Image URL" value={String(params.imageUrl || '')} onChange={(v) => setParam('imageUrl', v)} mono placeholder="https://cdn.example.com/photo.jpg" />
                      <FieldTextarea label="Photo Caption" value={String(params.message || '')} onChange={(v) => setParam('message', v)} />
                    </>
                  )}
                </div>
              )}

              {node.type === 'threads' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="Meta Threads OAuth Token" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    Threads API · Public Threads profile · Free, requires Meta App Review (threads_basic, threads_content_publish).
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'create_post')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="create_post">Create Post</option>
                      <option value="list_posts">List Profile Threads</option>
                      <option value="get_profile">Get Profile Info</option>
                    </select>
                  </div>
                  <FieldInput label="Threads User ID (or me)" value={String(params.threadsUserId || 'me')} onChange={(v) => setParam('threadsUserId', v)} mono placeholder="me" />
                  {params.action === 'list_posts' && (
                    <FieldInput label="Limit (1-50)" value={String(params.limit || 10)} onChange={(v) => setParam('limit', Number(v))} mono />
                  )}
                  {params.action === 'create_post' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Media Type</label>
                        <select
                          value={String(params.mediaType || 'TEXT')}
                          onChange={(e) => setParam('mediaType', e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                        >
                          <option value="TEXT">Text Post</option>
                          <option value="IMAGE">Image Post</option>
                        </select>
                      </div>
                      <FieldTextarea label="Post Text (max 500 chars)" value={String(params.text || '')} onChange={(v) => setParam('text', v)} />
                      {params.mediaType === 'IMAGE' && (
                        <FieldInput label="Public HTTPS Image URL" value={String(params.imageUrl || '')} onChange={(v) => setParam('imageUrl', v)} mono placeholder="https://cdn.example.com/image.jpg" />
                      )}
                    </>
                  )}
                </div>
              )}

              {node.type === 'tiktok' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="TikTok OAuth 2.0 Bearer Token" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    TikTok Content Posting API · TikTok Developer App · Free, strict app review process (unaudited apps default to SELF_ONLY).
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'get_user_info')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="get_user_info">Get Creator Info</option>
                      <option value="publish_video_url">Publish Video by URL</option>
                      <option value="get_publish_status">Check Publish Status</option>
                    </select>
                  </div>
                  {params.action === 'publish_video_url' && (
                    <>
                      <FieldInput label="Verified Public Video URL" value={String(params.videoUrl || '')} onChange={(v) => setParam('videoUrl', v)} mono placeholder="https://verified-domain.com/clip.mp4" />
                      <FieldTextarea label="Video Caption / Title" value={String(params.title || '')} onChange={(v) => setParam('title', v)} />
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Privacy Level</label>
                        <select
                          value={String(params.privacyLevel || 'SELF_ONLY')}
                          onChange={(e) => setParam('privacyLevel', e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                        >
                          <option value="SELF_ONLY">Private (SELF_ONLY)</option>
                          <option value="MUTUAL_FOLLOW_FRIENDS">Friends (MUTUAL_FOLLOW_FRIENDS)</option>
                          <option value="FOLLOWER_OF_CREATOR">Followers</option>
                          <option value="PUBLIC_TO_EVERYONE">Public (PUBLIC_TO_EVERYONE)</option>
                        </select>
                      </div>
                    </>
                  )}
                  {params.action === 'get_publish_status' && (
                    <FieldInput label="Publish ID" value={String(params.publishId || '')} onChange={(v) => setParam('publishId', v)} mono placeholder="v_pub_url~..." />
                  )}
                </div>
              )}

              {node.type === 'linkedin' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="LinkedIn OAuth 2.0 Bearer Token" />
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 p-2.5 text-[11px] text-blue-800 dark:text-blue-200">
                    LinkedIn REST API · Profile or Company Page · Free, product approval typically takes days to weeks.
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'create_post')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="create_post">Create Post</option>
                      <option value="get_profile">Get User Profile (OpenID)</option>
                    </select>
                  </div>
                  {params.action === 'create_post' && (
                    <>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div className="col-span-2">
                          <FieldInput label="Author URN" value={String(params.authorUrn || 'urn:li:person:')} onChange={(v) => setParam('authorUrn', v)} mono placeholder="urn:li:person:AbCdEf or urn:li:organization:12345" />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Visibility</label>
                          <select
                            value={String(params.visibility || 'PUBLIC')}
                            onChange={(e) => setParam('visibility', e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                          >
                            <option value="PUBLIC">Public</option>
                            <option value="CONNECTIONS">Connections</option>
                          </select>
                        </div>
                      </div>
                      <FieldTextarea label="Post Commentary" value={String(params.text || '')} onChange={(v) => setParam('text', v)} />
                      <div className="grid grid-cols-2 gap-2.5">
                        <FieldInput label="Optional Article URL" value={String(params.linkUrl || '')} onChange={(v) => setParam('linkUrl', v)} mono placeholder="https://example.com/post" />
                        <FieldInput label="Article Title" value={String(params.articleTitle || '')} onChange={(v) => setParam('articleTitle', v)} placeholder="Announcement title" />
                      </div>
                    </>
                  )}
                </div>
              )}

              {node.type === 'x_twitter' && (
                <div className="space-y-3">
                  <CredentialPicker credentials={credentials} value={String(params.credentialId || '')} onChange={(v) => setParam('credentialId', v)} label="X API v2 Bearer / OAuth 2.0 Token" />
                  <div className="rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
                    X API v2 · X Developer Account · Pay-per-use / paid API tiers required for posting & recent search.
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Action</label>
                    <select
                      value={String(params.action || 'create_post')}
                      onChange={(e) => setParam('action', e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg"
                    >
                      <option value="create_post">Publish Post</option>
                      <option value="search_recent">Search Recent Posts</option>
                      <option value="get_me">Get Authenticated User</option>
                    </select>
                  </div>
                  {params.action === 'create_post' && (
                    <>
                      <FieldTextarea label="Post Text (max 280 chars)" value={String(params.text || '')} onChange={(v) => setParam('text', v)} />
                      <FieldInput label="Reply to Post ID (Optional)" value={String(params.replyToTweetId || '')} onChange={(v) => setParam('replyToTweetId', v)} mono placeholder="1842..." />
                    </>
                  )}
                  {params.action === 'search_recent' && (
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="col-span-2">
                        <FieldInput label="Search Query" value={String(params.query || '')} onChange={(v) => setParam('query', v)} mono placeholder="from:a2u -is:retweet" />
                      </div>
                      <FieldInput label="Max Results (10-100)" value={String(params.maxResults || 10)} onChange={(v) => setParam('maxResults', Number(v))} mono />
                    </div>
                  )}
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
                    className="w-full p-3 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              )}

              {node.type === 'webhook' && (
                <div className="space-y-4">
                  {requiresPaymentWebhookSecret(workflow.nodes) && (
                    <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs dark:border-[#262D3D]">
                      <p>Send <code>X-A2U-Webhook-Secret</code> with requests that start this payment workflow.</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="font-semibold text-[#2563EB] dark:text-[#60A5FA]" onClick={() => setParam('paymentWebhookSecret', crypto.randomUUID())}>
                          {params.paymentWebhookSecret ? 'Rotate webhook secret' : 'Generate webhook secret'}
                        </button>
                        {typeof params.paymentWebhookSecret === 'string' && <button type="button" className="font-semibold text-[#2563EB] dark:text-[#60A5FA]" onClick={() => void navigator.clipboard.writeText(String(params.paymentWebhookSecret))}>Copy secret</button>}
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Webhook Path ID
                    </label>
                    <input
                      type="text"
                      value={hookId}
                      onChange={(e) => setParam('hookId', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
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
                        className="p-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#171C27] text-slate-600 dark:text-slate-300 hover:border-[#2563EB] cursor-pointer"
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
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10 rounded cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        {sendingTestHook ? 'Sending...' : 'Send & Run'}
                      </button>
                    </div>
                    <textarea
                      rows={6}
                      value={String(params.testBody || '')}
                      onChange={(e) => setParam('testBody', e.target.value)}
                      className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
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
                            className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017] hover:border-[#2563EB] text-[11px] flex items-center justify-between cursor-pointer"
                          >
                            <span className="font-mono text-slate-700 dark:text-slate-200">
                              {ev.method} · {new Date(ev.receivedAt).toLocaleTimeString()}
                            </span>
                            <span className="text-[#2563EB] dark:text-[#60A5FA] font-medium">Replay</span>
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
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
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
                        className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.wrapArrayAsItems !== false}
                      onChange={(e) => setParam('wrapArrayAsItems', e.target.checked)}
                      className="accent-[#2563EB]"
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
                      className="accent-[#2563EB]"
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
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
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
                  <JavaScriptCodeField key={node.id} value={String(params.jsCode || '')} onChange={v=>setParam('jsCode',v)} readOnly={isExecuting}/>
                </div>
              )}

              {(node.type === 'if' || node.type === 'filter') && (
                <div className="space-y-3">
                  <ExpressionField key={node.id+':leftValue'} label="Value 1 (Expression)" value={String(params.leftValue || '')} onChange={v=>setParam('leftValue',v)} items={inputItems} readOnly={isExecuting}/>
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
                    <ExpressionField key={node.id+':rightValue'} label="Value 2" value={String(params.rightValue || '')} onChange={v=>setParam('rightValue',v)} items={inputItems} readOnly={isExecuting}/>
                  )}
                </div>
              )}

              {node.type === 'switch' && (
                <div className="space-y-3">
                  <ExpressionField key={node.id+':expression'} label="Expression to Match" value={String(params.expression || '')} onChange={v=>setParam('expression',v)} items={inputItems} readOnly={isExecuting}/>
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
                      className="accent-[#2563EB]"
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
                      className="accent-[#2563EB]"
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
            <details className="rounded-xl border border-slate-200 dark:border-[#262E40] p-3">
              <summary className="cursor-pointer text-xs font-semibold">Setup guide &amp; documentation</summary>
              <div className="mt-3 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{nodeDoc.title}</span>
                </div>

                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {nodeDoc.overview}
                </p>

                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    Step-by-Step
                  </div>
                  <ol className="space-y-1.5">
                    {nodeDoc.steps.map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                        <span className="w-4 h-4 rounded bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] font-mono text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>

                {nodeDoc.credentialsNote && (
                  <div className="rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50 dark:bg-[#131823] p-2 text-[10.5px] text-slate-600 dark:text-slate-300 leading-snug">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Auth: </span>
                    {nodeDoc.credentialsNote}
                  </div>
                )}

                {nodeDoc.constraints && nodeDoc.constraints.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                      Validation Rules
                    </div>
                    <ul className="space-y-1">
                      {nodeDoc.constraints.map((rule, idx) => (
                        <li key={idx} className="text-[10.5px] text-amber-700 dark:text-amber-300 leading-snug">
                          • {rule}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {nodeDoc.expressions.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-[#1E2433]">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Expressions
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {nodeDoc.expressions.map((expr) => (
                        <code
                          key={expr}
                          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#181E2B] text-[10px] font-mono text-slate-700 dark:text-slate-200"
                        >
                          {expr}
                        </code>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </details>
            </div>
            </div>
            )}
          </div>

          {/* RIGHT WING: OUTPUT */}
          <div className={`${mobilePane === 'output' ? 'flex' : 'hidden'} lg:flex flex-col min-w-0 min-h-0 rounded-xl border border-slate-200 dark:border-[#1F2636] bg-white/90 dark:bg-[#0E121A] overflow-hidden`}>
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-[#1F2636] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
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

function WorkspacePaymentPicker({ token, gateway, connectionId, onChange, onOpen }: {
  token: string | null; gateway: WorkspaceGateway; connectionId: string;
  onChange: (value: string) => void; onOpen: (gateway: WorkspaceGateway) => void;
}) {
  const { connections, error } = useWorkspacePayments(token);
  const available = connections?.filter((connection) => connection.gateway === gateway) ?? [];
  const selected = available.find(({ id }) => id === connectionId);
  return (
    <div className="space-y-1.5 text-xs">
      <label className="block space-y-1.5 font-medium">Merchant connection
        <select value={selected ? connectionId : ''} onChange={(event) => onChange(event.target.value)}
          className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-[#262D3D] dark:bg-[#0D1017]">
          <option value="">{connections ? 'Select your payment connection' : 'Loading merchant connections…'}</option>
          {available.map((connection) => (
            <option value={connection.id} key={connection.id}>
              {connection.name} · {connection.mode === 'live' ? 'Live' : 'Test'}
              {connection.customMeta?.currency ? ` (${connection.customMeta.currency})` : ''}
            </option>
          ))}
        </select>
      </label>
      {error && <p role="alert" className="text-red-500">{error}</p>}
      {selected?.mode === 'live' && <p className="text-amber-700 dark:text-amber-300">Running this node creates a real payable invoice.</p>}
      <button type="button" className="text-left font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline" onClick={() => onOpen(gateway)}>Credentials &amp; Platform Connections</button>
    </div>
  );
}

const FieldInput: React.FC<{
  label: string;
  value: string;
  onChange: (val: string) => void;
  mono?: boolean;
  placeholder?: string;
}> = ({ label, value, onChange, mono, placeholder }) => (
  <div>
    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
      {label}
    </label>
    <input
      type="text"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB] ${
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
      className="w-full p-2.5 text-xs font-mono bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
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
          className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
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
