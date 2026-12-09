import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { closePool, getPool, hasSqlConfig } from './src/db/index.ts';
import { ensureMigrationsApplied, EXPECTED_SCHEMA_VERSION, getMigrationStatus } from './src/db/migrations.ts';
import { decryptSecret, encryptSecret, getActiveKeyVersion, getEncryptionStatus, rotateEncryptedPayload } from './serverCrypto.ts';
import { BILLING_ACCESS_DAYS } from './src/data/billing.ts';
import type { BillingOrder, BillingSettings } from './src/data/billing.ts';
import type { SupportTicket, TicketMessage } from './src/data/support.ts';
import type { PlanLimits, UsagePlanId } from './src/data/usagePlans.ts';

export class ConcurrencyConflictError extends Error {
  status: number;
  constructor(message = 'Conflict: record was modified by another session or instance. Reload and retry.') {
    super(message);
    this.name = 'ConcurrencyConflictError';
    this.status = 409;
  }
}

export class DatabaseUnavailableError extends Error {
  status: number;
  constructor(message = 'PostgreSQL database is unavailable.') {
    super(message);
    this.name = 'DatabaseUnavailableError';
    this.status = 503;
  }
}

export class UnauthorizedResourceError extends Error {
  status: number;
  constructor(message = 'You do not have permission to access or modify this resource.') {
    super(message);
    this.name = 'UnauthorizedResourceError';
    this.status = 403;
  }
}

export function isPostgresConfigured(): boolean {
  return hasSqlConfig();
}

export function isPostgresRequired(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.A2U_REQUIRE_POSTGRES === 'true' ||
    hasSqlConfig()
  );
}

export async function closePostgresPool(): Promise<void> {
  await closePool();
}

async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureMigrationsApplied();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function withDb<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureMigrationsApplied();
  const pool = getPool();
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

// ---------------- Shared Types matching serverStore ----------------

export interface RepoUser {
  id: string;
  firebaseUid?: string;
  name: string;
  email: string;
  role: 'super_admin' | 'admin' | 'member';
  status: 'active' | 'suspended';
  suspendedUntil?: string;
  plan?: UsagePlanId;
  customLimits?: Partial<PlanLimits>;
  preferredLocale?: string;
  avatarUrl?: string;
  phone?: string;
  phoneVerified?: boolean;
  jobTitle?: string;
  bio?: string;
  twoFactorEnabled?: boolean;
  totpSecretEncrypted?: string;
  pendingTotpSecretEncrypted?: string;
  recoveryCodeHashes?: string[];
  passwordHash: string;
  salt: string;
  version: number;
  createdAt: string;
}

export interface RepoSession {
  id: string;
  userId: string;
  tokenHash: string;
  userAgent?: string;
  ipAddress?: string;
  expiresAt: string;
  revokedAt?: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface RepoWorkflowNode {
  id: string;
  type: string;
  name: string;
  position: { x: number; y: number };
  disabled?: boolean;
  parameters: Record<string, unknown>;
}

export interface RepoWorkflowEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export interface RepoWorkflow {
  id: string;
  name: string;
  description: string;
  flowType?: string;
  active: boolean;
  publishedVersion?: number;
  publishedAt?: string;
  version?: number;
  updatedAt: string;
  createdAt: string;
  createdByUserId?: string;
  createdByName?: string;
  createdByEmail?: string;
  nodes: RepoWorkflowNode[];
  edges: RepoWorkflowEdge[];
  groups?: unknown[];
}

export interface RepoCredential {
  id: string;
  name: string;
  provider?: string;
  type: 'bearer_token' | 'api_key_header' | 'basic_auth';
  headerName?: string;
  value: string;
  hasValue?: boolean;
  maskedValue?: string;
  version?: number;
  username?: string;
  createdAt: string;
}

export interface RepoLogEntry {
  id: string;
  workflowId: string;
  workflowName: string;
  executionId?: string;
  timestamp: string;
  source: 'browser' | 'server';
  level: 'info' | 'success' | 'warn' | 'error';
  nodeId?: string;
  nodeName?: string;
  message: string;
  durationMs?: number;
}

export interface RepoExecutionRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  mode: 'manual' | 'webhook' | 'schedule' | 'payment' | 'single_node';
  status: 'success' | 'error';
  startedAt: string;
  durationMs: number;
  triggeredByName?: string;
  nodeResults: Record<string, unknown>;
  executionOrder: string[];
  errorMessage?: string;
}

export interface RepoUsageCounters {
  dailyDateKey: string;
  dailyExecutions: number;
  dailyAiRequests: number;
  dailyAiTokens: number;
  monthKey: string;
  monthlyExecutions: number;
  monthlyAiTokens: number;
}

export interface RepoAuditEntry {
  id: string;
  timestamp: string;
  actorEmail: string;
  action: string;
  target?: string;
  details: string;
}

export interface RepoPaymentConnection {
  id: string;
  ownerId: string;
  name: string;
  gateway: string;
  mode: string;
  encryptedValues: string;
  keyVersion: number;
  version: number;
}

// ---------------- Row Mappers ----------------

function mapUserRow(row: Record<string, unknown>): RepoUser {
  return {
    id: String(row.id),
    ...(row.firebase_uid ? { firebaseUid: String(row.firebase_uid) } : {}),
    name: String(row.name || ''),
    email: String(row.email || ''),
    role: (String(row.role || 'member') as RepoUser['role']),
    status: (String(row.status || 'active') as RepoUser['status']),
    ...(row.suspended_until ? { suspendedUntil: new Date(row.suspended_until as string | Date).toISOString() } : {}),
    ...(row.plan ? { plan: String(row.plan) } : {}),
    ...(row.custom_limits && typeof row.custom_limits === 'object' ? { customLimits: row.custom_limits as Partial<PlanLimits> } : {}),
    preferredLocale: String(row.preferred_locale || 'mn'),
    ...(row.avatar_url ? { avatarUrl: String(row.avatar_url) } : {}),
    ...(row.phone ? { phone: String(row.phone) } : {}),
    phoneVerified: Boolean(row.phone_verified),
    ...(row.job_title ? { jobTitle: String(row.job_title) } : {}),
    ...(row.bio ? { bio: String(row.bio) } : {}),
    twoFactorEnabled: Boolean(row.two_factor_enabled),
    ...(row.totp_secret_encrypted ? { totpSecretEncrypted: String(row.totp_secret_encrypted) } : {}),
    ...(row.pending_totp_secret_encrypted ? { pendingTotpSecretEncrypted: String(row.pending_totp_secret_encrypted) } : {}),
    recoveryCodeHashes: Array.isArray(row.recovery_code_hashes) ? (row.recovery_code_hashes as string[]) : [],
    passwordHash: String(row.password_hash || ''),
    salt: String(row.salt || ''),
    version: Number(row.version ?? 1),
    createdAt: new Date((row.created_at as string | Date) || Date.now()).toISOString(),
  };
}

function credAad(userId: string, credId: string): string {
  return `a2u:cred:${userId}:${credId}`;
}

interface CredEncryptedEnvelope {
  provider?: string;
  headerName?: string;
  username?: string;
  value?: string;
  last4?: string;
}

function decodeCredentialRow(row: Record<string, unknown>, decryptSecrets: boolean): RepoCredential {
  const id = String(row.id);
  const userId = String(row.workspace_user_id);
  const stored = String(row.encrypted_data || '');
  let parsed: CredEncryptedEnvelope = {};
  try {
    const plainJson = decryptSecret(stored, credAad(userId, id));
    if (plainJson) {
      parsed = JSON.parse(plainJson) as CredEncryptedEnvelope;
    }
  } catch {
    parsed = {};
  }
  const plainVal = typeof parsed.value === 'string' ? parsed.value : '';
  const last4 = parsed.last4 || (plainVal.length >= 4 ? plainVal.slice(-4) : '');
  return {
    id,
    name: String(row.name || ''),
    ...(parsed.provider ? { provider: parsed.provider } : {}),
    type: (String(row.type || 'bearer_token') as RepoCredential['type']),
    ...(parsed.headerName ? { headerName: parsed.headerName } : {}),
    ...(parsed.username ? { username: parsed.username } : {}),
    value: decryptSecrets ? plainVal : '',
    hasValue: Boolean(plainVal || last4),
    maskedValue: last4 ? `••••••••${last4}` : '••••••••',
    version: Number(row.version ?? 1),
    createdAt: new Date((row.created_at as string | Date) || Date.now()).toISOString(),
  };
}

function computeScheduleIntervalMs(params: Record<string, unknown> | undefined): number {
  const val = Math.max(1, Number(params?.intervalValue || 15));
  const unit = String(params?.intervalUnit || 'minutes');
  if (unit === 'seconds') return Math.max(10_000, val * 1000);
  if (unit === 'minutes') return val * 60 * 1000;
  if (unit === 'hours') return val * 60 * 60 * 1000;
  if (unit === 'days') return val * 24 * 60 * 60 * 1000;
  return 15 * 60 * 1000;
}

// ---------------- Users Repository ----------------

