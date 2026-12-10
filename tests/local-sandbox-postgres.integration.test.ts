import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw Error('Disposable DB required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw Error('Refuse non-test database');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied}=await import('../src/db/migrations.ts');
const {registerUser}=await import('../serverStore.ts');
const {getCodeUsage}=await import('../serverCodeRuntime.ts');
const {resolveCodePermission,executeWorkspaceCode}=await import('../serverCodePolicy.ts');
const {localSandboxHealthy}=await import('../serverLocalSandbox.ts');
test('Free plan arbitrary JS through real local Unix socket; account quota, isolation and disable gates',async()=>{
 await ensureMigrationsApplied();
 const pool=getPool();
 try{
  const make=async()=>{const r=await registerUser('Sandbox User','sandbox-'+crypto.randomUUID()+'@example.invalid','TestPassword-1234!');assert.ok('user' in r);return {id:r.user.id,role:'member',status:'active'}};
  const a=await make(),b=await make();
  await pool.query("UPDATE a2u_users SET plan='free',custom_limits=$2 WHERE id=$1",[a.id,JSON.stringify({dailyJavaScriptExecutionsLimit:2})]);
  const settings={codeNodeEnabled:true,manualRunsEnabled:true};
  assert.equal(await localSandboxHealthy(),true);
  assert.equal((await resolveCodePermission(a,settings,true)).allowed,true);
  assert.equal((await resolveCodePermission(a,settings,true)).dailyLimit,2);
  const run=(actor:typeof a,code:string)=>executeWorkspaceCode(actor,settings,code,[{json:{n:5}}],undefined,true);
  assert.deepEqual(await run(a,'return items.map(i=>({json:{n:i.json.n+7}}))'),[{json:{n:12}}]);
  assert.equal(await getCodeUsage(b.id),0);
  await assert.rejects(run(a,'while(true){}'));
  assert.equal(await getCodeUsage(a.id),2);
  await assert.rejects(run(a,'return items;'),/quota/i);
  assert.deepEqual(await run(b,'return [typeof process,typeof require,typeof fetch]'),['undefined','undefined','undefined']);
  assert.equal(await getCodeUsage(b.id),1);
  await assert.rejects(executeWorkspaceCode(b,{...settings,codeNodeEnabled:false},'return items;',[],undefined,true),/disabled/);
  process.env.A2U_LOCAL_SANDBOX_APPROVED='false';
  assert.equal((await resolveCodePermission(b,settings,true)).allowed,false);
  await assert.rejects(run(b,'return items;'),/sandbox|Runner/);
  assert.equal(await getCodeUsage(b.id),1);
 }finally{await closePool();}
});
