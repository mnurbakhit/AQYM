import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { Pool as PgPool, PoolConfig } from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

declare global {
  var _a2uPostgresPool: PgPool | undefined;
}

export function hasSqlConfig(): boolean {
  const hasCloudSql = Boolean(
    process.env.SQL_HOST?.trim() &&
      process.env.SQL_USER?.trim() &&
      process.env.SQL_PASSWORD !== undefined &&
      process.env.SQL_DB_NAME?.trim()
  );
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());
  return hasCloudSql || hasDatabaseUrl;
}

function getSafeSchemaSearchPathOption(): string | undefined {
  const raw = process.env.A2U_DB_SCHEMA?.trim();
  if (!raw || raw === 'public') return undefined;
  if (!/^[a-zA-Z0-9_]{1,63}$/.test(raw)) {
    throw new Error(`Invalid A2U_DB_SCHEMA identifier: ${raw}`);
  }
  return `-c search_path=${raw}`;
}

function isTransientPgDisconnect(err: unknown): boolean {
  const obj = err as { message?: string; code?: string } | null;
  const msg = String(obj?.message || '');
  const code = String(obj?.code || '');
  return (
    /Connection terminated unexpectedly|ECONNRESET|EPIPE|ETIMEDOUT|socket hang up/i.test(msg) ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT'
  );
}

function buildPoolConfig(): PoolConfig {
  const sqlHost = process.env.SQL_HOST?.trim();
  const sqlUser = process.env.SQL_USER?.trim();
  const sqlPassword = process.env.SQL_PASSWORD;
  const sqlDbName = process.env.SQL_DB_NAME?.trim();
  const options = getSafeSchemaSearchPathOption();

  if (sqlHost && sqlUser && sqlPassword !== undefined && sqlDbName) {
    return {
      host: sqlHost,
      user: sqlUser,
      password: sqlPassword,
      database: sqlDbName,
      max: Math.max(4, Number(process.env.DATABASE_POOL_MAX) || 10),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      ssl: false,
      ...(options ? { options } : {}),
    };
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('PostgreSQL database environment variables are not configured.');
  }

  const parsed = new URL(databaseUrl);
  const forceSsl = process.env.DATABASE_SSL?.trim().toLowerCase();
  const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
  const useSsl =
    forceSsl === 'true' ||
    (forceSsl !== 'false' && (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full'));

  return {
    host: parsed.hostname || '127.0.0.1',
    port: Number(parsed.port || 5432),
    user: decodeURIComponent(parsed.username || 'a2u_app'),
    password: decodeURIComponent(parsed.password || ''),
    database: parsed.pathname.replace(/^\//, '') || 'a2u',
    max: Math.max(4, Number(process.env.DATABASE_POOL_MAX) || 12),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ...(options ? { options } : {}),
    ...(useSsl
      ? {
          ssl: {
            rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
          },
        }
      : { ssl: false }),
  };
}

export function getPool(): PgPool {
  if (!globalThis._a2uPostgresPool) {
    globalThis._a2uPostgresPool = new Pool(buildPoolConfig());
    globalThis._a2uPostgresPool.on('error', (err) => {
      if (isTransientPgDisconnect(err)) {
        // pg.Pool automatically removes disconnected idle clients and opens a fresh one on next use.
        console.warn('[A2U Postgres] Idle SQL pool client disconnected:', err.message);
        return;
      }
      console.error('[A2U Postgres] Unexpected error on idle SQL pool client:', err.message);
    });
  }
  return globalThis._a2uPostgresPool;
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

export function createAdminPool(): PgPool | null {
  const sqlHost = process.env.SQL_HOST?.trim();
  const sqlDbName = process.env.SQL_DB_NAME?.trim();
  const adminUser = process.env.SQL_ADMIN_USER?.trim();
  const adminPassword = process.env.SQL_ADMIN_PASSWORD;
  if (!sqlHost || !sqlDbName || !adminUser || adminPassword === undefined) {
    return null;
  }
  const options = getSafeSchemaSearchPathOption();
  return new Pool({
    host: sqlHost,
    user: adminUser,
    password: adminPassword,
    database: sqlDbName,
    max: 2,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    ssl: false,
    ...(options ? { options } : {}),
  });
}

export async function closePool(): Promise<void> {
  if (globalThis._a2uPostgresPool) {
    const p = globalThis._a2uPostgresPool;
    globalThis._a2uPostgresPool = undefined;
    await p.end();
  }
}