export async function repoGetUserById(userId: string): Promise<RepoUser | null> {
  return withDb(async (client) => {
    const res = await client.query('SELECT * FROM a2u_users WHERE id = $1 LIMIT 1', [userId]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  });
}

export async function repoGetUserByEmail(email: string): Promise<RepoUser | null> {
  const clean = email.trim().toLowerCase();
  return withDb(async (client) => {
    const res = await client.query('SELECT * FROM a2u_users WHERE LOWER(email) = $1 LIMIT 1', [clean]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  });
}

export async function repoGetUserByFirebaseUid(firebaseUid: string): Promise<RepoUser | null> {
  return withDb(async (client) => {
    const res = await client.query('SELECT * FROM a2u_users WHERE firebase_uid = $1 LIMIT 1', [firebaseUid]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  });
}

export async function repoListUsers(): Promise<RepoUser[]> {
  return withDb(async (client) => {
    const res = await client.query('SELECT * FROM a2u_users ORDER BY created_at ASC, id ASC');
    return res.rows.map(mapUserRow);
  });
}

export async function repoCountSuperAdmins(): Promise<number> {
  return withDb(async (client) => {
    const res = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM a2u_users WHERE role = 'super_admin'`
    );
    return Number(res.rows[0]?.cnt ?? 0);
  });
}

export async function repoGetSuperAdminEmails(): Promise<string[]> {
  return withDb(async (client) => {
    const res = await client.query<{ email: string }>(
      `SELECT email FROM a2u_users WHERE role = 'super_admin' AND status <> 'suspended'`
    );
    return res.rows.map((r) => String(r.email).trim().toLowerCase()).filter(Boolean);
  });
}

export async function repoCreateUserTx(
  user: Omit<RepoUser, 'version'>,
  audit?: RepoAuditEntry
): Promise<RepoUser> {
  return withTransaction(async (client) => {
    // Public registration MUST never pass super_admin except when called from explicit bootstrap
    const res = await client.query(
      `INSERT INTO a2u_users (
         id, firebase_uid, email, name, role, status, suspended_until, plan, custom_limits,
         preferred_locale, avatar_url, phone, phone_verified, job_title, bio,
         two_factor_enabled, totp_secret_encrypted, pending_totp_secret_encrypted,
         recovery_code_hashes, password_hash, salt, version, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb,
         $10, $11, $12, $13, $14, $15,
         $16, $17, $18, $19::jsonb, $20, $21, 1, $22, NOW()
       )
       RETURNING *`,
      [
        user.id,
        user.firebaseUid ?? null,
        user.email.trim().toLowerCase(),
        user.name,
        user.role,
        user.status,
        user.suspendedUntil ? new Date(user.suspendedUntil) : null,
        user.plan ?? null,
        user.customLimits ? JSON.stringify(user.customLimits) : null,
        user.preferredLocale || 'mn',
        user.avatarUrl ?? null,
        user.phone ?? null,
        Boolean(user.phoneVerified),
        user.jobTitle ?? null,
        user.bio ?? null,
        Boolean(user.twoFactorEnabled),
        user.totpSecretEncrypted ?? null,
        user.pendingTotpSecretEncrypted ?? null,
        JSON.stringify(user.recoveryCodeHashes ?? []),
        user.passwordHash,
        user.salt,
        new Date(user.createdAt || Date.now()),
      ]
    );
    await client.query(
      `INSERT INTO a2u_workspaces (user_id, version, updated_at) VALUES ($1, 1, NOW()) ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toISOString().slice(0, 7);
    await client.query(
      `INSERT INTO a2u_usage_counters (user_id, daily_date_key, month_key, version, updated_at)
       VALUES ($1, $2, $3, 1, NOW()) ON CONFLICT (user_id) DO NOTHING`,
      [user.id, today, month]
    );
    if (audit) {
      await insertAuditTx(client, audit);
    }
    return mapUserRow(res.rows[0]);
  });
}

export async function repoUpdateUserVersioned(
  userId: string,
  patch: Partial<Omit<RepoUser, 'id' | 'createdAt' | 'version'>>,
  expectedVersion?: number,
  audit?: RepoAuditEntry
): Promise<RepoUser | null> {
  return withTransaction(async (client) => {
    const existingRes = await client.query('SELECT * FROM a2u_users WHERE id = $1 FOR UPDATE', [userId]);
    if (!existingRes.rows[0]) return null;
    const current = mapUserRow(existingRes.rows[0]);
    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      throw new ConcurrencyConflictError('User record was modified concurrently.');
    }

    const res = await client.query(
      `UPDATE a2u_users SET
         firebase_uid = $2,
         email = $3,
         name = $4,
         role = $5,
         status = $6,
         suspended_until = $7,
         plan = $8,
         custom_limits = $9::jsonb,
         preferred_locale = $10,
         avatar_url = $11,
         phone = $12,
         phone_verified = $13,
         job_title = $14,
         bio = $15,
         two_factor_enabled = $16,
         totp_secret_encrypted = $17,
         pending_totp_secret_encrypted = $18,
         recovery_code_hashes = $19::jsonb,
         password_hash = $20,
         salt = $21,
         version = version + 1,
         updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        userId,
        patch.firebaseUid !== undefined ? patch.firebaseUid : current.firebaseUid ?? null,
        patch.email !== undefined ? patch.email.trim().toLowerCase() : current.email,
        patch.name !== undefined ? patch.name : current.name,
        patch.role !== undefined ? patch.role : current.role,
        patch.status !== undefined ? patch.status : current.status,
        patch.suspendedUntil !== undefined
          ? (patch.suspendedUntil ? new Date(patch.suspendedUntil) : null)
          : (current.suspendedUntil ? new Date(current.suspendedUntil) : null),
        'plan' in patch ? (patch.plan ?? null) : (current.plan ?? null),
        'customLimits' in patch
          ? (patch.customLimits ? JSON.stringify(patch.customLimits) : null)
          : (current.customLimits ? JSON.stringify(current.customLimits) : null),
        patch.preferredLocale !== undefined ? patch.preferredLocale : current.preferredLocale || 'mn',
        patch.avatarUrl !== undefined ? patch.avatarUrl || null : current.avatarUrl ?? null,
        patch.phone !== undefined ? patch.phone || null : current.phone ?? null,
        patch.phoneVerified !== undefined ? patch.phoneVerified : Boolean(current.phoneVerified),
        patch.jobTitle !== undefined ? patch.jobTitle || null : current.jobTitle ?? null,
        patch.bio !== undefined ? patch.bio || null : current.bio ?? null,
        patch.twoFactorEnabled !== undefined ? patch.twoFactorEnabled : Boolean(current.twoFactorEnabled),
        'totpSecretEncrypted' in patch ? (patch.totpSecretEncrypted ?? null) : (current.totpSecretEncrypted ?? null),
        'pendingTotpSecretEncrypted' in patch
          ? (patch.pendingTotpSecretEncrypted ?? null)
          : (current.pendingTotpSecretEncrypted ?? null),
        JSON.stringify(
          'recoveryCodeHashes' in patch
            ? (patch.recoveryCodeHashes ?? [])
            : (current.recoveryCodeHashes ?? [])
        ),
        patch.passwordHash !== undefined ? patch.passwordHash : current.passwordHash,
        patch.salt !== undefined ? patch.salt : current.salt,
      ]
    );
    if (audit) await insertAuditTx(client, audit);
    return mapUserRow(res.rows[0]);
  });
}

export async function repoBootstrapSuperAdmin(
  userId: string,
  audit: RepoAuditEntry
): Promise<{ ok: true; user: RepoUser } | { ok: false; reason: 'not_found' | 'already_exists' }> {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(948271001)');
    const existingAdmin = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM a2u_users WHERE role = 'super_admin'`
    );
    const targetRes = await client.query('SELECT * FROM a2u_users WHERE id = $1 FOR UPDATE', [userId]);
    if (!targetRes.rows[0]) {
      return { ok: false, reason: 'not_found' };
    }
    const target = mapUserRow(targetRes.rows[0]);
    if (Number(existingAdmin.rows[0]?.cnt ?? 0) > 0 && target.role !== 'super_admin') {
      return { ok: false, reason: 'already_exists' };
    }
    const upd = await client.query(
      `UPDATE a2u_users
       SET role = 'super_admin', plan = NULL, custom_limits = NULL, version = version + 1, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [userId]
    );
    await insertAuditTx(client, audit);
    return { ok: true, user: mapUserRow(upd.rows[0]) };
  });
}

export async function repoReassignPlanUsers(
  fromPlanId: string,
  replacementPlanId: string,
  defaultPlanId: string
): Promise<number> {
  return withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE a2u_users
       SET plan = $1, version = version + 1, updated_at = NOW()
       WHERE role <> 'super_admin' AND COALESCE(plan, $2) = $3`,
      [replacementPlanId, defaultPlanId, fromPlanId]
    );
    return res.rowCount ?? 0;
  });
}

export async function repoReassignLanguageUsers(fromCode: string, defaultCode: string): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE a2u_users SET preferred_locale = $1, updated_at = NOW() WHERE preferred_locale = $2`,
      [defaultCode, fromCode]
    );
  });
}

export async function repoDeleteUserExplicit(userId: string, audit: RepoAuditEntry): Promise<boolean> {
  return withTransaction(async (client) => {
    const res = await client.query('DELETE FROM a2u_users WHERE id = $1', [userId]);
    if ((res.rowCount ?? 0) === 0) return false;
    await insertAuditTx(client, audit);
    return true;
  });
}

// ---------------- Sessions Repository ----------------

export async function repoCreateSession(session: {
  id: string;
  userId: string;
  tokenHash: string;
  userAgent?: string;
  ipAddress?: string;
  expiresAt: Date;
}): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO a2u_sessions (id, user_id, token_hash, user_agent, ip_address, expires_at, created_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
      [
        session.id,
        session.userId,
        session.tokenHash,
        session.userAgent?.slice(0, 240) ?? null,
        session.ipAddress?.slice(0, 64) ?? null,
        session.expiresAt,
      ]
    );
  });
}

export async function repoGetValidSessionUserByTokenHash(
  tokenHash: string
): Promise<{ sessionId: string; user: RepoUser } | null> {
  return withDb(async (client) => {
    const res = await client.query(
      `SELECT s.id AS session_id, u.*
       FROM a2u_sessions s
       JOIN a2u_users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash]
    );
    if (!res.rows[0]) return null;
    const sessionId = String(res.rows[0].session_id);
    // Touch last_seen_at opportunistically (only if > 60s old to reduce write amplification)
    await client.query(
      `UPDATE a2u_sessions SET last_seen_at = NOW()
       WHERE id = $1 AND last_seen_at < NOW() - INTERVAL '60 seconds'`,
      [sessionId]
    ).catch(() => undefined);
    return { sessionId, user: mapUserRow(res.rows[0]) };
  });
}

