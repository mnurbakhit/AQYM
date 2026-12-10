import type { PlanLimits, UsagePlanDefinition, UsagePlanId } from '../types/workflow.ts';

export type { PlanLimits, UsagePlanDefinition, UsagePlanId };

export const USAGE_PLAN_CATALOG: UsagePlanDefinition[] = [
  {
    id: 'free',
    name: 'Free',
    supportTier: 'standard',
    audience: 'For individual builders',
    monthlyPriceUsd: 0,
    description: 'Core visual canvas, manual runs, and limited background triggers.',
    limits: {
      maxWorkflows: 12,
      maxPublishedWorkflows: 2,
      dailyExecutionsLimit: 100,
      dailyJavaScriptExecutionsLimit: 100,
      dailyAiRequestsLimit: 50,
      monthlyAiTokensLimit: 150000,
      minScheduleIntervalSeconds: 300,
    },
  },
  {
    id: 'starter',
    name: 'Starter',
    supportTier: 'standard',
    audience: 'For small teams',
    monthlyPriceUsd: 19,
    description: 'Higher daily execution quota, 1-minute server schedules, and expanded AI error fixing.',
    limits: {
      maxWorkflows: 35,
      maxPublishedWorkflows: 10,
      dailyExecutionsLimit: 1000,
      dailyJavaScriptExecutionsLimit: 1000,
      dailyAiRequestsLimit: 250,
      monthlyAiTokensLimit: 750000,
      minScheduleIntervalSeconds: 60,
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    supportTier: 'priority',
    audience: 'For scaling operations',
    monthlyPriceUsd: 49,
    description: 'High-throughput webhook pipelines, sub-minute triggers, and priority Gemini quotas.',
    limits: {
      maxWorkflows: 100,
      maxPublishedWorkflows: 35,
      dailyExecutionsLimit: 10000,
      dailyJavaScriptExecutionsLimit: 10000,
      dailyAiRequestsLimit: 1000,
      monthlyAiTokensLimit: 3000000,
      minScheduleIntervalSeconds: 15,
    },
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    supportTier: 'priority',
    audience: 'For multi-team governance',
    monthlyPriceUsd: 149,
    description: 'Dedicated high-volume capacity, rapid 10-second polling, and custom per-user overrides.',
    limits: {
      maxWorkflows: 500,
      maxPublishedWorkflows: 200,
      dailyExecutionsLimit: 100000,
      dailyJavaScriptExecutionsLimit: 100000,
      dailyAiRequestsLimit: 10000,
      monthlyAiTokensLimit: 20000000,
      minScheduleIntervalSeconds: 10,
    },
  },
];

export const USAGE_PLAN_MAP: Record<UsagePlanId, UsagePlanDefinition> = {
  free: USAGE_PLAN_CATALOG[0],
  starter: USAGE_PLAN_CATALOG[1],
  pro: USAGE_PLAN_CATALOG[2],
  enterprise: USAGE_PLAN_CATALOG[3],
};

/** Legacy zero/absent Code limits inherit daily workflow runs for every plan. */
export function planJavaScriptLimit(limits: PlanLimits): number {
  const explicit=limits.dailyJavaScriptExecutionsLimit;
  const value=typeof explicit==='number' && Number.isSafeInteger(explicit) && explicit>0 ? explicit : limits.dailyExecutionsLimit;
  return Number.isSafeInteger(value)&&value>0?Math.min(value,100000):0;
}

export function paidJavaScriptLimit(plan: UsagePlanDefinition): number {
  if (!(plan.monthlyPriceUsd > 0) || plan.id === 'free') return 0;
  const value = plan.limits.dailyJavaScriptExecutionsLimit ?? plan.limits.dailyExecutionsLimit;
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, 100000) : 1000;
}

export function resolvePlanLimits(
  planId: UsagePlanId | null = 'free',
  customLimits?: Partial<PlanLimits>,
  customPlans: UsagePlanDefinition[] = [],
  unlimited = false
): PlanLimits {
  const base = customPlans.find((plan) => plan.id === planId)?.limits ??
    USAGE_PLAN_CATALOG.find((plan) => plan.id === planId)?.limits ?? USAGE_PLAN_MAP.free.limits;
  if (unlimited) {
    return { maxWorkflows: 0, maxPublishedWorkflows: 0, dailyExecutionsLimit: 0,
      dailyAiRequestsLimit: 0, monthlyAiTokensLimit: 0, minScheduleIntervalSeconds: 0 };
  }
  const result=applyPlanOverrides(base,customLimits);
  return {...result,dailyJavaScriptExecutionsLimit:planJavaScriptLimit(result)};
}

export function formatQuota(limit: number): string {
  return limit === 0 ? 'Unlimited' : limit.toLocaleString();
}

function applyPlanOverrides(base: PlanLimits, customLimits?: Partial<PlanLimits>): PlanLimits {
  if (!customLimits) return { ...base };
  return {
    maxWorkflows:
      typeof customLimits.maxWorkflows === 'number' && customLimits.maxWorkflows > 0
        ? customLimits.maxWorkflows
        : base.maxWorkflows,
    maxPublishedWorkflows:
      typeof customLimits.maxPublishedWorkflows === 'number' &&
      customLimits.maxPublishedWorkflows > 0
        ? customLimits.maxPublishedWorkflows
        : base.maxPublishedWorkflows,
    dailyExecutionsLimit:
      typeof customLimits.dailyExecutionsLimit === 'number' &&
      customLimits.dailyExecutionsLimit > 0
        ? customLimits.dailyExecutionsLimit
        : base.dailyExecutionsLimit,
    dailyJavaScriptExecutionsLimit:
      typeof customLimits.dailyJavaScriptExecutionsLimit==='number' && Number.isSafeInteger(customLimits.dailyJavaScriptExecutionsLimit) && customLimits.dailyJavaScriptExecutionsLimit>0
        ? customLimits.dailyJavaScriptExecutionsLimit
        : base.dailyJavaScriptExecutionsLimit,
    dailyAiRequestsLimit:
      typeof customLimits.dailyAiRequestsLimit === 'number' &&
      customLimits.dailyAiRequestsLimit > 0
        ? customLimits.dailyAiRequestsLimit
        : base.dailyAiRequestsLimit,
    monthlyAiTokensLimit:
      typeof customLimits.monthlyAiTokensLimit === 'number' &&
      customLimits.monthlyAiTokensLimit > 0
        ? customLimits.monthlyAiTokensLimit
        : base.monthlyAiTokensLimit,
    minScheduleIntervalSeconds:
      typeof customLimits.minScheduleIntervalSeconds === 'number' &&
      customLimits.minScheduleIntervalSeconds >= 10
        ? customLimits.minScheduleIntervalSeconds
        : base.minScheduleIntervalSeconds,
  };
}
