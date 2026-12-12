import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  HelpCircle,
  Loader2,
  MessageSquare,
  Play,
  Rocket,
  Send,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  AiFixResult,
  FreeAiModelId,
  NodeExecutionResult,
  Workflow,
  WorkflowIssue,
} from '../types/workflow';
import { recordFreeAiUsage } from '../utils/aiUsage';
import { fetchJsonSafe } from '../utils/apiClient';

interface AiErrorFixModalProps {
  isOpen: boolean;
  workflow: Workflow;
  issues: WorkflowIssue[];
  nodeResults: Record<string, NodeExecutionResult>;
  contextMode: 'fix' | 'publish';
  focusNodeId?: string | null;
  onClose: () => void;
  onApplyFix: (fix: AiFixResult, options?: { rerunAfter?: boolean; publishAfter?: boolean }) => void;
  onForcePublish?: () => void;
  onFocusNode?: (nodeId: string) => void;
}

interface QaTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model?: string;
  tokens?: number;
  autoApplied?: boolean;
}

const FREE_MODELS: { id: FreeAiModelId; label: string; hint: string }[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Free)',
    hint: 'Balanced reasoning for code, JSON & HTTP fixes',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (Free)',
    hint: 'Ultra-fast diagnostics for quick parameter fixes',
  },
];

const QUICK_QUESTIONS = [
  'Why did this error happen?',
  'Explain the root cause & fix automatically',
  'How do I prevent this input error?',
];

