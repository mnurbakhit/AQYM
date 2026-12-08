import pg from 'pg';
import type { Pool as PgPool, PoolClient } from 'pg';

const { Pool } = pg;

export interface PostgresStoreSnapshot {
  users: Array<{
    id: string;
    email: string;
    role: string;
    status: string;
    [key: string]: unknown;
  }>;
  workspaces: Record<
    string,
    {
      workflows: unknown[];
      credentials: unknown[];
      executions: unknown[];
      logs: unknown[];
      lastScheduleRunAt: Record<string, number>;
      usage?: unknown;
    }
  >;
  platformSettings: unknown;
  adminAuditLogs: Array<{
    id: string;
    timestamp: string;
    actorEmail: string;
    action: string;
    [key: string]: unknown;
  }>;
  translationCache: Record<string, Record<string, string>>;
  supportTickets: Array<{
    id: string;
    ownerId?: string;
    status?: string;
    [key: string]: unknown;
  }>;
  billingOrders: Array<{
    id: string;
    userId?: string;
    mode?: string;
    [key: string]: unknown;
  }>;
  paymentConnections: Array<{
    id: string;
    ownerId?: string;
    [key: string]: unknown;
  }>;
  billingSettings: unknown;
}

export interface PostgresLoadResult {
  empty: boolean;
  version: number;
  snapshot: Partial<PostgresStoreSnapshot>;
}

let poolInstance: PgPool | null = null;
let schemaReady = false;

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function resolveSslOption(connectionString: string): boolean | { rejectUnauthorized: boolean } {
  const forceSsl = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (forceSsl === 'false' || /sslmode=disable/i.test(connectionString)) {
    return false;
  }
  if (forceSsl === 'true' || /sslmode=(require|verify-ca|verify-full)/i.test(connectionString)) {
    return {
      rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
    };
  }
  return false;
}

function getPool(): PgPool {
  if (poolInstance) return poolInstance;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured.');
  }
  const ssl = resolveSslOption(connectionString);
  poolInstance = new Pool({
    connectionString,
    max: Math.max(4, Number(process.env.DATABASE_POOL_MAX) || 12),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(ssl ? { ssl } : {}),
  });
  poolInstance.on('error', (err) => {
    console.error('[A2U Postgres] Unexpected pool error:', err.message);
  });
  return poolInstance;
}

