import test from 'node:test';
import assert from 'node:assert/strict';

const SQL_ENV_KEYS = ['SQL_HOST', 'SQL_PORT', 'SQL_USER', 'SQL_PASSWORD', 'SQL_DATABASE', 'SQL_INSTANCE_CONNECTION_NAME', 'DATABASE_URL'];
for (const k of SQL_ENV_KEYS) delete process.env[k];

const { codePermission, createCodeLimiter, executeWorkspaceCode } = await import('../serverCodePolicy.ts');
const admin={id:'admin',role:'super_admin',status:'active'};
const member={id:'trusted-id',role:'member',status:'active'};
const stranger={id:'other',role:'member',status:'active'};
const settings={codeNodeEnabled:true,manualRunsEnabled:true};
function configure(){
 Object.assign(process.env,{A2U_JS_RUNNER_ENABLED:'true',A2U_RUNNER_MODE:'trusted-staging',A2U_ISOLATED_JS_RUNNER_URL:'http://a2u-runner:3200/execute',A2U_ISOLATED_JS_RUNNER_TOKEN:'test'.repeat(10),A2U_ALLOW_TRUSTED_MEMBER_JS:'false',A2U_TRUSTED_JS_ISOLATION_ATTESTED:'false',A2U_TRUSTED_JS_USER_IDS:'trusted-id'});
}
test('old grants and flags cannot enable paid execution on shared host',()=>{
 configure();assert.equal(codePermission(admin,settings).allowed,true);
 process.env.A2U_ALLOW_TRUSTED_MEMBER_JS='true';process.env.A2U_TRUSTED_JS_ISOLATION_ATTESTED='true';
 assert.equal(codePermission(member,settings,true,true).allowed,false);
 assert.equal(codePermission(null,settings).allowed,false);
});
test('global, maintenance, connector and manual restrictions override grants',()=>{
 configure();process.env.A2U_ALLOW_TRUSTED_MEMBER_JS='true';
 for(const actor of [admin,member]){
   for(const override of [{codeNodeEnabled:false},{maintenanceMode:true},{disabledConnectorTypes:['code']},{enabledCategories:{transform:false}},{manualRunsEnabled:false}])
      assert.equal(codePermission(actor,{...settings,...override},true).allowed,false);
 }
 process.env.A2U_RUNNER_MODE='public';assert.equal(codePermission(admin,settings).allowed,false);
});
test('one concurrent execution and bounded rate per account, released on completion',()=>{
 let now=0;const limiter=createCodeLimiter(()=>now,2);
 const a=limiter.acquire('a');assert.throws(()=>limiter.acquire('a'),/limit/);
 const b=limiter.acquire('b');b();a();
 limiter.acquire('a')();assert.throws(()=>limiter.acquire('a'),/limit/);
 now=60000;limiter.acquire('a')();
});
test('denied or aborted calls cannot reach runner; permitted call returns bounded data',async()=>{
 configure();let calls=0;const original=globalThis.fetch;
 globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({items:[{json:{result:42}}]}))};
 try{
  await assert.rejects(executeWorkspaceCode(stranger,settings,'return items',[]),/disabled|valid daily JavaScript quota|Runner is not configured/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(executeWorkspaceCode(admin,settings,'return items',[],controller.signal));
  assert.equal(calls,0);
  process.env.A2U_ALLOW_TRUSTED_MEMBER_JS='true';
  assert.deepEqual(await executeWorkspaceCode(admin,settings,'return items',[]),[{json:{result:42}}]);assert.equal(calls,1);
 }finally{globalThis.fetch=original}
});

test('denial reason distinguishes missing plan, runner and global disable',()=>{
 configure();process.env.A2U_PAID_JS_ENABLED='false';
 assert.match(codePermission(member,settings,true,false).reason,/valid daily JavaScript quota/);
 assert.match(codePermission(member,settings,true,true).reason,/Dedicated JavaScript Runner/);
 assert.equal(codePermission(member,settings,true,true,true).allowed,true);
 assert.equal(codePermission(member,settings,false,true,true).allowed,false);
 assert.equal(codePermission(member,settings,true,false,true).allowed,false);
 assert.equal(codePermission(member,{...settings,codeNodeEnabled:false},true,true,true).allowed,false);
});

test('scheduled fixed recipe authorization does not relax custom code or manual policy',()=>{
 configure();process.env.A2U_PAID_JS_ENABLED='false';
 assert.equal(codePermission(member,settings,false,true,true,true).allowed,true);
 assert.equal(codePermission(member,settings,false,true,false,true).allowed,false);
 assert.equal(codePermission(member,settings,false,false,true,true).allowed,false);
 assert.equal(codePermission(member,{...settings,maintenanceMode:true},false,true,true,true).allowed,false);
 assert.equal(codePermission(member,{...settings,codeNodeEnabled:false},false,true,true,true).allowed,false);
 assert.equal(codePermission(member,{...settings,manualRunsEnabled:false},true,true,true,true).allowed,false);
});
