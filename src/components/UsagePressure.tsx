import React, { useMemo, useState } from 'react';
import { formatQuota } from '../data/usagePlans';
import type { WorkspaceCreatorSummary } from '../types/workflow';

const usageMetrics = [
  { key: 'dailyExecutions', limit: 'dailyExecutionsLimit', label: 'Daily runs' },
  { key: 'dailyAiRequests', limit: 'dailyAiRequestsLimit', label: 'Daily AI requests' },
  { key: 'monthlyAiTokens', limit: 'monthlyAiTokensLimit', label: 'Monthly AI tokens' },
] as const;

type UsageMetric = typeof usageMetrics[number]['key'];
export function quotaPercentage(used: number, limit: number): number {
  return limit > 0 ? Math.floor(100 * used / limit) : 0;
}

function peakQuota(row: WorkspaceCreatorSummary) {
  return Math.max(...usageMetrics.map(({ key, limit }) => quotaPercentage(row.usage[key], row.limits[limit])));
}

export function UsagePressure({ creators }: { creators: WorkspaceCreatorSummary[] }) {
  const [order, setOrder] = useState<'pressure' | UsageMetric>('pressure');
  const [threshold, setThreshold] = useState(0);
  const [search, setSearch] = useState('');
  const rows = useMemo(() => creators.map((creator) => ({ creator, peak: peakQuota(creator) })), [creators]);
  const visible = rows.filter(({ creator, peak }) => peak >= threshold &&
    `${creator.name} ${creator.email}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((left, right) => order === 'pressure' ? right.peak - left.peak : right.creator.usage[order] - left.creator.usage[order]);
  const selectClass = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-[#262D3D] dark:bg-[#141821]';

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#262D3D] dark:bg-[#141821]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Usage leaders & quota pressure</h2>
          <p className="text-xs text-slate-500">{rows.filter(({ peak }) => peak >= 100).length} at or over quota · {rows.filter(({ peak }) => peak >= 80 && peak < 100).length} near quota</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input className={selectClass} type="search" aria-label="Search usage accounts" placeholder="Search accounts" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select className={selectClass} aria-label="Sort usage accounts" value={order} onChange={(event) => setOrder(event.target.value as typeof order)}>
            <option value="pressure">Highest quota usage</option>
            <option value="dailyExecutions">Most daily runs</option>
            <option value="dailyAiRequests">Most daily AI requests</option>
            <option value="monthlyAiTokens">Most monthly AI tokens</option>
          </select>
          <select className={selectClass} aria-label="Filter quota pressure" value={threshold} onChange={(event) => setThreshold(Number(event.target.value))}>
            <option value={0}>All accounts</option><option value={80}>Near or over quota</option><option value={100}>At or over quota</option>
          </select>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {usageMetrics.map(({ key, label }) => {
          const top = creators.reduce<WorkspaceCreatorSummary | undefined>((current, row) => row.usage[key] > (current?.usage[key] ?? 0) ? row : current, undefined);
          return <div key={key} className="rounded-lg bg-slate-50 p-3 text-xs dark:bg-[#0D1017]">
            <p className="text-slate-500">Most {label.toLowerCase()}</p>
            <p className="mt-1 font-semibold">{top ? `${top.name} · ${top.usage[key].toLocaleString()}` : 'No usage recorded'}</p>
          </div>;
        })}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="text-slate-500"><tr><th className="py-2">Account</th>{usageMetrics.map(({ key, label }) => <th className="py-2" key={key}>{label}</th>)}<th className="py-2">Quota status</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-[#262D3D]">
            {visible.map(({ creator, peak }) => <tr key={creator.userId}>
              <td className="py-2"><strong>{creator.name}</strong><p className="text-slate-500">{creator.email}</p></td>
              {usageMetrics.map(({ key, limit }) => <td className="py-2 tabular-nums" key={key}>{creator.usage[key].toLocaleString()} / {formatQuota(creator.limits[limit])}</td>)}
              <td className={`py-2 font-medium ${peak >= 100 ? 'text-red-600 dark:text-red-400' : peak >= 80 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
                {creator.limits.dailyExecutionsLimit === 0 ? 'Unlimited' : peak >= 100 ? `At or over quota (${peak}%)` : peak >= 80 ? `Near quota (${peak}%)` : `${peak}%`}
              </td>
            </tr>)}
            {visible.length === 0 && <tr><td colSpan={5} className="py-4 text-slate-500">No accounts match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
