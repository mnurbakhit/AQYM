import crypto from 'node:crypto';
import { getPool } from './src/db/index.ts';
import { paidCodeEntitlement, type PaidOrderRow } from './serverPaidCodeEntitlement.ts';
import { paidRunnerConfigured } from './serverPaidRunner.ts';
import { planCodeAccess } from './serverPlanCodeQuota.ts';

import {localSandboxConfigured} from './serverLocalSandbox.ts';
export function memberExecutionConfigured(){return localSandboxConfigured()||paidRunnerConfigured();}
const orderQuery = "SELECT id,user_id,mode,status,plan_id,amount_minor,paid_at,code_revoked_at,data FROM a2u_billing_orders WHERE user_id=$1 AND mode='live' AND status='paid' AND plan_id IS NOT NULL ORDER BY created_at,id";
export async function getCodeEntitlement(userId:string) {
  const r=await getPool().query<PaidOrderRow>(orderQuery,[userId]);
  return paidCodeEntitlement(r.rows,userId);
}
export async function getPlanCodeAccess(userId:string) {
  const u=await getPool().query('SELECT plan,custom_limits,role,status FROM a2u_users WHERE id=$1',[userId]);
  if(!u.rowCount||u.rows[0].status!=='active'||!['member','admin'].includes(u.rows[0].role))return null;
  const [settings,orders]=await Promise.all([getPool().query("SELECT data FROM a2u_platform_settings WHERE id='default'"),getPool().query<PaidOrderRow>(orderQuery,[userId])]);
  return planCodeAccess(u.rows[0],settings.rows[0]?.data??{},orders.rows,userId);
}
// Compatibility for existing callers; both fixed and custom Code use the same plan budget.
export const getManualRecipeAccess=getPlanCodeAccess;
export async function listPaidCodeOrders():Promise<{id:string;userId:string;planId:string;gateway:string;revokedAt:string|null}[]>{
 const r=await getPool().query("SELECT id,user_id,plan_id,gateway,code_revoked_at FROM a2u_billing_orders WHERE mode='live' AND status='paid' AND plan_id IS NOT NULL AND paid_at IS NOT NULL ORDER BY created_at DESC LIMIT 250");
 return r.rows.map(x=>({id:x.id,userId:x.user_id,planId:x.plan_id,gateway:x.gateway,revokedAt:x.code_revoked_at?new Date(x.code_revoked_at).toISOString():null}));
}
export async function getCodeUsage(userId:string):Promise<number> {
  const r=await getPool().query("SELECT daily_attempts FROM a2u_code_runtime WHERE user_id=$1 AND daily_key=(statement_timestamp() AT TIME ZONE 'UTC')::date",[userId]);
  return Number(r.rows[0]?.daily_attempts||0);
}

/** Caller must verify the provider signature and live platform scope first.
 * Shares the settlement payment lock; durable even if a reversal arrives first.
 */
