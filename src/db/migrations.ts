import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { createAdminPool, getPool } from './index.ts';
import { decryptSecret, encryptSecret, getActiveKeyVersion, isEncryptedSecret } from '../../serverCrypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LEGACY_STORE_FILE = path.resolve(__dirname, '../../.flowcraft-data/store.json');

export const EXPECTED_SCHEMA_VERSION = 7;

const REQUIRED_TABLES = [
  'a2u_schema_migrations',
  'a2u_server_secrets',
  'a2u_code_runtime',
  'a2u_code_payment_blocks',
  'a2u_users',
  'a2u_sessions',
  'a2u_workspaces',
  'a2u_workflows',
  'a2u_workflow_nodes',
  'a2u_workflow_edges',
  'a2u_credentials',
  'a2u_executions',
  'a2u_execution_steps',
  'a2u_schedules',
  'a2u_webhook_events',
  'a2u_execution_jobs',
  'a2u_usage_counters',
  'a2u_billing_orders',
  'a2u_payment_connections',
  'a2u_support_tickets',
  'a2u_support_messages',
  'a2u_platform_settings',
  'a2u_audit_logs',
];

const LEGACY_SEVEN_TABLES = [
  'a2u_users',
  'a2u_workspaces',
  'a2u_platform_settings',
  'a2u_kv_state',
  'a2u_billing_orders',
  'a2u_payment_connections',
  'a2u_support_tickets',
  'a2u_audit_logs',
] as const;

interface MigrationDef {
  version: number;
  name: string;
  up: (client: PoolClient) => Promise<void>;
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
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

function parseJsonField<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof raw === 'object') return raw as T;
  return fallback;
}

function resolveCredentialCiphertext(userId: string, cred: Record<string, unknown>, keyVersion: number): {
  encryptedData: string;
  keyVersion: number;
} {
  const cid = String(cred.id || '');
  const aad = `a2u:cred:${userId}:${cid}`;

  if (typeof cred.encryptedData === 'string' && cred.encryptedData.trim()) {
    // Preserve already encrypted relational envelope verbatim
    return {
      encryptedData: cred.encryptedData.trim(),
      keyVersion: Number(cred.keyVersion || keyVersion) || keyVersion,
    };
  }

  let rawVal = typeof cred.value === 'string' ? cred.value : '';
  if (rawVal && isEncryptedSecret(rawVal)) {
    const decWithCredAad = decryptSecret(rawVal, aad);
    const decDefaultAad = decWithCredAad || decryptSecret(rawVal);
    if (!decDefaultAad) {
      throw new Error(
        `Cannot migrate encrypted credential "${cid}" for user "${userId}": active or previous encryption keys failed to decrypt.`
      );
    }
    try {
      const maybeEnvelope = JSON.parse(decDefaultAad) as { value?: unknown };
      if (maybeEnvelope && typeof maybeEnvelope === 'object' && typeof maybeEnvelope.value === 'string') {
        rawVal = maybeEnvelope.value;
      } else {
        rawVal = decDefaultAad;
      }
    } catch {
      rawVal = decDefaultAad;
    }
  }

  const secretJson = JSON.stringify({
    provider: cred.provider || '',
    headerName: cred.headerName || '',
    username: cred.username || '',
    value: rawVal,
    last4: rawVal.length >= 4 ? rawVal.slice(-4) : '',
  });
  return {
    encryptedData: encryptSecret(secretJson, aad),
    keyVersion,
  };
}