async function ensureSchema(client: PoolClient): Promise<void> {
  if (schemaReady) return;
  await client.query(`
    CREATE TABLE IF NOT EXISTS a2u_users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_a2u_users_email ON a2u_users (email);

    CREATE TABLE IF NOT EXISTS a2u_workspaces (
      user_id TEXT PRIMARY KEY,
      workflows JSONB NOT NULL DEFAULT '[]'::jsonb,
      credentials JSONB NOT NULL DEFAULT '[]'::jsonb,
      executions JSONB NOT NULL DEFAULT '[]'::jsonb,
      logs JSONB NOT NULL DEFAULT '[]'::jsonb,
      last_schedule_run_at JSONB NOT NULL DEFAULT '{}'::jsonb,
      usage JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS a2u_support_tickets (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      status TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_a2u_support_tickets_owner ON a2u_support_tickets (owner_id);

    CREATE TABLE IF NOT EXISTS a2u_billing_orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      mode TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_a2u_billing_orders_user ON a2u_billing_orders (user_id);

    CREATE TABLE IF NOT EXISTS a2u_payment_connections (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_a2u_payment_connections_owner ON a2u_payment_connections (owner_id);

    CREATE TABLE IF NOT EXISTS a2u_audit_logs (
      id TEXT PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      data JSONB NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_a2u_audit_logs_ts ON a2u_audit_logs (timestamp DESC);

    CREATE TABLE IF NOT EXISTS a2u_kv_state (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  schemaReady = true;
}

async function readSnapshotFromClient(client: PoolClient): Promise<PostgresLoadResult> {
  const [usersRes, wsRes, ticketsRes, ordersRes, connsRes, auditRes, kvRes] = await Promise.all([
    client.query<{ data: PostgresStoreSnapshot['users'][number] }>(
      'SELECT data FROM a2u_users ORDER BY (data->>\'createdAt\') ASC NULLS LAST, id ASC'
    ),
    client.query<{
      user_id: string;
      workflows: unknown[];
      credentials: unknown[];
      executions: unknown[];
      logs: unknown[];
      last_schedule_run_at: Record<string, number>;
      usage: unknown;
    }>(
      'SELECT user_id, workflows, credentials, executions, logs, last_schedule_run_at, usage FROM a2u_workspaces'
    ),
    client.query<{ data: PostgresStoreSnapshot['supportTickets'][number] }>(
      'SELECT data FROM a2u_support_tickets ORDER BY updated_at DESC'
    ),
    client.query<{ data: PostgresStoreSnapshot['billingOrders'][number] }>(
      'SELECT data FROM a2u_billing_orders ORDER BY updated_at DESC'
    ),
    client.query<{ data: PostgresStoreSnapshot['paymentConnections'][number] }>(
      'SELECT data FROM a2u_payment_connections'
    ),
    client.query<{ data: PostgresStoreSnapshot['adminAuditLogs'][number] }>(
      'SELECT data FROM a2u_audit_logs ORDER BY timestamp DESC LIMIT 150'
    ),
    client.query<{ key: string; value: unknown }>('SELECT key, value FROM a2u_kv_state'),
  ]);

  const kvMap = new Map<string, unknown>();
  for (const row of kvRes.rows) {
    kvMap.set(row.key, row.value);
  }

  const workspaces: PostgresStoreSnapshot['workspaces'] = {};
  for (const row of wsRes.rows) {
    workspaces[row.user_id] = {
      workflows: Array.isArray(row.workflows) ? row.workflows : [],
      credentials: Array.isArray(row.credentials) ? row.credentials : [],
      executions: Array.isArray(row.executions) ? row.executions : [],
      logs: Array.isArray(row.logs) ? row.logs : [],
      lastScheduleRunAt:
        row.last_schedule_run_at && typeof row.last_schedule_run_at === 'object'
          ? row.last_schedule_run_at
          : {},
      ...(row.usage && typeof row.usage === 'object' && Object.keys(row.usage as object).length > 0
        ? { usage: row.usage }
        : {}),
    };
  }

  const versionObj = kvMap.get('store_version') as { v?: number } | undefined;
  const version = typeof versionObj?.v === 'number' ? versionObj.v : 0;

  const hasAnyRows =
    usersRes.rows.length > 0 ||
    wsRes.rows.length > 0 ||
    ticketsRes.rows.length > 0 ||
    ordersRes.rows.length > 0 ||
    connsRes.rows.length > 0 ||
    kvMap.has('platform_settings');

  return {
    empty: !hasAnyRows,
    version,
    snapshot: {
      users: usersRes.rows.map((r) => r.data),
      workspaces,
      supportTickets: ticketsRes.rows.map((r) => r.data),
      billingOrders: ordersRes.rows.map((r) => r.data),
      paymentConnections: connsRes.rows.map((r) => r.data),
      adminAuditLogs: auditRes.rows.map((r) => r.data),
      platformSettings: kvMap.get('platform_settings'),
      billingSettings: kvMap.get('billing_settings'),
      translationCache: (kvMap.get('translation_cache') as Record<string, Record<string, string>>) ?? {},
    },
  };
}

export async function initPostgresAndLoad(maxAttempts = 12): Promise<PostgresLoadResult> {
  const pool = getPool();
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const client = await pool.connect();
      try {
        await ensureSchema(client);
        return await readSnapshotFromClient(client);
      } finally {
        client.release();
      }
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'PostgreSQL init failed'));
}

export async function loadStoreFromPostgres(): Promise<PostgresLoadResult> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await ensureSchema(client);
    return await readSnapshotFromClient(client);
  } finally {
    client.release();
  }
}

export async function getPostgresStoreVersion(): Promise<number> {
  if (!isPostgresConfigured()) return 0;
  const pool = getPool();
  const res = await pool.query<{ v: string | number | null }>(
    `SELECT COALESCE((value->>'v')::bigint, 0) AS v FROM a2u_kv_state WHERE key = 'store_version'`
  );
  return Number(res.rows[0]?.v ?? 0);
}

export async function saveStoreToPostgres(snapshot: PostgresStoreSnapshot): Promise<number> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await ensureSchema(client);
    await client.query('BEGIN');

    // 1. Users
    const users = snapshot.users ?? [];
    if (users.length === 0) {
      await client.query('DELETE FROM a2u_users');
    } else {
      const ids = users.map((u) => String(u.id));
      const emails = users.map((u) => String(u.email).toLowerCase());
      const roles = users.map((u) => String(u.role || 'member'));
      const statuses = users.map((u) => String(u.status || 'active'));
      const datas = users.map((u) => JSON.stringify(u));
      await client.query(
        `INSERT INTO a2u_users (id, email, role, status, data, updated_at)
         SELECT u_id, u_email, u_role, u_status, u_data, NOW()
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::jsonb[])
           AS t(u_id, u_email, u_role, u_status, u_data)
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           role = EXCLUDED.role,
           status = EXCLUDED.status,
           data = EXCLUDED.data,
           updated_at = NOW()`,
        [ids, emails, roles, statuses, datas]
      );
      await client.query('DELETE FROM a2u_users WHERE NOT (id = ANY($1::text[]))', [ids]);
    }

    // 2. Workspaces
    const wsEntries = Object.entries(snapshot.workspaces ?? {});
    if (wsEntries.length === 0) {
      await client.query('DELETE FROM a2u_workspaces');
    } else {
      const userIds = wsEntries.map(([uid]) => uid);
      const workflows = wsEntries.map(([, w]) => JSON.stringify(w.workflows ?? []));
      const credentials = wsEntries.map(([, w]) => JSON.stringify(w.credentials ?? []));
      const executions = wsEntries.map(([, w]) => JSON.stringify(w.executions ?? []));
      const logs = wsEntries.map(([, w]) => JSON.stringify(w.logs ?? []));
      const schedules = wsEntries.map(([, w]) => JSON.stringify(w.lastScheduleRunAt ?? {}));
      const usages = wsEntries.map(([, w]) => JSON.stringify(w.usage ?? {}));
      await client.query(
        `INSERT INTO a2u_workspaces (user_id, workflows, credentials, executions, logs, last_schedule_run_at, usage, updated_at)
         SELECT uid, wf, cr, ex, lg, sch, usg, NOW()
         FROM UNNEST($1::text[], $2::jsonb[], $3::jsonb[], $4::jsonb[], $5::jsonb[], $6::jsonb[], $7::jsonb[])
           AS t(uid, wf, cr, ex, lg, sch, usg)
         ON CONFLICT (user_id) DO UPDATE SET
           workflows = EXCLUDED.workflows,
           credentials = EXCLUDED.credentials,
           executions = EXCLUDED.executions,
           logs = EXCLUDED.logs,
           last_schedule_run_at = EXCLUDED.last_schedule_run_at,
           usage = EXCLUDED.usage,
           updated_at = NOW()`,
        [userIds, workflows, credentials, executions, logs, schedules, usages]
      );
      await client.query('DELETE FROM a2u_workspaces WHERE NOT (user_id = ANY($1::text[]))', [userIds]);
    }

    // 3. Support Tickets
    const tickets = snapshot.supportTickets ?? [];
    if (tickets.length === 0) {
      await client.query('DELETE FROM a2u_support_tickets');
    } else {
      const ids = tickets.map((t) => String(t.id));
      const owners = tickets.map((t) => String(t.ownerId || ''));
      const statuses = tickets.map((t) => String(t.status || 'open'));
      const datas = tickets.map((t) => JSON.stringify(t));
      await client.query(
        `INSERT INTO a2u_support_tickets (id, owner_id, status, data, updated_at)
         SELECT tid, oid, st, dt, NOW()
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::jsonb[])
           AS t(tid, oid, st, dt)
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           status = EXCLUDED.status,
           data = EXCLUDED.data,
           updated_at = NOW()`,
        [ids, owners, statuses, datas]
      );
      await client.query('DELETE FROM a2u_support_tickets WHERE NOT (id = ANY($1::text[]))', [ids]);
    }

    // 4. Billing Orders
    const orders = snapshot.billingOrders ?? [];
    if (orders.length === 0) {
      await client.query('DELETE FROM a2u_billing_orders');
    } else {
      const ids = orders.map((o) => String(o.id));
      const userIds = orders.map((o) => String(o.userId || ''));
      const modes = orders.map((o) => String(o.mode || 'test'));
      const datas = orders.map((o) => JSON.stringify(o));
      await client.query(
        `INSERT INTO a2u_billing_orders (id, user_id, mode, data, updated_at)
         SELECT oid, uid, md, dt, NOW()
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::jsonb[])
           AS t(oid, uid, md, dt)
         ON CONFLICT (id) DO UPDATE SET
           user_id = EXCLUDED.user_id,
           mode = EXCLUDED.mode,
           data = EXCLUDED.data,
           updated_at = NOW()`,
        [ids, userIds, modes, datas]
      );
      await client.query('DELETE FROM a2u_billing_orders WHERE NOT (id = ANY($1::text[]))', [ids]);
    }

    // 5. Workspace Payment Connections
    const conns = snapshot.paymentConnections ?? [];
    if (conns.length === 0) {
      await client.query('DELETE FROM a2u_payment_connections');
    } else {
      const ids = conns.map((c) => String(c.id));
      const owners = conns.map((c) => String(c.ownerId || ''));
      const datas = conns.map((c) => JSON.stringify(c));
      await client.query(
        `INSERT INTO a2u_payment_connections (id, owner_id, data, updated_at)
         SELECT cid, oid, dt, NOW()
         FROM UNNEST($1::text[], $2::text[], $3::jsonb[])
           AS t(cid, oid, dt)
         ON CONFLICT (id) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           data = EXCLUDED.data,
           updated_at = NOW()`,
        [ids, owners, datas]
      );
      await client.query('DELETE FROM a2u_payment_connections WHERE NOT (id = ANY($1::text[]))', [ids]);
    }

    // 6. Admin Audit Logs (keep newest 150)
    const audits = (snapshot.adminAuditLogs ?? []).slice(0, 150);
    if (audits.length === 0) {
      await client.query('DELETE FROM a2u_audit_logs');
    } else {
      const ids = audits.map((a) => String(a.id));
      const timestamps = audits.map((a) => String(a.timestamp || new Date().toISOString()));
      const actors = audits.map((a) => String(a.actorEmail || ''));
      const actions = audits.map((a) => String(a.action || ''));
      const datas = audits.map((a) => JSON.stringify(a));
      await client.query(
        `INSERT INTO a2u_audit_logs (id, timestamp, actor_email, action, data)
         SELECT aid, ts::timestamptz, ac, act, dt
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::jsonb[])
           AS t(aid, ts, ac, act, dt)
         ON CONFLICT (id) DO UPDATE SET
           timestamp = EXCLUDED.timestamp,
           actor_email = EXCLUDED.actor_email,
           action = EXCLUDED.action,
           data = EXCLUDED.data`,
        [ids, timestamps, actors, actions, datas]
      );
      await client.query('DELETE FROM a2u_audit_logs WHERE NOT (id = ANY($1::text[]))', [ids]);
    }

    // 7. KV Settings (platform_settings, billing_settings, translation_cache) + monotonic version
    const kvKeys = ['platform_settings', 'billing_settings', 'translation_cache'];
    const kvValues = [
      JSON.stringify(snapshot.platformSettings ?? {}),
      JSON.stringify(snapshot.billingSettings ?? {}),
      JSON.stringify(snapshot.translationCache ?? {}),
    ];
    await client.query(
      `INSERT INTO a2u_kv_state (key, value, updated_at)
       SELECT k, v, NOW()
       FROM UNNEST($1::text[], $2::jsonb[]) AS t(k, v)
       ON CONFLICT (key) DO UPDATE SET
         value = EXCLUDED.value,
         updated_at = NOW()`,
      [kvKeys, kvValues]
    );

    const verRes = await client.query<{ v: string | number }>(
      `INSERT INTO a2u_kv_state (key, value, updated_at)
       VALUES ('store_version', jsonb_build_object('v', 1), NOW())
       ON CONFLICT (key) DO UPDATE SET
         value = jsonb_build_object('v', COALESCE((a2u_kv_state.value->>'v')::bigint, 0) + 1),
         updated_at = NOW()
       RETURNING (value->>'v')::bigint AS v`
    );

    await client.query('COMMIT');
    return Number(verRes.rows[0]?.v ?? 1);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function checkPostgresHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  if (!isPostgresConfigured()) {
    return { configured: false, connected: false };
  }
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    return { configured: true, connected: true };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : 'PostgreSQL health check failed',
    };
  }
}

export async function closePostgresPool(): Promise<void> {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    schemaReady = false;
    await p.end();
  }
}
