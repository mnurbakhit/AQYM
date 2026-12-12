import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Gauge,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Server,
  Users,
  Zap,
} from 'lucide-react';
import { formatQuota, USAGE_PLAN_CATALOG, USAGE_PLAN_MAP, resolvePlanLimits } from '../data/usagePlans';
import { SUPPORT_TIER_LABELS } from '../data/support';
import { quotaPercentage, UsagePressure } from './UsagePressure';
import {
  AuthUser,
  ExecutionRecord,
  PlanLimits,
  UsagePlanDefinition,
  UsagePlanId,
  UserUsageCounters,
  Workflow,
  WorkflowLogEntry,
  WorkspaceCreatorSummary,
} from '../types/workflow';
import { NodeIcon } from './NodeIcon';

interface InsightsSummaryResponse {
  currentUser: AuthUser;
  currentPlan: UsagePlanId | null;
  limits: PlanLimits;
  usage: UserUsageCounters;
  plans: UsagePlanDefinition[];
  creators: WorkspaceCreatorSummary[];
}

interface InsightsViewProps {
  workflows: Workflow[];
  executions: ExecutionRecord[];
  logs: WorkflowLogEntry[];
  isSignedIn: boolean;
  authToken?: string | null;
  currentUser?: AuthUser | null;
  onOpenWorkflow: (id: string) => void;
  onFixWorkflowError?: (workflowId: string, nodeId?: string) => void;
  onOpenAuth: () => void;
  canExportCsv?: boolean;
  onOpenSupport: () => void;
}

type InsightsTab = 'overview' | 'creators' | 'plans';
type TimeWindow = '24h' | '7d' | '30d' | 'all';
type ModeFilter = 'all' | 'manual' | 'schedule' | 'webhook' | 'payment' | 'single_node';

function formatIntervalLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const mins = Math.round(seconds / 60);
  return `${mins} min`;
}

