import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw Error('Disposable DB required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw Error('Refuse non-test DB');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied}=await import('../src/db/migrations.ts');
const {registerUser,checkAiQuota,runAccountAiRequest}=await import('../serverStore.ts');
const {getFreeAiPoolSnapshot,recordFreePoolUsage}=await import('../serverFreeAiPool.ts');
test('admin/member independent persisted AI budgets, one debit, concurrent admission and reset',async()=>{
 await ensureMigrationsApplied();
 const pool=getPool();
 try{
  const make=async()=>{const r=await registerUser('AI Fixture','ai-'+crypto.randomUUID()+'@example.invalid','TestPassword-1234!');assert.ok('user' in r);return r.user.id;};
  const admin=await make(),a=await make(),b=await make();
  await pool.query("UPDATE a2u_users SET role='super_admin' WHERE id=$1",[admin]);
  await pool.query("UPDATE a2u_users SET plan='free',custom_limits=$2 WHERE id=$1",[a,JSON.stringify({dailyAiRequestsLimit:2})]);
  process.env.A2U_ADMIN_DAILY_FREE_AI_REQUEST_LIMIT='3';
  const use=(id:string)=>runAccountAiRequest(id,async()=>({tokens:12}),r=>r.tokens);
  await use(admin);await use(admin);
  assert.equal((await checkAiQuota(admin)).limits.dailyAiRequestsLimit,3);
  assert.equal((await checkAiQuota(admin)).usage.dailyAiRequests,2);
  assert.equal((await checkAiQuota(a)).usage.dailyAiRequests,0);
  assert.equal((await checkAiQuota(b)).usage.dailyAiRequests,0);
  let calls=0;
  const outcomes=await Promise.allSettled(Array.from({length:6},()=>runAccountAiRequest(a,async()=>{calls++;return {tokens:20}},r=>r.tokens)));
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,2);
  assert.equal(calls,2);
  const quota=await checkAiQuota(a);assert.equal(quota.allowed,false);assert.equal(quota.usage.dailyAiRequests,2);assert.equal(quota.usage.dailyAiTokens,40);
  assert.equal((await checkAiQuota(admin)).usage.dailyAiRequests,2);
  await assert.rejects(runAccountAiRequest(b,async()=>{throw Error('provider failed')},()=>0),/provider failed/);
  assert.equal((await checkAiQuota(b)).usage.dailyAiRequests,1);
  assert.equal((await checkAiQuota(b)).usage.dailyAiTokens,0);
  recordFreePoolUsage(admin,'openrouter:openrouter/free',12);
  assert.equal(getFreeAiPoolSnapshot(admin,true).models[0].used,1);
  assert.equal(getFreeAiPoolSnapshot(a,true).models[0].used,0);
  // Rollover doesn't clear another user's usage.
  await pool.query("UPDATE a2u_usage_counters SET daily_date_key='2000-01-01' WHERE user_id=$1",[a]);
  await use(a);
  assert.equal((await checkAiQuota(a)).usage.dailyAiRequests,1);
  assert.equal((await checkAiQuota(admin)).usage.dailyAiRequests,2);
  await use(admin);await assert.rejects(use(admin),/limit|quota/i);
  assert.equal((await checkAiQuota(b)).usage.dailyAiRequests,1);
 }finally{delete process.env.A2U_ADMIN_DAILY_FREE_AI_REQUEST_LIMIT;await closePool();}
});
