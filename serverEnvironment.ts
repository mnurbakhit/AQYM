import { getPool, hasSqlConfig } from './src/db/index.ts';
import { ensureMigrationsApplied } from './src/db/migrations.ts';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './serverCrypto.ts';
import { GATEWAYS, paymentCredentialFields } from './src/data/billing.ts';
import { BillingError } from './serverPaymentHttp.ts';

// Administrator-managed integrations only. Infrastructure secrets stay in deployment configuration.
const retiredAiKeys=new Set(['GEMINI_API_KEY','GOOGLE_API_KEY','OPENROUTER_API_KEY','OPENAI_API_KEY','ANTHROPIC_API_KEY','GROQ_API_KEY','MISTRAL_API_KEY','CEREBRAS_API_KEY','COHERE_API_KEY','DEEPSEEK_API_KEY','XAI_API_KEY','PERPLEXITY_API_KEY']);
const allowed = new Set(['VERIFY_MN_API_KEY','TWILIO_ACCOUNT_SID','TWILIO_AUTH_TOKEN',
  'TWILIO_FROM_PHONE','TWILIO_VERIFY_SERVICE_SID','SUPPORT_SMTP_PASS',
  ...GATEWAYS.flatMap(g => (['test','live'] as const).flatMap(m => paymentCredentialFields(g,m).map(f=>f.key)))]);
let refreshedAt = 0;
let loading: Promise<void> | undefined;
export async function loadServerEnvironment(force = false): Promise<void> {
  for(const key of retiredAiKeys)delete process.env[key];
  if (!hasSqlConfig()) return;
  if (!force && Date.now()-refreshedAt < 15000) return;
  if (loading) { await loading; if (!force) return; }
  const work = (async () => {
    await ensureMigrationsApplied();
    const rows = await getPool().query<{name:string;encrypted_value:string}>('SELECT name,encrypted_value FROM a2u_server_secrets');
    const values = new Map<string,string>();
    for (const row of rows.rows) {
      // Retain encrypted legacy rows for recovery; never load them into the AI runtime.
      if(retiredAiKeys.has(row.name))continue;
      if (!allowed.has(row.name) || !isEncryptedSecret(row.encrypted_value)) throw new Error('Invalid encrypted server setting.');
      const value = decryptSecret(row.encrypted_value,'a2u:server-setting:'+row.name);
      if (!value) throw new Error('Server setting decryption failed; verify encryption keys.');
      values.set(row.name,value);
    }
    for (const [key,value] of values) process.env[key]=value;
    refreshedAt=Date.now();
  })();
  loading=work;
  try { await work; } finally { if (loading===work) loading=undefined; }
}
export async function saveServerEnvironment(updates: ReadonlyMap<string,string>): Promise<void> {
  for (const [key,value] of updates) {
    if (!allowed.has(key) || !value || value.length>4096 || /[\r\n]/.test(value)) throw new BillingError(400,'Invalid integration setting.');
  }
  if (!hasSqlConfig()) {
    throw new BillingError(503,'Persistent PostgreSQL storage is required to update integration settings.');
  }
  await ensureMigrationsApplied();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    for (const [key,value] of updates) {
      await client.query(`INSERT INTO a2u_server_secrets(name,encrypted_value) VALUES($1,$2)
        ON CONFLICT(name) DO UPDATE SET encrypted_value=EXCLUDED.encrypted_value,updated_at=NOW()`,
        [key,encryptSecret(value,'a2u:server-setting:'+key)]);
    }
    await client.query('COMMIT');
  } catch(err) { await client.query('ROLLBACK').catch(()=>undefined); throw err; }
  finally { client.release(); }
  await loadServerEnvironment(true);
}