async function getSchemaColumnMap(client: PoolClient): Promise<Map<string, Set<string>>> {
  const res = await client.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = current_schema()`
  );
  const map = new Map<string, Set<string>>();
  for (const row of res.rows) {
    const tbl = String(row.table_name);
    let cols = map.get(tbl);
    if (!cols) {
      cols = new Set<string>();
      map.set(tbl, cols);
    }
    cols.add(String(row.column_name));
  }
  return map;
}

const MIGRATIONS: MigrationDef[] = [
  {
    version: 1,
    name: '001_relational_core_schema',
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS a2u_schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          checksum TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS a2u_users (
          id TEXT PRIMARY KEY,
          firebase_uid TEXT,
          email TEXT NOT NULL,
          name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'member',
          status TEXT NOT NULL DEFAULT 'active',
          suspended_until TIMESTAMPTZ,
          plan TEXT,
          custom_limits JSONB,
          preferred_locale TEXT NOT NULL DEFAULT 'mn',
          avatar_url TEXT,
          phone TEXT,
          phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
          job_title TEXT,
          bio TEXT,
          two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          totp_secret_encrypted TEXT,
          pending_totp_secret_encrypted TEXT,
          recovery_code_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
          password_hash TEXT NOT NULL,
          salt TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_a2u_users_email ON a2u_users (email);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_a2u_users_firebase_uid ON a2u_users (firebase_uid);

        CREATE TABLE IF NOT EXISTS a2u_sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL,
          user_agent TEXT,
          ip_address TEXT,
          expires_at TIMESTAMPTZ NOT NULL,
          revoked_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_a2u_sessions_token_hash ON a2u_sessions (token_hash);
        CREATE INDEX IF NOT EXISTS idx_a2u_sessions_user_id ON a2u_sessions (user_id);

        CREATE TABLE IF NOT EXISTS a2u_workspaces (
          user_id TEXT PRIMARY KEY REFERENCES a2u_users(id) ON DELETE CASCADE,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS a2u_workflows (
          id TEXT PRIMARY KEY,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          active BOOLEAN NOT NULL DEFAULT FALSE,
          flow_type TEXT NOT NULL DEFAULT 'general',
          tags JSONB NOT NULL DEFAULT '[]'::jsonb,
          settings JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_by_user_id TEXT,
          created_by_name TEXT,
          created_by_email TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_workflows_workspace ON a2u_workflows (workspace_user_id);
        CREATE INDEX IF NOT EXISTS idx_a2u_workflows_active ON a2u_workflows (active);

        CREATE TABLE IF NOT EXISTS a2u_workflow_nodes (
          id TEXT NOT NULL,
          workflow_id TEXT NOT NULL REFERENCES a2u_workflows(id) ON DELETE CASCADE,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          name TEXT NOT NULL,
          position_x DOUBLE PRECISION NOT NULL DEFAULT 0,
          position_y DOUBLE PRECISION NOT NULL DEFAULT 0,
          disabled BOOLEAN NOT NULL DEFAULT FALSE,
          credential_id TEXT,
          parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
          sort_order INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (workflow_id, id)
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_wf_nodes_workspace ON a2u_workflow_nodes (workspace_user_id);
        CREATE INDEX IF NOT EXISTS idx_a2u_wf_nodes_type ON a2u_workflow_nodes (type);

        CREATE TABLE IF NOT EXISTS a2u_workflow_edges (
          id TEXT NOT NULL,
          workflow_id TEXT NOT NULL REFERENCES a2u_workflows(id) ON DELETE CASCADE,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          source_node_id TEXT NOT NULL,
          source_handle TEXT,
          target_node_id TEXT NOT NULL,
          target_handle TEXT,
          label TEXT,
          PRIMARY KEY (workflow_id, id)
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_wf_edges_workspace ON a2u_workflow_edges (workspace_user_id);

        CREATE TABLE IF NOT EXISTS a2u_credentials (
          id TEXT PRIMARY KEY,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          encrypted_data TEXT NOT NULL,
          key_version INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_credentials_workspace ON a2u_credentials (workspace_user_id);

        CREATE TABLE IF NOT EXISTS a2u_executions (
          id TEXT PRIMARY KEY,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          workflow_id TEXT NOT NULL,
          workflow_name TEXT NOT NULL,
          mode TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at TIMESTAMPTZ NOT NULL,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          triggered_by_name TEXT,
          error_message TEXT,
          execution_order JSONB NOT NULL DEFAULT '[]'::jsonb,
          logs JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_executions_workspace_started ON a2u_executions (workspace_user_id, started_at);
        CREATE INDEX IF NOT EXISTS idx_a2u_executions_workflow ON a2u_executions (workflow_id);

        CREATE TABLE IF NOT EXISTS a2u_execution_steps (
          id SERIAL PRIMARY KEY,
          execution_id TEXT NOT NULL REFERENCES a2u_executions(id) ON DELETE CASCADE,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          node_id TEXT NOT NULL,
          node_name TEXT NOT NULL,
          node_type TEXT NOT NULL,
          status TEXT NOT NULL,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          input_payload JSONB,
          output_payload JSONB,
          error_message TEXT,
          started_at TIMESTAMPTZ,
          step_order INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_exec_steps_execution ON a2u_execution_steps (execution_id);

        CREATE TABLE IF NOT EXISTS a2u_schedules (
          id TEXT PRIMARY KEY,
          workflow_id TEXT NOT NULL REFERENCES a2u_workflows(id) ON DELETE CASCADE,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          trigger_node_id TEXT NOT NULL,
          interval_ms INTEGER NOT NULL,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_run_at TIMESTAMPTZ,
          locked_until TIMESTAMPTZ,
          locked_by TEXT,
          version INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_schedules_due ON a2u_schedules (active, next_run_at);
        CREATE INDEX IF NOT EXISTS idx_a2u_schedules_workspace ON a2u_schedules (workspace_user_id);

        CREATE TABLE IF NOT EXISTS a2u_webhook_events (
          id TEXT PRIMARY KEY,
          hook_id TEXT NOT NULL,
          owner_user_id TEXT REFERENCES a2u_users(id) ON DELETE SET NULL,
          method TEXT NOT NULL,
          query JSONB NOT NULL DEFAULT '{}'::jsonb,
          body JSONB NOT NULL DEFAULT '{}'::jsonb,
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_webhook_events_hook_ts ON a2u_webhook_events (hook_id, received_at);

        CREATE TABLE IF NOT EXISTS a2u_execution_jobs (
          id TEXT PRIMARY KEY,
          workspace_user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          workflow_id TEXT NOT NULL,
          trigger_node_id TEXT,
          mode TEXT NOT NULL,
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          status TEXT NOT NULL DEFAULT 'queued',
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 3,
          run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          leased_until TIMESTAMPTZ,
          worker_id TEXT,
          fencing_token BIGINT NOT NULL DEFAULT 0,
          side_effect_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
          last_error TEXT,
          execution_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          completed_at TIMESTAMPTZ
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_a2u_execution_jobs_idempotency ON a2u_execution_jobs (idempotency_key);
        CREATE INDEX IF NOT EXISTS idx_a2u_execution_jobs_claim ON a2u_execution_jobs (status, run_after);
        CREATE INDEX IF NOT EXISTS idx_a2u_execution_jobs_workspace ON a2u_execution_jobs (workspace_user_id);

        CREATE TABLE IF NOT EXISTS a2u_usage_counters (
          user_id TEXT PRIMARY KEY REFERENCES a2u_users(id) ON DELETE CASCADE,
          daily_date_key TEXT NOT NULL,
          daily_executions INTEGER NOT NULL DEFAULT 0,
          daily_ai_requests INTEGER NOT NULL DEFAULT 0,
          daily_ai_tokens INTEGER NOT NULL DEFAULT 0,
          month_key TEXT NOT NULL,
          monthly_executions INTEGER NOT NULL DEFAULT 0,
          monthly_ai_tokens INTEGER NOT NULL DEFAULT 0,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS a2u_billing_orders (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          mode TEXT NOT NULL,
          gateway TEXT NOT NULL,
          status TEXT NOT NULL,
          plan_id TEXT,
          amount_minor INTEGER,
          currency TEXT,
          paid_at TIMESTAMPTZ,
          pending_payment_workflow_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          data JSONB NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_billing_orders_user ON a2u_billing_orders (user_id);

        CREATE TABLE IF NOT EXISTS a2u_payment_connections (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          gateway TEXT NOT NULL,
          mode TEXT NOT NULL,
          encrypted_values TEXT NOT NULL,
          key_version INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_payment_conns_owner ON a2u_payment_connections (owner_id);

        CREATE TABLE IF NOT EXISTS a2u_support_tickets (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL REFERENCES a2u_users(id) ON DELETE CASCADE,
          owner_email TEXT NOT NULL,
          subject TEXT NOT NULL,
          status TEXT NOT NULL,
          priority TEXT NOT NULL DEFAULT 'normal',
          category TEXT NOT NULL DEFAULT 'general',
          assigned_to TEXT,
          data JSONB NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_support_tickets_owner ON a2u_support_tickets (owner_id);

        CREATE TABLE IF NOT EXISTS a2u_support_messages (
          id TEXT PRIMARY KEY,
          ticket_id TEXT NOT NULL REFERENCES a2u_support_tickets(id) ON DELETE CASCADE,
          sender_id TEXT NOT NULL,
          sender_role TEXT NOT NULL,
          sender_name TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_support_messages_ticket ON a2u_support_messages (ticket_id, created_at);

        CREATE TABLE IF NOT EXISTS a2u_platform_settings (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          billing_settings JSONB NOT NULL,
          translation_cache JSONB NOT NULL DEFAULT '{}'::jsonb,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS a2u_audit_logs (
          id TEXT PRIMARY KEY,
          timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          actor_email TEXT NOT NULL,
          action TEXT NOT NULL,
          target TEXT,
          details TEXT NOT NULL,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        );
        CREATE INDEX IF NOT EXISTS idx_a2u_audit_logs_ts ON a2u_audit_logs (timestamp);
      `);
    },
  },
  {
    version: 2,
    name: '002_seed_defaults_and_legacy_import',
    up: async (client) => {
      await client.query(
        `INSERT INTO a2u_platform_settings (id, data, billing_settings, translation_cache, version, updated_at)
         VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, 1, NOW())
         ON CONFLICT (id) DO NOTHING`,
        ['default', '{}', '{}', '{}']
      );

      const legacyFile = process.env.A2U_LEGACY_STORE_FILE?.trim() || LEGACY_STORE_FILE;
      const explicitJsonRequested = process.env.A2U_MIGRATE_LEGACY_JSON === 'true';

      const userCountRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM a2u_users');
      const existingUsers = Number(userCountRes.rows[0]?.cnt ?? 0);

      if (explicitJsonRequested && existingUsers === 0 && !fs.existsSync(legacyFile)) {
        throw new Error(
          `Explicit legacy JSON migration requested (A2U_MIGRATE_LEGACY_JSON=true), but source file was not found at "${legacyFile}".`
        );
      }

      const allowLegacyJsonImport = process.env.NODE_ENV !== 'production' || explicitJsonRequested;

      if (existingUsers === 0 && allowLegacyJsonImport && fs.existsSync(legacyFile)) {
        const raw = fs.readFileSync(legacyFile, 'utf8');
        const legacy = JSON.parse(raw) as {
          users?: Array<Record<string, unknown>>;
          workspaces?: Record<
            string,
            {
              workflows?: Array<Record<string, unknown>>;
              credentials?: Array<Record<string, unknown>>;
              executions?: Array<Record<string, unknown>>;
              logs?: Array<Record<string, unknown>>;
              usage?: Record<string, unknown>;
            }
          >;
          platformSettings?: Record<string, unknown>;
          billingSettings?: Record<string, unknown>;
          translationCache?: Record<string, unknown>;
          billingOrders?: Array<Record<string, unknown>>;
          paymentConnections?: Array<Record<string, unknown>>;
          supportTickets?: Array<Record<string, unknown>>;
          adminAuditLogs?: Array<Record<string, unknown>>;
        };

        if (legacy.platformSettings || legacy.billingSettings || legacy.translationCache) {
          await client.query(
            `UPDATE a2u_platform_settings
             SET data = $1::jsonb, billing_settings = $2::jsonb, translation_cache = $3::jsonb, updated_at = NOW()
             WHERE id = 'default'`,
            [
              JSON.stringify(legacy.platformSettings ?? {}),
              JSON.stringify(legacy.billingSettings ?? {}),
              JSON.stringify(legacy.translationCache ?? {}),
            ]
          );
        }

        const keyVersion = getActiveKeyVersion();
        let srcUsers = 0;
        let srcWorkflows = 0;
        let srcCredentials = 0;
        let srcOrders = 0;
        let srcTickets = 0;
        let srcPayConns = 0;
        let srcAudits = 0;

        for (const u of legacy.users ?? []) {
          const id = String(u.id || '');
          const email = String(u.email || '').trim().toLowerCase();
          if (!id || !email) continue;
          srcUsers++;
          await client.query(
            `INSERT INTO a2u_users (
               id, firebase_uid, email, name, role, status, suspended_until, plan, custom_limits,
               preferred_locale, avatar_url, phone, phone_verified, job_title, bio,
               two_factor_enabled, totp_secret_encrypted, pending_totp_secret_encrypted,
               recovery_code_hashes, password_hash, salt, version, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb,
               $10, $11, $12, $13, $14, $15,
               $16, $17, $18, $19::jsonb, $20, $21, 1, $22, NOW()
             ) ON CONFLICT (id) DO NOTHING`,
            [
              id,
              u.firebaseUid ? String(u.firebaseUid) : null,
              email,
              String(u.name || email.split('@')[0] || 'User'),
              String(u.role || 'member'),
              String(u.status || 'active'),
              u.suspendedUntil ? new Date(String(u.suspendedUntil)) : null,
              u.plan ? String(u.plan) : null,
              u.customLimits ? JSON.stringify(u.customLimits) : null,
              String(u.preferredLocale || 'mn'),
              u.avatarUrl ? String(u.avatarUrl) : null,
              u.phone ? String(u.phone) : null,
              Boolean(u.phoneVerified),
              u.jobTitle ? String(u.jobTitle) : null,
              u.bio ? String(u.bio) : null,
              Boolean(u.twoFactorEnabled),
              u.totpSecretEncrypted ? String(u.totpSecretEncrypted) : null,
              u.pendingTotpSecretEncrypted ? String(u.pendingTotpSecretEncrypted) : null,
              JSON.stringify(Array.isArray(u.recoveryCodeHashes) ? u.recoveryCodeHashes : []),
              String(u.passwordHash || ''),
              String(u.salt || ''),
              u.createdAt ? new Date(String(u.createdAt)) : new Date(),
            ]
          );

          await client.query(
            `INSERT INTO a2u_workspaces (user_id, version, updated_at) VALUES ($1, 1, NOW()) ON CONFLICT (user_id) DO NOTHING`,
            [id]
          );

          const ws = legacy.workspaces?.[id];
          if (ws?.usage) {
            await client.query(
              `INSERT INTO a2u_usage_counters (
                 user_id, daily_date_key, daily_executions, daily_ai_requests, daily_ai_tokens,
                 month_key, monthly_executions, monthly_ai_tokens, version, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, NOW())
               ON CONFLICT (user_id) DO NOTHING`,
              [
                id,
                String(ws.usage.dailyDateKey || new Date().toISOString().slice(0, 10)),
                Number(ws.usage.dailyExecutions || 0),
                Number(ws.usage.dailyAiRequests || 0),
                Number(ws.usage.dailyAiTokens || 0),
                String(ws.usage.monthKey || new Date().toISOString().slice(0, 7)),
                Number(ws.usage.monthlyExecutions || 0),
                Number(ws.usage.monthlyAiTokens || 0),
              ]
            );
          }

          for (const cred of ws?.credentials ?? []) {
            const cid = String(cred.id || '');
            if (!cid) continue;
            srcCredentials++;
            const resolved = resolveCredentialCiphertext(id, cred, keyVersion);
            await client.query(
              `INSERT INTO a2u_credentials (
                 id, workspace_user_id, name, type, encrypted_data, key_version, version, created_at, updated_at
               ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, NOW())
               ON CONFLICT (id) DO NOTHING`,
              [
                cid,
                id,
                String(cred.name || 'Credential'),
                String(cred.type || 'bearer_token'),
                resolved.encryptedData,
                resolved.keyVersion,
                cred.createdAt ? new Date(String(cred.createdAt)) : new Date(),
              ]
            );
          }

          for (const wf of ws?.workflows ?? []) {
            const wid = String(wf.id || '');
            if (!wid) continue;
            srcWorkflows++;
            await client.query(
              `INSERT INTO a2u_workflows (
                 id, workspace_user_id, name, description, active, flow_type, tags, settings,
                 created_by_user_id, created_by_name, created_by_email, version, created_at, updated_at
               ) VALUES (
                 $1, $2, $3, $4, $5, $6, '[]'::jsonb, $7::jsonb,
                 $8, $9, $10, 1, $11, $12
               ) ON CONFLICT (id) DO NOTHING`,
              [
                wid,
                id,
                String(wf.name || 'Workflow'),
                String(wf.description || ''),
                Boolean(wf.active),
                String(wf.flowType || 'standard'),
                JSON.stringify({
                  publishedVersion: wf.publishedVersion,
                  publishedAt: wf.publishedAt,
                  groups: wf.groups ?? [],
                }),
                wf.createdByUserId ? String(wf.createdByUserId) : id,
                wf.createdByName ? String(wf.createdByName) : null,
                wf.createdByEmail ? String(wf.createdByEmail) : null,
                wf.createdAt ? new Date(String(wf.createdAt)) : new Date(),
                wf.updatedAt ? new Date(String(wf.updatedAt)) : new Date(),
              ]
            );

            const nodes = Array.isArray(wf.nodes) ? (wf.nodes as Array<Record<string, unknown>>) : [];
            for (let idx = 0; idx < nodes.length; idx++) {
              const n = nodes[idx];
              const nid = String(n.id || '');
              if (!nid) continue;
              const pos = (n.position || {}) as { x?: number; y?: number };
              const params = (n.parameters || {}) as Record<string, unknown>;
              await client.query(
                `INSERT INTO a2u_workflow_nodes (
                   id, workflow_id, workspace_user_id, type, name, position_x, position_y,
                   disabled, credential_id, parameters, sort_order
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
                 ON CONFLICT (workflow_id, id) DO NOTHING`,
                [
                  nid,
                  wid,
                  id,
                  String(n.type || 'manual_trigger'),
                  String(n.name || 'Node'),
                  Number(pos.x || 0),
                  Number(pos.y || 0),
                  Boolean(n.disabled),
                  params.credentialId ? String(params.credentialId) : null,
                  JSON.stringify(params),
                  idx,
                ]
              );
              if (wf.active && String(n.type) === 'schedule' && !n.disabled) {
                const intervalMs = computeScheduleIntervalMs(params);
                await client.query(
                  `INSERT INTO a2u_schedules (
                     id, workflow_id, workspace_user_id, trigger_node_id, interval_ms, active, next_run_at, version
                   ) VALUES ($1, $2, $3, $4, $5, TRUE, NOW(), 1)
                   ON CONFLICT (id) DO NOTHING`,
                  [`${wid}:${nid}`, wid, id, nid, intervalMs]
                );
              }
            }

            const edges = Array.isArray(wf.edges) ? (wf.edges as Array<Record<string, unknown>>) : [];
            for (const e of edges) {
              const eid = String(e.id || '');
              if (!eid) continue;
              await client.query(
                `INSERT INTO a2u_workflow_edges (
                   id, workflow_id, workspace_user_id, source_node_id, source_handle, target_node_id, target_handle
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (workflow_id, id) DO NOTHING`,
                [
                  eid,
                  wid,
                  id,
                  String(e.source || ''),
                  e.sourceHandle ? String(e.sourceHandle) : 'main',
                  String(e.target || ''),
                  e.targetHandle ? String(e.targetHandle) : 'main',
                ]
              );
            }
          }

          const wsLogs = Array.isArray(ws?.logs) ? ws.logs : [];
          for (const ex of ws?.executions ?? []) {
            const exId = String(ex.id || '');
            if (!exId) continue;
            const matchingLogs = wsLogs.filter((l) => String(l?.executionId || '') === exId);
            await client.query(
              `INSERT INTO a2u_executions (
                 id, workspace_user_id, workflow_id, workflow_name, mode, status, started_at,
                 duration_ms, triggered_by_name, error_message, execution_order, logs, created_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, NOW())
               ON CONFLICT (id) DO NOTHING`,
              [
                exId,
                id,
                String(ex.workflowId || ''),
                String(ex.workflowName || 'Workflow'),
                String(ex.mode || 'manual'),
                String(ex.status || 'success'),
                ex.startedAt ? new Date(String(ex.startedAt)) : new Date(),
                Math.round(Number(ex.durationMs || 0)),
                ex.triggeredByName ? String(ex.triggeredByName) : null,
                ex.errorMessage ? String(ex.errorMessage) : null,
                JSON.stringify(Array.isArray(ex.executionOrder) ? ex.executionOrder : []),
                JSON.stringify(matchingLogs.slice(0, 100)),
              ]
            );
          }
        }

        for (const pc of legacy.paymentConnections ?? []) {
          const pid = String(pc.id || '');
          const ownerId = String(pc.ownerId || '');
          if (!pid || !ownerId) continue;
          srcPayConns++;
          const encValues =
            typeof pc.encryptedValues === 'string' && pc.encryptedValues
              ? pc.encryptedValues
              : encryptSecret(JSON.stringify(pc.values ?? {}), `a2u:payment:${ownerId}:${pid}`);
          await client.query(
            `INSERT INTO a2u_payment_connections (
               id, owner_id, name, gateway, mode, encrypted_values, key_version, version, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, NOW())
             ON CONFLICT (id) DO NOTHING`,
            [
              pid,
              ownerId,
              String(pc.name || 'Payment Connection'),
              String(pc.gateway || 'stripe'),
              String(pc.mode || 'test'),
              encValues,
              keyVersion,
            ]
          );
        }

        for (const ticket of legacy.supportTickets ?? []) {
          const tid = String(ticket.id || '');
          const ownerId = String(ticket.ownerId || '');
          if (!tid || !ownerId) continue;
          srcTickets++;
          await client.query(
            `INSERT INTO a2u_support_tickets (
               id, owner_id, owner_email, subject, status, priority, data, version, created_at, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 1, $8, $9)
             ON CONFLICT (id) DO NOTHING`,
            [
              tid,
              ownerId,
              String(ticket.requester || ''),
              String(ticket.subject || 'Support'),
              String(ticket.status || 'open'),
              String(ticket.priority || 'normal'),
              JSON.stringify(ticket),
              ticket.createdAt ? new Date(String(ticket.createdAt)) : new Date(),
              ticket.updatedAt ? new Date(String(ticket.updatedAt)) : new Date(),
            ]
          );
          const messages = Array.isArray(ticket.messages) ? (ticket.messages as Array<Record<string, unknown>>) : [];
          for (const m of messages) {
            const mid = String(m.id || '');
            if (!mid) continue;
            await client.query(
              `INSERT INTO a2u_support_messages (
                 id, ticket_id, sender_id, sender_role, sender_name, body, created_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7)
               ON CONFLICT (id) DO NOTHING`,
              [
                mid,
                tid,
                Boolean(m.fromSupport) ? 'support' : ownerId,
                Boolean(m.fromSupport) ? 'super_admin' : 'member',
                String(m.author || 'User'),
                String(m.text || ''),
                m.createdAt ? new Date(String(m.createdAt)) : new Date(),
              ]
            );
          }
        }

        for (const order of legacy.billingOrders ?? []) {
          const oid = String(order.id || '');
          const uid = String(order.userId || '');
          if (!oid || !uid) continue;
          srcOrders++;
          await client.query(
            `INSERT INTO a2u_billing_orders (
               id, user_id, mode, gateway, status, plan_id, amount_minor, currency,
               paid_at, pending_payment_workflow_ids, data, version, created_at, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, 1, $12, NOW())
             ON CONFLICT (id) DO NOTHING`,
            [
              oid,
              uid,
              String(order.mode || 'test'),
              String(order.gateway || 'stripe'),
              order.paidAt ? 'paid' : 'pending',
              order.plan && typeof order.plan === 'object' ? String((order.plan as { id?: string }).id || '') : null,
              typeof order.amountCents === 'number' ? order.amountCents : null,
              order.currency ? String(order.currency) : 'USD',
              order.paidAt ? new Date(String(order.paidAt)) : null,
              JSON.stringify(Array.isArray(order.pendingPaymentWorkflowIds) ? order.pendingPaymentWorkflowIds : []),
              JSON.stringify(order),
              order.createdAt ? new Date(String(order.createdAt)) : new Date(),
            ]
          );
        }

        for (const a of legacy.adminAuditLogs ?? []) {
          const aid = String(a.id || '');
          if (!aid) continue;
          srcAudits++;
          await client.query(
            `INSERT INTO a2u_audit_logs (id, timestamp, actor_email, action, target, details, metadata)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
             ON CONFLICT (id) DO NOTHING`,
            [
              aid,
              a.timestamp ? new Date(String(a.timestamp)) : new Date(),
              String(a.actorEmail || 'system'),
              String(a.action || 'AUDIT'),
              a.target ? String(a.target) : null,
              String(a.details || ''),
              '{}',
            ]
          );
        }

        // Validate JSON migration completeness counts
        const countChecks: Array<[string, number]> = [
          ['a2u_users', srcUsers],
          ['a2u_workflows', srcWorkflows],
          ['a2u_credentials', srcCredentials],
          ['a2u_billing_orders', srcOrders],
          ['a2u_payment_connections', srcPayConns],
          ['a2u_support_tickets', srcTickets],
          ['a2u_audit_logs', srcAudits],
        ];
        for (const [tbl, expected] of countChecks) {
          const cRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM ${tbl}`);
          const actual = Number(cRes.rows[0]?.cnt ?? 0);
          if (actual < expected) {
            throw new Error(`Legacy JSON migration validation failed on ${tbl}: expected >= ${expected}, found ${actual}.`);
          }
        }
      }
    },
  },
  {
    version: 3,
    name: '003_execution_leases_and_constraints',
    up: async (client) => {
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_a2u_execution_jobs_running_lease
          ON a2u_execution_jobs (status, leased_until);
        CREATE INDEX IF NOT EXISTS idx_a2u_billing_orders_gateway_mode
          ON a2u_billing_orders (gateway, mode);
        CREATE INDEX IF NOT EXISTS idx_a2u_sessions_expires
          ON a2u_sessions (expires_at);
      `);
    },
  },
  {
    version: 4,
    name: '004_queue_fencing_and_side_effect_guard',
    up: async (client) => {
      await client.query(`
        ALTER TABLE a2u_execution_jobs
          ADD COLUMN IF NOT EXISTS fencing_token BIGINT NOT NULL DEFAULT 0;
        ALTER TABLE a2u_execution_jobs
          ADD COLUMN IF NOT EXISTS side_effect_dispatched BOOLEAN NOT NULL DEFAULT FALSE;
        CREATE INDEX IF NOT EXISTS idx_a2u_execution_jobs_worker_fence
          ON a2u_execution_jobs (id, worker_id, fencing_token);
      `);
    },
  },
  {
    version: 5,
    name: '005_encrypted_server_settings',
    up: async (client) => {
      await client.query(`CREATE TABLE IF NOT EXISTS a2u_server_secrets (
        name TEXT PRIMARY KEY, encrypted_value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    },
  },
  {
    version: 6,
    name: '006_trusted_code_runtime',
    up: async (client) => {
      await client.query(`CREATE TABLE IF NOT EXISTS a2u_code_runtime (
        user_id TEXT PRIMARY KEY REFERENCES a2u_users(id) ON DELETE CASCADE,
        grant_until TIMESTAMPTZ,
        window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        lease_token TEXT,
        lease_until TIMESTAMPTZ
      )`);
    },
  },
  {
    version: 7,
    name: '007_paid_code_runtime',
    up: async (client) => {
      await client.query(`ALTER TABLE a2u_code_runtime
        ADD COLUMN IF NOT EXISTS daily_key DATE,
        ADD COLUMN IF NOT EXISTS daily_attempts INTEGER NOT NULL DEFAULT 0 CHECK (daily_attempts >= 0);
        ALTER TABLE a2u_billing_orders ADD COLUMN IF NOT EXISTS code_revoked_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS idx_a2u_code_active_lease ON a2u_code_runtime(lease_until);
        CREATE TABLE IF NOT EXISTS a2u_code_payment_blocks (
          gateway TEXT NOT NULL, payment_id TEXT NOT NULL, event_kind TEXT NOT NULL,
          blocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(gateway,payment_id)
        );
      `);
    },
  },
];

let migrationPromise: Promise<void> | null = null;
let lastMigrationError: string | null = null;

function isLegacySevenTableLayout(colMap: Map<string, Set<string>>): boolean {
  const users = colMap.get('a2u_users');
  const workspaces = colMap.get('a2u_workspaces');
  const settings = colMap.get('a2u_platform_settings');
  const orders = colMap.get('a2u_billing_orders');
  const payConns = colMap.get('a2u_payment_connections');
  const tickets = colMap.get('a2u_support_tickets');
  const audits = colMap.get('a2u_audit_logs');

  if (users && (!users.has('password_hash') || !users.has('firebase_uid') || users.has('data'))) {
    return true;
  }
  if (workspaces && workspaces.has('data')) {
    return true;
  }
  if (settings && !settings.has('billing_settings')) {
    return true;
  }
  if (orders && (!orders.has('mode') || !orders.has('gateway') || !orders.has('pending_payment_workflow_ids'))) {
    return true;
  }
  if (payConns && (!payConns.has('encrypted_values') || !payConns.has('gateway'))) {
    return true;
  }
  if (tickets && (!tickets.has('owner_email') || !tickets.has('subject'))) {
    return true;
  }
  if (audits && (!audits.has('actor_email') || !audits.has('action'))) {
    return true;
  }
  return false;
}

/**
 * Safely upgrades a legacy 7-table JSONB PostgreSQL database to the 20-table
 * relational schema inside a single ACID transaction:
 * 1. Backs up all existing legacy tables in-DB before altering anything.
 * 2. Uses ALTER TABLE ... ADD COLUMN IF NOT EXISTS + row backfill (never DROP/TRUNCATE).
 * 3. Creates missing 13 relational tables and backfills workflows/nodes/edges/credentials/
 *    executions/schedules/usage/messages while preserving all IDs, password hashes, & secrets.
 * 4. Validates source vs destination record counts before committing.
 */
async function detectAndUpgradeLegacySevenTableSchema(client: PoolClient): Promise<boolean> {
  const colMap = await getSchemaColumnMap(client);
  const explicitPgMigrate = process.env.A2U_MIGRATE_LEGACY_PG === 'true';

  if (!isLegacySevenTableLayout(colMap)) {
    if (explicitPgMigrate) {
      const migTbl = colMap.get('a2u_schema_migrations');
      let alreadyRecorded = false;
      if (migTbl) {
        const chk = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM a2u_schema_migrations WHERE version = 4`
        );
        alreadyRecorded = Number(chk.rows[0]?.cnt ?? 0) > 0;
      }
      if (!alreadyRecorded) {
        throw new Error(
          'Explicit 7-table PostgreSQL migration requested (A2U_MIGRATE_LEGACY_PG=true), but no legacy 7-table JSONB source tables were detected.'
        );
      }
    }
    return false;
  }

  if (!explicitPgMigrate) throw new Error('Legacy database detected. Back up and test isolated migration before setting A2U_MIGRATE_LEGACY_PG=true.');
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const keyVersion = getActiveKeyVersion();

  await client.query('BEGIN');
  try {
    // 1. Pre-upgrade snapshot backup of existing legacy tables
    for (const tbl of LEGACY_SEVEN_TABLES) {
      if (colMap.has(tbl)) {
        const backupTbl = `a2u_pre_v4_backup_${tbl.replace(/^a2u_/, '')}_${stamp}`;
        await client.query(`CREATE TABLE "${backupTbl}" AS SELECT * FROM "${tbl}"`);
      }
    }

    // Track expected entity counts from legacy tables prior to relational backfill
    const srcCounts = {
      users: 0,
      workspaces: 0,
      workflows: 0,
      nodes: 0,
      edges: 0,
      credentials: 0,
      executions: 0,
      orders: 0,
      paymentConnections: 0,
      tickets: 0,
      messages: 0,
      auditLogs: 0,
    };

    const userEmailById = new Map<string, string>();

    // 2. Upgrade a2u_users in-place via ALTER TABLE ADD COLUMN IF NOT EXISTS
    if (colMap.has('a2u_users')) {
      const uCols = colMap.get('a2u_users')!;
      const legacyUsersRes = await client.query<Record<string, unknown>>('SELECT * FROM a2u_users');
      srcCounts.users = legacyUsersRes.rows.length;

      await client.query(`
        ALTER TABLE a2u_users
          ADD COLUMN IF NOT EXISTS firebase_uid TEXT,
          ADD COLUMN IF NOT EXISTS email TEXT,
          ADD COLUMN IF NOT EXISTS name TEXT,
          ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member',
          ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
          ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS plan TEXT,
          ADD COLUMN IF NOT EXISTS custom_limits JSONB,
          ADD COLUMN IF NOT EXISTS preferred_locale TEXT NOT NULL DEFAULT 'mn',
          ADD COLUMN IF NOT EXISTS avatar_url TEXT,
          ADD COLUMN IF NOT EXISTS phone TEXT,
          ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS job_title TEXT,
          ADD COLUMN IF NOT EXISTS bio TEXT,
          ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          ADD COLUMN IF NOT EXISTS totp_secret_encrypted TEXT,
          ADD COLUMN IF NOT EXISTS pending_totp_secret_encrypted TEXT,
          ADD COLUMN IF NOT EXISTS recovery_code_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
          ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS salt TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      `);

      for (const row of legacyUsersRes.rows) {
        const uid = String(row.id || '');
        const d = uCols.has('data') ? parseJsonField<Record<string, unknown>>(row.data, {}) : {};
        const email = String(row.email || d.email || '').trim().toLowerCase();
        const name = String(row.name || d.name || email.split('@')[0] || 'A2U User');
        const role = String(row.role || d.role || 'member');
        const status = String(row.status || d.status || 'active');
        if (uid && email) userEmailById.set(uid, email);

        await client.query(
          `UPDATE a2u_users SET
             firebase_uid = COALESCE(firebase_uid, $2),
             email = $3,
             name = $4,
             role = $5,
             status = $6,
             suspended_until = COALESCE(suspended_until, $7),
             plan = COALESCE(plan, $8),
             custom_limits = COALESCE(custom_limits, $9::jsonb),
             preferred_locale = $10,
             avatar_url = COALESCE(avatar_url, $11),
             phone = COALESCE(phone, $12),
             phone_verified = COALESCE(phone_verified, FALSE) OR $13,
             job_title = COALESCE(job_title, $14),
             bio = COALESCE(bio, $15),
             two_factor_enabled = COALESCE(two_factor_enabled, FALSE) OR $16,
             totp_secret_encrypted = COALESCE(totp_secret_encrypted, $17),
             pending_totp_secret_encrypted = COALESCE(pending_totp_secret_encrypted, $18),
             recovery_code_hashes = CASE
               WHEN recovery_code_hashes = '[]'::jsonb AND $19::jsonb <> '[]'::jsonb THEN $19::jsonb
               ELSE recovery_code_hashes
             END,
             password_hash = CASE WHEN password_hash = '' THEN $20 ELSE password_hash END,
             salt = CASE WHEN salt = '' THEN $21 ELSE salt END,
             created_at = COALESCE($22, created_at, NOW()),
             updated_at = COALESCE(updated_at, NOW())
           WHERE id = $1`,
          [
            uid,
            d.firebaseUid ? String(d.firebaseUid) : null,
            email,
            name,
            role,
            status,
            d.suspendedUntil ? new Date(String(d.suspendedUntil)) : null,
            d.plan ? String(d.plan) : null,
            d.customLimits ? JSON.stringify(d.customLimits) : null,
            String(d.preferredLocale || row.preferred_locale || 'mn'),
            d.avatarUrl ? String(d.avatarUrl) : null,
            d.phone ? String(d.phone) : null,
            Boolean(d.phoneVerified),
            d.jobTitle ? String(d.jobTitle) : null,
            d.bio ? String(d.bio) : null,
            Boolean(d.twoFactorEnabled),
            d.totpSecretEncrypted ? String(d.totpSecretEncrypted) : null,
            d.pendingTotpSecretEncrypted ? String(d.pendingTotpSecretEncrypted) : null,
            JSON.stringify(Array.isArray(d.recoveryCodeHashes) ? d.recoveryCodeHashes : []),
            String(row.password_hash || d.passwordHash || ''),
            String(row.salt || d.salt || ''),
            d.createdAt ? new Date(String(d.createdAt)) : row.created_at ? new Date(String(row.created_at)) : null,
          ]
        );
      }

      await client.query(`
        ALTER TABLE a2u_users
          ALTER COLUMN email SET NOT NULL,
          ALTER COLUMN name SET NOT NULL
      `);
    }

    // 3. Read legacy workspaces payload BEFORE altering & backfilling
    const legacyWorkspaces: Array<{ userId: string; data: Record<string, unknown> }> = [];
    if (colMap.has('a2u_workspaces')) {
      const wsCols = colMap.get('a2u_workspaces')!;
      const wsRows = await client.query<Record<string, unknown>>('SELECT * FROM a2u_workspaces');
      srcCounts.workspaces = wsRows.rows.length;
      for (const r of wsRows.rows) {
        const uid = String(r.user_id || r.id || '');
        if (!uid) continue;
        const payload = wsCols.has('data') ? parseJsonField<Record<string, unknown>>(r.data, {}) : {
          workflows: parseJsonField(r.workflows, []),
          credentials: parseJsonField(r.credentials, []),
          executions: parseJsonField(r.executions, []),
          logs: parseJsonField(r.logs, []),
          lastScheduleRunAt: parseJsonField(r.last_schedule_run_at, {}),
          usage: parseJsonField(r.usage, {}),
        };
        legacyWorkspaces.push({ userId: uid, data: payload });
      }
      await client.query(`
        ALTER TABLE a2u_workspaces
          ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      `);
    }

    // 4. Upgrade a2u_platform_settings in-place via ALTER TABLE
    if (colMap.has('a2u_platform_settings')) {
      const sCols = colMap.get('a2u_platform_settings')!;
      const sRows = await client.query<Record<string, unknown>>('SELECT * FROM a2u_platform_settings');
      await client.query(`
        ALTER TABLE a2u_platform_settings
          ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb,
          ADD COLUMN IF NOT EXISTS billing_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
          ADD COLUMN IF NOT EXISTS translation_cache JSONB NOT NULL DEFAULT '{}'::jsonb,
          ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      `);

      const defaultRow = sRows.rows.find((r) => String(r.id) === 'default') ?? sRows.rows[0];
      const billingRow = sRows.rows.find((r) => String(r.id) === 'billing');
      if (defaultRow) {
        const rawData = sCols.has('data') ? parseJsonField<Record<string, unknown>>(defaultRow.data, {}) : {};
        const nestedSettings =
          rawData.platformSettings && typeof rawData.platformSettings === 'object'
            ? (rawData.platformSettings as Record<string, unknown>)
            : rawData;
        const billingFromData =
          rawData.billingSettings && typeof rawData.billingSettings === 'object'
            ? (rawData.billingSettings as Record<string, unknown>)
            : billingRow && sCols.has('data')
              ? parseJsonField<Record<string, unknown>>(billingRow.data, {})
              : parseJsonField<Record<string, unknown>>(defaultRow.billing_settings, {});
        const transCache =
          rawData.translationCache && typeof rawData.translationCache === 'object'
            ? (rawData.translationCache as Record<string, unknown>)
            : parseJsonField<Record<string, unknown>>(defaultRow.translation_cache, {});

        await client.query(
          `INSERT INTO a2u_platform_settings (id, data, billing_settings, translation_cache, version, updated_at)
           VALUES ('default', $1::jsonb, $2::jsonb, $3::jsonb, 1, NOW())
           ON CONFLICT (id) DO UPDATE SET
             data = EXCLUDED.data,
             billing_settings = EXCLUDED.billing_settings,
             translation_cache = EXCLUDED.translation_cache,
             updated_at = NOW()`,
          [JSON.stringify(nestedSettings), JSON.stringify(billingFromData), JSON.stringify(transCache)]
        );
      }
    }

    // 5. Upgrade a2u_billing_orders in-place via ALTER TABLE
    if (colMap.has('a2u_billing_orders')) {
      const oCols = colMap.get('a2u_billing_orders')!;
      const oRows = await client.query<Record<string, unknown>>('SELECT * FROM a2u_billing_orders');
      srcCounts.orders = oRows.rows.length;

      await client.query(`
        ALTER TABLE a2u_billing_orders
          ADD COLUMN IF NOT EXISTS user_id TEXT,
          ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'test',
          ADD COLUMN IF NOT EXISTS gateway TEXT NOT NULL DEFAULT 'stripe',
          ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
          ADD COLUMN IF NOT EXISTS plan_id TEXT,
          ADD COLUMN IF NOT EXISTS amount_minor INTEGER,
          ADD COLUMN IF NOT EXISTS currency TEXT,
          ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS pending_payment_workflow_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb,
          ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      `);

      for (const r of oRows.rows) {
        const oid = String(r.id);
        const d = oCols.has('data') ? parseJsonField<Record<string, unknown>>(r.data, {}) : {};
        const uid = String(r.user_id || d.userId || '');
        const mode = String(d.mode || r.mode || 'test');
        const gateway = String(d.gateway || r.gateway || 'stripe');
        const paidAtVal = d.paidAt ? new Date(String(d.paidAt)) : r.paid_at ? new Date(String(r.paid_at)) : null;
        const status = paidAtVal ? 'paid' : String(d.status || r.status || 'pending');
        const planId =
          d.plan && typeof d.plan === 'object'
            ? String((d.plan as { id?: string }).id || '') || null
            : r.plan_id
              ? String(r.plan_id)
              : null;
        const amountMinor =
          typeof d.amountCents === 'number'
            ? d.amountCents
            : typeof r.amount_minor === 'number'
              ? r.amount_minor
              : null;
        const currency = d.currency ? String(d.currency) : r.currency ? String(r.currency) : 'USD';
        const pendingWfs = Array.isArray(d.pendingPaymentWorkflowIds) ? d.pendingPaymentWorkflowIds : [];

        await client.query(
          `UPDATE a2u_billing_orders SET
             user_id = COALESCE(user_id, $2),
             mode = $3,
             gateway = $4,
             status = $5,
             plan_id = COALESCE(plan_id, $6),
             amount_minor = COALESCE(amount_minor, $7),
             currency = COALESCE(currency, $8),
             paid_at = COALESCE(paid_at, $9),
             pending_payment_workflow_ids = CASE
               WHEN pending_payment_workflow_ids = '[]'::jsonb AND $10::jsonb <> '[]'::jsonb THEN $10::jsonb
               ELSE pending_payment_workflow_ids
             END,
             data = CASE WHEN data = '{}'::jsonb AND $11::jsonb <> '{}'::jsonb THEN $11::jsonb ELSE data END,
             created_at = COALESCE($12, created_at, NOW())
           WHERE id = $1`,
          [
            oid,
            uid,
            mode,
            gateway,
            status,
            planId,
            amountMinor,
            currency,
            paidAtVal,
            JSON.stringify(pendingWfs),
            JSON.stringify(d),
            d.createdAt ? new Date(String(d.createdAt)) : null,
          ]
        );
      }
    }

    // 6. Upgrade a2u_payment_connections in-place via ALTER TABLE
    if (colMap.has('a2u_payment_connections')) {
      const pCols = colMap.get('a2u_payment_connections')!;
      const pRows = await client.query<Record<string, unknown>>('SELECT * FROM a2u_payment_connections');
      srcCounts.paymentConnections = pRows.rows.length;

      await client.query(`
        ALTER TABLE a2u_payment_connections
          ADD COLUMN IF NOT EXISTS owner_id TEXT,
          ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT 'Payment Connection',
          ADD COLUMN IF NOT EXISTS gateway TEXT NOT NULL DEFAULT 'stripe',
          ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'test',
          ADD COLUMN IF NOT EXISTS encrypted_values TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS key_version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      `);

      for (const r of pRows.rows) {
        const pid = String(r.id);
        const d = pCols.has('data') ? parseJsonField<Record<string, unknown>>(r.data, {}) : {};
        const ownerId = String(r.owner_id || d.ownerId || '');
        const existingEnc = typeof r.encrypted_values === 'string' && r.encrypted_values.trim() ? r.encrypted_values.trim() : '';
        const dataEnc = typeof d.encryptedValues === 'string' && d.encryptedValues.trim() ? d.encryptedValues.trim() : '';
        let finalEnc = existingEnc || dataEnc;
        if (!finalEnc && d.values && typeof d.values === 'object') {
          finalEnc = encryptSecret(JSON.stringify(d.values), `a2u:payment:${ownerId}:${pid}`);
        }
        await client.query(
          `UPDATE a2u_payment_connections SET
             owner_id = COALESCE(owner_id, $2),
             name = COALESCE(NULLIF($3, ''), name),
             gateway = COALESCE(NULLIF($4, ''), gateway),
             mode = COALESCE(NULLIF($5, ''), mode),
             encrypted_values = CASE WHEN encrypted_values = '' THEN $6 ELSE encrypted_values END,
             key_version = COALESCE(key_version, $7)
           WHERE id = $1`,
          [
            pid,
            ownerId,
            String(d.name || r.name || 'Payment Connection'),
            String(d.gateway || r.gateway || 'stripe'),
            String(d.mode || r.mode || 'test'),
            finalEnc,
            keyVersion,
          ]
        );
      }
    }

    // 7. Upgrade a2u_support_tickets in-place via ALTER TABLE
    const legacyTickets: Array<{ ticket: Record<string, unknown>; ownerId: string }> = [];
    if (colMap.has('a2u_support_tickets')) {
      const tCols = colMap.get('a2u_support_tickets')!;
      const tRows = await client.query<Record<string, unknown>>('SELECT * FROM a2u_support_tickets');
      srcCounts.tickets = tRows.rows.length;

      await client.query(`
        ALTER TABLE a2u_support_tickets
          ADD COLUMN IF NOT EXISTS owner_id TEXT,
          ADD COLUMN IF NOT EXISTS owner_email TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT 'Support',
          ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open',
          ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal',
          ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'general',
          ADD COLUMN IF NOT EXISTS assigned_to TEXT,
          ADD COLUMN IF NOT EXISTS data JSONB NOT NULL DEFAULT '{}'::jsonb,
          ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
          ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      `);

      for (const r of tRows.rows) {
        const tid = String(r.id);
        const d = tCols.has('data') ? parseJsonField<Record<string, unknown>>(r.data, {}) : {};
        const ownerId = String(r.owner_id || d.ownerId || '');
        const ownerEmail = String(r.owner_email || userEmailById.get(ownerId) || d.requester || '');
        const subject = String(r.subject || d.subject || 'Support');
        const status = String(r.status || d.status || 'open');
        const priority = String(r.priority || d.priority || 'normal');
        const ticketPayload = Object.keys(d).length > 0 ? d : { id: tid, ownerId, subject, status, priority };

        await client.query(
          `UPDATE a2u_support_tickets SET
             owner_id = COALESCE(owner_id, $2),
             owner_email = CASE WHEN owner_email = '' THEN $3 ELSE owner_email END,
             subject = CASE WHEN subject = 'Support' AND $4 <> '' THEN $4 ELSE subject END,
             status = $5,
             priority = $6,
             data = CASE WHEN data = '{}'::jsonb THEN $7::jsonb ELSE data END,
             created_at = COALESCE($8, created_at, NOW()),
             updated_at = COALESCE($9, updated_at, NOW())
           WHERE id = $1`,
          [
            tid,
            ownerId,
            ownerEmail,
            subject,
            status,
            priority,
            JSON.stringify(ticketPayload),
            d.createdAt ? new Date(String(d.createdAt)) : null,
            d.updatedAt ? new Date(String(d.updatedAt)) : null,
          ]
        );
        legacyTickets.push({ ticket: ticketPayload, ownerId });
      }
    }

    // 8. Upgrade a2u_audit_logs in-place via ALTER TABLE
    if (colMap.has('a2u_audit_logs')) {
      const aCols = colMap.get('a2u_audit_logs')!;
      const aRows = await client.query<Record<string, unknown>>('SELECT * FROM a2u_audit_logs');
      srcCounts.auditLogs = aRows.rows.length;

      await client.query(`
        ALTER TABLE a2u_audit_logs
          ADD COLUMN IF NOT EXISTS "timestamp" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          ADD COLUMN IF NOT EXISTS actor_email TEXT NOT NULL DEFAULT 'system',
          ADD COLUMN IF NOT EXISTS action TEXT NOT NULL DEFAULT 'AUDIT',
          ADD COLUMN IF NOT EXISTS target TEXT,
          ADD COLUMN IF NOT EXISTS details TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      `);

      for (const r of aRows.rows) {
        const aid = String(r.id);
        const d = aCols.has('data') ? parseJsonField<Record<string, unknown>>(r.data, {}) : {};
        const tsVal = r.timestamp || d.timestamp || r.created_at;
        await client.query(
          `UPDATE a2u_audit_logs SET
             "timestamp" = COALESCE($2, "timestamp", NOW()),
             actor_email = COALESCE(NULLIF($3, ''), actor_email, 'system'),
             action = COALESCE(NULLIF($4, ''), action, 'AUDIT'),
             target = COALESCE(target, $5),
             details = COALESCE(NULLIF($6, ''), details, '')
           WHERE id = $1`,
          [
            aid,
            tsVal ? new Date(String(tsVal)) : null,
            String(r.actor_email || d.actorEmail || 'system'),
            String(r.action || d.action || 'AUDIT'),
            r.target ? String(r.target) : d.target ? String(d.target) : null,
            String(r.details || d.details || ''),
          ]
        );
      }
    }

    // 9. Create the remaining 13 relational tables and indexes cleanly
    await MIGRATIONS[0].up(client);
    await MIGRATIONS[2].up(client);
    await MIGRATIONS[3].up(client);
    await MIGRATIONS[4].up(client);
    await MIGRATIONS[5].up(client);
    await MIGRATIONS[6].up(client);
    if (colMap.has('a2u_kv_state')) {
      const kv = await client.query<{key:string;value:unknown}>('SELECT key,value FROM a2u_kv_state');
      const values = new Map(kv.rows.map(r => [r.key,r.value]));
      await client.query(`INSERT INTO a2u_platform_settings (id,data,billing_settings,translation_cache)
        VALUES ('default',$1::jsonb,$2::jsonb,$3::jsonb) ON CONFLICT (id) DO UPDATE SET
        data=EXCLUDED.data,billing_settings=EXCLUDED.billing_settings,translation_cache=EXCLUDED.translation_cache`,
        ['platform_settings','billing_settings','translation_cache'].map(k => JSON.stringify(values.get(k) ?? {})));
    }
    // Old payload columns must not block new relational inserts. Preserve their values in place and in backups.
    for (const table of ['a2u_users','a2u_audit_logs','a2u_payment_connections']) {
      if (colMap.get(table)?.has('data')) await client.query(`ALTER TABLE "${table}" ALTER COLUMN data SET DEFAULT '{}'::jsonb`);
    }
    // Preserve NOT NULL ownership. Retain legacy raw payloads for audited recovery.
    for (const [table,col] of [['a2u_workspaces','user_id'],['a2u_billing_orders','user_id'],['a2u_support_tickets','owner_id'],['a2u_payment_connections','owner_id']]) {
      if (colMap.has(table)) await client.query(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_v5_owner_fk" FOREIGN KEY ("${col}") REFERENCES a2u_users(id) ON DELETE CASCADE`);
    }

    // 10. Backfill relational tables from legacy workspaces & support tickets
    for (const { userId, data: ws } of legacyWorkspaces) {
      const usage = parseJsonField<Record<string, unknown> | null>(ws.usage, null);
      if (usage) {
        await client.query(
          `INSERT INTO a2u_usage_counters (
             user_id, daily_date_key, daily_executions, daily_ai_requests, daily_ai_tokens,
             month_key, monthly_executions, monthly_ai_tokens, version, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, NOW())
           ON CONFLICT (user_id) DO NOTHING`,
          [
            userId,
            String(usage.dailyDateKey || new Date().toISOString().slice(0, 10)),
            Number(usage.dailyExecutions || 0),
            Number(usage.dailyAiRequests || 0),
            Number(usage.dailyAiTokens || 0),
            String(usage.monthKey || new Date().toISOString().slice(0, 7)),
            Number(usage.monthlyExecutions || 0),
            Number(usage.monthlyAiTokens || 0),
          ]
        );
      }

      const creds = Array.isArray(ws.credentials) ? (ws.credentials as Array<Record<string, unknown>>) : [];
      for (const cred of creds) {
        const cid = String(cred.id || '');
        if (!cid) continue;
        srcCounts.credentials++;
        const resolved = resolveCredentialCiphertext(userId, cred, keyVersion);
        await client.query(
          `INSERT INTO a2u_credentials (
             id, workspace_user_id, name, type, encrypted_data, key_version, version, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, NOW())
           ON CONFLICT (id) DO NOTHING`,
          [
            cid,
            userId,
            String(cred.name || 'Credential'),
            String(cred.type || 'bearer_token'),
            resolved.encryptedData,
            resolved.keyVersion,
            cred.createdAt ? new Date(String(cred.createdAt)) : new Date(),
          ]
        );
      }

      const workflows = Array.isArray(ws.workflows) ? (ws.workflows as Array<Record<string, unknown>>) : [];
      for (const wf of workflows) {
        const wid = String(wf.id || '');
        if (!wid) continue;
        srcCounts.workflows++;
        await client.query(
          `INSERT INTO a2u_workflows (
             id, workspace_user_id, name, description, active, flow_type, tags, settings,
             created_by_user_id, created_by_name, created_by_email, version, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, '[]'::jsonb, $7::jsonb,
             $8, $9, $10, $11, $12, $13
           ) ON CONFLICT (id) DO NOTHING`,
          [
            wid,
            userId,
            String(wf.name || 'Workflow'),
            String(wf.description || ''),
            Boolean(wf.active),
            String(wf.flowType || 'standard'),
            JSON.stringify({
              publishedVersion: wf.publishedVersion,
              publishedAt: wf.publishedAt,
              groups: wf.groups ?? [],
            }),
            wf.createdByUserId ? String(wf.createdByUserId) : userId,
            wf.createdByName ? String(wf.createdByName) : null,
            wf.createdByEmail ? String(wf.createdByEmail) : null,
            Number(wf.version || 1),
            wf.createdAt ? new Date(String(wf.createdAt)) : new Date(),
            wf.updatedAt ? new Date(String(wf.updatedAt)) : new Date(),
          ]
        );

        const nodes = Array.isArray(wf.nodes) ? (wf.nodes as Array<Record<string, unknown>>) : [];
        for (let idx = 0; idx < nodes.length; idx++) {
          const n = nodes[idx];
          const nid = String(n.id || '');
          if (!nid) continue;
          srcCounts.nodes++;
          const pos = (n.position || {}) as { x?: number; y?: number };
          const params = (n.parameters || {}) as Record<string, unknown>;
          await client.query(
            `INSERT INTO a2u_workflow_nodes (
               id, workflow_id, workspace_user_id, type, name, position_x, position_y,
               disabled, credential_id, parameters, sort_order
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
             ON CONFLICT (workflow_id, id) DO NOTHING`,
            [
              nid,
              wid,
              userId,
              String(n.type || 'manual_trigger'),
              String(n.name || 'Node'),
              Number(pos.x || 0),
              Number(pos.y || 0),
              Boolean(n.disabled),
              params.credentialId ? String(params.credentialId) : null,
              JSON.stringify(params),
              idx,
            ]
          );

          if (wf.active && String(n.type) === 'schedule' && !n.disabled) {
            const intervalMs = computeScheduleIntervalMs(params);
            await client.query(
              `INSERT INTO a2u_schedules (
                 id, workflow_id, workspace_user_id, trigger_node_id, interval_ms, active, next_run_at, version
               ) VALUES ($1, $2, $3, $4, $5, TRUE, NOW(), 1)
               ON CONFLICT (id) DO NOTHING`,
              [`${wid}:${nid}`, wid, userId, nid, intervalMs]
            );
          }
        }

        const edges = Array.isArray(wf.edges) ? (wf.edges as Array<Record<string, unknown>>) : [];
        for (const e of edges) {
          const eid = String(e.id || '');
          if (!eid) continue;
          srcCounts.edges++;
          await client.query(
            `INSERT INTO a2u_workflow_edges (
               id, workflow_id, workspace_user_id, source_node_id, source_handle, target_node_id, target_handle
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (workflow_id, id) DO NOTHING`,
            [
              eid,
              wid,
              userId,
              String(e.source || ''),
              e.sourceHandle ? String(e.sourceHandle) : 'main',
              String(e.target || ''),
              e.targetHandle ? String(e.targetHandle) : 'main',
            ]
          );
        }
      }

      const wsLogs = Array.isArray(ws.logs) ? (ws.logs as Array<Record<string, unknown>>) : [];
      const executions = Array.isArray(ws.executions) ? (ws.executions as Array<Record<string, unknown>>) : [];
      for (const ex of executions) {
        const exId = String(ex.id || '');
        if (!exId) continue;
        srcCounts.executions++;
        const matchingLogs = wsLogs.filter((l) => String(l?.executionId || '') === exId);
        await client.query(
          `INSERT INTO a2u_executions (
             id, workspace_user_id, workflow_id, workflow_name, mode, status, started_at,
             duration_ms, triggered_by_name, error_message, execution_order, logs, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, NOW())
           ON CONFLICT (id) DO NOTHING`,
          [
            exId,
            userId,
            String(ex.workflowId || ''),
            String(ex.workflowName || 'Workflow'),
            String(ex.mode || 'manual'),
            String(ex.status || 'success'),
            ex.startedAt ? new Date(String(ex.startedAt)) : new Date(),
            Math.round(Number(ex.durationMs || 0)),
            ex.triggeredByName ? String(ex.triggeredByName) : null,
            ex.errorMessage ? String(ex.errorMessage) : null,
            JSON.stringify(Array.isArray(ex.executionOrder) ? ex.executionOrder : []),
            JSON.stringify(matchingLogs.slice(0, 100)),
          ]
        );

        const nodeResults =
          ex.nodeResults && typeof ex.nodeResults === 'object'
            ? Object.values(ex.nodeResults as Record<string, Record<string, unknown>>)
            : [];
        for (let stepIdx = 0; stepIdx < nodeResults.length; stepIdx++) {
          const st = nodeResults[stepIdx];
          if (!st || typeof st !== 'object') continue;
          await client.query(
            `INSERT INTO a2u_execution_steps (
               execution_id, workspace_user_id, node_id, node_name, node_type, status,
               duration_ms, input_payload, output_payload, error_message, started_at, step_order
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12)`,
            [
              exId,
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
              stepIdx,
            ]
          );
        }
      }
    }

    for (const { ticket, ownerId } of legacyTickets) {
      const tid = String(ticket.id || '');
      const messages = Array.isArray(ticket.messages) ? (ticket.messages as Array<Record<string, unknown>>) : [];
      for (const m of messages) {
        const mid = String(m.id || '');
        if (!mid) continue;
        srcCounts.messages++;
        await client.query(
          `INSERT INTO a2u_support_messages (
             id, ticket_id, sender_id, sender_role, sender_name, body, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO NOTHING`,
          [
            mid,
            tid,
            Boolean(m.fromSupport) ? 'support' : ownerId,
            Boolean(m.fromSupport) ? 'super_admin' : 'member',
            String(m.author || 'User'),
            String(m.text || ''),
            m.createdAt ? new Date(String(m.createdAt)) : new Date(),
          ]
        );
      }
    }

    // 11. Validate completeness via source vs destination record counts
    const validationPairs: Array<[string, number]> = [
      ['a2u_users', srcCounts.users],
      ['a2u_workspaces', srcCounts.workspaces],
      ['a2u_workflows', srcCounts.workflows],
      ['a2u_workflow_nodes', srcCounts.nodes],
      ['a2u_workflow_edges', srcCounts.edges],
      ['a2u_credentials', srcCounts.credentials],
      ['a2u_executions', srcCounts.executions],
      ['a2u_billing_orders', srcCounts.orders],
      ['a2u_payment_connections', srcCounts.paymentConnections],
      ['a2u_support_tickets', srcCounts.tickets],
      ['a2u_support_messages', srcCounts.messages],
      ['a2u_audit_logs', srcCounts.auditLogs],
    ];

    for (const [tbl, expectedCount] of validationPairs) {
      const countRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM "${tbl}"`);
      const actualCount = Number(countRes.rows[0]?.cnt ?? 0);
      if (actualCount < expectedCount) {
        throw new Error(
          `Legacy 7-table upgrade count validation failed for "${tbl}": expected >= ${expectedCount}, found ${actualCount}.`
        );
      }
    }

    // Ensure platform settings default row exists
    await client.query(
      `INSERT INTO a2u_platform_settings (id, data, billing_settings, translation_cache, version, updated_at)
       VALUES ('default', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 1, NOW())
       ON CONFLICT (id) DO NOTHING`
    );

    // Record migration audit & mark all versions applied
    await client.query(
      `INSERT INTO a2u_audit_logs (id, timestamp, actor_email, action, target, details, metadata)
       VALUES ($1, NOW(), 'system:migrator', 'LEGACY_7_TO_20_UPGRADE', 'schema_v4', $2, $3::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        `aud_mig_${stamp}`,
        `Upgraded 7-table JSONB schema to 20-table relational v4 (backup suffix ${stamp})`,
        JSON.stringify({ backupStamp: stamp, counts: srcCounts }),
      ]
    );

    for (const mig of MIGRATIONS) {
      await client.query(
        `INSERT INTO a2u_schema_migrations (version, name, checksum, applied_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (version) DO NOTHING`,
        [mig.version, mig.name, sha256Hex(`${mig.version}:${mig.name}`)]
      );
    }

    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
}

async function verifyRequiredTables(client: PoolClient): Promise<void> {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`
  );
  const existing = new Set(res.rows.map((r) => r.table_name));
  const missing = REQUIRED_TABLES.filter((t) => !existing.has(t));
  if (missing.length > 0) {
    throw new Error(`Missing required relational tables after migration: ${missing.join(', ')}`);
  }

  const colMap = await getSchemaColumnMap(client);
  const jobCols = colMap.get('a2u_execution_jobs');
  const userCols = colMap.get('a2u_users');
  if (!jobCols?.has('fencing_token') || !jobCols?.has('side_effect_dispatched')) {
    throw new Error('a2u_execution_jobs is missing required fencing_token or side_effect_dispatched columns.');
  }
  if (!userCols?.has('password_hash') || !userCols?.has('firebase_uid')) {
    throw new Error('a2u_users is missing required relational columns.');
  }
}

async function isRuntimeSchemaReady(): Promise<boolean> {
  if (process.env.A2U_MIGRATE_LEGACY_PG === 'true' || process.env.A2U_MIGRATE_LEGACY_JSON === 'true') {
    return false;
  }
  const runtimePool = getPool();
  const client = await runtimePool.connect();
  try {
    await verifyRequiredTables(client);
    const migRes = await client.query<{ version: number }>(
      'SELECT version FROM a2u_schema_migrations ORDER BY version ASC'
    );
    const latest = migRes.rows.reduce((max, r) => Math.max(max, Number(r.version) || 0), 0);
    if (latest < EXPECTED_SCHEMA_VERSION) return false;
    await client.query(`SELECT id FROM a2u_platform_settings WHERE id = 'default' LIMIT 1`);
    return true;
  } catch {
    return false;
  } finally {
    client.release();
  }
}

async function grantAppUserPrivileges(client: PoolClient): Promise<void> {
  const appUser = process.env.SQL_USER?.trim();
  const adminUser = process.env.SQL_ADMIN_USER?.trim();
  if (!appUser || appUser === adminUser || !/^[a-zA-Z0-9_-]{1,63}$/.test(appUser)) {
    return;
  }
  const roleRes = await client.query<{ rolname: string }>(
    'SELECT rolname FROM pg_roles WHERE rolname = $1 LIMIT 1',
    [appUser]
  );
  if (!roleRes.rows[0]) return;
  const schemaRes = await client.query<{ schema_name: string }>('SELECT current_schema() AS schema_name');
  const schemaName = String(schemaRes.rows[0]?.schema_name || 'public');
  const quotedUser = `"${appUser.replace(/"/g, '""')}"`;
  const quotedSchema = `"${schemaName.replace(/"/g, '""')}"`;
  await client.query(`GRANT USAGE ON SCHEMA ${quotedSchema} TO ${quotedUser}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${quotedSchema} TO ${quotedUser}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${quotedSchema} TO ${quotedUser}`);
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA ${quotedSchema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quotedUser}`
  );
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA ${quotedSchema} GRANT USAGE, SELECT ON SEQUENCES TO ${quotedUser}`
  );
}