export async function repoRevokeSessionByTokenHash(tokenHash: string): Promise<boolean> {
  return withDb(async (client) => {
    const res = await client.query(
      `UPDATE a2u_sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

export async function repoRevokeSessionById(userId: string, sessionId: string): Promise<boolean> {
  return withDb(async (client) => {
    const res = await client.query(
      `UPDATE a2u_sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [sessionId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

export async function repoRevokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<number> {
  return withDb(async (client) => {
    const res = exceptSessionId
      ? await client.query(
          `UPDATE a2u_sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
          [userId, exceptSessionId]
        )
      : await client.query(
          `UPDATE a2u_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
          [userId]
        );
    return res.rowCount ?? 0;
  });
}

export async function repoListUserSessions(userId: string): Promise<
  Array<{
    id: string;
    userAgent: string;
    ipAddress: string;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
  }>
> {
  return withDb(async (client) => {
    const res = await client.query(
      `SELECT id, user_agent, ip_address, created_at, last_seen_at, expires_at
       FROM a2u_sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
       ORDER BY last_seen_at DESC
       LIMIT 30`,
      [userId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      userAgent: String(r.user_agent || 'Browser session'),
      ipAddress: String(r.ip_address || ''),
      createdAt: new Date(r.created_at as string | Date).toISOString(),
      lastSeenAt: new Date(r.last_seen_at as string | Date).toISOString(),
      expiresAt: new Date(r.expires_at as string | Date).toISOString(),
    }));
  });
}

// ---------------- Usage Counters Repository ----------------

function defaultUsageRow(): RepoUsageCounters {
  return {
    dailyDateKey: new Date().toISOString().slice(0, 10),
    dailyExecutions: 0,
    dailyAiRequests: 0,
    dailyAiTokens: 0,
    monthKey: new Date().toISOString().slice(0, 7),
    monthlyExecutions: 0,
    monthlyAiTokens: 0,
  };
}

function normalizeUsageCounters(row: Record<string, unknown> | undefined): RepoUsageCounters {
  const today = new Date().toISOString().slice(0, 10);
  const month = new Date().toISOString().slice(0, 7);
  if (!row) return defaultUsageRow();
  const sameDay = String(row.daily_date_key || '') === today;
  const sameMonth = String(row.month_key || '') === month;
  return {
    dailyDateKey: today,
    dailyExecutions: sameDay ? Number(row.daily_executions || 0) : 0,
    dailyAiRequests: sameDay ? Number(row.daily_ai_requests || 0) : 0,
    dailyAiTokens: sameDay ? Number(row.daily_ai_tokens || 0) : 0,
    monthKey: month,
    monthlyExecutions: sameMonth ? Number(row.monthly_executions || 0) : 0,
    monthlyAiTokens: sameMonth ? Number(row.monthly_ai_tokens || 0) : 0,
  };
}

export async function repoGetUsageCounters(userId: string): Promise<RepoUsageCounters> {
  return withDb(async (client) => {
    const res = await client.query('SELECT * FROM a2u_usage_counters WHERE user_id = $1 LIMIT 1', [userId]);
    return normalizeUsageCounters(res.rows[0]);
  });
}

export async function repoCheckAndIncrementExecution(
  userId: string,
  dailyLimit: number,
  count = 1
): Promise<{ allowed: boolean; usage: RepoUsageCounters }> {
  return withTransaction(async (client) => {
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toISOString().slice(0, 7);
    await client.query(
      `INSERT INTO a2u_usage_counters (user_id, daily_date_key, month_key, version, updated_at)
       VALUES ($1, $2, $3, 1, NOW()) ON CONFLICT (user_id) DO NOTHING`,
      [userId, today, month]
    );
    const curRes = await client.query(
      'SELECT * FROM a2u_usage_counters WHERE user_id = $1 FOR UPDATE',
      [userId]
    );
    const current = normalizeUsageCounters(curRes.rows[0]);
    if (dailyLimit > 0 && current.dailyExecutions + count > dailyLimit) {
      return { allowed: false, usage: current };
    }
    const next: RepoUsageCounters = {
      ...current,
      dailyExecutions: current.dailyExecutions + count,
      monthlyExecutions: current.monthlyExecutions + count,
    };
    await client.query(
      `UPDATE a2u_usage_counters SET
         daily_date_key = $2,
         daily_executions = $3,
         daily_ai_requests = $4,
         daily_ai_tokens = $5,
         month_key = $6,
         monthly_executions = $7,
         monthly_ai_tokens = $8,
         version = version + 1,
         updated_at = NOW()
       WHERE user_id = $1`,
      [
        userId,
        next.dailyDateKey,
        next.dailyExecutions,
        next.dailyAiRequests,
        next.dailyAiTokens,
        next.monthKey,
        next.monthlyExecutions,
        next.monthlyAiTokens,
      ]
    );
    return { allowed: true, usage: next };
  });
}

// One row per authenticated account. Reserve the request before upstream work;
// record returned tokens separately, without incrementing the request a second time.
async function repoUpdateAiUsage(userId:string,totalTokens:number,requestIncrement:0|1,limits?:{dailyAiRequestsLimit:number;monthlyAiTokensLimit:number}):Promise<RepoUsageCounters|null> {
  const safeTokens = Math.min(2147483647,Math.max(0, Math.round(Number(totalTokens) || 0)));
  return withTransaction(async (client) => {
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toISOString().slice(0, 7);
    await client.query(
      `INSERT INTO a2u_usage_counters (user_id, daily_date_key, month_key, version, updated_at)
       VALUES ($1, $2, $3, 1, NOW()) ON CONFLICT (user_id) DO NOTHING`,
      [userId, today, month]
    );
    const curRes = await client.query('SELECT * FROM a2u_usage_counters WHERE user_id = $1 FOR UPDATE', [userId]);
    const current = normalizeUsageCounters(curRes.rows[0]);
    if(limits && ((limits.dailyAiRequestsLimit>0 && current.dailyAiRequests>=limits.dailyAiRequestsLimit) ||
      (limits.monthlyAiTokensLimit>0 && current.monthlyAiTokens>=limits.monthlyAiTokensLimit))) return null;
    const next: RepoUsageCounters = {
      ...current,
      dailyAiRequests: Math.min(2147483647,current.dailyAiRequests + requestIncrement),
      dailyAiTokens: Math.min(2147483647,current.dailyAiTokens + safeTokens),
      monthlyAiTokens: Math.min(2147483647,current.monthlyAiTokens + safeTokens),
    };
    await client.query(
      `UPDATE a2u_usage_counters SET
         daily_date_key = $2,
         daily_executions = $3,
         daily_ai_requests = $4,
         daily_ai_tokens = $5,
         month_key = $6,
         monthly_executions = $7,
         monthly_ai_tokens = $8,
         version = version + 1,
         updated_at = NOW()
       WHERE user_id = $1`,
      [
        userId,
        next.dailyDateKey,
        next.dailyExecutions,
        next.dailyAiRequests,
        next.dailyAiTokens,
        next.monthKey,
        next.monthlyExecutions,
        next.monthlyAiTokens,
      ]
    );
    return next;
  });
}

export async function repoReserveAiRequest(userId:string,limits:{dailyAiRequestsLimit:number;monthlyAiTokensLimit:number}):Promise<RepoUsageCounters|null>{
  return repoUpdateAiUsage(userId,0,1,limits);
}
export async function repoRecordAiTokens(userId:string,totalTokens:number):Promise<RepoUsageCounters>{
  return (await repoUpdateAiUsage(userId,totalTokens,0))!;
}
// Compatibility for old direct callers. Do not use after reserving a request.
export async function repoRecordAiUsage(userId:string,totalTokens:number):Promise<RepoUsageCounters>{
  return (await repoUpdateAiUsage(userId,totalTokens,1))!;
}

// ---------------- Workspaces, Workflows, Nodes, Edges, Credentials ----------------

function assembleWorkflows(
  wfRows: Array<Record<string, unknown>>,
  nodeRows: Array<Record<string, unknown>>,
  edgeRows: Array<Record<string, unknown>>
): RepoWorkflow[] {
  const nodesByWf = new Map<string, RepoWorkflowNode[]>();
  for (const r of nodeRows) {
    const wid = String(r.workflow_id);
    const arr = nodesByWf.get(wid) ?? [];
    arr.push({
      id: String(r.id),
      type: String(r.type),
      name: String(r.name),
      position: { x: Number(r.position_x ?? 0), y: Number(r.position_y ?? 0) },
      disabled: Boolean(r.disabled),
      parameters: (r.parameters && typeof r.parameters === 'object' ? r.parameters : {}) as Record<string, unknown>,
    });
    nodesByWf.set(wid, arr);
  }

  const edgesByWf = new Map<string, RepoWorkflowEdge[]>();
  for (const r of edgeRows) {
    const wid = String(r.workflow_id);
    const arr = edgesByWf.get(wid) ?? [];
    arr.push({
      id: String(r.id),
      source: String(r.source_node_id),
      sourceHandle: String(r.source_handle || 'main'),
      target: String(r.target_node_id),
      targetHandle: String(r.target_handle || 'main'),
    });
    edgesByWf.set(wid, arr);
  }

  return wfRows.map((r) => {
    const wid = String(r.id);
    const settings = (r.settings && typeof r.settings === 'object' ? r.settings : {}) as {
      publishedVersion?: number;
      publishedAt?: string;
      groups?: unknown[];
    };
    return {
      id: wid,
      name: String(r.name),
      description: String(r.description || ''),
      flowType: String(r.flow_type || 'standard'),
      active: Boolean(r.active),
      ...(typeof settings.publishedVersion === 'number' ? { publishedVersion: settings.publishedVersion } : {}),
      ...(settings.publishedAt ? { publishedAt: settings.publishedAt } : {}),
      version: Number(r.version ?? 1),
      updatedAt: new Date((r.updated_at as string | Date) || Date.now()).toISOString(),
      createdAt: new Date((r.created_at as string | Date) || Date.now()).toISOString(),
      ...(r.created_by_user_id ? { createdByUserId: String(r.created_by_user_id) } : {}),
      ...(r.created_by_name ? { createdByName: String(r.created_by_name) } : {}),
      ...(r.created_by_email ? { createdByEmail: String(r.created_by_email) } : {}),
      nodes: nodesByWf.get(wid) ?? [],
      edges: edgesByWf.get(wid) ?? [],
      groups: Array.isArray(settings.groups) ? settings.groups : [],
    };
  });
}

export async function repoGetWorkspaceState(
  userId: string,
  decryptSecrets = false
): Promise<{
  workflows: RepoWorkflow[];
  credentials: RepoCredential[];
  executions: RepoExecutionRecord[];
  logs: RepoLogEntry[];
  usage: RepoUsageCounters;
}> {
  await ensureMigrationsApplied();
  const pool = getPool();
  const [wfRes, nodeRes, edgeRes, credRes, execRes, usageRes] = await Promise.all([
    pool.query(
      'SELECT * FROM a2u_workflows WHERE workspace_user_id = $1 ORDER BY updated_at DESC, id ASC',
      [userId]
    ),
    pool.query(
      'SELECT * FROM a2u_workflow_nodes WHERE workspace_user_id = $1 ORDER BY sort_order ASC, id ASC',
      [userId]
    ),
    pool.query(
      'SELECT * FROM a2u_workflow_edges WHERE workspace_user_id = $1 ORDER BY id ASC',
      [userId]
    ),
    pool.query(
      'SELECT * FROM a2u_credentials WHERE workspace_user_id = $1 ORDER BY created_at DESC',
      [userId]
    ),
    pool.query(
      `SELECT e.*,
         COALESCE(
           json_agg(s.* ORDER BY s.step_order ASC) FILTER (WHERE s.id IS NOT NULL),
           '[]'::json
         ) AS steps
       FROM a2u_executions e
       LEFT JOIN a2u_execution_steps s ON s.execution_id = e.id AND s.workspace_user_id = e.workspace_user_id
       WHERE e.workspace_user_id = $1
       GROUP BY e.id
       ORDER BY e.started_at DESC
       LIMIT 60`,
      [userId]
    ),
    pool.query('SELECT * FROM a2u_usage_counters WHERE user_id = $1 LIMIT 1', [userId]),
  ]);

    const workflows = assembleWorkflows(wfRes.rows, nodeRes.rows, edgeRes.rows);
    const credentials = credRes.rows.map((r) => decodeCredentialRow(r, decryptSecrets));

    const logs: RepoLogEntry[] = [];
    const executions: RepoExecutionRecord[] = execRes.rows.map((r) => {
      const nodeResults: Record<string, unknown> = {};
      const steps = Array.isArray(r.steps) ? (r.steps as Array<Record<string, unknown>>) : [];
      for (const st of steps) {
        nodeResults[String(st.node_id)] = {
          nodeId: String(st.node_id),
          nodeName: String(st.node_name),
          nodeType: String(st.node_type),
          status: String(st.status),
          startedAt: st.started_at ? new Date(st.started_at as string | Date).toISOString() : '',
          durationMs: Number(st.duration_ms ?? 0),
          inputItems: Array.isArray(st.input_payload) ? st.input_payload : [],
          outputByHandle: (st.output_payload && typeof st.output_payload === 'object' ? st.output_payload : {}),
          ...(st.error_message ? { error: String(st.error_message) } : {}),
        };
      }
      if (Array.isArray(r.logs)) {
        for (const l of r.logs as RepoLogEntry[]) {
          if (l && l.id) logs.push(l);
        }
      }
      return {
        id: String(r.id),
        workflowId: String(r.workflow_id),
        workflowName: String(r.workflow_name),
        mode: String(r.mode) as RepoExecutionRecord['mode'],
        status: String(r.status) as RepoExecutionRecord['status'],
        startedAt: new Date(r.started_at as string | Date).toISOString(),
        durationMs: Number(r.duration_ms ?? 0),
        ...(r.triggered_by_name ? { triggeredByName: String(r.triggered_by_name) } : {}),
        ...(r.error_message ? { errorMessage: String(r.error_message) } : {}),
        executionOrder: Array.isArray(r.execution_order) ? (r.execution_order as string[]) : [],
        nodeResults,
      };
    });

    logs.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    return {
      workflows,
      credentials,
      executions,
      logs: logs.slice(0, 200),
      usage: normalizeUsageCounters(usageRes.rows[0]),
    };
}

export async function repoGetWorkflowForUser(userId: string, workflowId: string): Promise<RepoWorkflow | null> {
  return withDb(async (client) => {
    const wfRes = await client.query(
      'SELECT * FROM a2u_workflows WHERE id = $1 AND workspace_user_id = $2 LIMIT 1',
      [workflowId, userId]
    );
    if (!wfRes.rows[0]) return null;
    const [nodeRes, edgeRes] = await Promise.all([
      client.query('SELECT * FROM a2u_workflow_nodes WHERE workflow_id = $1 ORDER BY sort_order ASC', [workflowId]),
      client.query('SELECT * FROM a2u_workflow_edges WHERE workflow_id = $1 ORDER BY id ASC', [workflowId]),
    ]);
    return assembleWorkflows(wfRes.rows, nodeRes.rows, edgeRes.rows)[0] ?? null;
  });
}

async function upsertWorkflowInTx(
  client: PoolClient,
  userId: string,
  wf: RepoWorkflow,
  expectedVersion?: number
): Promise<RepoWorkflow> {
  await client.query(
    `INSERT INTO a2u_workspaces (user_id, version, updated_at) VALUES ($1, 1, NOW()) ON CONFLICT (user_id) DO NOTHING`,
    [userId]
  );

  const existingRes = await client.query<{ workspace_user_id: string; version: number }>(
    'SELECT workspace_user_id, version FROM a2u_workflows WHERE id = $1 FOR UPDATE',
    [wf.id]
  );

  let nextVersion = 1;
  if (existingRes.rows[0]) {
    if (String(existingRes.rows[0].workspace_user_id) !== userId) {
      throw new UnauthorizedResourceError('Workflow belongs to another workspace.');
    }
    const currentVer = Number(existingRes.rows[0].version ?? 1);
    if (expectedVersion === undefined || currentVer !== expectedVersion) {
      throw new ConcurrencyConflictError(
        `Workflow "${wf.name}" was updated elsewhere (expected v${expectedVersion}, current v${currentVer}).`
      );
    }
    const upd = await client.query<{ version: number }>(
      `UPDATE a2u_workflows SET
         name = $2,
         description = $3,
         active = $4,
         flow_type = $5,
         settings = $6::jsonb,
         created_by_user_id = COALESCE(created_by_user_id, $7),
         created_by_name = COALESCE(created_by_name, $8),
         created_by_email = COALESCE(created_by_email, $9),
         version = version + 1,
         updated_at = NOW()
       WHERE id = $1 AND workspace_user_id = $10
       RETURNING version`,
      [
        wf.id,
        wf.name,
        wf.description || '',
        Boolean(wf.active),
        wf.flowType || 'standard',
        JSON.stringify({
          publishedVersion: wf.publishedVersion,
          publishedAt: wf.publishedAt,
          groups: wf.groups ?? [],
        }),
        wf.createdByUserId ?? userId,
        wf.createdByName ?? null,
        wf.createdByEmail ?? null,
        userId,
      ]
    );
    nextVersion = Number(upd.rows[0].version);
  } else {
    if (expectedVersion !== undefined && expectedVersion !== 0) throw new ConcurrencyConflictError('Workflow was deleted or is no longer available.');
    await client.query(
      `INSERT INTO a2u_workflows (
         id, workspace_user_id, name, description, active, flow_type, tags, settings,
         created_by_user_id, created_by_name, created_by_email, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb, $7::jsonb, $8, $9, $10, 1, $11, NOW())`,
      [
        wf.id,
        userId,
        wf.name,
        wf.description || '',
        Boolean(wf.active),
        wf.flowType || 'standard',
        JSON.stringify({
          publishedVersion: wf.publishedVersion,
          publishedAt: wf.publishedAt,
          groups: wf.groups ?? [],
        }),
        wf.createdByUserId ?? userId,
        wf.createdByName ?? null,
        wf.createdByEmail ?? null,
        wf.createdAt ? new Date(wf.createdAt) : new Date(),
      ]
    );
  }

  // Replace ONLY this single workflow's child nodes & edges inside this transaction
  await client.query('DELETE FROM a2u_workflow_nodes WHERE workflow_id = $1 AND workspace_user_id = $2', [wf.id, userId]);
  await client.query('DELETE FROM a2u_workflow_edges WHERE workflow_id = $1 AND workspace_user_id = $2', [wf.id, userId]);

  const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
  for (let idx = 0; idx < nodes.length; idx++) {
    const n = nodes[idx];
    const params = n.parameters || {};
    await client.query(
      `INSERT INTO a2u_workflow_nodes (
         id, workflow_id, workspace_user_id, type, name, position_x, position_y,
         disabled, credential_id, parameters, sort_order
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)`,
      [
        n.id,
        wf.id,
        userId,
        n.type,
        n.name,
        Number(n.position?.x || 0),
        Number(n.position?.y || 0),
        Boolean(n.disabled),
        params.credentialId ? String(params.credentialId) : null,
        JSON.stringify(params),
        idx,
      ]
    );
  }

  const edges = Array.isArray(wf.edges) ? wf.edges : [];
  for (const e of edges) {
    await client.query(
      `INSERT INTO a2u_workflow_edges (
         id, workflow_id, workspace_user_id, source_node_id, source_handle, target_node_id, target_handle
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [e.id, wf.id, userId, e.source, e.sourceHandle || 'main', e.target, e.targetHandle || 'main']
    );
  }

  // Sync schedules for this workflow cleanly
  const scheduleNodes = nodes.filter((n) => n.type === 'schedule' && !n.disabled);
  const activeScheduleIds = scheduleNodes.map((n) => `${wf.id}:${n.id}`);
  if (activeScheduleIds.length === 0) {
    await client.query('DELETE FROM a2u_schedules WHERE workflow_id = $1 AND workspace_user_id = $2', [wf.id, userId]);
  } else {
    await client.query(
      'DELETE FROM a2u_schedules WHERE workflow_id = $1 AND workspace_user_id = $2 AND NOT (id = ANY($3::text[]))',
      [wf.id, userId, activeScheduleIds]
    );
    for (const sn of scheduleNodes) {
      const intervalMs = computeScheduleIntervalMs(sn.parameters);
      await client.query(
        `INSERT INTO a2u_schedules (
           id, workflow_id, workspace_user_id, trigger_node_id, interval_ms, active, next_run_at, version
         ) VALUES ($1, $2, $3, $4, $5, $6, NOW(), 1)
         ON CONFLICT (id) DO UPDATE SET
           interval_ms = EXCLUDED.interval_ms,
           active = EXCLUDED.active,
           version = a2u_schedules.version + 1`,
        [`${wf.id}:${sn.id}`, wf.id, userId, sn.id, intervalMs, Boolean(wf.active)]
      );
    }
  }

  return {
    ...wf,
    version: nextVersion,
    updatedAt: new Date().toISOString(),
  };
}

async function lockWorkspace(client: PoolClient, userId: string): Promise<void> {
  await client.query('INSERT INTO a2u_workspaces (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  await client.query('SELECT user_id FROM a2u_workspaces WHERE user_id = $1 FOR UPDATE', [userId]);
}

/** Create drafts atomically only if the authenticated workspace is empty. */
export async function repoEnsureStarterWorkflows(userId: string, starters: RepoWorkflow[], maxWorkflows: number): Promise<void> {
  await withTransaction(async client => {
    await lockWorkspace(client, userId);
    const existing = await client.query('SELECT id FROM a2u_workflows WHERE workspace_user_id = $1 LIMIT 1', [userId]);
    if (existing.rowCount) return;
    const allowed = maxWorkflows > 0 ? starters.slice(0, maxWorkflows) : starters;
    for (const wf of allowed) await upsertWorkflowInTx(client, userId, { ...wf, active: false });
  });
}

export async function repoSaveWorkflowVersioned(
  userId: string,
  wf: RepoWorkflow,
  expectedVersion?: number
): Promise<RepoWorkflow> {
  return withTransaction(async client => { await lockWorkspace(client, userId); return upsertWorkflowInTx(client, userId, wf, expectedVersion); });
}

export async function repoDeleteWorkflowExplicit(userId: string, workflowId: string): Promise<boolean> {
  return withTransaction(async (client) => {
    await lockWorkspace(client, userId);
    const res = await client.query(
      'DELETE FROM a2u_workflows WHERE id = $1 AND workspace_user_id = $2',
      [workflowId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

async function upsertCredentialInTx(
  client: PoolClient,
  userId: string,
  cred: RepoCredential,
  expectedVersion?: number
): Promise<RepoCredential> {
  const existingRes = await client.query<{
    workspace_user_id: string;
    encrypted_data: string;
    version: number;
  }>('SELECT workspace_user_id, encrypted_data, version FROM a2u_credentials WHERE id = $1 FOR UPDATE', [cred.id]);

  let preservedValue = '';
  if (existingRes.rows[0]) {
    if (String(existingRes.rows[0].workspace_user_id) !== userId) {
      throw new UnauthorizedResourceError('Credential belongs to another workspace.');
    }
    const curVer = Number(existingRes.rows[0].version ?? 1);
    if (expectedVersion !== undefined && curVer !== expectedVersion) {
      throw new ConcurrencyConflictError(
        `Credential "${cred.name}" was modified elsewhere (expected v${expectedVersion}, current v${curVer}).`
      );
    }
    try {
      const dec = decryptSecret(existingRes.rows[0].encrypted_data, credAad(userId, cred.id));
      const parsed = JSON.parse(dec) as CredEncryptedEnvelope;
      preservedValue = typeof parsed.value === 'string' ? parsed.value : '';
    } catch {
      throw new Error('Existing credential cannot be decrypted; preserve original encryption keys.');
    }
  }

  const incomingVal = typeof cred.value === 'string' ? cred.value : '';
  const isMaskedPlaceholder = !incomingVal || incomingVal.startsWith('••••••••');
  const finalSecret = isMaskedPlaceholder ? preservedValue : incomingVal;
  const last4 = finalSecret.length >= 4 ? finalSecret.slice(-4) : '';
  const payload = JSON.stringify({
    provider: cred.provider || '',
    headerName: cred.headerName || '',
    username: cred.username || '',
    value: finalSecret,
    last4,
  });
  const encryptedData = encryptSecret(payload, credAad(userId, cred.id));
  const keyVersion = getActiveKeyVersion();

  const res = await client.query(
    `INSERT INTO a2u_credentials (
       id, workspace_user_id, name, type, encrypted_data, key_version, version, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       type = EXCLUDED.type,
       encrypted_data = EXCLUDED.encrypted_data,
       key_version = EXCLUDED.key_version,
       version = a2u_credentials.version + 1,
       updated_at = NOW()
     WHERE a2u_credentials.workspace_user_id = EXCLUDED.workspace_user_id
     RETURNING *`,
    [
      cred.id,
      userId,
      cred.name,
      cred.type,
      encryptedData,
      keyVersion,
      cred.createdAt ? new Date(cred.createdAt) : new Date(),
    ]
  );

  if (!res.rows[0]) throw new UnauthorizedResourceError();
  return decodeCredentialRow(res.rows[0], false);
}

export async function repoUpsertCredentialVersioned(
  userId: string,
  cred: RepoCredential,
  expectedVersion?: number
): Promise<RepoCredential> {
  return withTransaction((client) => upsertCredentialInTx(client, userId, cred, expectedVersion));
}

export async function repoGetDecryptedCredentialById(
  userId: string,
  credentialId: string
): Promise<RepoCredential | null> {
  return withDb(async (client) => {
    const res = await client.query(
      'SELECT * FROM a2u_credentials WHERE id = $1 AND workspace_user_id = $2 LIMIT 1',
      [credentialId, userId]
    );
    return res.rows[0] ? decodeCredentialRow(res.rows[0], true) : null;
  });
}

export async function repoDeleteCredentialExplicit(userId: string, credentialId: string): Promise<boolean> {
  return withTransaction(async (client) => {
    const res = await client.query(
      'DELETE FROM a2u_credentials WHERE id = $1 AND workspace_user_id = $2',
      [credentialId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  });
}

/**
 * Non-destructive record-level sync:
 * ONLY upserts incoming workflows, credentials, and executions/logs.
 * NEVER deletes records missing from the client snapshot so stale tabs/instances
 * cannot destroy workflows or credentials created elsewhere.
 * Deletions must go through explicit DELETE /api/workspace/workflows/:id or /credentials/:id.
 */
export async function repoSyncWorkspaceUpserts(
  userId: string,
  payload: {
    workflows?: RepoWorkflow[];
    credentials?: RepoCredential[];
    executions?: RepoExecutionRecord[];
    logs?: RepoLogEntry[];
  },
  limits: PlanLimits
): Promise<{
  workflows: RepoWorkflow[];
  credentials: RepoCredential[];
  executions: RepoExecutionRecord[];
  logs: RepoLogEntry[];
  usage: RepoUsageCounters;
}> {
  await withTransaction(async (client) => {
    await lockWorkspace(client, userId);
    if (Array.isArray(payload.workflows)) {
      const existingWfRes = await client.query<{ id: string; active: boolean }>(
        'SELECT id, active FROM a2u_workflows WHERE workspace_user_id = $1 FOR UPDATE',
        [userId]
      );
      const existingMap = new Map(existingWfRes.rows.map((r) => [String(r.id), Boolean(r.active)]));
      let currentTotal = existingMap.size;
      let currentPublished = [...existingMap.values()].filter(Boolean).length;

      for (const wf of payload.workflows) {
        if (!wf?.id) continue;
        const alreadyExists = existingMap.has(wf.id);
        if (!alreadyExists && limits.maxWorkflows > 0 && currentTotal >= limits.maxWorkflows) {
          throw new ConcurrencyConflictError('Workspace workflow limit reached. Reload before retrying.');
        }
        const wasPublished = existingMap.get(wf.id) === true;
        const wantsPublished = Boolean(wf.active);
        const allowPublished =
          wantsPublished &&
          (limits.maxPublishedWorkflows === 0 || wasPublished || currentPublished < limits.maxPublishedWorkflows);

        if (wantsPublished && !allowPublished) throw new ConcurrencyConflictError('Published workflow limit reached.');
        if (!alreadyExists) currentTotal++;
        if (allowPublished && !wasPublished) currentPublished++;
        if (!allowPublished && wasPublished) currentPublished--;
        existingMap.set(wf.id, allowPublished);

        await upsertWorkflowInTx(client, userId, { ...wf, active: allowPublished }, wf.version);
      }
    }

    if (Array.isArray(payload.credentials)) {
      for (const cred of payload.credentials.slice(0, 100)) {
        if (!cred?.id) continue;
        await upsertCredentialInTx(client, userId, cred, cred.version);
      }
    }

    if (Array.isArray(payload.executions)) {
      const logsByExec = new Map<string, RepoLogEntry[]>();
      for (const l of payload.logs ?? []) {
        if (l?.executionId) {
          const arr = logsByExec.get(l.executionId) ?? [];
          arr.push(l);
          logsByExec.set(l.executionId, arr);
        }
      }
      for (const ex of payload.executions.slice(0, 40)) {
        if (!ex?.id) continue;
        const owned = await client.query('SELECT id FROM a2u_workflows WHERE id = $1 AND workspace_user_id = $2', [ex.workflowId, userId]);
        if (!owned.rowCount) continue;
        await insertExecutionInTx(client, userId, ex, logsByExec.get(ex.id) ?? []);
      }
    }
  });

  return repoGetWorkspaceState(userId, false);
}

async function insertExecutionInTx(
  client: PoolClient,
  userId: string,
  record: RepoExecutionRecord,
  logs: RepoLogEntry[]
): Promise<void> {
  const existing = await client.query<{ id: string }>('SELECT id FROM a2u_executions WHERE id = $1 LIMIT 1', [record.id]);
  if (existing.rows[0]) return; // Executions are immutable once recorded

  const inserted = await client.query(
    `INSERT INTO a2u_executions (
       id, workspace_user_id, workflow_id, workflow_name, mode, status, started_at,
       duration_ms, triggered_by_name, error_message, execution_order, logs, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, NOW())
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [
      record.id,
      userId,
      record.workflowId,
      record.workflowName,
      record.mode,
      record.status,
      new Date(record.startedAt || Date.now()),
      Math.round(Number(record.durationMs || 0)),
      record.triggeredByName ?? null,
      record.errorMessage ?? null,
      JSON.stringify(record.executionOrder ?? []),
      JSON.stringify(logs.slice(0, 100)),
    ]
  );

  if (!inserted.rowCount) return; // A concurrent insert won; never attach steps to its execution.
  const steps = Object.values(record.nodeResults ?? {}) as Array<Record<string, unknown>>;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (!st || typeof st !== 'object') continue;
    await client.query(
      `INSERT INTO a2u_execution_steps (
         execution_id, workspace_user_id, node_id, node_name, node_type, status,
         duration_ms, input_payload, output_payload, error_message, started_at, step_order
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12)`,
      [
        record.id,
        userId,
        String(st.nodeId || ''),
        String(st.nodeName || ''),
        String(st.nodeType || ''),
        String(st.status || 'success'),
        Math.round(Number(st.durationMs || 0)),
        JSON.stringify(st.inputItems ?? []),
        JSON.stringify(st.outputByHandle ?? {}),
        st.error ? String(st.error) : null,
        st.startedAt ? new Date(String(st.startedAt)) : null,
        i,
      ]
    );
  }
}

export async function repoRecordExecutionWithSteps(
  userId: string,
  record: RepoExecutionRecord,
  logs: RepoLogEntry[]
): Promise<void> {
  await withTransaction((client) => insertExecutionInTx(client, userId, record, logs));
}

export async function repoClearLogs(userId: string, workflowId?: string): Promise<RepoLogEntry[]> {
  await withTransaction(async (client) => {
    if (workflowId) {
      await client.query(
        `UPDATE a2u_executions SET logs = '[]'::jsonb WHERE workspace_user_id = $1 AND workflow_id = $2`,
        [userId, workflowId]
      );
    } else {
      await client.query(`UPDATE a2u_executions SET logs = '[]'::jsonb WHERE workspace_user_id = $1`, [userId]);
    }
  });
  const state = await repoGetWorkspaceState(userId, false);
  return state.logs;
}

export async function repoGetWebhookOwners(hookId: string): Promise<string[]> {
  return withDb(async (client) => {
    const res = await client.query<{ workspace_user_id: string }>(
      `SELECT DISTINCT n.workspace_user_id
       FROM a2u_workflow_nodes n
       WHERE n.type = 'webhook' AND n.parameters->>'hookId' = $1`,
      [hookId]
    );
    return res.rows.map((r) => String(r.workspace_user_id));
  });
}

export async function repoGetActiveWebhookTargets(
  hookId: string
): Promise<Array<{ userId: string; workflow: RepoWorkflow }>> {
  return withDb(async (client) => {
    const wfRes = await client.query(
      `SELECT DISTINCT w.*
       FROM a2u_workflows w
       JOIN a2u_workflow_nodes n ON n.workflow_id = w.id
       WHERE w.active = TRUE
         AND n.type = 'webhook'
         AND n.disabled = FALSE
         AND n.parameters->>'hookId' = $1`,
      [hookId]
    );
    if (wfRes.rows.length === 0) return [];
    const wfIds = wfRes.rows.map((r) => String(r.id));
    const [nodeRes, edgeRes] = await Promise.all([
      client.query('SELECT * FROM a2u_workflow_nodes WHERE workflow_id = ANY($1::text[]) ORDER BY sort_order ASC', [wfIds]),
      client.query('SELECT * FROM a2u_workflow_edges WHERE workflow_id = ANY($1::text[])', [wfIds]),
    ]);
    const workflows = assembleWorkflows(wfRes.rows, nodeRes.rows, edgeRes.rows);
    return workflows.map((wf) => ({
      userId: String(wfRes.rows.find((r) => String(r.id) === wf.id)!.workspace_user_id),
      workflow: wf,
    }));
  });
}

// ---------------- Webhook Events Repository ----------------

export async function repoInsertWebhookEvent(event: {
  id: string;
  hookId: string;
  ownerUserId?: string;
  method: string;
  query: Record<string, string>;
  body: unknown;
  receivedAt: string;
}): Promise<void> {
  await withDb(async (client) => {
    await client.query(
      `INSERT INTO a2u_webhook_events (id, hook_id, owner_user_id, method, query, body, received_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
      [
        event.id,
        event.hookId,
        event.ownerUserId ?? null,
        event.method,
        JSON.stringify(event.query ?? {}),
        JSON.stringify(event.body ?? {}),
        new Date(event.receivedAt || Date.now()),
      ]
    );
  });
}

export async function repoListWebhookEvents(hookId: string, ownerUserId?: string): Promise<
  Array<{
    id: string;
    hookId: string;
    method: string;
    query: Record<string, string>;
    body: unknown;
    receivedAt: string;
  }>
> {
  return withDb(async (client) => {
    const res = ownerUserId
      ? await client.query(
          `SELECT * FROM a2u_webhook_events WHERE hook_id = $1 AND owner_user_id = $2 ORDER BY received_at DESC LIMIT 25`,
          [hookId, ownerUserId]
        )
      : await client.query(
          `SELECT * FROM a2u_webhook_events WHERE hook_id = $1 ORDER BY received_at DESC LIMIT 25`,
          [hookId]
        );
    return res.rows.map((r) => ({
      id: String(r.id),
      hookId: String(r.hook_id),
      method: String(r.method),
      query: (r.query && typeof r.query === 'object' ? r.query : {}) as Record<string, string>,
      body: r.body ?? {},
      receivedAt: new Date(r.received_at as string | Date).toISOString(),
    }));
  });
}

export async function repoDeleteWebhookEvents(hookId: string, ownerUserId?: string): Promise<void> {
  await withDb(async (client) => {
    if (ownerUserId) {
      await client.query('DELETE FROM a2u_webhook_events WHERE hook_id = $1 AND owner_user_id = $2', [
        hookId,
        ownerUserId,
      ]);
    } else {
      await client.query('DELETE FROM a2u_webhook_events WHERE hook_id = $1', [hookId]);
    }
  });
}

// ---------------- Billing Orders & Payment Connections ----------------

export async function repoListBillingOrders(userId?: string): Promise<BillingOrder[]> {
  return withDb(async (client) => {
    const res = userId
      ? await client.query('SELECT data FROM a2u_billing_orders WHERE user_id = $1 ORDER BY created_at ASC', [userId])
      : await client.query('SELECT data FROM a2u_billing_orders ORDER BY created_at ASC');
    return res.rows.map((r) => r.data as BillingOrder);
  });
}

export async function repoGetBillingOrderById(orderId: string, userId?: string): Promise<BillingOrder | null> {
  return withDb(async (client) => {
    const res = userId
      ? await client.query('SELECT data FROM a2u_billing_orders WHERE id = $1 AND user_id = $2 LIMIT 1', [
          orderId,
          userId,
        ])
      : await client.query('SELECT data FROM a2u_billing_orders WHERE id = $1 LIMIT 1', [orderId]);
    return (res.rows[0]?.data as BillingOrder) ?? null;
  });
}

export async function repoUpsertBillingOrder(order: BillingOrder): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO a2u_billing_orders (
         id, user_id, mode, gateway, status, plan_id, amount_minor, currency,
         paid_at, pending_payment_workflow_ids, data, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, 1, $12, NOW())
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         paid_at = EXCLUDED.paid_at,
         pending_payment_workflow_ids = EXCLUDED.pending_payment_workflow_ids,
         data = EXCLUDED.data,
         version = a2u_billing_orders.version + 1,
         updated_at = NOW()
       WHERE NOT (a2u_billing_orders.mode='live' AND a2u_billing_orders.plan_id IS NOT NULL AND a2u_billing_orders.paid_at IS NOT NULL)`,
      [
        order.id,
        order.userId,
        order.mode,
        order.gateway,
        order.paidAt ? 'paid' : 'pending',
        order.plan?.id ?? null,
        order.amountCents ?? null,
        order.currency ?? 'USD',
        order.paidAt ? new Date(order.paidAt) : null,
        JSON.stringify(order.pendingPaymentWorkflowIds ?? []),
        JSON.stringify(order),
        order.createdAt ? new Date(order.createdAt) : new Date(),
      ]
    );
  });
}

/** Called only after provider verification. Serialize payment identity and account renewal. */
export async function repoSettleVerifiedPlanOrder(orderId:string,paymentId:string):Promise<BillingOrder>{
 if(!paymentId.trim()||paymentId.length>512)throw Error('Invalid verified payment identifier');
 return withTransaction(async client=>{
   const initial=await client.query('SELECT user_id,gateway,mode FROM a2u_billing_orders WHERE id=$1',[orderId]);
   if(!initial.rowCount)throw Error('Checkout not found');
   const initialRow=initial.rows[0];
   await client.query("SELECT pg_advisory_xact_lock(240022,hashtext($1))",[initialRow.gateway+':'+initialRow.mode+':'+paymentId]);
   const user=await client.query('SELECT role,status FROM a2u_users WHERE id=$1 FOR UPDATE',[initialRow.user_id]);
   if(!user.rowCount||user.rows[0].role==='super_admin'||user.rows[0].status!=='active')throw Error('Purchasing account unavailable');
   const result=await client.query('SELECT * FROM a2u_billing_orders WHERE id=$1 FOR UPDATE',[orderId]);
   const row=result.rows[0],order=row?.data as BillingOrder|undefined;
   if(!order||!order.plan||order.connectionId||order.mode!=='live'||row.mode!=='live'||row.user_id!==order.userId||
     order.userId!==initialRow.user_id||order.gateway!==initialRow.gateway||row.plan_id!==order.plan.id||
     !(order.plan.monthlyPriceUsd>0)||order.plan.id==='free'||row.amount_minor!==order.amountCents||!(order.amountCents>0))throw Error('Not a verified platform plan checkout');
   if(row.paid_at){if(order.paymentId!==paymentId)throw Error('Checkout is already settled with another payment');return order;}
   if(row.status!=='pending'||row.code_revoked_at)throw Error('Checkout is not eligible for settlement');
   if((await client.query('SELECT 1 FROM a2u_code_payment_blocks WHERE gateway=$1 AND payment_id=$2',[order.gateway,paymentId])).rowCount)throw Error('This payment was refunded or disputed. Contact billing support.');
   const duplicate=await client.query("SELECT id FROM a2u_billing_orders WHERE gateway=$1 AND mode='live' AND COALESCE(data->>'connectionId','')='' AND data->>'paymentId'=$2 AND id<>$3 LIMIT 1",[order.gateway,paymentId,orderId]);
   if(duplicate.rowCount)throw Error('This payment already belongs to another checkout.');
   const previous=await client.query("SELECT data FROM a2u_billing_orders WHERE user_id=$1 AND mode='live' AND status='paid' AND paid_at IS NOT NULL AND plan_id IS NOT NULL AND code_revoked_at IS NULL",[order.userId]);
   const now=Date.now();
   const start=previous.rows.reduce((latest,row)=>{const end=Date.parse(row.data.accessExpiresAt||'');return Number.isFinite(end)?Math.max(latest,end):latest;},now);
   const completed:BillingOrder={...order,paymentId,paidAt:new Date(now).toISOString(),accessStartsAt:new Date(start).toISOString(),accessExpiresAt:new Date(start+BILLING_ACCESS_DAYS[order.period??'monthly']*86400000).toISOString()};
   await client.query("UPDATE a2u_billing_orders SET status='paid',paid_at=$2,data=$3::jsonb,version=version+1,updated_at=NOW() WHERE id=$1",[orderId,completed.paidAt,JSON.stringify(completed)]);
   return completed;
 });
}

export async function repoCheckDuplicatePaymentId(
  gateway: string,
  mode: string,
  connectionId: string | undefined,
  paymentId: string
): Promise<boolean> {
  return withDb(async (client) => {
    const res = await client.query<{ id: string }>(
      `SELECT id FROM a2u_billing_orders
       WHERE gateway = $1 AND mode = $2
         AND COALESCE(data->>'connectionId', '') = $3
         AND data->>'paymentId' = $4
       LIMIT 1`,
      [gateway, mode, connectionId ?? '', paymentId]
    );
    return Boolean(res.rows[0]);
  });
}

export async function repoDispatchPendingPaymentOrders(
  allowLive: boolean,
  enqueue: (order: BillingOrder, workflowIds: string[], client: PoolClient) => Promise<number>
): Promise<number> {
  return withTransaction(async (client) => {
    const res = await client.query<{ id: string; data: BillingOrder; pending_payment_workflow_ids: unknown }>(
      `SELECT id, data, pending_payment_workflow_ids FROM a2u_billing_orders
        WHERE paid_at IS NOT NULL AND ($1::boolean OR mode <> 'live')
          AND jsonb_array_length(pending_payment_workflow_ids) > 0
        ORDER BY paid_at ASC LIMIT 25 FOR UPDATE SKIP LOCKED`,[allowLive]
    );
    let dispatched=0;
    for (const row of res.rows) {
      const ids = Array.isArray(row.pending_payment_workflow_ids) ? row.pending_payment_workflow_ids as string[] : [];
      dispatched += await enqueue(row.data,ids,client);
      await client.query(`UPDATE a2u_billing_orders SET pending_payment_workflow_ids='[]'::jsonb,
        data=jsonb_set(data,'{pendingPaymentWorkflowIds}','[]'::jsonb),version=version+1,updated_at=NOW()
        WHERE id=$1`,[row.id]);
    }
    return dispatched;
  });
}

export async function repoListPaymentConnections(ownerId: string): Promise<RepoPaymentConnection[]> {
  return withDb(async (client) => {
    const res = await client.query(
      'SELECT * FROM a2u_payment_connections WHERE owner_id = $1 ORDER BY updated_at DESC',
      [ownerId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      ownerId: String(r.owner_id),
      name: String(r.name),
      gateway: String(r.gateway),
      mode: String(r.mode),
      encryptedValues: String(r.encrypted_values),
      keyVersion: Number(r.key_version ?? 1),
      version: Number(r.version ?? 1),
    }));
  });
}

export async function repoFindPaymentConnection(id: string, ownerId?: string): Promise<RepoPaymentConnection | null> {
  return withDb(async (client) => {
    const res = ownerId
      ? await client.query('SELECT * FROM a2u_payment_connections WHERE id = $1 AND owner_id = $2 LIMIT 1', [
          id,
          ownerId,
        ])
      : await client.query('SELECT * FROM a2u_payment_connections WHERE id = $1 LIMIT 1', [id]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      ownerId: String(r.owner_id),
      name: String(r.name),
      gateway: String(r.gateway),
      mode: String(r.mode),
      encryptedValues: String(r.encrypted_values),
      keyVersion: Number(r.key_version ?? 1),
      version: Number(r.version ?? 1),
    };
  });
}

export async function repoUpsertPaymentConnection(conn: {
  id: string;
  ownerId: string;
  name: string;
  gateway: string;
  mode: string;
  encryptedValues: string;
}): Promise<void> {
  await withTransaction(async (client) => {
    const existing = await client.query<{ owner_id: string }>(
      'SELECT owner_id FROM a2u_payment_connections WHERE id = $1 FOR UPDATE',
      [conn.id]
    );
    if (existing.rows[0] && String(existing.rows[0].owner_id) !== conn.ownerId) {
      throw new UnauthorizedResourceError('Payment connection belongs to another workspace.');
    }
    await client.query(
      `INSERT INTO a2u_payment_connections (
         id, owner_id, name, gateway, mode, encrypted_values, key_version, version, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         encrypted_values = EXCLUDED.encrypted_values,
         key_version = EXCLUDED.key_version,
         version = a2u_payment_connections.version + 1,
         updated_at = NOW()`,
      [conn.id, conn.ownerId, conn.name, conn.gateway, conn.mode, conn.encryptedValues, getActiveKeyVersion()]
    );
  });
}

// ---------------- Support Tickets & Messages Repository ----------------

export async function repoListSupportTickets(userId?: string): Promise<SupportTicket[]> {
  return withDb(async (client) => {
    const res = userId
      ? await client.query('SELECT data FROM a2u_support_tickets WHERE owner_id = $1 ORDER BY updated_at DESC', [userId])
      : await client.query('SELECT data FROM a2u_support_tickets ORDER BY updated_at DESC');
    return res.rows.map((r) => r.data as SupportTicket);
  });
}

export async function repoGetSupportTicket(ticketId: string, ownerUserId?: string): Promise<SupportTicket | null> {
  return withDb(async (client) => {
    const res = ownerUserId
      ? await client.query('SELECT data FROM a2u_support_tickets WHERE id = $1 AND owner_id = $2 LIMIT 1', [
          ticketId,
          ownerUserId,
        ])
      : await client.query('SELECT data FROM a2u_support_tickets WHERE id = $1 LIMIT 1', [ticketId]);
    return (res.rows[0]?.data as SupportTicket) ?? null;
  });
}

export async function repoCreateSupportTicket(
  ticket: SupportTicket,
  ownerEmail: string,
  firstMessage: TicketMessage,
  senderId: string
): Promise<SupportTicket> {
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO a2u_support_tickets (
         id, owner_id, owner_email, subject, status, priority, data, version, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 1, $8, $9)`,
      [
        ticket.id,
        ticket.ownerId,
        ownerEmail,
        ticket.subject,
        ticket.status,
        ticket.priority,
        JSON.stringify(ticket),
        new Date(ticket.createdAt),
        new Date(ticket.updatedAt),
      ]
    );
    await client.query(
      `INSERT INTO a2u_support_messages (
         id, ticket_id, sender_id, sender_role, sender_name, body, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        firstMessage.id,
        ticket.id,
        senderId,
        firstMessage.fromSupport ? 'super_admin' : 'member',
        firstMessage.author,
        firstMessage.text,
        new Date(firstMessage.createdAt),
      ]
    );
    return ticket;
  });
}

export async function repoUpdateSupportTicket(
  ticket: SupportTicket,
  addedMessage?: { msg: TicketMessage; senderId: string }
): Promise<SupportTicket> {
  return withTransaction(async (client) => {
    await client.query(
      `UPDATE a2u_support_tickets SET
         status = $2,
         data = $3::jsonb,
         version = version + 1,
         updated_at = $4
       WHERE id = $1`,
      [ticket.id, ticket.status, JSON.stringify(ticket), new Date(ticket.updatedAt)]
    );
    if (addedMessage) {
      await client.query(
        `INSERT INTO a2u_support_messages (
           id, ticket_id, sender_id, sender_role, sender_name, body, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          addedMessage.msg.id,
          ticket.id,
          addedMessage.senderId,
          addedMessage.msg.fromSupport ? 'super_admin' : 'member',
          addedMessage.msg.author,
          addedMessage.msg.text,
          new Date(addedMessage.msg.createdAt),
        ]
      );
    }
    return ticket;
  });
}

// ---------------- Platform Settings, Translations, Audit Logs ----------------

export async function repoGetPlatformState(): Promise<{
  platformSettings: Record<string, unknown>;
  billingSettings: Partial<BillingSettings>;
  translationCache: Record<string, Record<string, string>>;
  version: number;
}> {
  return withDb(async (client) => {
    const res = await client.query<{
      data: Record<string, unknown>;
      billing_settings: Partial<BillingSettings>;
      translation_cache: Record<string, Record<string, string>>;
      version: number;
    }>(`SELECT data, billing_settings, translation_cache, version FROM a2u_platform_settings WHERE id = 'default' LIMIT 1`);
    const row = res.rows[0];
    return {
      platformSettings: row?.data && typeof row.data === 'object' ? row.data : {},
      billingSettings: row?.billing_settings && typeof row.billing_settings === 'object' ? row.billing_settings : {},
      translationCache:
        row?.translation_cache && typeof row.translation_cache === 'object' ? row.translation_cache : {},
      version: Number(row?.version ?? 1),
    };
  });
}

export async function repoSavePlatformState(
  patch: {
    platformSettings?: Record<string, unknown>;
    billingSettings?: BillingSettings;
    translationCache?: Record<string, Record<string, string>>;
  },
  audit?: RepoAuditEntry,
  expectedVersion?: number
): Promise<number> {
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO a2u_platform_settings (id, data, billing_settings, translation_cache, version, updated_at)
       VALUES ('default', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 1, NOW()) ON CONFLICT (id) DO NOTHING`
    );
    const cur = await client.query<{
      data: Record<string, unknown>;
      billing_settings: BillingSettings;
      translation_cache: Record<string, Record<string, string>>;
      version: number;
    }>(`SELECT data, billing_settings, translation_cache, version FROM a2u_platform_settings WHERE id = 'default' FOR UPDATE`);
    const current = cur.rows[0];
    if (expectedVersion !== undefined && Number(current.version) !== expectedVersion) {
      throw new ConcurrencyConflictError('Platform settings were updated concurrently.');
    }
    const upd = await client.query<{ version: number }>(
      `UPDATE a2u_platform_settings SET
         data = $1::jsonb,
         billing_settings = $2::jsonb,
         translation_cache = $3::jsonb,
         version = version + 1,
         updated_at = NOW()
       WHERE id = 'default'
       RETURNING version`,
      [
        JSON.stringify(patch.platformSettings ?? current.data ?? {}),
        JSON.stringify(patch.billingSettings ?? current.billing_settings ?? {}),
        JSON.stringify(patch.translationCache ?? current.translation_cache ?? {}),
      ]
    );
    if (audit) await insertAuditTx(client, audit);
    return Number(upd.rows[0].version);
  });
}

async function insertAuditTx(client: PoolClient, entry: RepoAuditEntry): Promise<void> {
  await client.query(
    `INSERT INTO a2u_audit_logs (id, timestamp, actor_email, action, target, details, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      entry.id || `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      new Date(entry.timestamp || Date.now()),
      entry.actorEmail,
      entry.action,
      entry.target ?? null,
      entry.details,
    ]
  );
}

export async function repoAppendAuditLog(entry: RepoAuditEntry): Promise<void> {
  await withDb((client) => insertAuditTx(client, entry));
}

export async function repoListAuditLogs(limit = 60): Promise<RepoAuditEntry[]> {
  return withDb(async (client) => {
    const res = await client.query(
      'SELECT id, timestamp, actor_email, action, target, details FROM a2u_audit_logs ORDER BY timestamp DESC LIMIT $1',
      [limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      timestamp: new Date(r.timestamp as string | Date).toISOString(),
      actorEmail: String(r.actor_email),
      action: String(r.action),
      ...(r.target ? { target: String(r.target) } : {}),
      details: String(r.details),
    }));
  });
}

