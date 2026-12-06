import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { formatQuota } from '../data/usagePlans';
import type { PlanLimits, UserUsageCounters } from '../types/workflow';

interface AiUsageSidebarCardProps {
  authToken: string;
  collapsed: boolean;
  onOpenInsights: () => void;
}

export const AiUsageSidebarCard: React.FC<AiUsageSidebarCardProps> = ({ authToken, collapsed, onOpenInsights }) => {
  const [snapshot, setSnapshot] = useState<{ usage: UserUsageCounters; limits: PlanLimits }>();
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/workspace/usage', {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        });
        if (response.ok) setSnapshot(await response.json());
      } catch {
        // Keep the last reading during transient network errors.
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 6000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [authToken]);

  const used = snapshot?.usage.dailyAiRequests;
  const limit = snapshot?.limits.dailyAiRequestsLimit;
  const label = limit === undefined ? 'Loading' : `${used?.toLocaleString()} / ${formatQuota(limit)}`;
  const percentage = limit && used !== undefined ? Math.min(100, used / limit * 100) : 0;

  return (
    <button
      type="button"
      onClick={onOpenInsights}
      title={`Free AI Usage · Daily Quota · ${label}`}
      aria-label={`Free AI Usage, daily quota ${label}. Open Insights`}
      className={`mx-2.5 mt-2 flex w-[calc(100%-1.25rem)] items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-left hover:border-violet-400 dark:border-[#242B3A] dark:bg-[#0D1017] ${collapsed ? 'justify-center' : ''}`}
    >
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-500" />
      {!collapsed && (
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-x-1 text-[11px]">
            <span className="font-semibold">Free AI Usage</span>
            <span className="tabular-nums text-slate-500 dark:text-slate-400">{label}</span>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
            <span>Daily quota</span>
            {!!limit && <div className="h-1 flex-1 rounded-full bg-slate-200 dark:bg-slate-700"><div className={`h-1 rounded-full ${percentage >= 80 ? 'bg-amber-500' : 'bg-violet-500'}`} style={{ width: `${percentage}%` }} /></div>}
          </div>
        </div>
      )}
    </button>
  );
};
