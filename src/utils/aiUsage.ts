import { AiUsageStats, FreeAiModelId } from '../types/workflow';

const USAGE_STORAGE_KEY = 'flowcraft_ai_usage_v1';
export const DAILY_FREE_REQUEST_LIMIT = 250;
export const AI_USAGE_EVENT = 'flowcraft:ai-usage-updated';

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createEmptyUsageStats(): AiUsageStats {
  return {
    dateKey: getTodayKey(),
    totalRequests: 0,
    totalTokens: 0,
    dailyLimitRequests: DAILY_FREE_REQUEST_LIMIT,
    byModel: {
      'gemini-4-hydrogen': { requests: 0, tokens: 0 },
      'gemini-3.1-flash-lite': { requests: 0, tokens: 0 },
    },
  };
}

export function loadAiUsageStats(): AiUsageStats {
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (!raw) return createEmptyUsageStats();
    const parsed = JSON.parse(raw) as AiUsageStats;
    const today = getTodayKey();
    if (parsed.dateKey !== today) {
      return createEmptyUsageStats();
    }
    return {
      dateKey: today,
      totalRequests: Number(parsed.totalRequests) || 0,
      totalTokens: Number(parsed.totalTokens) || 0,
      dailyLimitRequests: Number(parsed.dailyLimitRequests) || DAILY_FREE_REQUEST_LIMIT,
      byModel: {
        'gemini-4-hydrogen': {
          requests: Number(parsed.byModel?.['gemini-4-hydrogen']?.requests) || 0,
          tokens: Number(parsed.byModel?.['gemini-4-hydrogen']?.tokens) || 0,
        },
        'gemini-3.1-flash-lite': {
          requests: Number(parsed.byModel?.['gemini-3.1-flash-lite']?.requests) || 0,
          tokens: Number(parsed.byModel?.['gemini-3.1-flash-lite']?.tokens) || 0,
        },
      },
    };
  } catch {
    return createEmptyUsageStats();
  }
}

export function recordFreeAiUsage(model: string, totalTokens: number): AiUsageStats {
  const current = loadAiUsageStats();
  const safeModel: FreeAiModelId =
    model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
  const safeTokens = Math.max(0, Math.round(Number(totalTokens) || 0));

  const next: AiUsageStats = {
    ...current,
    totalRequests: current.totalRequests + 1,
    totalTokens: current.totalTokens + safeTokens,
    byModel: {
      ...current.byModel,
      [safeModel]: {
        requests: current.byModel[safeModel].requests + 1,
        tokens: current.byModel[safeModel].tokens + safeTokens,
      },
    },
  };

  try {
    localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(AI_USAGE_EVENT, { detail: next }));
  } catch {
    // Ignore storage quota errors
  }

  return next;
}

export function resetAiUsageStats(): AiUsageStats {
  const empty = createEmptyUsageStats();
  try {
    localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(empty));
    window.dispatchEvent(new CustomEvent(AI_USAGE_EVENT, { detail: empty }));
  } catch {
    // Ignore storage errors
  }
  return empty;
}
