import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw Error('Disposable database required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw Error('Refuse non-test database');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied,runMigrations,getMigrationStatus}=await import('../src/db/migrations.ts');
const {registerUser,persistBillingOrder,settleBillingOrder}=await import('../serverStore.ts');
const {getCodeEntitlement,getPlanCodeAccess,getCodeUsage,acquireCodeLease,releaseCodeLease,revokePaidCodeOrder,blockVerifiedPayment}=await import('../serverCodeRuntime.ts');
const {USAGE_PLAN_CATALOG}=await import('../src/data/usagePlans.ts');
const {executeWorkspaceCode}=await import('../serverCodePolicy.ts');
const {INVOICE_BALANCE_SOURCE}=await import('../serverInvoiceRecipe.ts');
test('v6 additive migration; paid plan, UTC budget, global admission, fencing and revocation',async()=>{
 await ensureMigrationsApplied();
 const pool=getPool(),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'a2u-code-'));
 try{
  const make=async()=>{const r=await registerUser('Runtime Test','runtime-'+crypto.randomUUID()+'@example.invalid','TestPassword-1234!');assert.ok('user' in r);return r.user.id;};
  const id=await make(),b=await make(),c=await make();
  // Only disposable fixture, reconstruct schema 6.
  await pool.query('ALTER TABLE a2u_code_runtime DROP COLUMN daily_key,DROP COLUMN daily_attempts; ALTER TABLE a2u_billing_orders DROP COLUMN code_revoked_at; DELETE FROM a2u_schema_migrations WHERE version=7');
  await runMigrations();assert.equal((await getMigrationStatus()).latestVersion,7);
  assert.equal((await pool.query('SELECT id FROM a2u_users WHERE id=$1',[id])).rowCount,1);
  // Config presence fixture only; real mTLS is tested separately.
  const dummy=path.join(tmp,'dummy');fs.writeFileSync(dummy,'test');
  Object.assign(process.env,{A2U_PAID_JS_ENABLED:'true',A2U_PAID_JS_DEDICATED_HOST_APPROVED:'true',A2U_PAID_JS_RUNNER_URL:'https://runner.example.invalid/execute',A2U_PAID_JS_RUNNER_TOKEN:'p'.repeat(40),A2U_PAID_JS_CA_FILE:dummy,A2U_PAID_JS_CERT_FILE:dummy,A2U_PAID_JS_KEY_FILE:dummy});
  assert.equal((await getPlanCodeAccess(id))?.dailyLimit,100);
  const freeLease=await acquireCodeLease(id,true,false);assert.ok(freeLease);await releaseCodeLease(id,freeLease);
  // Reset this fixture only; the paid quota tests below assume zero attempts.
  await pool.query("DELETE FROM a2u_code_runtime WHERE user_id=$1",[id]);
  const purchase=async(userId:string,mode:'live'|'test'='live')=>{
    const orderId=crypto.randomUUID();
    await persistBillingOrder({id:orderId,userId,gateway:'stripe',mode,plan:{...USAGE_PLAN_CATALOG[1],limits:{...USAGE_PLAN_CATALOG[1].limits,dailyJavaScriptExecutionsLimit:2}},period:'monthly',amountCents:1900,currency:'USD',createdAt:new Date().toISOString(),origin:'https://example.invalid'});
    // Synthetic provider-verified settlement, no real payments.
    await settleBillingOrder(orderId,'pi_'+crypto.randomUUID());return orderId;
  };
  await purchase(id,'test');assert.equal(await getCodeEntitlement(id),null);
  const order=await purchase(id);await purchase(b);await purchase(c);
  // Paid manual test works even with dedicated runner disabled; no arbitrary JS fallback.
  const recipeUser=await make();await purchase(recipeUser);
  const freeUser=await make();
  const actor=(id:string)=>({id,role:'member',status:'active'});
  const settings={codeNodeEnabled:true,manualRunsEnabled:true};
  const items=[{json:{invoice:'INV-20',daysOverdue:18,total:300,paid:100}}];
  process.env.A2U_PAID_JS_ENABLED='false';
  assert.deepEqual(await executeWorkspaceCode(actor(recipeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
  assert.equal(await getCodeUsage(recipeUser),1);
  // Free manual fixed recipe uses the current plan quota, not a paid receipt.
  assert.deepEqual(await executeWorkspaceCode(actor(freeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
  assert.equal(await getCodeUsage(freeUser),1);
  await assert.rejects(executeWorkspaceCode(actor(freeUser),settings,INVOICE_BALANCE_SOURCE+' ',items,undefined,true),/Dedicated JavaScript Runner/);
  await pool.query("UPDATE a2u_users SET plan='free',custom_limits=$2 WHERE id=$1",[freeUser,JSON.stringify({dailyExecutionsLimit:2,dailyJavaScriptExecutionsLimit:2})]);
  assert.deepEqual(await executeWorkspaceCode(actor(freeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
  await assert.rejects(executeWorkspaceCode(actor(freeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),/quota/);
  await pool.query("UPDATE a2u_code_runtime SET daily_key=(NOW() AT TIME ZONE 'UTC')::date-1 WHERE user_id=$1",[freeUser]);
  assert.deepEqual(await executeWorkspaceCode(actor(freeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
  await assert.rejects(executeWorkspaceCode(actor(freeUser),{...settings,codeNodeEnabled:false},INVOICE_BALANCE_SOURCE,items,undefined,true),/disabled/);
  await assert.rejects(executeWorkspaceCode(actor(freeUser),settings,INVOICE_BALANCE_SOURCE,items),/Dedicated JavaScript Runner/);
  await assert.rejects(executeWorkspaceCode(actor(recipeUser),settings,INVOICE_BALANCE_SOURCE+' ',items,undefined,true),/Dedicated JavaScript Runner/);
  await assert.rejects(executeWorkspaceCode(actor(recipeUser),settings,INVOICE_BALANCE_SOURCE,items),/Dedicated JavaScript Runner/);
  await assert.rejects(executeWorkspaceCode(actor(recipeUser),{...settings,codeNodeEnabled:false},INVOICE_BALANCE_SOURCE,items,undefined,true),/disabled/);
  assert.deepEqual(await executeWorkspaceCode(actor(recipeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),[{json:{invoice:'INV-20',daysOverdue:18,balance:200}}]);
  await assert.rejects(executeWorkspaceCode(actor(recipeUser),settings,INVOICE_BALANCE_SOURCE,items,undefined,true),/quota/);
  process.env.A2U_PAID_JS_ENABLED='true';
  // Both custom and fixed code share the exact same atomic attempt budget.
  const one=await acquireCodeLease(freeUser,true,false);assert.ok(one);await releaseCodeLease(freeUser,one);
  assert.equal(await acquireCodeLease(freeUser,true,false),null);
  const assigned=await make();
  await pool.query("UPDATE a2u_users SET plan='pro' WHERE id=$1",[assigned]);
  assert.equal((await getPlanCodeAccess(assigned))?.dailyLimit,10000);
  const assignedLease=await acquireCodeLease(assigned,true,false);assert.ok(assignedLease);await releaseCodeLease(assigned,assignedLease);
  const raceOrders=await Promise.all([b,c].map(async userId=>{
    const orderId=crypto.randomUUID();
    await persistBillingOrder({id:orderId,userId,gateway:'stripe',mode:'live',plan:USAGE_PLAN_CATALOG[1],period:'monthly',amountCents:1900,currency:'USD',createdAt:new Date().toISOString(),origin:'https://example.invalid'});
    return orderId;
  }));
  const samePayment='pi_'+crypto.randomUUID();
  const settled=await Promise.allSettled(raceOrders.map(id=>settleBillingOrder(id,samePayment)));
  assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);
  const winner=settled.find(r=>r.status==='fulfilled');
  if(winner?.status==='fulfilled'){
    const prior=winner.value;const repeated=await settleBillingOrder(prior.id,samePayment);
    assert.equal(repeated.accessExpiresAt,prior.accessExpiresAt);
    await persistBillingOrder({...prior,paidAt:undefined,paymentId:undefined});
    assert.equal((await pool.query('SELECT status FROM a2u_billing_orders WHERE id=$1',[prior.id])).rows[0].status,'paid');
  }
  assert.equal((await getCodeEntitlement(id))?.dailyLimit,2);
  const race=await Promise.all(Array.from({length:8},()=>acquireCodeLease(id,true,false)));
  const tokens=race.filter((x):x is string=>x!==null);assert.equal(tokens.length,1);
  const other=await acquireCodeLease(b,true,false);assert.ok(other);
  assert.equal(await acquireCodeLease(c,true,false),null);
  await releaseCodeLease(b,other);
  await releaseCodeLease(id,'wrong');assert.equal(await acquireCodeLease(id,true,false),null);
  await releaseCodeLease(id,tokens[0]);
  const next=await acquireCodeLease(id,true,false);assert.ok(next);
  await releaseCodeLease(id,tokens[0]);assert.equal(await acquireCodeLease(id,true,false),null);
  await releaseCodeLease(id,next);assert.equal(await getCodeUsage(id),2);assert.equal(await acquireCodeLease(id,true,false),null);
  await pool.query("UPDATE a2u_code_runtime SET daily_key=(NOW() AT TIME ZONE 'UTC')::date-1 WHERE user_id=$1",[id]);
  const renewed=await acquireCodeLease(id,true,false);assert.ok(renewed);await releaseCodeLease(id,renewed);
  const lateOrder=crypto.randomUUID(),blockedPayment='pi_'+crypto.randomUUID();
  await blockVerifiedPayment('stripe',blockedPayment,'charge.refunded');
  await persistBillingOrder({id:lateOrder,userId:c,gateway:'stripe',mode:'live',plan:USAGE_PLAN_CATALOG[1],period:'monthly',amountCents:1900,currency:'USD',createdAt:new Date().toISOString(),origin:'https://example.invalid'});
  await assert.rejects(settleBillingOrder(lateOrder,blockedPayment),/refunded or disputed/);
  const receipt=(await pool.query("SELECT data FROM a2u_billing_orders WHERE id=$1",[order])).rows[0].data;
  await blockVerifiedPayment('stripe',receipt.paymentId,'charge.refunded');
  await blockVerifiedPayment('stripe',receipt.paymentId,'charge.refunded');
  assert.equal(await getCodeEntitlement(id),null);
  const manualOrder=await purchase(id);
  await revokePaidCodeOrder('ci-admin@example.invalid',manualOrder);
  assert.equal(await getCodeEntitlement(id),null);assert.equal((await getPlanCodeAccess(id))?.planId,'free');const fallback=await acquireCodeLease(id,true,false);assert.ok(fallback);await releaseCodeLease(id,fallback);
  assert.equal((await pool.query("SELECT count(*)::int n FROM a2u_audit_logs WHERE target=$1 AND action='PAID_CODE_REVOKED'",[manualOrder])).rows[0].n,1);
  await pool.query("UPDATE a2u_users SET status='suspended' WHERE id=$1",[b]);assert.equal(await acquireCodeLease(b,true,false),null);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});await closePool()}
});
