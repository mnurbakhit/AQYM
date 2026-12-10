import type { Schema } from '@google/genai';
import {personalFreeCredential,callPersonalFreeModel,PersonalAiError} from './serverPersonalAi.ts';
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

function resolveKeyForSpec(spec:FreeTierAiModelSpec,userCredentials:Credential[]=[]):{apiKey:string;source:'user_credential'}|null{
  const match=spec.provider==='openrouter'?personalFreeCredential(userCredentials):undefined;
  return match?{apiKey:match.value.trim(),source:'user_credential'}:null;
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

/** OpenRouter chooses/falls back across free models within the SAME personal account.
 * A provider failure never causes another user's key or a server key to be tried.
 */
export async function runFreeTierAiWithFallback(req:FreeAiWaterfallRequest):Promise<FreeAiWaterfallResult>{
  const initial=getFreeAiPoolSnapshot(req.userId,req.planQuotaAllowed,req.userCredentials);
  const spec=FREE_TIER_AI_MODELS[0],key=resolveKeyForSpec(spec,req.userCredentials);
  if(!key)throw new PersonalAiError(401);
  if(initial.allExhausted)throw new FreeAiPoolExhaustedError('Your personal AI account or A2U plan quota is exhausted.',initial);
  try{
    const output=await callPersonalFreeModel(key.apiKey,req.prompt,req.systemInstruction,req.responseMimeType==='application/json');
    recordFreePoolUsage(req.userId,spec.id,output.usage.totalTokens);
    return {...output,provider:spec.provider,model:spec.model,modelId:spec.id,modelLabel:spec.label,switchedFrom:[],poolStatus:getFreeAiPoolSnapshot(req.userId,req.planQuotaAllowed,req.userCredentials)};
  }catch(err){
    if(err instanceof PersonalAiError && err.status===429){
      markModelRateLimited(req.userId,spec.id,60);
      throw new FreeAiPoolExhaustedError(err.message,getFreeAiPoolSnapshot(req.userId,req.planQuotaAllowed,req.userCredentials));
    }
    throw err;
  }
}