export const AiErrorFixModal: React.FC<AiErrorFixModalProps> = ({
  isOpen,
  workflow,
  issues,
  nodeResults,
  contextMode,
  focusNodeId,
  onClose,
  onApplyFix,
  onForcePublish,
  onFocusNode,
}) => {
  const [selectedModel, setSelectedModel] = useState<FreeAiModelId>('gemini-4-hydrogen');
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [fixResult, setFixResult] = useState<AiFixResult | null>(null);
  const [lastUsage, setLastUsage] = useState<{ totalTokens: number; durationMs: number } | null>(
    null
  );
  const [questionInput, setQuestionInput] = useState('');
  const [qaHistory, setQaHistory] = useState<QaTurn[]>([]);

  useEffect(() => {
    if (isOpen) {
      setApiError(null);
      setFixResult(null);
      setLastUsage(null);
      setQuestionInput('');
      setQaHistory([]);
    }
  }, [isOpen, workflow.id, focusNodeId]);

  if (!isOpen) return null;

  const failingNodeId =
    focusNodeId ||
    issues.find((i) => i.source === 'runtime' && i.nodeId)?.nodeId ||
    issues.find((i) => i.nodeId)?.nodeId;

  const failingRuntime = failingNodeId ? nodeResults[failingNodeId] : undefined;
  const sampleInput =
    failingRuntime?.inputItems && failingRuntime.inputItems.length > 0
      ? failingRuntime.inputItems.slice(0, 3)
      : undefined;

  const callFixEndpoint = async (userQuestion?: string) => {
    const compactWorkflow = {
      ...workflow,
      nodes: workflow.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        name: n.name,
        disabled: n.disabled,
        parameters: n.parameters,
      })),
    };
    const { data } = await fetchJsonSafe<{
      fix?: AiFixResult;
      model?: string;
      usage?: { totalTokens?: number };
      durationMs?: number;
      error?: string;
    }>('/api/ai/fix-workflow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: selectedModel,
        workflow: compactWorkflow,
        issues,
        failingNodeId,
        errorMessage: failingRuntime?.error || issues[0]?.message,
        sampleInput,
        ...(userQuestion ? { userQuestion } : {}),
        previousHistory: qaHistory.map((m) => ({ role: m.role, text: m.text })),
      }),
    });
    if (!data.fix) {
      throw new Error(data.error || 'Failed to analyze workflow issues.');
    }
    const totalTokens = Number(data.usage?.totalTokens ?? 0);
    const usedModel = String(data.model || selectedModel);
    recordFreeAiUsage(usedModel, totalTokens);
    return {
      fix: data.fix,
      totalTokens,
      durationMs: Number(data.durationMs ?? 0),
      usedModel,
    };
  };

  const runDiagnosis = async () => {
    setLoading(true);
    setApiError(null);
    setFixResult(null);
    try {
      const { fix, totalTokens, durationMs } = await callFixEndpoint();
      setFixResult(fix);
      setLastUsage({ totalTokens, durationMs });
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'AI diagnosis failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleAskQuestion = async (promptOverride?: string, autoApply = false) => {
    const q = (promptOverride ?? questionInput).trim();
    if (!q || asking || loading) return;

    setAsking(true);
    setApiError(null);
    if (!promptOverride) setQuestionInput('');

    const userTurn: QaTurn = {
      id: `qa_u_${Date.now()}`,
      role: 'user',
      text: q,
    };
    setQaHistory((prev) => [...prev, userTurn]);

    try {
      const { fix, totalTokens, durationMs, usedModel } = await callFixEndpoint(q);
      setFixResult(fix);
      setLastUsage({ totalTokens, durationMs });

      let didAutoApply = false;
      if (autoApply && fix.canAutoFix) {
        onApplyFix(fix, { rerunAfter: false });
        didAutoApply = true;
      }

      const aiTurn: QaTurn = {
        id: `qa_a_${Date.now() + 1}`,
        role: 'assistant',
        text: fix.answer || fix.diagnosis,
        model: usedModel,
        tokens: totalTokens,
        autoApplied: didAutoApply,
      };
      setQaHistory((prev) => [...prev, aiTurn]);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Could not answer question.');
    } finally {
      setAsking(false);
    }
  };

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const hasExecutableNodes = workflow.nodes.some((n) => n.type !== 'sticky_note');

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] rounded-xl bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#283042] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between gap-4 bg-slate-50/70 dark:bg-[#11151E]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/25">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {contextMode === 'publish'
                  ? 'Pre-Publish Check & AI Error Fixer'
                  : 'AI Workflow Error Fixer'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {errorCount} {errorCount === 1 ? 'error' : 'errors'} · {warningCount}{' '}
                {warningCount === 1 ? 'warning' : 'warnings'} · Built-in free Gemini models
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close AI fixer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Detected Issues List */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Detected Issues
            </div>
            {issues.length === 0 ? (
              <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/8 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>No blocking issues found. Workflow is ready to publish.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#262D3D] rounded-lg border border-slate-200 dark:border-[#262D3D] overflow-hidden">
                {issues.map((issue) => (
                  <div
                    key={issue.id}
                    className="px-3.5 py-2.5 bg-white dark:bg-[#0D1017] flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {issue.severity === 'error' ? (
                        <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs text-slate-800 dark:text-slate-200 break-words">
                          {issue.message}
                        </p>
                        <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                          {issue.source === 'runtime' ? 'Runtime error' : 'Validation check'}
                          {issue.nodeName ? ` · ${issue.nodeName}` : ''}
                        </p>
                      </div>
                    </div>
                    {issue.nodeId && onFocusNode && (
                      <button
                        onClick={() => {
                          onFocusNode(issue.nodeId!);
                          onClose();
                        }}
                        className="text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline shrink-0 cursor-pointer"
                      >
                        Inspect
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Free Model Selector & Generate Button */}
          {issues.length > 0 && (
            <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#11151E] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Free AI Model
                  </label>
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value as FreeAiModelId)}
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:border-violet-500"
                  >
                    {FREE_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {FREE_MODELS.find((m) => m.id === selectedModel)?.hint}
                  </p>
                </div>

                <button
                  onClick={runDiagnosis}
                  disabled={loading || asking}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  {loading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wrench className="w-3.5 h-3.5" />
                  )}
                  {loading ? 'Analyzing...' : fixResult ? 'Re-Analyze with AI' : 'Generate AI Fix'}
                </button>
              </div>
            </div>
          )}

          {apiError && (
            <div className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
              {apiError}
            </div>
          )}

          {/* Proposed Fix Result */}
          {fixResult && (
            <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 dark:bg-violet-500/8 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-violet-700 dark:text-violet-300">
                  AI Diagnosis & Proposed Patch
                </span>
                {lastUsage && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {lastUsage.totalTokens} tokens · {lastUsage.durationMs} ms
                  </span>
                )}
              </div>

              <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                {fixResult.diagnosis}
              </p>

              <div className="p-3 rounded-lg bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] space-y-2">
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {fixResult.fixSummary}
                </div>

                {fixResult.addTriggerType && (
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    + Add trigger node: {fixResult.addTriggerType}
                  </div>
                )}

                {fixResult.connectEdge?.sourceId && fixResult.connectEdge?.targetId && (
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                    + Wire connection: {fixResult.connectEdge.sourceId} →{' '}
                    {fixResult.connectEdge.targetId}
                  </div>
                )}

                {fixResult.nodeFixes.map((nf) => {
                  const targetNode = workflow.nodes.find((n) => n.id === nf.nodeId);
                  return (
                    <div
                      key={nf.nodeId}
                      className="pt-2 border-t border-slate-100 dark:border-[#1E2534] text-[11px]"
                    >
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Patch: {targetNode?.name || nf.nodeId}
                      </div>
                      <pre className="mt-1 p-2 rounded bg-slate-50 dark:bg-[#141821] text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-40">
                        {JSON.stringify(nf.parametersPatch, null, 2)}
                      </pre>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Ask Question Section (Ask Why &/or Automatic Fix) */}
          {(issues.length > 0 || qaHistory.length > 0) && (
            <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#11151E] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Ask a Question or Request Automatic Fix
                  </h3>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Ask why or customize fix
                </span>
              </div>

              {/* Quick Question Shortcuts */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    onClick={() => handleAskQuestion(q, q.includes('automatically'))}
                    disabled={asking || loading}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017] text-slate-700 dark:text-slate-300 hover:border-violet-500/50 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-55 transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>

              {/* Conversation History */}
              {qaHistory.length > 0 && (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {qaHistory.map((turn) => (
                    <div
                      key={turn.id}
                      className={`p-3 rounded-lg text-xs leading-relaxed ${
                        turn.role === 'user'
                          ? 'bg-white dark:bg-[#171C27] border border-slate-200 dark:border-[#2B3345] text-slate-900 dark:text-slate-100'
                          : 'bg-violet-500/8 border border-violet-500/25 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {turn.role === 'user' ? (
                            <>
                              <MessageSquare className="w-3 h-3" />
                              You
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3 h-3 text-violet-500" />
                              AI Explanation
                            </>
                          )}
                        </span>
                        {turn.role === 'assistant' && (
                          <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                            {turn.autoApplied ? 'Auto-fixed · ' : ''}
                            {typeof turn.tokens === 'number' ? `${turn.tokens} tokens` : ''}
                          </span>
                        )}
                      </div>
                      <p className="whitespace-pre-wrap">{turn.text}</p>
                    </div>
                  ))}
                </div>
              )}

              {/* Question Input + Actions */}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleAskQuestion(undefined, false);
                    }
                  }}
                  placeholder="Ask why this happened or how you want it fixed..."
                  disabled={asking || loading}
                  className="flex-1 px-3 py-2 text-xs bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleAskQuestion(undefined, false)}
                    disabled={!questionInput.trim() || asking || loading}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#283042] bg-white dark:bg-[#141821] text-slate-800 dark:text-slate-200 hover:border-violet-500/50 hover:text-violet-600 dark:hover:text-violet-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {asking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Ask Why
                  </button>
                  <button
                    onClick={() =>
                      handleAskQuestion(
                        questionInput.trim() || 'Explain why this happened and automatically fix it',
                        true
                      )
                    }
                    disabled={asking || loading}
                    title="Ask AI and apply the generated patch automatically"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {asking ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wrench className="w-3.5 h-3.5" />
                    )}
                    Auto-Fix
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#11151E] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {contextMode === 'publish' && onForcePublish && hasExecutableNodes && (
              <button
                onClick={() => {
                  onForcePublish();
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#283042] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer"
              >
                <Rocket className="w-3.5 h-3.5" />
                Publish Anyway
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              Close
            </button>

            {fixResult && fixResult.canAutoFix && (
              <>
                <button
                  onClick={() => {
                    onApplyFix(fixResult, { rerunAfter: false });
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium border border-violet-500/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Apply Fix
                </button>
                {contextMode === 'publish' ? (
                  <button
                    onClick={() => {
                      onApplyFix(fixResult, { publishAfter: true });
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    Apply & Publish
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      onApplyFix(fixResult, { rerunAfter: true });
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Apply & Retest
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