export async function blockVerifiedPayment(gateway:'stripe'|'paypal',paymentId:string,eventKind:string):Promise<void>{
 if(!paymentId||paymentId.length>512||!eventKind||eventKind.length>120)throw Error('Invalid payment reversal');
 const client=await getPool().connect();
 try{
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(240022,hashtext($1))",[gateway+':live:'+paymentId]);
  const inserted=await client.query("INSERT INTO a2u_code_payment_blocks(gateway,payment_id,event_kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING payment_id",[gateway,paymentId,eventKind]);
  await client.query("UPDATE a2u_billing_orders SET code_revoked_at=statement_timestamp() WHERE gateway=$1 AND mode='live' AND plan_id IS NOT NULL AND COALESCE(data->>'connectionId','')='' AND data->>'paymentId'=$2 AND code_revoked_at IS NULL",[gateway,paymentId]);
  if(inserted.rowCount)await client.query("INSERT INTO a2u_audit_logs(id,timestamp,actor_email,action,target,details,metadata) VALUES($1,NOW(),$2,'PAID_CODE_PAYMENT_BLOCKED',$3,$4,'{}'::jsonb)",['aud_'+crypto.randomUUID(),gateway+'-webhook',paymentId,eventKind]);
  await client.query('COMMIT');
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}

/** Audited operator response to refunds, chargebacks or billing disputes.
 * Does not issue a refund or change the receipt/payment history.
 */
export async function revokePaidCodeOrder(actorEmail:string,orderId:string):Promise<boolean> {
 const client=await getPool().connect();
 try {
  await client.query('BEGIN');
  const found=await client.query("SELECT user_id FROM a2u_billing_orders WHERE id=$1 AND mode='live' AND status='paid' AND plan_id IS NOT NULL",[orderId]);
  if(!found.rowCount){await client.query('ROLLBACK');return false;}
  await client.query('SELECT id FROM a2u_users WHERE id=$1 FOR UPDATE',[found.rows[0].user_id]);
  const changed=await client.query("UPDATE a2u_billing_orders SET code_revoked_at=statement_timestamp() WHERE id=$1 AND code_revoked_at IS NULL RETURNING id",[orderId]);
  if(changed.rowCount)await client.query("INSERT INTO a2u_audit_logs(id,timestamp,actor_email,action,target,details,metadata) VALUES($1,NOW(),$2,'PAID_CODE_REVOKED',$3,'Paid Code entitlement revoked','{}'::jsonb)",['aud_'+crypto.randomUUID(),actorEmail,orderId]);
  await client.query('COMMIT');return true;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}

/** Shared across app/worker processes; one account lease, two global leases,
 * 30 attempts/minute and a separate Usage Plan UTC daily attempt budget.
 * Lock order: global admission -> account -> receipt rows -> runtime row.
 * No lease is acquired from a client-supplied role or plan.
 */
export async function acquireCodeLease(userId: string, allowMember: boolean, expectedAdmin?:boolean, fixedManualRecipe = false): Promise<string | null> {
  const token=crypto.randomUUID(), client=await getPool().connect();
  try{
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='2s'");
    await client.query("SELECT pg_advisory_xact_lock(240021,7)");
    const u=await client.query('SELECT role,status,plan,custom_limits FROM a2u_users WHERE id=$1 FOR UPDATE',[userId]);
    if(!u.rowCount||u.rows[0].status!=='active'){await client.query('ROLLBACK');return null;}
    const admin=u.rows[0].role==='super_admin';
    if(expectedAdmin!==undefined && admin!==expectedAdmin){await client.query('ROLLBACK');return null;}
    let dailyLimit=0;
    if(!admin){
      if(!allowMember||(!fixedManualRecipe&&!memberExecutionConfigured())||!['member','admin'].includes(u.rows[0].role)){await client.query('ROLLBACK');return null;}
      const orders=await client.query<PaidOrderRow>(orderQuery+' FOR SHARE',[userId]);
      const settings=await client.query("SELECT data FROM a2u_platform_settings WHERE id='default' FOR SHARE");
      const entitlement=planCodeAccess(u.rows[0],settings.rows[0]?.data??{},orders.rows,userId);
      if(!entitlement){await client.query('ROLLBACK');return null;}
      dailyLimit=entitlement.dailyLimit;
    }
    const busy=await client.query("SELECT count(*)::int AS n FROM a2u_code_runtime WHERE lease_until>statement_timestamp()");
    if(busy.rows[0].n>=2){await client.query('ROLLBACK');return null;}
    await client.query('INSERT INTO a2u_code_runtime(user_id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
    const r=await client.query(`UPDATE a2u_code_runtime SET
      attempts=CASE WHEN window_started_at<=statement_timestamp()-INTERVAL '60 seconds' THEN 1 ELSE attempts+1 END,
      window_started_at=CASE WHEN window_started_at<=statement_timestamp()-INTERVAL '60 seconds' THEN statement_timestamp() ELSE window_started_at END,
      daily_attempts=CASE WHEN daily_key=(statement_timestamp() AT TIME ZONE 'UTC')::date THEN daily_attempts+1 ELSE 1 END,
      daily_key=(statement_timestamp() AT TIME ZONE 'UTC')::date,
      lease_token=$2,lease_until=statement_timestamp()+INTERVAL '30 seconds'
      WHERE user_id=$1
      AND (lease_until IS NULL OR lease_until<=statement_timestamp())
      AND (attempts<30 OR window_started_at<=statement_timestamp()-INTERVAL '60 seconds')
      AND ($3::int=0 OR daily_key IS DISTINCT FROM (statement_timestamp() AT TIME ZONE 'UTC')::date OR daily_attempts<$3)
      RETURNING user_id`,[userId,token,dailyLimit]);
    await client.query('COMMIT');return r.rowCount===1?token:null;
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
export async function releaseCodeLease(userId:string,token:string):Promise<void>{
 await getPool().query('UPDATE a2u_code_runtime SET lease_token=NULL,lease_until=NULL WHERE user_id=$1 AND lease_token=$2',[userId,token]);
}
