import React, { useState } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import { AiUsageStats } from '../types/workflow';

interface AiUsageSidebarCardProps {
  usage: AiUsageStats;
  collapsed: boolean;
  onResetUsage: () => void;
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1000000) return `${(tokens / 1000000).toFixed(1)}M`;
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

export const AiUsageSidebarCard: React.FC<AiUsageSidebarCardProps> = ({
  usage,
  collapsed,
  onResetUsage,
}) => {
  const [expanded, setExpanded] = useState(false);

  const pct = Math.min(
    100,
    Math.round((usage.totalRequests / Math.max(1, usage.dailyLimitRequests)) * 100)
  );
  const hydrogen = usage.byModel['gemini-4-hydrogen'];
  const flashLite = usage.byModel['gemini-3.1-flash-lite'];

  if (collapsed) {
    return (
      <div className="px-2.5 pb-2">
        <button
          onClick={() => setExpanded((v) => !v)}
          title={`Free AI Usage: ${usage.totalRequests}/${usage.dailyLimitRequests} reqs · ${formatCompactTokens(usage.totalTokens)} tokens today`}
          className="w-full flex flex-col items-center justify-center py-2 px-1 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50 dark:bg-[#0D1017] hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          <span className="text-[10px] font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300 mt-1">
            {usage.totalRequests}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="px-2.5 pb-2">
      <div className="rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/80 dark:bg-[#0D1017] p-2.5">
        <button
          onClick={() => setExpanded((v) => !v)}
          className="w-full text-left cursor-pointer group"
          title="Toggle per-model free Gemini usage details"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
              <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              Free AI Usage
            </span>
            <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {usage.totalRequests}/{usage.dailyLimitRequests}
            </span>
          </div>

          <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#1E2534] overflow-hidden">
            <div
              style={{ width: `${pct}%` }}
              className={`h-full transition-[width] duration-300 ${
                pct >= 85
                  ? 'bg-amber-500'
                  : 'bg-violet-600 dark:bg-violet-500'
              }`}
            />
          </div>

          <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span>Free Gemini models</span>
            <span className="font-mono">{formatCompactTokens(usage.totalTokens)} tok</span>
          </div>
        </button>

        {expanded && (
          <div className="mt-2.5 pt-2 border-t border-slate-200 dark:border-[#242B3A] space-y-1.5">
            <div className="flex items-center justify-between text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
              <span className="truncate">Gemini 4 Hydrogen</span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                {hydrogen.requests} req · {formatCompactTokens(hydrogen.tokens)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
              <span className="truncate">Gemini 3.1 Flash Lite</span>
              <span className="font-mono text-slate-500 dark:text-slate-400">
                {flashLite.requests} req · {formatCompactTokens(flashLite.tokens)}
              </span>
            </div>
            <div className="pt-1 flex items-center justify-between">
              <span className="text-[10px] text-slate-400 dark:text-slate-500">
                Resets daily
              </span>
              <button
                onClick={onResetUsage}
                className="inline-flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                title="Reset today's local usage counter"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Reset
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
