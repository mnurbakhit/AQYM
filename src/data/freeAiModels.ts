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
export const FREE_TIER_AI_MODELS: FreeTierAiModelSpec[] = [
  {
    id: 'gemini:gemini-4-hydrogen',
    provider: 'gemini',
    providerLabel: 'Google Gemini',
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Free)',
    envKey: 'GEMINI_API_KEY',
    dailyFreeLimit: 250,
    priority: 1,
  },
  {
    id: 'gemini:gemini-3.1-flash-lite',
    provider: 'gemini',
    providerLabel: 'Google Gemini',
    model: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (Free)',
    envKey: 'GEMINI_API_KEY',
    dailyFreeLimit: 500,
    priority: 2,
  },
  {
    id: 'groq:llama-3.3-70b-versatile',
    provider: 'groq',
    providerLabel: 'Groq',
    model: 'llama-3.3-70b-versatile',
    label: 'Groq Llama 3.3 70B (Free)',
    envKey: 'GROQ_API_KEY',
    dailyFreeLimit: 1000,
    priority: 3,
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
  },
  {
    id: 'groq:llama-3.1-8b-instant',
    provider: 'groq',
    providerLabel: 'Groq',
    model: 'llama-3.1-8b-instant',
    label: 'Groq Llama 3.1 8B Instant (Free)',
    envKey: 'GROQ_API_KEY',
    dailyFreeLimit: 1000,
    priority: 4,
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
  },
  {
    id: 'openrouter:deepseek/deepseek-r1:free',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    model: 'deepseek/deepseek-r1:free',
    label: 'DeepSeek R1 Free (OpenRouter)',
    envKey: 'OPENROUTER_API_KEY',
    dailyFreeLimit: 200,
    priority: 5,
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  },
  {
    id: 'openrouter:meta-llama/llama-3.3-70b-instruct:free',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    label: 'Llama 3.3 70B Free (OpenRouter)',
    envKey: 'OPENROUTER_API_KEY',
    dailyFreeLimit: 200,
    priority: 6,
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  },
  {
    id: 'openrouter:qwen/qwen-2.5-72b-instruct:free',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    model: 'qwen/qwen-2.5-72b-instruct:free',
    label: 'Qwen 2.5 72B Free (OpenRouter)',
    envKey: 'OPENROUTER_API_KEY',
    dailyFreeLimit: 200,
    priority: 7,
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  },
  {
    id: 'mistral:mistral-small-latest',
    provider: 'mistral',
    providerLabel: 'Mistral AI',
    model: 'mistral-small-latest',
    label: 'Mistral Small (Free Tier)',
    envKey: 'MISTRAL_API_KEY',
    dailyFreeLimit: 500,
    priority: 8,
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
  },
  {
    id: 'cerebras:llama3.1-8b',
    provider: 'cerebras',
    providerLabel: 'Cerebras',
    model: 'llama3.1-8b',
    label: 'Cerebras Llama 3.1 8B (Free)',
    envKey: 'CEREBRAS_API_KEY',
    dailyFreeLimit: 1000,
    priority: 9,
    endpoint: 'https://api.cerebras.ai/v1/chat/completions',
  },
  {
    id: 'cohere:command-r',
    provider: 'cohere',
    providerLabel: 'Cohere',
    model: 'command-r',
    label: 'Cohere Command R (Free Trial)',
    envKey: 'COHERE_API_KEY',
    dailyFreeLimit: 100,
    priority: 10,
    endpoint: 'https://api.cohere.com/v2/chat',
  },
];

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
