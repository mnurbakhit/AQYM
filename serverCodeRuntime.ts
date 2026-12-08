import crypto from 'node:crypto';
import { getPool } from './src/db/index.ts';

export function memberExecutionConfigured(): boolean {
  // Operator attestation, not an automatic sandbox or host security test.
  return process.env.A2U_ALLOW_TRUSTED_MEMBER_JS === 'true' &&
    process.env.A2U_TRUSTED_JS_ISOLATION_ATTESTED === 'true';
}

export async function hasCodeGrant(userId: string): Promise<boolean> {
  const r = await getPool().query('SELECT 1 FROM a2u_code_runtime WHERE user_id=$1 AND grant_until > NOW()', [userId]);
  return r.rowCount === 1;
}

export async function listCodeGrants(): Promise<{ userId: string; expiresAt: string }[]> {
  const r = await getPool().query('SELECT user_id, grant_until FROM a2u_code_runtime WHERE grant_until > NOW() ORDER BY user_id');
  return r.rows.map(row => ({userId: row.user_id, expiresAt: new Date(row.grant_until).toISOString()}));
}

/** Only called by the authenticated super-admin route. Grant/revoke and audit are atomic. */
export async function changeCodeGrant(actorEmail: string, userId: string, hours: number | null): Promise<boolean> {
  if (hours !== null && (!Number.isInteger(hours) || hours < 1 || hours > 168 || !memberExecutionConfigured())) throw new Error('Grant requires isolated trusted staging and a duration of 1–168 hours.');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const user = await client.query('SELECT role,status FROM a2u_users WHERE id=$1 FOR UPDATE',[userId]);
    if (!user.rowCount || (hours !== null && (!['member','admin'].includes(user.rows[0].role) || user.rows[0].status !== 'active'))) {
      await client.query('ROLLBACK'); return false;
    }
    await client.query(`INSERT INTO a2u_code_runtime(user_id,grant_until) VALUES($1,NOW()+$2::int*INTERVAL '1 hour')
      ON CONFLICT(user_id) DO UPDATE SET grant_until=EXCLUDED.grant_until`,[userId,hours]);
    await client.query(`INSERT INTO a2u_audit_logs(id,timestamp,actor_email,action,target,details,metadata)
      VALUES($1,NOW(),$2,$3,$4,$5,'{}'::jsonb)`,['aud_'+crypto.randomUUID(),actorEmail,hours===null?'CODE_GRANT_REVOKED':'CODE_GRANT_ISSUED',userId,hours===null?'Trusted JavaScript revoked':'Trusted JavaScript granted for '+hours+' hours']);
    await client.query('COMMIT');return true;
  } catch(e) { await client.query('ROLLBACK').catch(()=>{}); throw e; } finally {client.release();}
}

/** One atomic row per account; shared across app and workers, survives process restarts.
 * A 30-second fencing lease exceeds the bridge's 3.5-second deadline. Failed calls count.
 * Grant and active status are rechecked in SQL at acquisition (not just in the UI).
 */
export async function acquireCodeLease(userId: string, allowMember: boolean): Promise<string | null> {
  const token = crypto.randomUUID();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const u = await client.query('SELECT role,status FROM a2u_users WHERE id=$1 FOR UPDATE',[userId]);
    if (!u.rowCount || u.rows[0].status !== 'active' || (u.rows[0].role !== 'super_admin' && (!allowMember || !['member','admin'].includes(u.rows[0].role)))) {await client.query('ROLLBACK');return null;}
    await client.query('INSERT INTO a2u_code_runtime(user_id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
    const r=await client.query(`UPDATE a2u_code_runtime SET
      attempts=CASE WHEN window_started_at <= statement_timestamp()-INTERVAL '60 seconds' THEN 1 ELSE attempts+1 END,
      window_started_at=CASE WHEN window_started_at <= statement_timestamp()-INTERVAL '60 seconds' THEN statement_timestamp() ELSE window_started_at END,
      lease_token=$2,lease_until=statement_timestamp()+INTERVAL '30 seconds'
      WHERE user_id=$1 AND ($3::boolean OR grant_until > statement_timestamp())
      AND (lease_until IS NULL OR lease_until <= statement_timestamp())
      AND (attempts < 30 OR window_started_at <= statement_timestamp()-INTERVAL '60 seconds') RETURNING user_id`,
      [userId,token,u.rows[0].role==='super_admin']);
    await client.query('COMMIT');return r.rowCount===1?token:null;
  } catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}

export async function releaseCodeLease(userId: string, token: string): Promise<void> {
  await getPool().query('UPDATE a2u_code_runtime SET lease_token=NULL,lease_until=NULL WHERE user_id=$1 AND lease_token=$2',[userId,token]);
}