export async function repoGetAdminAggregateStats(): Promise<{
  workflowsByUser: Map<string, RepoWorkflow[]>;
  executionsByUser: Map<string, RepoExecutionRecord[]>;
  credentialCountsByUser: Map<string, number>;
  usageByUser: Map<string, RepoUsageCounters>;
}> {
  await ensureMigrationsApplied();
  const pool = getPool();
  const [wfRes, nodeRes, edgeRes, execRes, credCntRes, usageRes] = await Promise.all([
    pool.query('SELECT * FROM a2u_workflows ORDER BY updated_at DESC'),
    pool.query('SELECT * FROM a2u_workflow_nodes ORDER BY sort_order ASC'),
    pool.query('SELECT * FROM a2u_workflow_edges'),
    pool.query('SELECT * FROM a2u_executions ORDER BY started_at DESC LIMIT 200'),
    pool.query<{ workspace_user_id: string; cnt: string }>(
      'SELECT workspace_user_id, COUNT(*)::text AS cnt FROM a2u_credentials GROUP BY workspace_user_id'
    ),
    pool.query('SELECT * FROM a2u_usage_counters'),
  ]);

    const wfOwnerMap = new Map<string, string>();
    for (const r of wfRes.rows) {
      wfOwnerMap.set(String(r.id), String(r.workspace_user_id));
    }
    const allWorkflows = assembleWorkflows(wfRes.rows, nodeRes.rows, edgeRes.rows);
    const workflowsByUser = new Map<string, RepoWorkflow[]>();
    for (const wf of allWorkflows) {
      const uid = wfOwnerMap.get(wf.id);
      if (!uid) continue;
      const arr = workflowsByUser.get(uid) ?? [];
      arr.push(wf);
      workflowsByUser.set(uid, arr);
    }

    const executionsByUser = new Map<string, RepoExecutionRecord[]>();
    for (const r of execRes.rows) {
      const uid = String(r.workspace_user_id);
      const arr = executionsByUser.get(uid) ?? [];
      arr.push({
        id: String(r.id),
        workflowId: String(r.workflow_id),
        workflowName: String(r.workflow_name),
        mode: String(r.mode) as RepoExecutionRecord['mode'],
        status: String(r.status) as RepoExecutionRecord['status'],
        startedAt: new Date(r.started_at as string | Date).toISOString(),
        durationMs: Number(r.duration_ms ?? 0),
        ...(r.triggered_by_name ? { triggeredByName: String(r.triggered_by_name) } : {}),
        ...(r.error_message ? { errorMessage: String(r.error_message) } : {}),
        executionOrder: Array.isArray(r.execution_order) ? (r.execution_order as string[]) : [],
        nodeResults: {},
      });
      executionsByUser.set(uid, arr);
    }

    const credentialCountsByUser = new Map<string, number>();
    for (const r of credCntRes.rows) {
      credentialCountsByUser.set(String(r.workspace_user_id), Number(r.cnt));
    }

    const usageByUser = new Map<string, RepoUsageCounters>();
    for (const r of usageRes.rows) {
      usageByUser.set(String(r.user_id), normalizeUsageCounters(r));
    }

    return { workflowsByUser, executionsByUser, credentialCountsByUser, usageByUser };
}

