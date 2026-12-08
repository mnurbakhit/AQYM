import { GoogleGenAI, type Schema } from '@google/genai';
import {
  FREE_TIER_AI_MODELS,
  type FreeAiModelStatus,
  type FreeAiPoolSnapshot,
  type FreeTierAiModelSpec,
} from './src/data/freeAiModels.ts';
import type { Credential } from './src/types/workflow.ts';

interface ModelUsageEntry {
  dateKey: string;
  requests: number;
  tokens: number;
  cooldownUntilMs?: number;
}

// Per-user, per-model daily free-tier tracking
const userModelUsage = new Map<string, Map<string, ModelUsageEntry>>();

function getUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  );
  return next.toISOString();
}

function getOrCreateUserBucket(userId: string): Map<string, ModelUsageEntry> {
  let map = userModelUsage.get(userId);
  if (!map) {
    map = new Map();
    userModelUsage.set(userId, map);
  }
  return map;
}

function getEntry(userId: string, modelId: string, today: string): ModelUsageEntry {
  const map = getOrCreateUserBucket(userId);
  const existing = map.get(modelId);
  if (!existing || existing.dateKey !== today) {
    const fresh: ModelUsageEntry = { dateKey: today, requests: 0, tokens: 0 };
    map.set(modelId, fresh);
    return fresh;
  }
  return existing;
}

function resolveKeyForSpec(
  spec: FreeTierAiModelSpec,
  userCredentials: Credential[] = []
): { apiKey: string; source: 'server_free' | 'user_credential' } | null {
  const envVal = process.env[spec.envKey]?.trim();
  if (envVal) {
    return { apiKey: envVal, source: 'server_free' };
  }
  const match = userCredentials.find((c) => {
    const p = (c.provider || '').toLowerCase();
    return (
      p === spec.provider ||
      p.includes(spec.provider) ||
      (spec.provider === 'gemini' && p.includes('google'))
    );
  });
  if (match?.value?.trim()) {
    return { apiKey: match.value.trim(), source: 'user_credential' };
  }
  return null;
}

export function markModelRateLimited(userId: string, modelId: string, retryAfterSeconds?: number): void {
  const today = getUtcDateKey();
  const entry = getEntry(userId, modelId, today);
  const nextMidnightMs = new Date(getNextUtcMidnightIso()).getTime();
  const cooldownMs =
    retryAfterSeconds && retryAfterSeconds > 0
      ? Math.min(nextMidnightMs, Date.now() + retryAfterSeconds * 1000)
      : nextMidnightMs;
  entry.cooldownUntilMs = cooldownMs;
}

export function recordFreePoolUsage(userId: string, modelId: string, tokens: number): void {
  const today = getUtcDateKey();
  const entry = getEntry(userId, modelId, today);
  entry.requests += 1;
  entry.tokens += Math.max(0, Math.round(Number(tokens) || 0));
}

export function getFreeAiPoolSnapshot(
  userId: string,
  planQuotaAllowed: boolean,
  userCredentials: Credential[] = []
): FreeAiPoolSnapshot {
  const now = new Date();
  const nowMs = now.getTime();
  const today = getUtcDateKey(now);
  const nextMidnightIso = getNextUtcMidnightIso(now);

  let totalUsed = 0;
  let totalLimit = 0;
  let configuredCount = 0;
  let availableCount = 0;
  let activeModel: FreeAiModelStatus | null = null;
  let earliestResetMs = new Date(nextMidnightIso).getTime();

  const models: FreeAiModelStatus[] = FREE_TIER_AI_MODELS.map((spec) => {
    const keyInfo = resolveKeyForSpec(spec, userCredentials);
    const configured = Boolean(keyInfo);
    const entry = getEntry(userId, spec.id, today);
    const inCooldown = Boolean(entry.cooldownUntilMs && entry.cooldownUntilMs > nowMs);
    const used = entry.requests;
    const remaining = Math.max(0, spec.dailyFreeLimit - used);
    const resetAt =
      inCooldown && entry.cooldownUntilMs
        ? new Date(entry.cooldownUntilMs).toISOString()
        : nextMidnightIso;

    let status: FreeAiModelStatus['status'] = 'unconfigured';
    if (configured) {
      configuredCount += 1;
      totalUsed += used;
      totalLimit += spec.dailyFreeLimit;
      if (!planQuotaAllowed || remaining <= 0 || inCooldown) {
        status = 'exhausted';
        const resetMs = new Date(resetAt).getTime();
        if (resetMs > nowMs && resetMs < earliestResetMs) {
          earliestResetMs = resetMs;
        }
      } else {
        status = 'available';
        availableCount += 1;
      }
    }

    const item: FreeAiModelStatus = {
      id: spec.id,
      provider: spec.provider,
      providerLabel: spec.providerLabel,
      model: spec.model,
      label: spec.label,
      used,
      limit: spec.dailyFreeLimit,
      remaining: status === 'available' ? remaining : 0,
      configured,
      status,
      resetAt,
    };

    if (!activeModel && status === 'available') {
      activeModel = item;
    }
    return item;
  });

  const allExhausted = !planQuotaAllowed || configuredCount === 0 || availableCount === 0;
  const nextResetAt = new Date(earliestResetMs).toISOString();
  const resetInSeconds = Math.max(0, Math.ceil((earliestResetMs - nowMs) / 1000));

  return {
    dateKey: today,
    nextResetAt,
    resetInSeconds,
    activeModel,
    totalUsed,
    totalLimit,
    configuredCount,
    availableCount,
    allExhausted,
    planQuotaExhausted: !planQuotaAllowed,
    models,
  };
}

