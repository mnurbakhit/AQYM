import { runnerConfigured, executeTrustedCode } from './serverRunner.ts';

type Actor = { id: string; role: string; status: string };
type Settings = { codeNodeEnabled?: boolean; maintenanceMode?: boolean; manualRunsEnabled?: boolean; disabledConnectorTypes?: string[]; enabledCategories?: { transform?: boolean } };
export type CodePermission = { allowed: boolean; reason: string; status: number };

/** Server-controlled, explicit opt-in. No request body, plan or client role can grant execution. */
export function codePermission(actor: Actor | null | undefined, settings: Settings, manual = false): CodePermission {
  const deny = (reason: string, status = 403): CodePermission => ({ allowed: false, reason, status });
  if (!actor || actor.status !== 'active') return deny('An active account is required for JavaScript execution.');
  if (settings.maintenanceMode || !settings.codeNodeEnabled || !runnerConfigured()) return deny('JavaScript Code nodes are currently disabled by the Super Admin.', 503);
  if (settings.disabledConnectorTypes?.includes('code') || settings.enabledCategories?.transform === false) return deny('JavaScript connector is disabled.');
  if (manual && settings.manualRunsEnabled === false) return deny('Manual workflow runs are disabled.');
  const trustedIds = (process.env.A2U_TRUSTED_JS_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (actor.role !== 'super_admin' && !(process.env.A2U_ALLOW_TRUSTED_MEMBER_JS === 'true' && ['member','admin'].includes(actor.role) && trustedIds.includes(actor.id))) {
    return deny('JavaScript execution is not granted to this workspace. Contact the Super Admin.');
  }
  return { allowed: true, reason: '', status: 200 };
}

export class CodeRateLimitError extends Error {
  constructor() { super('JavaScript execution rate or concurrency limit reached. Try again shortly.'); }
}

/** Per-process limits; the runner separately enforces a global two-child limit. */
export function createCodeLimiter(now = Date.now, maxPerMinute = 30) {
  const buckets = new Map<string, { until: number; count: number; active: boolean }>();
  return {
    acquire(userId: string): () => void {
      const time = now();
      for (const [id, entry] of buckets) if (!entry.active && entry.until <= time) buckets.delete(id);
      let entry = buckets.get(userId);
      if (!entry) {
        if (buckets.size >= 1024) throw new CodeRateLimitError();
        entry = { until: time + 60000, count: 0, active: false };
        buckets.set(userId, entry);
      }
      if (entry.active) throw new CodeRateLimitError();
      if (entry.until <= time) { entry.until = time + 60000; entry.count = 0; }
      if (entry.count >= maxPerMinute) throw new CodeRateLimitError();
      entry.count++; entry.active = true;
      const held = entry;
      return () => { held.active = false; };
    },
  };
}
const limiter = createCodeLimiter();
export async function executeWorkspaceCode(actor: Actor, settings: Settings, code: unknown, items: unknown, signal?: AbortSignal, manual = false): Promise<unknown[]> {
  const permission = codePermission(actor, settings, manual);
  if (!permission.allowed) throw new Error(permission.reason);
  signal?.throwIfAborted();
  const release = limiter.acquire(actor.id);
  try { return await executeTrustedCode(code, items, signal); }
  finally { release(); }
}