export async function runMigrations(): Promise<void> {
  if (await isRuntimeSchemaReady()) {
    lastMigrationError = null;
    return;
  }

  const adminPool = createAdminPool();
  const migrationPool = adminPool ?? getPool();
  const client = await migrationPool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(842910421)');
    try {
      const upgradedLegacyPg = await detectAndUpgradeLegacySevenTableSchema(client);

      if (!upgradedLegacyPg) {
        await client.query(`
          CREATE TABLE IF NOT EXISTS a2u_schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            checksum TEXT NOT NULL,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `);

        const appliedRes = await client.query<{ version: number; checksum: string }>(
          'SELECT version, checksum FROM a2u_schema_migrations ORDER BY version ASC'
        );
        const applied = new Map(appliedRes.rows.map((r) => [Number(r.version), r.checksum]));

        for (const mig of MIGRATIONS) {
          const checksum = sha256Hex(`${mig.version}:${mig.name}`);
          if (applied.has(mig.version)) {
            continue;
          }
          await client.query('BEGIN');
          try {
            await mig.up(client);
            await client.query(
              `INSERT INTO a2u_schema_migrations (version, name, checksum, applied_at)
               VALUES ($1, $2, $3, NOW())`,
              [mig.version, mig.name, checksum]
            );
            await client.query('COMMIT');
          } catch (err) {
            await client.query('ROLLBACK').catch(() => undefined);
            throw err;
          }
        }
      }

      if (adminPool) {
        await grantAppUserPrivileges(client);
      }
      await verifyRequiredTables(client);
      lastMigrationError = null;
    } finally {
      await client.query('SELECT pg_advisory_unlock(842910421)').catch(() => undefined);
    }
  } catch (err) {
    lastMigrationError = err instanceof Error ? err.message : 'Migration execution failed';
    throw err;
  } finally {
    client.release();
    if (adminPool) {
      await adminPool.end().catch(() => undefined);
    }
  }
}

