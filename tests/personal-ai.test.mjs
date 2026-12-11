import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.A2U_ENCRYPTION_KEY='a'.repeat(64);
process.env.A2U_ENCRYPTION_KEY_VERSION='2';
process.env.A2U_PERSONAL_AI_ORIGIN='https://a2u.example.invalid';
const {beginPersonalAiOAuth,finishPersonalAiOAuth,personalFreePayload,callPersonalFreeModel,personalFreeCredential,credentialMatchesProvider}=await import('../serverPersonalAi.ts');
const {runFreeTierAiWithFallback,getFreeAiPoolSnapshot}=await import('../serverFreeAiPool.ts');
const keyA='sk-or-v1-'+ 'a'.repeat(64),keyB='sk-or-v1-'+ 'b'.repeat(64);
const cred=(value)=>({id:'cred',name:'OpenRouter',provider:'OpenRouter',type:'bearer_token',value,createdAt:new Date().toISOString()});
test('PKCE S256 exchange is bound to account and session, expires, rejects wrong state',async()=>{
 const f=beginPersonalAiOAuth('a','session-a');
 const url=new URL(f.url),callback=new URL(url.searchParams.get('callback_url')),state=callback.searchParams.get('state');
 assert.equal(url.origin,'https://openrouter.ai');assert.equal(callback.origin,'https://a2u.example.invalid');
 let calls=0;const original=globalThis.fetch;
 globalThis.fetch=async(u,init)=>{calls++;assert.equal(u,'https://openrouter.ai/api/v1/auth/keys');assert.equal(init.redirect,'error');const b=JSON.parse(init.body);assert.equal(b.code_challenge_method,'S256');assert.equal(crypto.createHash('sha256').update(b.code_verifier).digest('base64url'),url.searchParams.get('code_challenge'));assert.equal(b.code,'auth-code');return new Response(JSON.stringify({key:keyA}));};
 try{
 for(const [st,uid,session,now] of [['wrong','a','session-a',Date.now()],[state,'b','session-a',Date.now()],[state,'a','session-b',Date.now()],[state,'a','session-a',Date.now()+300001]])await assert.rejects(finishPersonalAiOAuth(f.cookie,st,'auth-code',uid,session,now));
 assert.equal(calls,0);assert.equal(await finishPersonalAiOAuth(f.cookie,state,'auth-code','a','session-a'),keyA);assert.equal(calls,1);
 }finally{globalThis.fetch=original}
});
test('no environment key or paid model fallback; two personal credentials and 429 isolated',async()=>{
 process.env.OPENROUTER_API_KEY='sk-or-v1-'+'s'.repeat(64);process.env.GEMINI_API_KEY='shared-key';
 assert.equal(personalFreeCredential([]),undefined);
 assert.equal(getFreeAiPoolSnapshot('none',true,[]).configuredCount,0);
 assert.equal(credentialMatchesProvider('gemini',cred(keyA)),false);
 const original=globalThis.fetch;let keys=[];
 globalThis.fetch=async(u,init)=>{assert.equal(u,'https://openrouter.ai/api/v1/chat/completions');keys.push(init.headers.Authorization);let body=JSON.parse(init.body);assert.equal(body.model,'openrouter/free');assert.equal(body.provider.max_price.prompt,0);assert.equal(body.provider.max_price.completion,0);assert.equal(body.models,undefined);return init.headers.Authorization==='Bearer '+keyA?new Response('{}',{status:429}):new Response(JSON.stringify({choices:[{message:{content:'ok'}}],usage:{total_tokens:12}}));};
 try{
 await assert.rejects(runFreeTierAiWithFallback({userId:'none',prompt:'hello',planQuotaAllowed:true,userCredentials:[]}));
 assert.equal(keys.length,0);
 await assert.rejects(runFreeTierAiWithFallback({userId:'a',prompt:'hello',preferredModelId:'paid-model',planQuotaAllowed:true,userCredentials:[cred(keyA)]}),/quota/i);
 const out=await runFreeTierAiWithFallback({userId:'b',prompt:'hello',planQuotaAllowed:true,userCredentials:[cred(keyB)]});
 assert.equal(out.text,'ok');assert.deepEqual(keys,['Bearer '+keyA,'Bearer '+keyB]);assert.equal(getFreeAiPoolSnapshot('a',true,[cred(keyA)]).allExhausted,true);assert.equal(getFreeAiPoolSnapshot('b',true,[cred(keyB)]).allExhausted,false);
 }finally{globalThis.fetch=original}
});

test('structured request fallback stays on same free key; no retries on quota, network or malformed success',async()=>{
 const original=globalThis.fetch,requests=[];
 try{
  globalThis.fetch=async(u,init)=>{requests.push({url:u,key:init.headers.Authorization,body:JSON.parse(init.body)});return requests.length===1?new Response('{}',{status:404}):new Response(JSON.stringify({choices:[{message:{content:'\x60\x60\x60json\n{"nodes":[]}\n\x60\x60\x60'}}],usage:{total_tokens:15}}));};
  const out=await callPersonalFreeModel(keyA,'build workflow','JSON only',true);
  assert.deepEqual(JSON.parse(out.text),{nodes:[]});assert.equal(requests.length,2);
  assert.ok(requests[0].body.response_format);assert.equal(requests[1].body.response_format,undefined);
  for(const r of requests){assert.equal(r.key,'Bearer '+keyA);assert.equal(r.body.model,'openrouter/free');assert.equal(r.body.provider.max_price.prompt,0);assert.equal(r.body.provider.max_price.completion,0);}
  for(const status of [401,402,429,503]){let n=0;globalThis.fetch=async()=>{n++;return new Response('{}',{status})};await assert.rejects(callPersonalFreeModel(keyA,'build','JSON',true),e=>e.status===status);assert.equal(n,1);}
  let n=0;globalThis.fetch=async()=>{n++;return new Response(JSON.stringify({choices:[{message:{content:'not JSON'}}]}))};await assert.rejects(callPersonalFreeModel(keyA,'build','JSON',true),/invalid JSON/);assert.equal(n,1);
 }finally{globalThis.fetch=original;}
});

test('connection test uses only personal key and exposes no secret or guessed free count',async()=>{
 const {inspectPersonalOpenRouter}=await import('../serverPersonalAi.ts');
 const original=globalThis.fetch;
 try{
 globalThis.fetch=async(u,init)=>{assert.equal(u,'https://openrouter.ai/api/v1/key');assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+keyA);return new Response(JSON.stringify({data:{is_free_tier:true,limit:null,limit_remaining:null,usage_daily:0,label:keyA,creator_user_id:'private'}}));};
 const out=await inspectPersonalOpenRouter(cred(keyA));assert.equal(out.connected,true);assert.equal(out.freeRequestsRemaining,null);assert.ok(!JSON.stringify(out).includes(keyA));assert.ok(!JSON.stringify(out).includes('private'));
 }finally{globalThis.fetch=original}
});
