export type FreeAiProviderId =
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'mistral'
  | 'cerebras'
  | 'cohere';

export interface FreeTierAiModelSpec {
  id: string;
  provider: FreeAiProviderId;
  providerLabel: string;
  model: string;
  label: string;
  envKey: string;
  dailyFreeLimit: number;
  priority: number;
  endpoint?: string;
}

/**
 * Multi-provider free-tier AI waterfall catalog.
 * When a model reaches its daily free-tier limit (or returns HTTP 429),
 * A2U automatically fails over to the next available model in priority order.
 */
export const FREE_TIER_AI_MODELS: FreeTierAiModelSpec[] = [{
  id:'openrouter:openrouter/free',provider:'openrouter',providerLabel:'OpenRouter',
  model:'openrouter/free',label:'Personal OpenRouter Free Router',envKey:'',dailyFreeLimit:50,priority:1,
  endpoint:'https://openrouter.ai/api/v1/chat/completions'
}];

export interface FreeAiModelStatus {
  id: string;
  provider: FreeAiProviderId;
  providerLabel: string;
  model: string;
  label: string;
  used: number;
  limit: number;
  remaining: number;
  configured: boolean;
  status: 'available' | 'exhausted' | 'unconfigured';
  resetAt: string;
}

export interface FreeAiPoolSnapshot {
  dateKey: string;
  nextResetAt: string;
  resetInSeconds: number;
  activeModel: FreeAiModelStatus | null;
  totalUsed: number;
  totalLimit: number;
  configuredCount: number;
  availableCount: number;
  allExhausted: boolean;
  planQuotaExhausted: boolean;
  models: FreeAiModelStatus[];
}

export function formatResetCountdown(resetAtIso: string, nowMs = Date.now()): string {
  const target = new Date(resetAtIso).getTime();
  if (!Number.isFinite(target)) return '24h 0m';
  const diffSec = Math.max(0, Math.floor((target - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hours <= 0 && mins <= 0) return '< 1m';
  if (hours <= 0) return `${mins}m`;
  return `${hours}h ${mins}m`;
}
