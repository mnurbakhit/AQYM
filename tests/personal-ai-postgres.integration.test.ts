import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw Error('Disposable DB required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw Error('Refuse non-test DB');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied}=await import('../src/db/migrations.ts');
const {registerUser,saveSingleCredential,getOrCreateWorkspace,runPersonalAiRequest,checkAiQuota}=await import('../serverStore.ts');
test('encrypted personal credential ownership, provider isolation and single AI debit',async()=>{
 await ensureMigrationsApplied();
 const original=globalThis.fetch;
 try{
  const make=async()=>{const r=await registerUser('Personal AI Fixture','personal-'+crypto.randomUUID()+'@example.invalid','TestPassword-1234!');assert.ok('user' in r);return r.user.id;};
  const a=await make(),b=await make(),none=await make();
  const keyA='sk-or-v1-'+'a'.repeat(64),keyB='sk-or-v1-'+'b'.repeat(64);
  const idA='cred_'+crypto.randomUUID(),idB='cred_'+crypto.randomUUID();
  const save=(id:string,credentialId:string,value:string)=>saveSingleCredential(id,{id:credentialId,name:'Personal OpenRouter (OAuth)',provider:'OpenRouter',type:'bearer_token',value,createdAt:new Date().toISOString()});
  await save(a,idA,keyA);await save(b,idB,keyB);
  const publicA=await getOrCreateWorkspace(a,false);
  assert.equal(publicA.credentials.find(c=>c.id===idA)?.value,'');
  assert.ok(publicA.credentials.every(c=>c.id!==idB));
  const actualA=await getOrCreateWorkspace(a,true);
  assert.equal(actualA.credentials.find(c=>c.id===idA)?.value,keyA);
  const sent:string[]=[];
  process.env.OPENROUTER_API_KEY='sk-or-v1-'+'s'.repeat(64);
  globalThis.fetch=async(u,init)=>{
    assert.equal(u,'https://openrouter.ai/api/v1/chat/completions');
    const authorization=new Headers(init?.headers).get('Authorization')||'';
    sent.push(authorization);
    const payload=JSON.parse(String(init?.body));assert.equal(payload.model,'openrouter/free');
    if(authorization==='Bearer '+keyA)return new Response('{}',{status:429});
    return new Response(JSON.stringify({choices:[{message:{content:'ok'}}],usage:{total_tokens:13}}));
  };
  await assert.rejects(runPersonalAiRequest(none,{prompt:'test'}));
  await assert.rejects(runPersonalAiRequest(a,{provider:'openrouter',credentialId:idB,prompt:'test'}));
  assert.equal(sent.length,0);
  assert.equal((await checkAiQuota(a)).usage.dailyAiRequests,0);
  await assert.rejects(runPersonalAiRequest(a,{provider:'openrouter',credentialId:idA,prompt:'test',model:'paid'}),/quota/i);
  const out=await runPersonalAiRequest(b,{prompt:'test'});
  assert.equal(out.text,'ok');assert.deepEqual(sent,['Bearer '+keyA,'Bearer '+keyB]);
  assert.equal((await checkAiQuota(a)).usage.dailyAiRequests,1);
  assert.equal((await checkAiQuota(b)).usage.dailyAiRequests,1);
  assert.equal((await checkAiQuota(b)).usage.dailyAiTokens,13);
  assert.equal((await checkAiQuota(none)).usage.dailyAiRequests,0);
 }finally{globalThis.fetch=original;delete process.env.OPENROUTER_API_KEY;await closePool();}
});
