import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Clock, KeyRound, Sparkles } from 'lucide-react';
import { formatQuota } from '../data/usagePlans';
import { formatResetCountdown, type FreeAiPoolSnapshot } from '../data/freeAiModels';
import type { PlanLimits, UserUsageCounters } from '../types/workflow';

interface AiUsageSidebarCardProps {
  authToken: string;
  collapsed: boolean;
  onOpenInsights: () => void;
  onOpenCredentials: () => void;
}

interface UsageApiResponse {
  usage: UserUsageCounters;
  limits: PlanLimits;
  freeAiPool?: FreeAiPoolSnapshot;
}

export const AiUsageSidebarCard: React.FC<AiUsageSidebarCardProps> = ({
  authToken,
  collapsed,
  onOpenInsights,
  onOpenCredentials,
}) => {
  const [snapshot, setSnapshot] = useState<UsageApiResponse>();
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(undefined);
    const refresh = async () => {
      try {
        const response = await fetch('/api/workspace/usage', {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        });
        if (response.ok) {
          const next=await response.json();
          if(!controller.signal.aborted)setSnapshot(next);
        }
      } catch {
        // Keep the last reading during transient network errors.
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 8000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [authToken]);

  const pool = snapshot?.freeAiPool;
  const planUsed = snapshot?.usage.dailyAiRequests ?? 0;
  const planLimit = snapshot?.limits.dailyAiRequestsLimit;
  const planExhausted = Boolean(planLimit && planLimit > 0 && planUsed >= planLimit);
  const allExhausted = Boolean(pool?.allExhausted || planExhausted);

  useEffect(() => {
    if (!allExhausted && !expanded) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [allExhausted, expanded]);

  // Show only the current account's persisted plan counter, not summed model telemetry.
  const totalUsed = planUsed;
  const totalLimit = planLimit;
  const label =
    totalLimit === undefined
      ? 'Loading'
      : `${totalUsed.toLocaleString()} / ${formatQuota(totalLimit)}`;
  const percentage =
    totalLimit && totalLimit > 0 ? Math.min(100, (totalUsed / totalLimit) * 100) : 0;

  const resetCountdown = pool?.nextResetAt
    ? formatResetCountdown(pool.nextResetAt, nowMs)
    : '24h 0m';
  const nextResetClock = pool?.nextResetAt
    ? new Date(pool.nextResetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '00:00';
  const activeModelLabel = pool?.activeModel?.label;
  const activeModelId = pool?.activeModel?.id;

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={allExhausted ? onOpenCredentials : onOpenInsights}
        title={
          allExhausted
            ? `Free AI Usage · ${label} · ${planExhausted || pool?.planQuotaExhausted ? 'Account quota reached' : 'Models unavailable'}`
            : `Free AI Usage · ${activeModelLabel || 'Personal OpenRouter'} · ${label}`
        }
        aria-label={`Free AI Usage, daily quota ${label}`}
        className={`mx-2.5 mt-2 flex w-[calc(100%-1.25rem)] items-center justify-center rounded-lg border px-2 py-1.5 transition-colors cursor-pointer ${
          allExhausted
            ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400'
            : 'border-slate-200 bg-slate-50 hover:border-violet-400 dark:border-[#242B3A] dark:bg-[#0D1017]'
        }`}
      >
        <Sparkles className={`h-3.5 w-3.5 shrink-0 ${allExhausted ? 'text-amber-500' : 'text-violet-500'}`} />
      </button>
    );
  }

  return (
    <div
      className={`mx-2.5 mt-2 rounded-lg border p-2 text-left transition-colors ${
        allExhausted
          ? 'border-amber-500/45 bg-amber-500/10 dark:border-amber-500/40 dark:bg-amber-950/25'
          : 'border-slate-200 bg-slate-50 dark:border-[#242B3A] dark:bg-[#0D1017]'
      }`}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={onOpenInsights}
          className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer group"
        >
          <Sparkles
            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
              allExhausted ? 'text-amber-500' : 'text-violet-500'
            }`}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-x-1 text-[11px]">
              <span className="font-semibold text-slate-900 dark:text-slate-100 group-hover:text-violet-600 dark:group-hover:text-violet-400">
                Free AI Usage
              </span>
              <span className="tabular-nums text-[10px] text-slate-500 dark:text-slate-400">
                {label}
              </span>
            </div>

            <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
              <span className="truncate">
                {allExhausted
                  ? planExhausted || pool?.planQuotaExhausted ? 'Your account quota reached' : 'AI models unavailable or exhausted'
                  : activeModelLabel
                  ? `Active: ${activeModelLabel}`
                  : 'Personal OpenRouter'}
              </span>
            </div>

            {!!totalLimit && (
              <div className="mt-1 h-1 w-full rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-1 rounded-full transition-all ${
                    allExhausted
                      ? 'bg-red-500'
                      : percentage >= 80
                      ? 'bg-amber-500'
                      : 'bg-violet-500'
                  }`}
                  style={{ width: `${allExhausted ? 100 : percentage}%` }}
                />
              </div>
            )}
          </div>
        </button>

        {pool && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            title="Show personal free router activity"
            aria-label="Toggle free-tier AI model pool details"
            className="mt-0.5 rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>

      {/* Exhausted notice + reset countdown + API Credential CTA */}
      {allExhausted && (
        <div className="mt-2 space-y-1.5 border-t border-amber-500/25 pt-2">
          <div className="flex items-center gap-1.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
            <Clock className="h-3 w-3 shrink-0" />
            <span>
              Resets in <strong className="tabular-nums">{resetCountdown}</strong> ({nextResetClock})
            </span>
          </div>
          <p className="text-[10px] leading-snug text-slate-700 dark:text-slate-300">
            {planExhausted || pool?.planQuotaExhausted ? 'Your account quota is exhausted. Wait for the quota reset or review your Usage Plan.' : 'The configured AI models are unavailable or exhausted. Connect your own OpenRouter account or review its provider quota.'}
          </p>
          <button
            type="button"
            onClick={onOpenCredentials}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-2 py-1.5 text-[10px] font-semibold text-white hover:bg-[#1D4ED8] transition-colors cursor-pointer"
          >
            <KeyRound className="h-3 w-3" />
            Configure API Credential
          </button>
        </div>
      )}

      {/* Expandable multi-model waterfall list */}
      {expanded && pool && (
        <div className="mt-2 space-y-1.5 border-t border-slate-200 pt-2 dark:border-[#242B3A]">
          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
            <span>Local model activity (not provider quota) · {pool.availableCount}/{pool.configuredCount}</span>
            <span className="tabular-nums">Reset: {resetCountdown}</span>
          </div>
          <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
            {pool.models.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-1.5 rounded px-1.5 py-1 text-[10px] bg-white/80 dark:bg-[#141821]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      m.status === 'available'
                        ? activeModelId === m.id
                          ? 'bg-emerald-500'
                          : 'bg-sky-500'
                        : m.configured
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                    {m.label}
                  </span>
                </div>
                <span className="shrink-0 tabular-nums text-[9px] text-slate-500 dark:text-slate-400">
                  {!m.configured
                    ? 'No key'
                    : m.status === 'exhausted'
                    ? 'Full'
                    : `${m.used}/${m.limit}`}
                </span>
              </div>
            ))}
          </div>
          {!allExhausted && (
            <button
              type="button"
              onClick={onOpenCredentials}
              className="inline-flex w-full items-center justify-center gap-1 rounded border border-slate-200 px-2 py-1 text-[10px] font-medium text-slate-600 hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-[#60A5FA] dark:border-[#262D3D] dark:text-slate-300 cursor-pointer"
            >
              <KeyRound className="h-3 w-3" />
              Add own API Credential
            </button>
          )}
        </div>
      )}
    </div>
  );
};
