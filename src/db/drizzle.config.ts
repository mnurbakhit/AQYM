import { defineConfig } from 'drizzle-kit';
import dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env.SQL_HOST?.trim();
const sqlDbName = process.env.SQL_DB_NAME?.trim();
const adminUser = process.env.SQL_ADMIN_USER?.trim();
const adminPassword = process.env.SQL_ADMIN_PASSWORD?.trim();

function buildDbCredentials() {
  if (sqlHost && sqlDbName && adminUser && adminPassword) {
    return {
      host: sqlHost,
      user: adminUser,
      password: adminPassword,
      database: sqlDbName,
      ssl: false as const,
    };
  }
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const parsed = new URL(databaseUrl);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port || 5432),
      user: decodeURIComponent(parsed.username || 'a2u_app'),
      password: decodeURIComponent(parsed.password || ''),
      database: parsed.pathname.replace(/^\//, '') || 'a2u',
      ssl: false as const,
    };
  }
  throw new Error('SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, and SQL_ADMIN_PASSWORD (or DATABASE_URL) must be set.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: buildDbCredentials(),
  verbose: true,
});
