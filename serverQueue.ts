import crypto from 'node:crypto';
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
}): Promise<{ enqueued: boolean; jobId?: string }> {
  if (!hasSqlConfig()) {
    throw new Error('PostgreSQL queue is unavailable without database configuration.');
  }
  await ensureMigrationsApplied();
  const pool = getPool();
  const id = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const maxAttempts = Math.max(1, Math.min(10, Math.round(input.maxAttempts ?? 3)));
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
       ),
       candidates AS (
         SELECT j.id
         FROM a2u_execution_jobs j
         JOIN ranked r ON r.id = j.id
         WHERE r.active_cnt + r.ws_rn <= $2
         ORDER BY j.run_after ASC, j.created_at ASC
         LIMIT $1
         FOR UPDATE OF j SKIP LOCKED
       )
       UPDATE a2u_execution_jobs target
       SET status = 'running',
           attempts = target.attempts + 1,
           worker_id = $3,
           leased_until = NOW() + ($4 * INTERVAL '1 second'),
           updated_at = NOW()
       FROM candidates
       WHERE target.id = candidates.id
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

export async function extendJobLease(jobId: string, workerId: string, leaseSeconds = 90): Promise<void> {
  if (!hasSqlConfig()) return;
  await ensureMigrationsApplied();
  const pool = getPool();
  const safeLease = Math.max(15, Math.min(600, Math.round(leaseSeconds)));
  await pool.query(
    `UPDATE a2u_execution_jobs
     SET leased_until = NOW() + ($3 * INTERVAL '1 second'),
         updated_at = NOW()
     WHERE id = $1 AND worker_id = $2 AND status = 'running'`,
    [jobId, workerId, safeLease]
  );
}

export async function reclaimExpiredJobLeases(): Promise<{ requeued: number; failed: number }> {
  if (!hasSqlConfig()) return { requeued: 0, failed: 0 };
  await ensureMigrationsApplied();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reqRes = await client.query(
      `UPDATE a2u_execution_jobs
       SET status = 'queued',
           worker_id = NULL,
           leased_until = NULL,
           run_after = NOW() + INTERVAL '5 seconds',
           last_error = COALESCE(last_error, 'Worker execution lease expired; job recovered for retry.'),
           updated_at = NOW()
       WHERE status = 'running'
         AND leased_until IS NOT NULL
         AND leased_until < NOW()
         AND attempts < max_attempts`
    );
    const failRes = await client.query(
      `UPDATE a2u_execution_jobs
       SET status = 'failed',
           worker_id = NULL,
           leased_until = NULL,
           completed_at = NOW(),
           last_error = COALESCE(last_error, 'Execution exceeded maximum retry attempts after lease expiration.'),
           updated_at = NOW()
       WHERE status = 'running'
         AND leased_until IS NOT NULL
         AND leased_until < NOW()
         AND attempts >= max_attempts`
    );
    await client.query('COMMIT');
    return {
      requeued: reqRes.rowCount ?? 0,
      failed: failRes.rowCount ?? 0,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function completeExecutionJob(jobId: string, executionId: string): Promise<void> {
  if (!hasSqlConfig()) return;
  await ensureMigrationsApplied();
  const pool = getPool();
  await pool.query(
    `UPDATE a2u_execution_jobs
     SET status = 'completed',
         execution_id = $2,
         leased_until = NULL,
         worker_id = NULL,
         completed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1`,
    [jobId, executionId]
  );
}

export async function failExecutionJob(
  jobId: string,
  errorMessage: string,
  overrideRetryDelaySec?: number
): Promise<{ status: 'queued' | 'failed'; attempts: number }> {
  if (!hasSqlConfig()) return { status: 'failed', attempts: 1 };
  await ensureMigrationsApplied();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const rowRes = await client.query<{ attempts: number; max_attempts: number }>(
      'SELECT attempts, max_attempts FROM a2u_execution_jobs WHERE id = $1 FOR UPDATE',
      [jobId]
    );
    const row = rowRes.rows[0];
    if (!row) {
      await client.query('COMMIT');
      return { status: 'failed', attempts: 0 };
    }
    const attempts = Number(row.attempts ?? 1);
    const maxAttempts = Number(row.max_attempts ?? 3);
    const safeError = String(errorMessage || 'Execution failed').slice(0, 1000);

    if (attempts < maxAttempts) {
      const delaySec =
        overrideRetryDelaySec !== undefined
          ? Math.max(1, overrideRetryDelaySec)
          : Math.min(300, 15 * Math.pow(2, Math.max(0, attempts - 1)));
      await client.query(
        `UPDATE a2u_execution_jobs
         SET status = 'queued',
             run_after = NOW() + ($2 * INTERVAL '1 second'),
             leased_until = NULL,
             worker_id = NULL,
             last_error = $3,
             updated_at = NOW()
         WHERE id = $1`,
        [jobId, delaySec, safeError]
      );
      await client.query('COMMIT');
      return { status: 'queued', attempts };
    }

    await client.query(
      `UPDATE a2u_execution_jobs
       SET status = 'failed',
           leased_until = NULL,
           worker_id = NULL,
           last_error = $2,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [jobId, safeError]
    );
    await client.query('COMMIT');
    return { status: 'failed', attempts };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function claimDueSchedules(
  workerId: string,
  limit = 20
): Promise<ClaimedSchedule[]> {
  if (!hasSqlConfig()) return [];
  await ensureMigrationsApplied();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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
       JOIN a2u_workflows w ON w.id = s.workflow_id
       JOIN a2u_users u ON u.id = s.workspace_user_id
       WHERE s.active = TRUE
         AND w.active = TRUE
         AND u.status <> 'suspended'
         AND s.next_run_at <= NOW()
         AND (s.locked_until IS NULL OR s.locked_until < NOW())
       ORDER BY s.next_run_at ASC
       LIMIT $1
       FOR UPDATE OF s SKIP LOCKED`,
      [safeLimit]
    );

    const claimed: ClaimedSchedule[] = [];
    for (const row of dueRes.rows) {
      const intervalMs = Math.max(10_000, Number(row.interval_ms || 60_000));
      const scheduledAtMs = new Date(row.next_run_at).getTime();
      const windowSlot = Math.floor(scheduledAtMs / intervalMs);
      const idempotencyKey = `sched:${row.id}:${windowSlot}`;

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

      claimed.push({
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
