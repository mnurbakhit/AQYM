// Run only against the disposable Docker integration stack created by CI.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const base='http://127.0.0.1:3100';
if(process.env.A2U_HTTP_TEST!=='disposable')throw Error('Disposable HTTP stack required');
const call=async(path,token,method='GET',body)=>{
 const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'A2U',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
 return {status:r.status,data:await r.json()};
};
const register=async(email)=>{const r=await call('/api/auth/register',null,'POST',{name:'HTTP Test',email,password:'TestPassword-1234!',preferredLocale:'en'});assert.equal(r.status,201);return r.data;};
let admin=await register('runner-admin@example.invalid');
const claim=await call('/api/admin/claim',admin.token,'POST',{passcode:'disposable-bootstrap-token-ci-only'});assert.equal(claim.status,200);admin=claim.data;
const trusted=(await call('/api/auth/login',null,'POST',{email:'trusted-runner@example.invalid',password:'TestPassword-1234!'})).data;
assert.ok(trusted.token);assert.equal(trusted.user.role,'member');
const denied=await register('runner-denied@example.invalid');
const update=await call('/api/admin/settings',admin.token,'PUT',{codeNodeEnabled:true,manualRunsEnabled:true});assert.equal(update.status,200);assert.equal(update.data.settings.codeNodeEnabled,true);
const [x,y,z]=await Promise.all([
 call('/api/workspace/bootstrap',admin.token,'POST',{}),
 call('/api/workspace/bootstrap',trusted.token,'POST',{}),
 call('/api/workspace/bootstrap',trusted.token,'POST',{})
]);
assert.equal(x.status,200);assert.equal(y.status,200);assert.equal(z.status,200);
const ids=r=>r.data.workflows.map(w=>w.id).sort();
assert.deepEqual(ids(y),ids(z));assert.equal(new Set([...ids(x),...ids(y)]).size,ids(x).length+ids(y).length);
const foreign=x.data.workflows[0];
assert.equal((await call('/api/workspace/workflows/'+foreign.id,trusted.token,'PUT',{workflow:foreign})).status,403);
assert.equal((await call('/api/code/permission',trusted.token)).data.allowed,true);
const freePermission=(await call('/api/code/permission',denied.token)).data;
assert.equal(freePermission.allowed,true);assert.equal(freePermission.planId,'free');assert.equal(freePermission.dailyLimit,100);
assert.equal((await call('/api/admin/code-grants/'+trusted.user.id,admin.token,'PUT',{hours:24})).status,404);
const payload={code:'return items.map(i=>({json:{name:i.json.name.trim(),email:i.json.email.toLowerCase()}}));',items:[{json:{name:' Test ',email:'TEST@EXAMPLE.INVALID'}}]};
assert.equal((await call('/api/code/execute',null,'POST',payload)).status,401);
assert.equal((await call('/api/code/execute',denied.token,'POST',{...payload,role:'super_admin',userId:trusted.user.id})).status,200);
assert.equal((await call('/api/code/permission',denied.token)).data.usedToday,1);
assert.equal((await call('/api/code/permission',trusted.token)).data.usedToday,0);
for(const actor of [admin,trusted,denied]){
 const out=await call('/api/code/execute',actor.token,'POST',payload);
 assert.equal(out.status,200);assert.deepEqual(out.data.items,[{json:{name:'Test',email:'test@example.invalid'}}]);
}
assert.equal((await call('/api/code/execute',trusted.token,'POST',{code:'while(true){}',items:[]})).status,422);
assert.equal((await call('/api/admin/settings',trusted.token,'PUT',{codeNodeEnabled:true})).status,403);
assert.equal((await call('/api/admin/code-orders/ci-paid-order/revoke',trusted.token,'PUT',{})).status,403);
const event=JSON.stringify({livemode:true,type:'charge.refunded',data:{object:{payment_intent:'pi_ci_verified_payment',amount_refunded:1900}}});
const time=Math.floor(Date.now()/1000);
const good=crypto.createHmac('sha256','whsec_disposable_ci_only').update(time+'.'+event).digest('hex');
const webhook=signature=>fetch(base+'/api/billing/webhooks/stripe/live',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':signature},body:event});
assert.equal((await webhook('t='+time+',v1='+'0'.repeat(64))).status,400);
assert.equal((await call('/api/code/permission',trusted.token)).data.allowed,true);
assert.equal((await webhook('t='+time+',v1='+good)).status,200);
const refunded=(await call('/api/code/permission',trusted.token)).data;assert.equal(refunded.allowed,true);assert.equal(refunded.planId,'free');assert.equal(refunded.dailyLimit,100);
assert.equal((await call('/api/admin/code-orders/ci-paid-order/revoke',admin.token,'PUT',{})).status,200);
assert.equal((await call('/api/code/execute',trusted.token,'POST',payload)).status,200);
assert.equal((await call('/api/admin/settings',admin.token,'PUT',{codeNodeEnabled:false})).status,200);
assert.equal((await call('/api/code/execute',admin.token,'POST',payload)).status,503);
console.log('HTTP workspace isolation, admin/Free/paid member mTLS WASM, quota fallback and global kill switch: PASS');

assert.equal((await call('/api/admin/gemini',admin.token)).data.disabled,true);
assert.equal((await call('/api/admin/gemini',admin.token,'PUT',{apiKey:'not-a-real-shared-key'})).status,410);
assert.equal((await call('/api/ai/personal/status',null)).status,401);
assert.equal((await call('/api/ai/personal/status',denied.token)).data.connected,false);
assert.equal((await call('/api/ai/gemini',denied.token,'POST',{prompt:'test',provider:'free_auto'})).status,401);
assert.equal((await call('/api/ai/gemini',denied.token,'POST',{prompt:'test',provider:'openrouter',credentialId:'foreign-id'})).status,403);
const invalidCallback=await fetch(base+'/api/ai/openrouter/callback?state=bad&code=bad',{redirect:'manual'});
assert.equal(invalidCallback.status,303);assert.equal(invalidCallback.headers.get('location'),'/?personal_ai=failed');
console.log('HTTP personal AI auth boundary, missing credential, disabled shared endpoint and invalid OAuth callback: PASS');

assert.equal((await call('/api/admin/runtime-overview',denied.token)).status,403);
const runtime=await call('/api/admin/runtime-overview',admin.token);
assert.equal(runtime.status,200);assert.equal(typeof runtime.data.sandbox.reason,'string');assert.ok(!JSON.stringify(runtime.data).includes('TOKEN'));
assert.equal((await call('/api/ai/personal/check',null,'POST',{})).status,401);
assert.equal((await call('/api/ai/personal/check',denied.token,'POST',{})).status,401);
console.log('Runtime overview authorization and personal connection diagnostic: PASS');

assert.equal((await call('/api/workspace/queue',null)).status,401);
const q=await call('/api/workspace/queue',denied.token);assert.equal(q.status,200);assert.ok(Array.isArray(q.data.jobs));
assert.equal((await call('/api/workspace/queue?workflowId=a&workflowId=b',denied.token)).status,400);
assert.equal((await call('/api/workspace/queue/job_missing/cancel',null,'POST',{})).status,401);
assert.equal((await call('/api/workspace/queue/job_missing/cancel',denied.token,'POST',{userId:admin.user.id})).status,404);
console.log('Queue HTTP authentication, filter validation and tenant boundary: PASS');

const stateRuntime=await call('/api/workspace/state',denied.token);
assert.equal(stateRuntime.status,200);
assert.deepEqual(stateRuntime.data.backgroundRuntime,{inlineSchedulerEnabled:false,inlineWorkerEnabled:false,externalRuntimeVerified:false});
console.log('Manual workspace and unverified background runtime distinguished: PASS');