export interface FreeAiWaterfallRequest {
  userId: string;
  prompt: string;
  systemInstruction?: string;
  responseMimeType?: 'application/json' | 'text/plain';
  geminiResponseSchema?: Schema;
  preferredModelId?: string;
  planQuotaAllowed: boolean;
  userCredentials?: Credential[];
}

export interface FreeAiWaterfallResult {
  text: string;
  provider: string;
  model: string;
  modelId: string;
  modelLabel: string;
  switchedFrom: string[];
  usage: { promptTokens: number; outputTokens: number; totalTokens: number };
  poolStatus: FreeAiPoolSnapshot;
}

export class FreeAiPoolExhaustedError extends Error {
  status = 429;
  code = 'ALL_FREE_MODELS_EXHAUSTED';
  poolStatus: FreeAiPoolSnapshot;

  constructor(message: string, poolStatus: FreeAiPoolSnapshot) {
    super(message);
    this.name = 'FreeAiPoolExhaustedError';
    this.poolStatus = poolStatus;
  }
}

function isQuotaOrRateLimitError(status: number, message: string): boolean {
  return (
    status === 429 ||
    status === 402 ||
    /RESOURCE_EXHAUSTED|quota|rate.?limit|too many requests|credit|limit reached/i.test(message)
  );
}

async function callSingleFreeModel(
  spec: FreeTierAiModelSpec,
  apiKey: string,
  req: FreeAiWaterfallRequest
): Promise<{
  text: string;
  usage: { promptTokens: number; outputTokens: number; totalTokens: number };
}> {
  if (spec.provider === 'gemini') {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const config: Record<string, unknown> = {};
    if (req.systemInstruction?.trim()) {
      config.systemInstruction = req.systemInstruction.trim();
    }
    if (req.responseMimeType === 'application/json') {
      config.responseMimeType = 'application/json';
      if (req.geminiResponseSchema) {
        config.responseSchema = req.geminiResponseSchema;
      }
    }
    const response = await ai.models.generateContent({
      model: spec.model,
      contents: req.prompt,
      ...(Object.keys(config).length > 0 ? { config } : {}),
    });
    const meta = response.usageMetadata;
    const pt = meta?.promptTokenCount ?? 0;
    const ot = meta?.candidatesTokenCount ?? 0;
    return {
      text: (response.text ?? '').trim(),
      usage: {
        promptTokens: pt,
        outputTokens: ot,
        totalTokens: meta?.totalTokenCount ?? pt + ot,
      },
    };
  }

  if (spec.provider === 'cohere') {
    const messages: Array<{ role: string; content: string }> = [];
    if (req.systemInstruction?.trim()) {
      messages.push({ role: 'system', content: req.systemInstruction.trim() });
    }
    messages.push({ role: 'user', content: req.prompt });
    const upstream = await fetch(spec.endpoint || 'https://api.cohere.com/v2/chat', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: spec.model,
        messages,
        ...(req.responseMimeType === 'application/json'
          ? { response_format: { type: 'json_object' } }
          : {}),
      }),
      signal: AbortSignal.timeout(25000),
    });
    const data = (await upstream.json().catch(() => ({}))) as {
      message?: { content?: Array<{ text?: string }> };
      usage?: { billed_units?: { input_tokens?: number; output_tokens?: number } };
      error?: { message?: string };
    };
    if (!upstream.ok) {
      const msg = data.error?.message || `Cohere HTTP ${upstream.status}`;
      const err = new Error(msg) as Error & { status?: number; retryAfter?: number };
      err.status = upstream.status;
      err.retryAfter = Number(upstream.headers.get('retry-after')) || undefined;
      throw err;
    }
    const text = (data.message?.content || []).map((c) => c.text || '').join('\n').trim();
    const pt = data.usage?.billed_units?.input_tokens ?? 0;
    const ot = data.usage?.billed_units?.output_tokens ?? 0;
    return { text, usage: { promptTokens: pt, outputTokens: ot, totalTokens: pt + ot } };
  }

  // OpenAI-compatible free-tier providers: Groq, OpenRouter, Mistral, Cerebras
  const messages: Array<{ role: string; content: string }> = [];
  if (req.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: req.systemInstruction.trim() });
  }
  messages.push({ role: 'user', content: req.prompt });

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (spec.provider === 'openrouter') {
    headers['HTTP-Referer'] = process.env.A2U_SITE_ORIGIN || process.env.APP_URL || 'https://a2u.app';
    headers['X-Title'] = 'A2U Automation Platform';
  }

  const upstream = await fetch(spec.endpoint!, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: spec.model,
      messages,
      ...(req.responseMimeType === 'application/json' &&
      (spec.provider === 'groq' || spec.provider === 'mistral' || spec.provider === 'cerebras')
        ? { response_format: { type: 'json_object' } }
        : {}),
    }),
    signal: AbortSignal.timeout(25000),
  });

  const data = (await upstream.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    error?: { message?: string };
  };

  if (!upstream.ok) {
    const msg = data.error?.message || `${spec.providerLabel} HTTP ${upstream.status}`;
    const err = new Error(msg) as Error & { status?: number; retryAfter?: number };
    err.status = upstream.status;
    err.retryAfter = Number(upstream.headers.get('retry-after')) || undefined;
    throw err;
  }

  const text = data.choices?.[0]?.message?.content?.trim() || '';
  const pt = data.usage?.prompt_tokens ?? 0;
  const ot = data.usage?.completion_tokens ?? 0;
  return {
    text,
    usage: {
      promptTokens: pt,
      outputTokens: ot,
      totalTokens: data.usage?.total_tokens ?? pt + ot,
    },
  };
}