function getQuotaBarColor(pct: number): string {
  if (pct >= 100) return 'bg-red-500';
  if (pct >= 80) return 'bg-amber-500';
  return 'bg-emerald-500';
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  workflows,
  executions,
  logs,
  isSignedIn,
  authToken,
  currentUser,
  onOpenWorkflow,
  onFixWorkflowError,
  onOpenAuth,
  canExportCsv = true,
  onOpenSupport,
}) => {
  const [activeTab, setActiveTab] = useState<InsightsTab>('overview');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [summary, setSummary] = useState<InsightsSummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [switchingPlanKey, setSwitchingPlanKey] = useState<string | null>(null);
  const [planNotice, setPlanNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [javascriptUsage,setJavascriptUsage]=useState<{allowed:boolean;reason:string;dailyLimit?:number;usedToday?:number;planId?:string}|null>(null);
  useEffect(()=>{
    setJavascriptUsage(null);
    if(!authToken)return;
    const controller=new AbortController();
    const load=async()=>{try{
      const r=await fetch('/api/code/permission',{headers:{Authorization:`Bearer ${authToken}`},signal:controller.signal,cache:'no-store'});
      if(r.ok){const v=await r.json();if(!controller.signal.aborted)setJavascriptUsage(v);}
    }catch{}};
    void load();const timer=setInterval(load,15000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[authToken]);
  const loadInsightsSummary = useCallback(async () => {
    if (!authToken) {
      setSummary(null);
      return;
    }
    setLoadingSummary(true);
    try {
      const res = await fetch('/api/insights/summary', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as InsightsSummaryResponse;
      setSummary(data);
    } catch {
      // Keep local metrics visible if network fails
    } finally {
      setLoadingSummary(false);
    }
  }, [authToken]);

  useEffect(() => {
    loadInsightsSummary();
  }, [loadInsightsSummary]);

  const handleChangePlan = async (planId: UsagePlanId, targetUserId?: string) => {
    if (!authToken) {
      onOpenAuth();
      return;
    }
    const opKey = `${targetUserId || 'self'}:${planId}`;
    setSwitchingPlanKey(opKey);
    setPlanNotice(null);
    try {
      const res = await fetch('/api/workspace/plan', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          plan: planId,
          ...(targetUserId ? { targetUserId } : {}),
        }),
      });
      const json = (await res.json()) as {
        user?: AuthUser;
        summary?: InsightsSummaryResponse;
        error?: string;
      };
      if (!res.ok) {
        setPlanNotice({
          type: 'error',
          text: json.error || 'Could not update usage limits plan.',
        });
        return;
      }
      if (json.summary) {
        setSummary(json.summary);
      } else {
        await loadInsightsSummary();
      }
      setPlanNotice({
        type: 'success',
        text: `Updated usage limits plan to ${json.summary?.plans.find((plan) => plan.id === planId)?.name ?? planId}.`,
      });
    } catch {
      setPlanNotice({
        type: 'error',
        text: 'Network error while updating plan.',
      });
    } finally {
      setSwitchingPlanKey(null);
    }
  };

  const activePlanId = currentUser?.role === 'super_admin' ? null : summary?.currentPlan ?? currentUser?.plan ?? 'free';
  const activePlanDef = activePlanId ? summary?.plans.find(({ id }) => id === activePlanId) ?? USAGE_PLAN_MAP[activePlanId] ?? USAGE_PLAN_MAP.free : null;
  const activeLimits: PlanLimits =
    summary?.limits || resolvePlanLimits(activePlanId, currentUser?.customLimits, undefined, currentUser?.role === 'super_admin');

  const effectiveDailyRuns = summary?.usage.dailyExecutions ?? executions.length;
  const effectiveDailyAiReq = summary?.usage.dailyAiRequests ?? 0;
  const effectiveMonthlyAiTokens = summary?.usage.monthlyAiTokens ?? 0;

  const filteredWorkflows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter((wf) => {
      const creator = (wf.createdByName || currentUser?.name || '').toLowerCase();
      return (
        wf.name.toLowerCase().includes(q) ||
        creator.includes(q) ||
        (wf.flowType || 'standard').toLowerCase().includes(q)
      );
    });
  }, [workflows, searchQuery, currentUser?.name]);

  const filteredExecutions = useMemo(() => {
    const now = Date.now();
    const cutoffMs =
      timeWindow === '24h'
        ? now - 24 * 60 * 60 * 1000
        : timeWindow === '7d'
        ? now - 7 * 24 * 60 * 60 * 1000
        : timeWindow === '30d'
        ? now - 30 * 24 * 60 * 60 * 1000
        : 0;
    const q = searchQuery.trim().toLowerCase();
    const wfMap = new Map(workflows.map((w) => [w.id, w]));

    return executions.filter((ex) => {
      if (cutoffMs > 0 && new Date(ex.startedAt).getTime() < cutoffMs) return false;
      if (modeFilter !== 'all' && ex.mode !== modeFilter) return false;
      if (q) {
        const wf = wfMap.get(ex.workflowId);
        const creator = (
          ex.triggeredByName ||
          wf?.createdByName ||
          currentUser?.name ||
          ''
        ).toLowerCase();
        if (
          !ex.workflowName.toLowerCase().includes(q) &&
          !creator.includes(q) &&
          !ex.mode.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [executions, timeWindow, modeFilter, searchQuery, workflows, currentUser?.name]);

  const stats = useMemo(() => {
    const total = filteredExecutions.length;
    const succeeded = filteredExecutions.filter((e) => e.status === 'success').length;
    const failed = total - succeeded;
    const successRate = total > 0 ? Math.round((succeeded / total) * 100) : 100;
    const durations = filteredExecutions.map((e) => e.durationMs).sort((a, b) => a - b);
    const avgMs =
      total > 0 ? Math.round(durations.reduce((acc, d) => acc + d, 0) / total) : 0;
    const p95Ms =
      total > 0 ? durations[Math.min(total - 1, Math.floor(total * 0.95))] : 0;
    const backgroundRuns = filteredExecutions.filter(
      (e) => e.mode === 'schedule' || e.mode === 'webhook' || e.mode === 'payment'
    ).length;
    const publishedCount = workflows.filter((w) => w.active).length;

    const byMode: Record<'manual' | 'schedule' | 'webhook' | 'payment' | 'single_node', number> = {
      manual: 0,
      schedule: 0,
      webhook: 0,
      single_node: 0,
      payment: 0,
    };
    for (const ex of filteredExecutions) {
      byMode[ex.mode] = (byMode[ex.mode] || 0) + 1;
    }

    return {
      total,
      succeeded,
      failed,
      successRate,
      avgMs,
      p95Ms,
      backgroundRuns,
      publishedCount,
      byMode,
      estimatedMinutesSaved: succeeded * 4,
    };
  }, [filteredExecutions, workflows]);

  const recentChartRuns = useMemo(() => {
    const slice = filteredExecutions.slice(0, 20).reverse();
    const maxDur = Math.max(100, stats.p95Ms, ...slice.map((r) => r.durationMs));
    return { slice, maxDur };
  }, [filteredExecutions, stats.p95Ms]);

  const workflowBreakdown = useMemo(() => {
    return filteredWorkflows.map((wf) => {
      const wfRuns = filteredExecutions.filter((e) => e.workflowId === wf.id);
      const ok = wfRuns.filter((e) => e.status === 'success').length;
      const durs = wfRuns.map((r) => r.durationMs).sort((a, b) => a - b);
      const avg =
        wfRuns.length > 0 ? Math.round(durs.reduce((s, d) => s + d, 0) / wfRuns.length) : 0;
      const p95 =
        wfRuns.length > 0 ? durs[Math.min(wfRuns.length - 1, Math.floor(wfRuns.length * 0.95))] : 0;
      const wfErrors = logs.filter((l) => l.workflowId === wf.id && l.level === 'error').length;
      const creatorName = wf.createdByName || currentUser?.name || 'Workspace Builder';
      return {
        workflow: wf,
        creatorName,
        runs: wfRuns.length,
        successRate: wfRuns.length > 0 ? Math.round((ok / wfRuns.length) * 100) : null,
        avgMs: avg,
        p95Ms: p95,
        errorCount: wfErrors,
      };
    });
  }, [filteredWorkflows, filteredExecutions, logs, currentUser?.name]);

  const failureHotspots = useMemo(() => {
    const map = new Map<
      string,
      { workflowId: string; workflowName: string; nodeId?: string; nodeName: string; errors: number; lastError: string }
    >();
    for (const ex of filteredExecutions) {
      if (ex.status !== 'error') continue;
      for (const res of Object.values(ex.nodeResults || {})) {
        if (res.status !== 'error') continue;
        const key = `${ex.workflowId}:${res.nodeId}`;
        const cur = map.get(key) ?? {
          workflowId: ex.workflowId,
          workflowName: ex.workflowName,
          nodeId: res.nodeId,
          nodeName: res.nodeName,
          errors: 0,
          lastError: res.error || ex.errorMessage || 'Execution failed',
        };
        cur.errors += 1;
        cur.lastError = res.error || cur.lastError;
        map.set(key, cur);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.errors - a.errors)
      .slice(0, 5);
  }, [filteredExecutions]);

  const nodeTelemetry = useMemo(() => {
    const map = new Map<
      string,
      { type: string; runs: number; failures: number; totalMs: number }
    >();
    for (const ex of filteredExecutions) {
      for (const res of Object.values(ex.nodeResults || {})) {
        if (res.status === 'skipped') continue;
        const cur = map.get(res.nodeType) ?? {
          type: res.nodeType,
          runs: 0,
          failures: 0,
          totalMs: 0,
        };
        cur.runs += 1;
        if (res.status === 'error') cur.failures += 1;
        cur.totalMs += res.durationMs || 0;
        map.set(res.nodeType, cur);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.runs - a.runs)
      .slice(0, 8);
  }, [filteredExecutions]);

  const creatorsList: WorkspaceCreatorSummary[] = useMemo(() => {
    const base: WorkspaceCreatorSummary[] =
      summary?.creators && summary.creators.length > 0
        ? summary.creators
        : currentUser
        ? [
            {
              userId: currentUser.id,
              name: currentUser.name,
              email: currentUser.email,
              role: currentUser.role,
              status: currentUser.status,
              plan: activePlanId,
              limits: activeLimits,
              usage: {
                dailyDateKey: new Date().toISOString().slice(0, 10),
                dailyExecutions: effectiveDailyRuns,
                dailyAiRequests: effectiveDailyAiReq,
                dailyAiTokens: 0,
                monthKey: new Date().toISOString().slice(0, 7),
                monthlyExecutions: executions.length,
                monthlyAiTokens: effectiveMonthlyAiTokens,
              },
              workflowCount: workflows.length,
              publishedCount: stats.publishedCount,
              totalExecutions: executions.length,
              errorCount: executions.filter((e) => e.status === 'error').length,
              lastActiveAt: executions[0]?.startedAt,
              createdAt: currentUser.createdAt,
            },
          ]
        : [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.plan ?? 'unlimited').toLowerCase().includes(q)
    );
  }, [
    summary?.creators,
    currentUser,
    activePlanId,
    activeLimits,
    effectiveDailyRuns,
    effectiveDailyAiReq,
    executions,
    effectiveMonthlyAiTokens,
    workflows.length,
    stats.publishedCount,
    searchQuery,
  ]);

  const handleExportCsv = () => {
    const headers = [
      'Workflow',
      'Created By',
      'Flow Type',
      'State',
      'Runs',
      'Success Rate (%)',
      'Avg Duration (ms)',
      'P95 Duration (ms)',
      'Log Errors',
    ];
    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '');
      return `"${s.replace(/"/g, '""')}"`;
    };
    const rows = workflowBreakdown.map((row) =>
      [
        row.workflow.name,
        row.creatorName,
        row.workflow.flowType || 'standard',
        row.workflow.active ? 'Published' : 'Draft',
        row.runs,
        row.successRate === null ? '' : row.successRate,
        row.runs === 0 ? '' : row.avgMs,
        row.runs === 0 ? '' : row.p95Ms,
        row.errorCount,
      ]
        .map(escapeCsv)
        .join(',')
    );
    const csv = [headers.map(escapeCsv).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `a2u-insights-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const quotaMeters = [
    ...(javascriptUsage?.dailyLimit!==undefined?[{label:'Daily JavaScript Attempts',used:javascriptUsage.usedToday??0,limit:javascriptUsage.dailyLimit,unit:'attempts'}]:[]),
    {
      label: 'Workflows Created',
      used: workflows.length,
      limit: activeLimits.maxWorkflows,
      unit: 'flows',
    },
    {
      label: 'Active Published Workflows',
      used: stats.publishedCount,
      limit: activeLimits.maxPublishedWorkflows,
      unit: 'live',
    },
    {
      label: 'Daily Executions',
      used: effectiveDailyRuns,
      limit: activeLimits.dailyExecutionsLimit,
      unit: 'runs',
    },
    {
      label: 'Daily AI Requests',
      used: effectiveDailyAiReq,
      limit: activeLimits.dailyAiRequestsLimit,
      unit: 'req',
    },
    {
      label: 'Monthly AI Tokens',
      used: effectiveMonthlyAiTokens,
      limit: activeLimits.monthlyAiTokensLimit,
      unit: 'tokens',
    },
  ];

  const isSuperAdmin = currentUser?.role === 'super_admin';
  const availablePlans = isSuperAdmin
    ? summary?.plans ?? USAGE_PLAN_CATALOG
    : (summary?.plans ?? []).filter(({ id }) => id === activePlanId);

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-[1440px] mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] p-5 md:p-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] mb-1">
              <BarChart3 className="w-4 h-4" />
              <span>Workspace Analytics & Quotas</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Automation Insights
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Execution throughput, latency percentiles, creator attribution, usage limits, and active plan quotas.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {canExportCsv && <button
              onClick={handleExportCsv}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>}
            {isSignedIn && (
              <button
                onClick={loadInsightsSummary}
                disabled={loadingSummary}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-slate-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                {loadingSummary ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] dark:text-[#60A5FA]" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Refresh</span>
              </button>
            )}
            {isSignedIn ? (
              <div className="px-3 py-2 rounded-lg border border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-2 tabular-nums whitespace-nowrap">
                <Server className="w-3.5 h-3.5" />
                <span className="font-medium">
                  {activePlanDef ? `${activePlanDef.name} Plan` : 'Unlimited access'} · {stats.publishedCount}/{formatQuota(activeLimits.maxPublishedWorkflows)} live
                </span>
              </div>
            ) : (
              <button
                onClick={onOpenAuth}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Server className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                <span>Sign in for quota metrics</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-navigation + Interactive Filters */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-[#11151E] border border-slate-200 dark:border-[#262D3D] rounded-xl w-fit">
            {[
              { id: 'overview' as InsightsTab, label: 'Overview & Telemetry', icon: <BarChart3 className="w-3.5 h-3.5" /> },
              { id: 'creators' as InsightsTab, label: 'Creators & Usage Limits', icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'plans' as InsightsTab, label: isSuperAdmin ? 'My Usage' : 'My Plan', icon: <CreditCard className="w-3.5 h-3.5" /> },
            ].filter(({ id }) => isSuperAdmin || id !== 'creators').map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search workflow or creator..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#2563EB] w-48 sm:w-56"
              />
            </div>

            {activeTab === 'overview' && (
              <>
                <select
                  value={timeWindow}
                  onChange={(e) => setTimeWindow(e.target.value as TimeWindow)}
                  aria-label="Filter by timeframe"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <option value="24h">Last 24 hours</option>
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="all">All time</option>
                </select>

                <select
                  value={modeFilter}
                  onChange={(e) => setModeFilter(e.target.value as ModeFilter)}
                  aria-label="Filter by trigger mode"
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <option value="all">All triggers</option>
                  <option value="manual">Manual runs</option>
                  <option value="schedule">Schedules</option>
                  <option value="webhook">Webhooks</option>
                  <option value="payment">Verified payments</option>
                  <option value="single_node">Single-node tests</option>
                </select>
              </>
            )}
          </div>
        </div>

        {planNotice && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
              planNotice.type === 'error'
                ? 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <span>{planNotice.text}</span>
            <button
              onClick={() => setPlanNotice(null)}
              className="text-[11px] underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Executions (Filtered)</span>
              <Activity className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.total}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.backgroundRuns} background trigger runs · ~{stats.estimatedMinutesSaved}m saved
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Success Rate</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.successRate}%
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.succeeded} succeeded · {stats.failed} failed
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Avg / P95 Duration</span>
              <Clock className="w-4 h-4 text-sky-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.avgMs} ms
              <span className="text-xs font-medium text-slate-400 ml-1.5">
                P95 {stats.p95Ms} ms
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Across {workflows.length}/{formatQuota(activeLimits.maxWorkflows)} workflows
            </div>
          </div>

          <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{activePlanDef ? `${activePlanDef.name} Plan Quotas` : 'Unlimited Usage'}</span>
              <Gauge className="w-4 h-4 text-violet-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {effectiveDailyRuns}
              <span className="text-sm font-medium text-slate-400">
                /{formatQuota(activeLimits.dailyExecutionsLimit)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {javascriptUsage && <span className="block">JavaScript attempts: {javascriptUsage.dailyLimit!==undefined ? `${javascriptUsage.usedToday??0}/${javascriptUsage.dailyLimit} today (UTC)` : javascriptUsage.allowed?'Admin policy':'Not available'}{!javascriptUsage.allowed && ` · ${javascriptUsage.reason}`}</span>}
              AI: {effectiveDailyAiReq}/{formatQuota(activeLimits.dailyAiRequestsLimit)} today ·{' '}
              <button
                onClick={() => setActiveTab('plans')}
                className="text-[#2563EB] dark:text-[#60A5FA] hover:underline font-medium cursor-pointer"
              >
                {isSuperAdmin ? 'View Usage' : 'View My Plan'}
              </button>
            </div>
          </div>
        </div>

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && summary && (
          <UsagePressure creators={currentUser?.role === 'super_admin' ? summary.creators : summary.creators.filter(({ userId }) => userId === currentUser?.id)} />
        )}

        {activeTab === 'overview' && (
          <>
            {/* Dual Analytics Row: Latency Chart + Trigger Distribution */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Execution Latency & P95 Baseline
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Duration per run across manual tests and background triggers
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
                      Success
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-red-500 inline-block" />
                      Error
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 border-t border-dashed border-sky-500 inline-block" />
                      P95 ({stats.p95Ms}ms)
                    </span>
                  </div>
                </div>

                {recentChartRuns.slice.length === 0 ? (
                  <div className="h-44 flex items-center justify-center border border-dashed border-slate-200 dark:border-[#262D3D] rounded-lg text-xs text-slate-500 dark:text-slate-400">
                    Run any workflow or adjust filters to inspect execution latency trends.
                  </div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <svg
                      viewBox="0 0 720 170"
                      className="w-full h-44 min-w-[460px]"
                      role="img"
                      aria-label="Execution duration bar chart"
                    >
                      {[0.25, 0.5, 0.75, 1].map((pct) => {
                        const y = 135 - pct * 110;
                        return (
                          <g key={pct}>
                            <line
                              x1="48"
                              y1={y}
                              x2="708"
                              y2={y}
                              stroke="currentColor"
                              className="text-slate-200 dark:text-[#242B3A]"
                              strokeDasharray="3 3"
                            />
                            <text
                              x="42"
                              y={y + 3}
                              textAnchor="end"
                              className="fill-slate-400 text-[9px] font-mono"
                            >
                              {Math.round(recentChartRuns.maxDur * pct)}ms
                            </text>
                          </g>
                        );
                      })}

                      {stats.p95Ms > 0 && (
                        <line
                          x1="48"
                          y1={135 - (stats.p95Ms / recentChartRuns.maxDur) * 110}
                          x2="708"
                          y2={135 - (stats.p95Ms / recentChartRuns.maxDur) * 110}
                          stroke="#0EA5E9"
                          strokeWidth="1.2"
                          strokeDasharray="5 4"
                        />
                      )}

                      {recentChartRuns.slice.map((run, idx) => {
                        const slotW = (708 - 54) / recentChartRuns.slice.length;
                        const barW = Math.min(24, Math.max(8, slotW - 8));
                        const barH = Math.max(
                          6,
                          Math.round((run.durationMs / recentChartRuns.maxDur) * 110)
                        );
                        const x = 54 + idx * slotW + (slotW - barW) / 2;
                        const y = 135 - barH;
                        return (
                          <g key={run.id}>
                            <title>
                              {`${run.workflowName} · ${run.triggeredByName || currentUser?.name || 'User'} · ${run.status} · ${run.durationMs} ms (${run.mode})`}
                            </title>
                            <rect
                              x={x}
                              y={y}
                              width={barW}
                              height={barH}
                              rx="3"
                              className={
                                run.status === 'success'
                                  ? 'fill-emerald-500/85 hover:fill-emerald-400'
                                  : 'fill-red-500/85 hover:fill-red-400'
                              }
                            />
                            <text
                              x={x + barW / 2}
                              y={152}
                              textAnchor="middle"
                              className="fill-slate-400 text-[9px] font-mono"
                            >
                              #{idx + 1}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                )}
              </div>

              {/* Trigger Mode Breakdown & Failure Hotspots */}
              <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Layers className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                    <span>Trigger Distribution</span>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {stats.total} runs
                  </span>
                </div>

                <div className="space-y-3">
                  {(
                    [
                      ['manual', 'Manual Test Runs', 'bg-sky-500'],
                      ['schedule', 'Scheduled Triggers', 'bg-emerald-500'],
                      ['webhook', 'Live Webhook Events', 'bg-[#2563EB]'],
                      ['payment', 'Verified Payments', 'bg-emerald-500'],
                      ['single_node', 'Single-Node Debug', 'bg-violet-500'],
                    ] as const
                  ).map(([key, label, barColor]) => {
                    const count = stats.byMode[key] || 0;
                    const pct = stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
                    return (
                      <div key={key} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-600 dark:text-slate-300">{label}</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#0D1017] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-[#202636]">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                    Failure Hotspots
                  </div>
                  {failureHotspots.length === 0 ? (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      Zero failing nodes in selected timeframe.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {failureHotspots.slice(0, 3).map((item) => (
                        <div
                          key={`${item.workflowId}:${item.nodeId}`}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {item.nodeName} · {item.workflowName}
                            </div>
                            <div className="text-red-500 truncate">{item.lastError}</div>
                          </div>
                          {onFixWorkflowError && (
                            <button
                              onClick={() => onFixWorkflowError(item.workflowId, item.nodeId)}
                              className="px-2 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white font-medium shrink-0 cursor-pointer"
                            >
                              Fix AI
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Grid: Workflow Performance WITH Created By + Node Telemetry */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Workflow Performance & Creators
                  </h2>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {workflowBreakdown.length} workflows
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#11151E] text-slate-500 dark:text-slate-400 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Workflow</th>
                        <th className="py-2.5 px-4 font-medium">Created By</th>
                        <th className="py-2.5 px-4 font-medium">State</th>
                        <th className="py-2.5 px-4 font-medium text-right">Runs</th>
                        <th className="py-2.5 px-4 font-medium text-right">Success</th>
                        <th className="py-2.5 px-4 font-medium text-right">Avg / P95</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#202636]">
                      {workflowBreakdown.map((row) => (
                        <tr
                          key={row.workflow.id}
                          className="hover:bg-slate-50 dark:hover:bg-[#191F2C]"
                        >
                          <td className="py-2.5 px-4">
                            <button
                              onClick={() => onOpenWorkflow(row.workflow.id)}
                              className="font-medium text-slate-900 dark:text-slate-100 hover:text-[#2563EB] dark:hover:text-[#60A5FA] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span className="truncate max-w-[180px]">{row.workflow.name}</span>
                              <ArrowUpRight className="w-3 h-3 opacity-60 shrink-0" />
                            </button>
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {row.creatorName}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-medium ${
                                row.workflow.active
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {row.workflow.active ? 'Published' : 'Draft'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {row.runs}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {row.successRate === null ? '—' : `${row.successRate}%`}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {row.runs === 0 ? '—' : `${row.avgMs} / ${row.p95Ms} ms`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Node Reliability Breakdown */}
              <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA]" />
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Node Telemetry
                    </h2>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">Top steps</span>
                </div>

                <div className="p-4 space-y-3">
                  {nodeTelemetry.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                      No node metrics collected yet.
                    </p>
                  ) : (
                    nodeTelemetry.map((item) => {
                      const avg = Math.round(item.totalMs / item.runs);
                      return (
                        <div
                          key={item.type}
                          className="flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#1B212E] border border-slate-200 dark:border-[#2A3245] flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
                              <NodeIcon
                                type={item.type as Workflow['nodes'][number]['type']}
                                className="w-3.5 h-3.5"
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {item.type.replace(/_/g, ' ')}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                {item.runs} runs · {avg} ms avg
                              </div>
                            </div>
                          </div>
                          {item.failures > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-red-600 dark:text-red-400 tabular-nums shrink-0">
                              <AlertTriangle className="w-3 h-3" />
                              {item.failures}
                            </span>
                          ) : (
                            <span className="text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0">
                              100% ok
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </>
        )}

        {/* CREATORS & USAGE LIMITS TAB */}
        {isSuperAdmin && activeTab === 'creators' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#242B3A] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Users Who Created Workflows & Usage Limits
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Per-user workflow capacity, published workflow slots, daily run limits, and AI token consumption.
                  </p>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {creatorsList.length} user account{creatorsList.length === 1 ? '' : 's'}
                </span>
              </div>

              {creatorsList.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Sign in to track team creators and per-user usage limits.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#11151E] text-slate-500 dark:text-slate-400 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">User Name & Role</th>
                        <th className="py-2.5 px-4 font-medium">Active Plan</th>
                        <th className="py-2.5 px-4 font-medium">Workflows / Published</th>
                        <th className="py-2.5 px-4 font-medium">Daily Runs Quota</th>
                        <th className="py-2.5 px-4 font-medium">AI Requests & Tokens</th>
                        <th className="py-2.5 px-4 font-medium text-right">Last Active</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#202636]">
                      {creatorsList.map((creator) => {
                        const wfPct = Math.min(
                          100,
                          quotaPercentage(creator.workflowCount, creator.limits.maxWorkflows)
                        );
                        const runPct = Math.min(100, quotaPercentage(creator.usage.dailyExecutions, creator.limits.dailyExecutionsLimit));
                        const aiPct = Math.min(100, quotaPercentage(creator.usage.dailyAiRequests, creator.limits.dailyAiRequestsLimit));
                        const canEditRowPlan =
                          currentUser?.role === 'super_admin' && creator.role !== 'super_admin';

                        return (
                          <tr
                            key={creator.userId}
                            className="hover:bg-slate-50 dark:hover:bg-[#191F2C]"
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {creator.name}
                                {currentUser?.id === creator.userId ? ' (You)' : ''}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {creator.email} · {creator.role.replace('_', ' ')}
                              </div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              {canEditRowPlan ? (
                                <select
                                  value={creator.plan ?? ''}
                                  disabled={Boolean(switchingPlanKey)}
                                  onChange={(e) =>
                                    handleChangePlan(
                                      e.target.value as UsagePlanId,
                                      currentUser?.role === 'super_admin'
                                        ? creator.userId
                                        : undefined
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] cursor-pointer"
                                >
                                  {availablePlans.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {availablePlans.find(({ id }) => id === creator.plan)?.name ?? creator.plan ?? 'Unlimited'}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 min-w-[155px]">
                              <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                                <span className="text-slate-700 dark:text-slate-200">
                                  {creator.workflowCount}/{formatQuota(creator.limits.maxWorkflows)} flows
                                </span>
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  {creator.publishedCount}/{formatQuota(creator.limits.maxPublishedWorkflows)} live
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#0D1017] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${getQuotaBarColor(wfPct)}`}
                                  style={{ width: `${wfPct}%` }}
                                />
                              </div>
                            </td>
                            <td className="py-3 px-4 min-w-[145px]">
                              <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                                <span className="text-slate-700 dark:text-slate-200">
                                  {creator.usage.dailyExecutions}/
                                  {formatQuota(creator.limits.dailyExecutionsLimit)}
                                </span>
                                <span className="text-slate-400">{creator.limits.dailyExecutionsLimit > 0 ? `${runPct}%` : '—'}</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#0D1017] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${getQuotaBarColor(runPct)}`}
                                  style={{ width: `${runPct}%` }}
                                />
                              </div>
                            </td>
                            <td className="py-3 px-4 min-w-[165px]">
                              <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                                <span className="text-slate-700 dark:text-slate-200">
                                  {creator.usage.dailyAiRequests}/
                                  {formatQuota(creator.limits.dailyAiRequestsLimit)} req
                                </span>
                                <span className="text-slate-400 font-mono">
                                  {creator.usage.monthlyAiTokens.toLocaleString()} tok
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#0D1017] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${getQuotaBarColor(aiPct)}`}
                                  style={{ width: `${aiPct}%` }}
                                />
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                              {creator.lastActiveAt
                                ? new Date(creator.lastActiveAt).toLocaleString()
                                : 'No activity yet'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Workflow Ownership Directory */}
            <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Workflow Creator Attribution
                </h2>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {filteredWorkflows.length} workflows
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-[#202636]">
                {filteredWorkflows.map((wf) => (
                  <div
                    key={wf.id}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-[#191F2C]"
                  >
                    <div className="min-w-0">
                      <button
                        onClick={() => onOpenWorkflow(wf.id)}
                        className="font-semibold text-slate-900 dark:text-slate-100 hover:text-[#2563EB] dark:hover:text-[#60A5FA] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>{wf.name}</span>
                        <ArrowUpRight className="w-3 h-3 opacity-60" />
                      </button>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Created by{' '}
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {wf.createdByName || currentUser?.name || 'Workspace Owner'}
                        </span>
                        {wf.createdByEmail ? ` (${wf.createdByEmail})` : ''} ·{' '}
                        {wf.nodes.length} nodes · Updated{' '}
                        {new Date(wf.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-medium ${
                        wf.active
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {wf.active ? 'Published' : 'Draft'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* USAGE LIMITS PLANS TAB */}
        {activeTab === 'plans' && (
          <div className="space-y-6">
            {/* Active User Quota Meters */}
            <div className="p-5 rounded-2xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activePlanDef ? `Current Account Usage vs ${activePlanDef.name} Limits` : 'Current Account Usage · Unlimited'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {activePlanDef ? 'Limits apply to manual runs, schedules, webhooks, and AI requests.' : 'Super Admin workflow limits are unrestricted; AI and runtime policy still apply.'}
                  </p>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Plan schedule minimum{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {activeLimits.minScheduleIntervalSeconds ? formatIntervalLabel(activeLimits.minScheduleIntervalSeconds) : 'None'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {quotaMeters.map((m) => {
                  const pct = Math.min(100, quotaPercentage(m.used, m.limit));
                  return (
                    <div
                      key={m.label}
                      className="p-3.5 rounded-lg border border-slate-100 dark:border-[#202636] bg-slate-50/70 dark:bg-[#0D1017] space-y-2"
                    >
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {m.label}
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {m.used.toLocaleString()}
                        <span className="text-xs font-normal text-slate-400">
                          {' '}
                          / {formatQuota(m.limit)} {m.limit > 0 ? m.unit : ''}
                        </span>
                      </div>
                      {m.limit>0&&<p className="text-[11px] text-slate-500">{Math.max(0,m.limit-m.used).toLocaleString()} remaining</p>}
                      <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1C2230] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${getQuotaBarColor(pct)}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <p className="text-xs text-slate-500">Daily A2U counters reset at 00:00 UTC; monthly tokens on the first UTC day. Provider quotas are separate; JavaScript attempts include failed admitted attempts.</p>
            {/* 4 Usage Limits Plan Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {(!isSuperAdmin ? availablePlans : []).map((plan) => {
                const isCurrent = plan.id === activePlanId;
                const isBusy = switchingPlanKey === `self:${plan.id}`;
                return (
                  <div
                    key={plan.id}
                    className="p-5 rounded-xl border border-[#2563EB] bg-[#2563EB]/5 dark:bg-[#3B82F6]/12"
                  >
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {plan.audience}
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                          {plan.name}
                        </h3>
                        <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          ${plan.monthlyPriceUsd}
                          <span className="text-[11px] font-normal text-slate-400">/mo</span>
                        </div>
                      </div>
                      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {plan.description}
                      </p>

                      <dl className="mt-4 pt-4 border-t border-slate-100 dark:border-[#202636] space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Max workflows</dt>
                          <dd className="font-mono tabular-nums font-semibold">
                            {plan.limits.maxWorkflows}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Published</dt>
                          <dd className="font-mono tabular-nums font-semibold">
                            {plan.limits.maxPublishedWorkflows}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Daily executions</dt>
                          <dd className="font-mono tabular-nums font-semibold">
                            {plan.limits.dailyExecutionsLimit.toLocaleString()}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Daily JavaScript attempts</dt>
                          <dd className="font-mono tabular-nums font-semibold">{Math.min(plan.limits.dailyJavaScriptExecutionsLimit||plan.limits.dailyExecutionsLimit,100000).toLocaleString()}</dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Daily AI requests</dt>
                          <dd className="font-mono tabular-nums font-semibold">
                            {plan.limits.dailyAiRequestsLimit.toLocaleString()}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Monthly AI tokens</dt>
                          <dd className="font-mono tabular-nums font-semibold">
                            {plan.limits.monthlyAiTokensLimit.toLocaleString()}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-slate-500 dark:text-slate-400">Support</dt>
                          <dd className="text-right font-semibold">
                            {plan.supportTier === 'none' ? SUPPORT_TIER_LABELS.none : (
                              <button type="button" onClick={onOpenSupport} className="text-[#2563EB] dark:text-[#60A5FA] underline-offset-2 hover:underline">{SUPPORT_TIER_LABELS[plan.supportTier ?? 'standard']}</button>
                            )}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-slate-500 dark:text-slate-400">Min schedule</dt>
                          <dd className="font-mono tabular-nums font-semibold">
                            {formatIntervalLabel(plan.limits.minScheduleIntervalSeconds)}
                          </dd>
                        </div>
                      </dl>
                    </div>


                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
