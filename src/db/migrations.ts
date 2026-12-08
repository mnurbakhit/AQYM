import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { createAdminPool, getPool } from './index.ts';
import { encryptSecret, getActiveKeyVersion, isEncryptedSecret } from '../../serverCrypto.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LEGACY_STORE_FILE = path.resolve(__dirname, '../../.flowcraft-data/store.json');

export const EXPECTED_SCHEMA_VERSION = 3;

const REQUIRED_TABLES = [
  'a2u_schema_migrations',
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
      // Seed default platform settings row if absent (non-destructive)
      await client.query(
        `INSERT INTO a2u_platform_settings (id, data, billing_settings, translation_cache, version, updated_at)
         VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, 1, NOW())
         ON CONFLICT (id) DO NOTHING`,
        ['default', '{}', '{}', '{}']
      );

      // Only attempt one-time legacy store.json import if relational users table is empty
      // AND (non-production OR explicit A2U_MIGRATE_LEGACY_JSON=true).
      const userCountRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM a2u_users');
      const existingUsers = Number(userCountRes.rows[0]?.cnt ?? 0);
      const allowLegacyJsonImport =
        process.env.NODE_ENV !== 'production' || process.env.A2U_MIGRATE_LEGACY_JSON === 'true';

      if (existingUsers === 0 && allowLegacyJsonImport && fs.existsSync(LEGACY_STORE_FILE)) {
        const raw = fs.readFileSync(LEGACY_STORE_FILE, 'utf8');
        const legacy = JSON.parse(raw) as {
          users?: Array<Record<string, unknown>>;
          workspaces?: Record<string, {
            workflows?: Array<Record<string, unknown>>;
            credentials?: Array<Record<string, unknown>>;
            executions?: Array<Record<string, unknown>>;
            usage?: Record<string, unknown>;
          }>;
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
        for (const u of legacy.users ?? []) {
          const id = String(u.id || '');
          const email = String(u.email || '').trim().toLowerCase();
          if (!id || !email) continue;
          await client.query(
            `INSERT INTO a2u_users (
               id, email, name, role, status, suspended_until, plan, custom_limits,
               preferred_locale, avatar_url, phone, phone_verified, job_title, bio,
               two_factor_enabled, totp_secret_encrypted, pending_totp_secret_encrypted,
               recovery_code_hashes, password_hash, salt, version, created_at, updated_at
             ) VALUES (
               $1, $2, $3, $4, $5, $6, $7, $8::jsonb,
               $9, $10, $11, $12, $13, $14,
               $15, $16, $17, $18::jsonb, $19, $20, 1, $21, NOW()
             ) ON CONFLICT (id) DO NOTHING`,
            [
              id,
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
            const rawVal = String(cred.value || '');
            const secretJson = JSON.stringify({
              provider: cred.provider || '',
              headerName: cred.headerName || '',
              username: cred.username || '',
              value: rawVal,
              last4: rawVal.length >= 4 ? rawVal.slice(-4) : '',
            });
            const encryptedData = isEncryptedSecret(rawVal)
              ? secretJson
              : encryptSecret(secretJson, `a2u:cred:${id}:${cid}`);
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
                encryptedData,
                keyVersion,
                cred.createdAt ? new Date(String(cred.createdAt)) : new Date(),
              ]
            );
          }

          for (const wf of ws?.workflows ?? []) {
            const wid = String(wf.id || '');
            if (!wid) continue;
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
        }

        for (const ticket of legacy.supportTickets ?? []) {
          const tid = String(ticket.id || '');
          const ownerId = String(ticket.ownerId || '');
          if (!tid || !ownerId) continue;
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
];

let migrationPromise: Promise<void> | null = null;
let lastMigrationError: string | null = null;

async function verifyRequiredTables(client: PoolClient): Promise<void> {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
  );
  const existing = new Set(res.rows.map((r) => r.table_name));
  const missing = REQUIRED_TABLES.filter((t) => !existing.has(t));
  if (missing.length > 0) {
    throw new Error(`Missing required relational tables after migration: ${missing.join(', ')}`);
  }
}

async function isRuntimeSchemaReady(): Promise<boolean> {
  const runtimePool = getPool();
  const client = await runtimePool.connect();
  try {
    await verifyRequiredTables(client);
    const migRes = await client.query<{ version: number }>(
      'SELECT version FROM a2u_schema_migrations ORDER BY version ASC'
    );
    const latest = migRes.rows.reduce((max, r) => Math.max(max, Number(r.version) || 0), 0);
    if (latest < EXPECTED_SCHEMA_VERSION) return false;
    // Verify runtime SQL_USER can actually query and write core tables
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
  const quoted = `"${appUser.replace(/"/g, '""')}"`;
  await client.query(`GRANT USAGE ON SCHEMA public TO ${quoted}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoted}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quoted}`);
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoted}`
  );
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${quoted}`
  );
}

export async function runMigrations(): Promise<void> {
  // Fast read-only preflight via runtime pool: avoids requiring DDL privileges on schema public at runtime
  if (await isRuntimeSchemaReady()) {
    lastMigrationError = null;
    return;
  }

  const adminPool = createAdminPool();
  const migrationPool = adminPool ?? getPool();
  const client = await migrationPool.connect();
  try {
    // Advisory lock prevents concurrent Cloud Run revisions from racing migrations
    await client.query('SELECT pg_advisory_lock(842910421)');
    try {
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
      const applied = new Map(appliedRes.rows.map((r) => [r.version, r.checksum]));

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
  } catch {
    return {
      appliedVersions: [],
      latestVersion: 0,
      expectedVersion: EXPECTED_SCHEMA_VERSION,
      ready: false,
      error: 'Database schema migration unavailable',
    };
  }
}