// ---------------- Key Rotation ----------------

export async function repoRotateAllEncryptedSecrets(actorEmail: string): Promise<{
  rotatedCredentials: number;
  rotatedPaymentConnections: number;
  activeKeyVersion: number;
}> {
  return withTransaction(async (client) => {
    const activeVer = getActiveKeyVersion();
    let rotatedCredentials = 0;
    let rotatedPaymentConnections = 0;

    const credRows = await client.query<{
      id: string;
      workspace_user_id: string;
      encrypted_data: string;
      key_version: number;
    }>('SELECT id, workspace_user_id, encrypted_data, key_version FROM a2u_credentials FOR UPDATE');

    for (const r of credRows.rows) {
      const res = rotateEncryptedPayload(
        String(r.encrypted_data),
        credAad(String(r.workspace_user_id), String(r.id))
      );
      if (res.rotated || Number(r.key_version) !== res.keyVersion) {
        await client.query(
          `UPDATE a2u_credentials
           SET encrypted_data = $2, key_version = $3, version = version + 1, updated_at = NOW()
           WHERE id = $1`,
          [r.id, res.encrypted, res.keyVersion]
        );
        rotatedCredentials++;
      }
    }

    const payRows = await client.query<{
      id: string;
      owner_id: string;
      encrypted_values: string;
      key_version: number;
    }>('SELECT id, owner_id, encrypted_values, key_version FROM a2u_payment_connections FOR UPDATE');

    for (const r of payRows.rows) {
      const res = rotateEncryptedPayload(
        String(r.encrypted_values),
        `a2u:payment:${r.owner_id}:${r.id}`
      );
      if (res.rotated || Number(r.key_version) !== res.keyVersion) {
        await client.query(
          `UPDATE a2u_payment_connections
           SET encrypted_values = $2, key_version = $3, version = version + 1, updated_at = NOW()
           WHERE id = $1`,
          [r.id, res.encrypted, res.keyVersion]
        );
        rotatedPaymentConnections++;
      }
    }

    const serverSecrets = await client.query<{name:string;encrypted_value:string}>('SELECT name,encrypted_value FROM a2u_server_secrets FOR UPDATE');
    for (const row of serverSecrets.rows) {
      const rotated = rotateEncryptedPayload(row.encrypted_value,'a2u:server-setting:'+row.name);
      if (rotated.rotated) await client.query('UPDATE a2u_server_secrets SET encrypted_value=$2,updated_at=NOW() WHERE name=$1',[row.name,rotated.encrypted]);
    }
    await insertAuditTx(client, {
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorEmail,
      action: 'ENCRYPTION_KEYS_ROTATED',
      details: `Rotated ${rotatedCredentials} credentials and ${rotatedPaymentConnections} payment connections to key v${activeVer}`,
    });

    return {
      rotatedCredentials,
      rotatedPaymentConnections,
      activeKeyVersion: activeVer,
    };
  });
}