/**
 * Executes an AI request across all available free-tier AI models with automatic waterfall failover.
 * If one model hits its daily limit or rate-limits, seamlessly advances to the next model.
 * Throws FreeAiPoolExhaustedError with nextResetAt & poolStatus when every free-tier model is exhausted.
 */
export async function runFreeTierAiWithFallback(
  req: FreeAiWaterfallRequest
): Promise<FreeAiWaterfallResult> {
  const initialSnapshot = getFreeAiPoolSnapshot(
    req.userId,
    req.planQuotaAllowed,
    req.userCredentials
  );

  if (initialSnapshot.allExhausted) {
    throw new FreeAiPoolExhaustedError(
      'All free-tier AI models have reached their daily limit. Please wait for the quota reset or add your own API credential under Credentials.',
      initialSnapshot
    );
  }

  // Order candidates: preferred model first (if specified & available), then remaining priority order
  const orderedSpecs = [...FREE_TIER_AI_MODELS].sort((a, b) => {
    const aPref =
      req.preferredModelId && (a.id === req.preferredModelId || a.model === req.preferredModelId)
        ? 0
        : 1;
    const bPref =
      req.preferredModelId && (b.id === req.preferredModelId || b.model === req.preferredModelId)
        ? 0
        : 1;
    if (aPref !== bPref) return aPref - bPref;
    return a.priority - b.priority;
  });

  const switchedFrom: string[] = [];
  let lastErrorMessage = '';

  for (const spec of orderedSpecs) {
    const statusMap = new Map(
      getFreeAiPoolSnapshot(req.userId, req.planQuotaAllowed, req.userCredentials).models.map(
        (m) => [m.id, m]
      )
    );
    const modelStatus = statusMap.get(spec.id);
    if (!modelStatus || modelStatus.status !== 'available') {
      continue;
    }

    const keyInfo = resolveKeyForSpec(spec, req.userCredentials);
    if (!keyInfo) continue;

    try {
      const output = await callSingleFreeModel(spec, keyInfo.apiKey, req);
      recordFreePoolUsage(req.userId, spec.id, output.usage.totalTokens);
      const updatedSnapshot = getFreeAiPoolSnapshot(
        req.userId,
        req.planQuotaAllowed,
        req.userCredentials
      );
      return {
        text: output.text,
        provider: spec.provider,
        model: spec.model,
        modelId: spec.id,
        modelLabel: spec.label,
        switchedFrom,
        usage: output.usage,
        poolStatus: updatedSnapshot,
      };
    } catch (err) {
      const errObj = err as { status?: number; code?: number; message?: string; retryAfter?: number };
      const status = Number(errObj?.status || errObj?.code || 0);
      const msg = errObj?.message || String(err);
      lastErrorMessage = msg;

      if (isQuotaOrRateLimitError(status, msg)) {
        markModelRateLimited(req.userId, spec.id, errObj.retryAfter);
        switchedFrom.push(spec.label);
        continue;
      }

      // On transient 5xx/timeout/404 from one provider, also fall back to the next free-tier model
      if (status >= 500 || status === 404 || status === 401 || status === 403 || /timeout|fetch failed|abort/i.test(msg)) {
        switchedFrom.push(spec.label);
        continue;
      }

      throw err;
    }
  }

  const finalSnapshot = getFreeAiPoolSnapshot(
    req.userId,
    req.planQuotaAllowed,
    req.userCredentials
  );
  throw new FreeAiPoolExhaustedError(
    lastErrorMessage
      ? `All free-tier AI models are currently exhausted or unavailable (${lastErrorMessage}). Wait for the next reset or add your own API credential.`
      : 'All free-tier AI models have reached their daily limit. Wait for the next reset or add your own API credential.',
    {
      ...finalSnapshot,
      allExhausted: true,
    }
  );
}
