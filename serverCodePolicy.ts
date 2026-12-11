import { hasSqlConfig } from './src/db/index.ts';
import { acquireCodeLease, releaseCodeLease, getPlanCodeAccess, getCodeUsage, memberExecutionConfigured } from './serverCodeRuntime.ts';
import { runnerConfigured, executeTrustedCode } from './serverRunner.ts';
import { executePaidCode } from './serverPaidRunner.ts';
import {localSandboxConfigured,localSandboxStatus,executeLocalSandbox} from './serverLocalSandbox.ts';
import { isInvoiceBalanceRecipe, calculateInvoiceBalance } from './serverInvoiceRecipe.ts';

type Actor = { id: string; role: string; status: string };
type Settings = { codeNodeEnabled?: boolean; maintenanceMode?: boolean; manualRunsEnabled?: boolean; disabledConnectorTypes?: string[]; enabledCategories?: { transform?: boolean } };
export type CodePermission = { allowed: boolean; reason: string; status: number; planId?:string; dailyLimit?:number; usedToday?:number; expiresAt?:string };

/** Server-controlled, explicit opt-in. No request body, plan or client role can grant execution. */
export function codePermission(actor: Actor | null | undefined, settings: Settings, manual = false, granted = false, invoiceRecipe = false, scheduled = false): CodePermission {
  const deny = (reason: string, status = 403): CodePermission => ({ allowed: false, reason, status });
  if (!actor || actor.status !== 'active') return deny('An active account is required for JavaScript execution.');
  if (settings.maintenanceMode) return deny('JavaScript execution is unavailable during maintenance.', 503);
  if (!settings.codeNodeEnabled) return deny('JavaScript Code nodes are currently disabled by the Super Admin.', 503);
  if (settings.disabledConnectorTypes?.includes('code') || settings.enabledCategories?.transform === false) return deny('JavaScript connector is disabled.');
  if (manual && settings.manualRunsEnabled === false) return deny('Manual workflow runs are disabled.');
  if (actor.role==='super_admin') {
    if (!runnerConfigured()) return deny('Trusted JavaScript Runner is not configured.',503);
  } else {
    if (!['member','admin'].includes(actor.role)||!granted)
      return deny('An active account with a valid daily JavaScript quota is required.');
    if (!((manual || scheduled) && invoiceRecipe) && !memberExecutionConfigured())
      return deny('Dedicated JavaScript Runner is not configured. Local sandbox: '+localSandboxStatus().reason+'. Ask the operator to run the v2.4.5 deployment preflight. The built-in Invoice Aging Report manual test is available within your plan quota.',503);
  }
  return { allowed: true, reason: '', status: 200 };
}

export async function resolveCodePermission(actor: Actor | null | undefined, settings: Settings, manual = false, code?:unknown, scheduled = false): Promise<CodePermission> {
  const fixed=(manual || scheduled) && isInvoiceBalanceRecipe(code);
  const eligible=actor && actor.role!=='super_admin' && hasSqlConfig();
  const budget=eligible ? await getPlanCodeAccess(actor.id) : null;
  const permission=codePermission(actor,settings,manual,Boolean(budget),fixed,scheduled);
  if(!budget||!actor)return permission;
  const usedToday=await getCodeUsage(actor.id);
  // The transactional lease is the final authority, including concurrent requests.
  return {...permission,planId:budget.planId,dailyLimit:budget.dailyLimit,usedToday,...(budget.expiresAt?{expiresAt:budget.expiresAt}:{})};

}

export class CodeRateLimitError extends Error {
  constructor() { super('JavaScript daily quota, rate or concurrency limit reached. Check Usage Plan and try again.'); }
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
export async function executeWorkspaceCode(actor: Actor, settings: Settings, code: unknown, items: unknown, signal?: AbortSignal, manual = false, scheduled = false): Promise<unknown[]> {
  const invoiceRecipe = actor.role!=='super_admin' && (manual || scheduled) && isInvoiceBalanceRecipe(code);
  const permission = await resolveCodePermission(actor, settings, manual, code, scheduled);
  if (!permission.allowed) throw new Error(permission.reason);
  signal?.throwIfAborted();
  if (hasSqlConfig()) {
    const token = await acquireCodeLease(actor.id, memberExecutionConfigured() || invoiceRecipe, actor.role==='super_admin', invoiceRecipe);
    if (!token) throw new CodeRateLimitError();
    try { signal?.throwIfAborted(); return invoiceRecipe ? calculateInvoiceBalance(items) : await (actor.role==='super_admin'?executeTrustedCode(code,items,signal):localSandboxConfigured()?executeLocalSandbox(code,items,signal):executePaidCode(code,items,signal)); }
    finally { await releaseCodeLease(actor.id, token).catch(()=>{}); }
  }
  if (process.env.NODE_ENV === 'production' || actor.role !== 'super_admin') throw new Error('PostgreSQL runtime required.');
  const release = limiter.acquire(actor.id);
  try { return await executeTrustedCode(code, items, signal); }
  finally { release(); }
}