// ---------------- Sanitized Database & Persistence Readiness Check ----------------

export async function checkPostgresHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  schemaVersion: number;
  expectedSchemaVersion: number;
  migrationReady: boolean;
  secretsReady: boolean;
  error?: string;
}> {
  const encStatus = getEncryptionStatus();
  const secretsReady = encStatus.persistentReady && encStatus.sessionSecretReady;

  if (!isPostgresConfigured()) {
    return {
      configured: false,
      connected: false,
      schemaVersion: 0,
      expectedSchemaVersion: EXPECTED_SCHEMA_VERSION,
      migrationReady: false,
      secretsReady,
      error: process.env.NODE_ENV === 'production' ? 'PostgreSQL database is not configured.' : undefined,
    };
  }

  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    const mig = await getMigrationStatus();
    return {
      configured: true,
      connected: true,
      schemaVersion: mig.latestVersion,
      expectedSchemaVersion: mig.expectedVersion,
      migrationReady: mig.ready,
      secretsReady,
      ...(mig.error ? { error: 'Database schema migration is not ready.' } : {}),
    };
  } catch {
    return {
      configured: true,
      connected: false,
      schemaVersion: 0,
      expectedSchemaVersion: EXPECTED_SCHEMA_VERSION,
      migrationReady: false,
      secretsReady,
      // Sanitized error: NEVER expose host, socket path, password, or stack trace on public /api/ready
      error: 'Database connectivity check failed.',
    };
  }
}