export function ensureMigrationsApplied(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = runMigrations().catch((err) => {
      migrationPromise = null;
      throw err;
    });
  }
  return migrationPromise;
}

export async function getMigrationStatus(): Promise<{
  appliedVersions: number[];
  latestVersion: number;
  expectedVersion: number;
  ready: boolean;
  error?: string;
}> {
  try {
    await ensureMigrationsApplied();
    const pool = getPool();
    const res = await pool.query<{ version: number }>(
      'SELECT version FROM a2u_schema_migrations ORDER BY version ASC'
    );
    const appliedVersions = res.rows.map((r) => Number(r.version));
    const latestVersion = appliedVersions.length ? Math.max(...appliedVersions) : 0;
    return {
      appliedVersions,
      latestVersion,
      expectedVersion: EXPECTED_SCHEMA_VERSION,
      ready: latestVersion >= EXPECTED_SCHEMA_VERSION && !lastMigrationError,
      ...(lastMigrationError ? { error: 'Schema migration check failed' } : {}),
    };
  } catch (err) {
    return {
      appliedVersions: [],
      latestVersion: 0,
      expectedVersion: EXPECTED_SCHEMA_VERSION,
      ready: false,
      error: err instanceof Error ? err.message : 'Database schema migration unavailable',
    };
  }
}
