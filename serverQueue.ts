import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool, hasSqlConfig } from './src/db/index.ts';
import { ensureMigrationsApplied } from './src/db/migrations.ts';

export type ExecutionJobMode = 'manual' | 'webhook' | 'schedule' | 'payment' | 'single_node';
export type ExecutionJobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface QueuedExecutionJob {
  id: string;
  workspaceUserId: string;
  workflowId: string;
  triggerNodeId?: string;
  mode: ExecutionJobMode;
  idempotencyKey?: string;
  payload: unknown;
  status: ExecutionJobStatus;
  attempts: number;
  fencingToken: string;
  maxAttempts: number;
  runAfter: string;
  leasedUntil?: string;
  workerId?: string;
  lastError?: string;
  executionId?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ClaimedSchedule {
  id: string;
  workflowId: string;
  workspaceUserId: string;
  triggerNodeId: string;
  intervalMs: number;
  idempotencyKey: string;
}

function mapJobRow(r: Record<string, unknown>): QueuedExecutionJob {
  return {
    id: String(r.id),
    workspaceUserId: String(r.workspace_user_id),
    workflowId: String(r.workflow_id),
    ...(r.trigger_node_id ? { triggerNodeId: String(r.trigger_node_id) } : {}),
    mode: String(r.mode) as ExecutionJobMode,
    ...(r.idempotency_key ? { idempotencyKey: String(r.idempotency_key) } : {}),
    payload: r.payload ?? {},
    status: String(r.status) as ExecutionJobStatus,
    attempts: Number(r.attempts ?? 0),
    fencingToken: String(r.fencing_token ?? '0'),
    maxAttempts: Number(r.max_attempts ?? 3),
    runAfter: new Date((r.run_after as string | Date) || Date.now()).toISOString(),
    ...(r.leased_until ? { leasedUntil: new Date(r.leased_until as string | Date).toISOString() } : {}),
    ...(r.worker_id ? { workerId: String(r.worker_id) } : {}),
    ...(r.last_error ? { lastError: String(r.last_error) } : {}),
    ...(r.execution_id ? { executionId: String(r.execution_id) } : {}),
    createdAt: new Date((r.created_at as string | Date) || Date.now()).toISOString(),
    updatedAt: new Date((r.updated_at as string | Date) || Date.now()).toISOString(),
    ...(r.completed_at ? { completedAt: new Date(r.completed_at as string | Date).toISOString() } : {}),
  };
}

export async function enqueueExecutionJob(input: {
  workspaceUserId: string;
  workflowId: string;
  triggerNodeId?: string;
  mode: ExecutionJobMode;
  idempotencyKey?: string;
  payload?: unknown;
  maxAttempts?: number;
  runAfter?: Date;
}, transaction?: PoolClient): Promise<{ enqueued: boolean; jobId?: string }> {
  if (!hasSqlConfig()) {
    throw new Error('PostgreSQL queue is unavailable without database configuration.');
  }
  if (!transaction) await ensureMigrationsApplied();
  const pool = transaction ?? getPool();
  const id = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const maxAttempts = Math.max(1, Math.min(10, Math.round(input.maxAttempts ?? 1)));
  const res = await pool.query<{ id: string }>(
    `INSERT INTO a2u_execution_jobs (
       id, workspace_user_id, workflow_id, trigger_node_id, mode, idempotency_key,
       payload, status, attempts, max_attempts, run_after, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'queued', 0, $8, $9, NOW(), NOW())
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      id,
      input.workspaceUserId,
      input.workflowId,
      input.triggerNodeId ?? null,
      input.mode,
      input.idempotencyKey ?? null,
      JSON.stringify(input.payload ?? {}),
      maxAttempts,
      input.runAfter ?? new Date(),
    ]
  );
  if (!res.rows[0]) {
    return { enqueued: false };
  }
  return { enqueued: true, jobId: String(res.rows[0].id) };
}

export async function claimExecutionJobs(
  workerId: string,
  limit = 5,
  maxPerWorkspace = 2,
  leaseSeconds = 90
): Promise<QueuedExecutionJob[]> {
  if (!hasSqlConfig()) return [];
  await ensureMigrationsApplied();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize claims so workspace concurrency counts cannot race across workers.
    await client.query('SELECT pg_advisory_xact_lock(842910422)');
    const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
    const safeMaxWs = Math.max(1, Math.min(20, Math.round(maxPerWorkspace)));
    const safeLeaseSec = Math.max(15, Math.min(600, Math.round(leaseSeconds)));

    const res = await client.query(
      `WITH running_counts AS (
         SELECT workspace_user_id, COUNT(*)::int AS active_cnt
         FROM a2u_execution_jobs
         WHERE status = 'running' AND leased_until > NOW()
         GROUP BY workspace_user_id
       ),
       ranked AS (
         SELECT
           j.id,
           ROW_NUMBER() OVER (PARTITION BY j.workspace_user_id ORDER BY j.run_after ASC, j.created_at ASC) AS ws_rn,
           COALESCE(rc.active_cnt, 0) AS active_cnt
         FROM a2u_execution_jobs j
         LEFT JOIN running_counts rc ON rc.workspace_user_id = j.workspace_user_id
         WHERE j.status = 'queued' AND j.run_after <= NOW()
           AND j.attempts < j.max_attempts AND NOT j.side_effect_dispatched
       ),
       candidates AS (
         SELECT j.id
         FROM a2u_execution_jobs j
         JOIN ranked r ON r.id = j.id
         WHERE r.active_cnt + r.ws_rn <= $2
           AND j.status = 'queued' AND NOT j.side_effect_dispatched
           AND j.attempts < j.max_attempts
         ORDER BY j.run_after ASC, j.created_at ASC
         LIMIT $1
         FOR UPDATE OF j SKIP LOCKED
       )
       UPDATE a2u_execution_jobs target
       SET status = 'running',
           attempts = target.attempts + 1,
           fencing_token = target.fencing_token + 1,
           side_effect_dispatched = TRUE,
           worker_id = $3,
           leased_until = NOW() + ($4 * INTERVAL '1 second'),
           updated_at = NOW()
       FROM candidates
       WHERE target.id = candidates.id AND target.status = 'queued'
         AND NOT target.side_effect_dispatched AND target.attempts < target.max_attempts
       RETURNING target.*`,
      [safeLimit, safeMaxWs, workerId, safeLeaseSec]
    );
    await client.query('COMMIT');
    return res.rows.map((r) => mapJobRow(r as Record<string, unknown>));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// A lease identifies a single attempt, not merely a worker process.
export async function extendJobLease(jobId: string, workerId: string, fencingToken: string, leaseSeconds = 90): Promise<boolean> {
  if (!hasSqlConfig()) return false;
  const result = await getPool().query(
    `UPDATE a2u_execution_jobs SET leased_until = NOW() + ($4 * INTERVAL '1 second'), updated_at = NOW()
     WHERE id = $1 AND worker_id = $2 AND fencing_token = $3::bigint
       AND status = 'running' AND leased_until > NOW()`,
    [jobId, workerId, fencingToken, Math.max(15, Math.min(600, Math.round(leaseSeconds)))]
  );
  return result.rowCount === 1;
}

export async function reclaimExpiredJobLeases(): Promise<{ requeued: number; failed: number }> {
  if (!hasSqlConfig()) return { requeued: 0, failed: 0 };
  await ensureMigrationsApplied();
  // A crashed workflow might already have sent a message or payment request.
  // Quarantine all uncertain attempts; never replay arbitrary side effects automatically.
  const result = await getPool().query(
    `UPDATE a2u_execution_jobs SET status = 'failed', worker_id = NULL,
       leased_until = NULL, completed_at = NOW(), updated_at = NOW(),
       last_error = 'Execution lease expired; outcome uncertain. Review before manual replay.'
     WHERE status = 'running' AND leased_until < NOW()`
  );
  return { requeued: 0, failed: result.rowCount ?? 0 };
}

export async function completeExecutionJob(jobId: string, executionId: string, workerId: string, fencingToken: string): Promise<boolean> {
  if (!hasSqlConfig()) return false;
  const result = await getPool().query(
    `UPDATE a2u_execution_jobs SET status = 'completed', execution_id = $2,
       leased_until = NULL, worker_id = NULL, completed_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND worker_id = $3 AND fencing_token = $4::bigint
       AND status = 'running' AND leased_until > NOW()`, [jobId, executionId, workerId, fencingToken]
  );
  return result.rowCount === 1;
}

export async function failExecutionJob(jobId: string, workerId: string, fencingToken: string, executionId?: string): Promise<boolean> {
  if (!hasSqlConfig()) return false;
  const result = await getPool().query(
    `UPDATE a2u_execution_jobs SET status = 'failed', leased_until = NULL, worker_id = NULL,
       last_error = 'Execution failed; review history before replay.', execution_id = COALESCE($4, execution_id), completed_at = NOW(), updated_at = NOW()
     WHERE id = $1 AND worker_id = $2 AND fencing_token = $3::bigint
       AND status = 'running' AND leased_until > NOW()`, [jobId, workerId, fencingToken, executionId ?? null]
  );
  return result.rowCount === 1;
}

export async function claimDueSchedules(
  workerId: string,
  limit = 20,
  admission?: (userId:string) => Promise<{allowed:boolean;minIntervalMs:number}>
): Promise<ClaimedSchedule[]> {
  if (!hasSqlConfig()) return [];
  await ensureMigrationsApplied();
  const pool = getPool();
  // Resolve bounded account policies before acquiring a transaction connection.
  // Missing/stale candidate policies fail closed for this tick; the worker rechecks quota.
  const policies = new Map<string,{allowed:boolean;minIntervalMs:number}>();
  if (admission) {
    const candidates = await pool.query<{workspace_user_id:string}>(`
      SELECT s.workspace_user_id FROM a2u_schedules s
      JOIN a2u_workflows w ON w.id=s.workflow_id AND w.workspace_user_id=s.workspace_user_id
      JOIN a2u_users u ON u.id=s.workspace_user_id
      WHERE s.active AND w.active AND u.status='active'
        AND (NOT $2::boolean OR u.role='super_admin')
        AND s.next_run_at<=NOW() AND (s.locked_until IS NULL OR s.locked_until<NOW())
        AND NOT EXISTS (SELECT 1 FROM a2u_execution_jobs j WHERE j.workspace_user_id=s.workspace_user_id AND j.workflow_id=s.workflow_id AND j.mode='schedule' AND j.status IN ('queued','running'))
      ORDER BY s.next_run_at LIMIT $1`,[Math.max(1,Math.min(100,Math.round(limit))),process.env.A2U_BACKGROUND_TRUSTED_ONLY==='true']);
    for (const id of new Set(candidates.rows.map(row=>row.workspace_user_id))) {
      policies.set(id,await admission(id));
    }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize schedule admission across scheduler processes and multiple triggers.
    await client.query('SELECT pg_advisory_xact_lock(842910423)');
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    const dueRes = await client.query<{
      id: string;
      workflow_id: string;
      workspace_user_id: string;
      trigger_node_id: string;
      interval_ms: number;
      next_run_at: string | Date;
    }>(
      `SELECT s.id, s.workflow_id, s.workspace_user_id, s.trigger_node_id, s.interval_ms, s.next_run_at
       FROM a2u_schedules s
       JOIN a2u_workflows w ON w.id = s.workflow_id AND w.workspace_user_id = s.workspace_user_id
       JOIN a2u_users u ON u.id = s.workspace_user_id
       WHERE s.active = TRUE
         AND w.active = TRUE
         AND u.status = 'active'
         AND (NOT $2::boolean OR u.role = 'super_admin')
         AND NOT EXISTS (
           SELECT 1 FROM a2u_execution_jobs j
           WHERE j.workspace_user_id = s.workspace_user_id
             AND j.workflow_id = s.workflow_id AND j.mode = 'schedule'
             AND j.status IN ('queued','running')
         )
         AND s.next_run_at <= NOW()
         AND (s.locked_until IS NULL OR s.locked_until < NOW())
       ORDER BY s.next_run_at ASC
       LIMIT $1
       FOR UPDATE OF s SKIP LOCKED`,
      [safeLimit, process.env.A2U_BACKGROUND_TRUSTED_ONLY === 'true']
    );

    const claimed: ClaimedSchedule[] = [];
    for (const row of dueRes.rows) {
      const outstanding = await client.query(`SELECT 1 FROM a2u_execution_jobs WHERE workspace_user_id=$1 AND workflow_id=$2 AND mode='schedule' AND status IN ('queued','running') LIMIT 1`, [row.workspace_user_id,row.workflow_id]);
      if (outstanding.rowCount) continue;
      const policy = admission ? policies.get(row.workspace_user_id) : {allowed:true,minIntervalMs:10000};
      if (!policy || !Number.isFinite(policy.minIntervalMs)) continue;
      const intervalMs = Math.max(10_000, Number(row.interval_ms || 60_000), policy.minIntervalMs);
      if (!policy.allowed) {
        await client.query("UPDATE a2u_schedules SET next_run_at=NOW()+($2*INTERVAL '1 millisecond') WHERE id=$1",[row.id,Math.max(intervalMs,60000)]);
        continue;
      }
      const eligible = await client.query("SELECT 1 FROM a2u_schedules WHERE id=$1 AND (last_run_at IS NULL OR last_run_at+($2*INTERVAL '1 millisecond')<=NOW())",[row.id,intervalMs]);
      if (!eligible.rowCount) {
        await client.query("UPDATE a2u_schedules SET next_run_at=last_run_at+($2*INTERVAL '1 millisecond') WHERE id=$1",[row.id,intervalMs]);
        continue;
      }
      const scheduledAtMs = new Date(row.next_run_at).getTime();
      const windowSlot = Math.floor(scheduledAtMs / intervalMs);
      const idempotencyKey = `sched:${row.id}:${windowSlot}`;

      // Enqueue and advance schedule in the same transaction. Quota is consumed by the worker.
      const inserted = await client.query(
        `INSERT INTO a2u_execution_jobs (id, workspace_user_id, workflow_id, trigger_node_id,
           mode, idempotency_key, payload, status, attempts, max_attempts, run_after)
         VALUES ($1,$2,$3,$4,'schedule',$5,$6::jsonb,'queued',0,1,NOW())
         ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        [`job_${crypto.randomUUID()}`, row.workspace_user_id, row.workflow_id, row.trigger_node_id,
          idempotencyKey, JSON.stringify({triggeredAt:new Date().toISOString(),scheduleId:row.id})]
      );
      await client.query(
        `UPDATE a2u_schedules
         SET last_run_at = NOW(),
             next_run_at = NOW() + ($2 * INTERVAL '1 millisecond'),
             locked_until = NULL,
             locked_by = $3,
             version = version + 1
         WHERE id = $1`,
        [row.id, intervalMs, workerId]
      );

      if (inserted.rowCount === 1) claimed.push({
        id: String(row.id),
        workflowId: String(row.workflow_id),
        workspaceUserId: String(row.workspace_user_id),
        triggerNodeId: String(row.trigger_node_id),
        intervalMs,
        idempotencyKey,
      });
    }

    await client.query('COMMIT');
    return claimed;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function getQueueStats(): Promise<{
  queued: number;
  running: number;
  completed: number;
  failed: number;
  activeSchedules: number;
}> {
  if (!hasSqlConfig()) {
    return { queued: 0, running: 0, completed: 0, failed: 0, activeSchedules: 0 };
  }
  await ensureMigrationsApplied();
  const pool = getPool();
  const [jobsRes, schedRes] = await Promise.all([
    pool.query<{ status: string; cnt: string }>(
      `SELECT status, COUNT(*)::text AS cnt FROM a2u_execution_jobs GROUP BY status`
    ),
    pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM a2u_schedules WHERE active = TRUE`
    ),
  ]);
  const counts: Record<string, number> = {};
  for (const r of jobsRes.rows) {
    counts[String(r.status)] = Number(r.cnt);
  }
  return {
    queued: counts.queued ?? 0,
    running: counts.running ?? 0,
    completed: counts.completed ?? 0,
    failed: counts.failed ?? 0,
    activeSchedules: Number(schedRes.rows[0]?.cnt ?? 0),
  };
}

/** Tenant queue metadata only; never expose raw payload, worker identity, idempotency key or errors. */
export async function listWorkspaceQueue(userId:string,workflowId?:string){
  if(!hasSqlConfig())throw Error('PostgreSQL queue unavailable');
  await ensureMigrationsApplied();
  const result=await getPool().query(
    `SELECT j.id,j.workflow_id,j.mode,j.status,j.attempts,j.max_attempts,j.run_after,j.created_at,j.updated_at,j.completed_at,
       (j.status='queued' AND NOT j.side_effect_dispatched AND j.attempts=0) AS cancellable,
       (j.status='failed' AND j.last_error='Cancelled before dispatch by workspace owner.') AS cancelled
       FROM a2u_execution_jobs j
       WHERE j.workspace_user_id=$1 AND ($2::text IS NULL OR j.workflow_id=$2)
       ORDER BY CASE WHEN j.status IN ('queued','running') THEN 0 ELSE 1 END,
                j.created_at DESC,j.id DESC LIMIT 100`,[userId,workflowId??null]);
  return result.rows.map(r=>({id:String(r.id),workflowId:String(r.workflow_id),mode:String(r.mode),status:r.cancelled?'cancelled':String(r.status),
    attempts:Number(r.attempts),maxAttempts:Number(r.max_attempts),runAfter:new Date(r.run_after).toISOString(),
    createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString(),
    completedAt:r.completed_at?new Date(r.completed_at).toISOString():null,cancellable:r.cancellable===true}));
}
/** Atomic compare-and-set; retains receipt/idempotency tombstone. Never cancels dispatched work. */
export async function cancelWorkspaceQueuedJob(userId:string,jobId:string):Promise<'cancelled'|'not_found'|'not_cancellable'>{
  if(!hasSqlConfig())throw Error('PostgreSQL queue unavailable');
  await ensureMigrationsApplied();
  const pool=getPool();
  const result=await pool.query(
    `UPDATE a2u_execution_jobs SET status='failed',last_error='Cancelled before dispatch by workspace owner.',
       completed_at=NOW(),updated_at=NOW(),leased_until=NULL,worker_id=NULL
       WHERE id=$1 AND workspace_user_id=$2 AND status='queued' AND attempts=0 AND NOT side_effect_dispatched
       RETURNING id`,[jobId,userId]);
  if(result.rowCount===1)return 'cancelled';
  const owned=await pool.query("SELECT status,last_error FROM a2u_execution_jobs WHERE id=$1 AND workspace_user_id=$2",[jobId,userId]);
  if(!owned.rowCount)return 'not_found';
  return owned.rows[0].status==='failed'&&owned.rows[0].last_error==='Cancelled before dispatch by workspace owner.'?'cancelled':'not_cancellable';
}
