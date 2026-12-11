import crypto from 'node:crypto';
import {GoogleGenAI} from '@google/genai';
import {encryptSecret,decryptSecret,isEncryptedSecret} from './serverCrypto.ts';
import type {Credential} from './src/types/workflow.ts';

export const PERSONAL_FREE_MODEL='openrouter/free';
export const PERSONAL_AI_CALLBACK='/api/ai/openrouter/callback';
const AAD='a2u:openrouter:pkce:v1';
const hash=(s:string)=>crypto.createHash('sha256').update(s).digest('base64url');
const random=()=>crypto.randomBytes(32).toString('base64url');
function equal(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y);}
export function personalAiOrigin():string|null{
  try{
    const url=new URL(process.env.A2U_PERSONAL_AI_ORIGIN||process.env.A2U_SITE_ORIGIN||process.env.APP_URL||'');
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')return null;
    return url.origin;
  }catch{return null;}
}
export function beginPersonalAiOAuth(userId:string,sessionToken:string,now=Date.now()){
  const origin=personalAiOrigin();if(!origin||!userId||!sessionToken)throw Error('Personal AI OAuth is not configured.');
  const state=random(),verifier=random();
  const callback=new URL(PERSONAL_AI_CALLBACK,origin);callback.searchParams.set('state',state);
  const url=new URL('https://openrouter.ai/auth');
  url.search=new URLSearchParams({callback_url:callback.href,code_challenge:hash(verifier),code_challenge_method:'S256',key_label:'A2U Personal AI'}).toString();
  return {url:url.href,cookie:encryptSecret(JSON.stringify({state,verifier,userId,sessionHash:hash(sessionToken),expires:now+300000}),AAD)};
}
export async function boundedProviderJson(url:string,init:RequestInit,maxBytes=1048576,timeoutMs=25000){
  let res:Response;
  try{res=await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(timeoutMs)});}catch(e){const name=(e as Error)?.name;throw new PersonalAiError(name==='TimeoutError'||name==='AbortError'?504:502,'network');}
  // Never expose raw upstream error text (it can echo credentials or prompts).
  if(!res.ok){await res.body?.cancel().catch(()=>{});throw new PersonalAiError(res.status,'upstream');}
  if(!res.body)throw new PersonalAiError(502);
  const reader=res.body.getReader();let size=0;const chunks:Buffer[]=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();throw new PersonalAiError(502);}chunks.push(Buffer.from(value));}}
  catch(e){if(e instanceof PersonalAiError)throw e;throw new PersonalAiError((e as Error)?.name==='TimeoutError'?504:502,'network');}
  finally{reader.releaseLock();}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new PersonalAiError(502);}
}
export class PersonalAiError extends Error{
  status:number;
  reason:string;
  constructor(status:number,reason='upstream'){
    const safe=Number.isInteger(status)&&status>=400&&status<=599?status:502;
    const message=reason==='invalid_json'?'OpenRouter returned incomplete or invalid JSON. Try a smaller workflow description.':
      reason==='network'?(safe===504?'Personal AI request timed out. Retry with a shorter prompt.':'Cannot reach the personal AI provider. Check VPS DNS, outbound HTTPS and TLS.'):
      safe===429?'Your personal AI provider quota or capacity is exhausted (HTTP 429).':
      safe===401||safe===403?'Your personal AI connection is missing, invalid or revoked. Reconnect in Credentials.':
      safe===402?'Your personal provider account cannot serve this request without credits. No paid fallback was attempted.':
      safe===400?'Personal AI rejected the request (HTTP 400). Try a smaller workflow description.':
      safe===404?'No compatible free AI endpoint is currently available (HTTP 404). Try again later.':
      safe===503?'Personal AI provider is temporarily unavailable (HTTP 503).':
      safe===504?'Personal AI provider timed out (HTTP 504).':
      'Personal AI provider unavailable (HTTP '+safe+'). Try again or check your own account.';
    super(message);this.name='PersonalAiError';this.status=safe;this.reason=reason;
  }
}
export async function finishPersonalAiOAuth(cookie:string,state:string,code:string,userId:string,sessionToken:string,now=Date.now()){
  if(!personalAiOrigin()||!isEncryptedSecret(cookie)||cookie.length>4096||!state||state.length>128||!code||code.length>4096||!userId||!sessionToken)throw Error('Invalid OAuth flow');
  const st=JSON.parse(decryptSecret(cookie,AAD));
  if(typeof st.state!=='string'||typeof st.verifier!=='string'||typeof st.sessionHash!=='string'||!Number.isFinite(st.expires)||st.expires<=now||st.expires>now+300000||st.userId!==userId||!equal(st.state,state)||!equal(st.sessionHash,hash(sessionToken)))throw Error('Invalid or expired OAuth flow');
  const result=await boundedProviderJson('https://openrouter.ai/api/v1/auth/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,code_verifier:st.verifier,code_challenge_method:'S256'})},65536);
  if(typeof result.key!=='string'||!/^sk-or-[A-Za-z0-9_-]{20,256}$/.test(result.key))throw Error('Invalid provider credential');
  return result.key as string;
}
export function credentialMatchesProvider(provider:string,credential?:Pick<Credential,'provider'>):boolean{
  const aliases:Record<string,string[]>={gemini:['gemini','google gemini'],openrouter:['openrouter'],openai:['openai'],anthropic:['anthropic','anthropic claude'],deepseek:['deepseek'],xai:['xai','xai grok'],groq:['groq'],mistral:['mistral','mistral ai'],cerebras:['cerebras'],cohere:['cohere'],perplexity:['perplexity','perplexity sonar']};
  return !!credential&&Object.hasOwn(aliases,provider)&&aliases[provider].includes((credential.provider||'').trim().toLowerCase());
}
export function personalFreeCredential(credentials:Credential[]=[]):Credential|undefined{
  const available=credentials.filter(c=>credentialMatchesProvider('openrouter',c)&&c.type==='bearer_token'&&/^sk-or-[A-Za-z0-9_-]{20,256}$/.test(c.value?.trim()||''));
  return available.find(c=>c.name==='Personal OpenRouter (OAuth)')??available[0];
}
/** Free mode NEVER accepts a caller-selected paid model, endpoint, preset or provider key. */
export function personalFreePayload(prompt:string,systemInstruction?:string,jsonMode=false){
  return {model:PERSONAL_FREE_MODEL,messages:[...(systemInstruction?[{role:'system',content:systemInstruction}]:[]),{role:'user',content:prompt}],stream:false,max_tokens:jsonMode?4096:2048,
    provider:{allow_fallbacks:true,max_price:{prompt:0,completion:0,request:0,image:0,audio:0}},
    ...(jsonMode?{response_format:{type:'json_object'}}:{})};
}
function parseObject(text:string):string{
 const clean=text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'');
 try{const parsed=JSON.parse(clean);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();return JSON.stringify(parsed);}
 catch{throw new PersonalAiError(502,'invalid_json');}
}
export async function callPersonalFreeModel(apiKey:string,prompt:string,systemInstruction?:string,jsonMode=false){
  if(!/^sk-or-[A-Za-z0-9_-]{20,256}$/.test(apiKey))throw new PersonalAiError(401);
  if(Buffer.byteLength(prompt+(systemInstruction||''))>262144)throw new PersonalAiError(400);
  const attempt=async(structured:boolean)=>{
    const payload=personalFreePayload(prompt,systemInstruction,structured);
    if(jsonMode&&!structured){payload.max_tokens=4096;payload.messages.push({role:'user',content:'Return exactly one valid JSON object, no markdown or explanation.'});}
    const result=await boundedProviderJson('https://openrouter.ai/api/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify(payload)},1048576,45000);
    if(result.error)throw new PersonalAiError(Number(result.error.code)||502);
    const choice=result.choices?.[0];
    const text=choice?.message?.content;
    if(typeof text!=='string'||!text.trim())throw new PersonalAiError(502,jsonMode?'invalid_json':'upstream');
    const pt=Number(result.usage?.prompt_tokens)||0,ot=Number(result.usage?.completion_tokens)||0;
    if(jsonMode && choice.finish_reason==='length')throw new PersonalAiError(502,'invalid_json');
    return {text:jsonMode?parseObject(text):text,usage:{promptTokens:pt,outputTokens:ot,totalTokens:Number(result.usage?.total_tokens)||pt+ot}};
  };
  // Some free providers reject response_format. Retry only a rejected 400/404
  // using text JSON on the identical personal key and free-only price constraints.
  // No retries on successful/truncated responses, auth, payment, quota, or network errors.
  try{return await attempt(jsonMode);}
  catch(e){if(jsonMode&&e instanceof PersonalAiError&&e.reason==='upstream'&&(e.status===400||e.status===404))return attempt(false);throw e;}
}
export const DIRECT_AI_ENDPOINTS:Readonly<Record<string,string>>=Object.freeze({
 openai:'https://api.openai.com/v1/chat/completions',deepseek:'https://api.deepseek.com/chat/completions',
 xai:'https://api.x.ai/v1/chat/completions',groq:'https://api.groq.com/openai/v1/chat/completions',
 mistral:'https://api.mistral.ai/v1/chat/completions',perplexity:'https://api.perplexity.ai/chat/completions',
 cerebras:'https://api.cerebras.ai/v1/chat/completions',anthropic:'https://api.anthropic.com/v1/messages',
 cohere:'https://api.cohere.com/v2/chat'
});
/** Explicit BYOK provider requests only; pricing is the user's provider's responsibility.
 * OpenRouter remains free-only even when explicitly selected. Never fallback to another key.
 */
export async function callPersonalDirectModel(provider:string,credential:Credential,model:string,prompt:string,systemInstruction?:string,jsonMode=false){
 if(!credentialMatchesProvider(provider,credential)||!credential.value?.trim())throw new PersonalAiError(401);
 if(provider==='openrouter')return callPersonalFreeModel(credential.value.trim(),prompt,systemInstruction,jsonMode);
 if(!model||model.length>160||!/^[a-zA-Z0-9_.:/-]+$/.test(model)||Buffer.byteLength(prompt+(systemInstruction||''))>262144)throw new PersonalAiError(400);
 const key=credential.value.trim();
 let result:any, text:unknown,pt=0,ot=0,total=0;
 if(provider==='gemini'){
   try{
     const ai=new GoogleGenAI({apiKey:key,httpOptions:{timeout:25000}});
     result=await ai.models.generateContent({model,contents:prompt,config:{maxOutputTokens:2048,...(systemInstruction?{systemInstruction}:{}),...(jsonMode?{responseMimeType:'application/json'}:{})}});
     text=result.text;pt=Number(result.usageMetadata?.promptTokenCount)||0;ot=Number(result.usageMetadata?.candidatesTokenCount)||0;total=Number(result.usageMetadata?.totalTokenCount)||0;
   }catch(e){const status=Number((e as {status?:number}).status)||502;throw new PersonalAiError(status);}
 }else{
   const url=Object.hasOwn(DIRECT_AI_ENDPOINTS,provider)?DIRECT_AI_ENDPOINTS[provider]:null;
   if(!url)throw new PersonalAiError(400);
   const messages=[...(systemInstruction?[{role:'system',content:systemInstruction}]:[]),{role:'user',content:prompt}];
   const headers:Record<string,string>={'Content-Type':'application/json'};
   if(provider==='anthropic'){
     headers['x-api-key']=key;headers['anthropic-version']='2023-06-01';
     result=await boundedProviderJson(url,{method:'POST',headers,body:JSON.stringify({model,max_tokens:2048,system:systemInstruction,messages:[{role:'user',content:prompt}]})});
     text=Array.isArray(result.content)?result.content.map((x:any)=>typeof x.text==='string'?x.text:'').join(''):'';
     pt=Number(result.usage?.input_tokens)||0;ot=Number(result.usage?.output_tokens)||0;
   }else{
     headers.Authorization='Bearer '+key;
     result=await boundedProviderJson(url,{method:'POST',headers,body:JSON.stringify({model,messages,max_tokens:2048,...(jsonMode&&['openai','deepseek','groq','mistral','cerebras','cohere'].includes(provider)?{response_format:{type:'json_object'}}:{})})});
     if(result.error)throw new PersonalAiError(Number(result.error.code)||502);
     if(provider==='cohere'){text=Array.isArray(result.message?.content)?result.message.content.map((x:any)=>typeof x.text==='string'?x.text:'').join(''):'';pt=Number(result.usage?.billed_units?.input_tokens)||0;ot=Number(result.usage?.billed_units?.output_tokens)||0;}
     else{text=result.choices?.[0]?.message?.content;pt=Number(result.usage?.prompt_tokens)||0;ot=Number(result.usage?.completion_tokens)||0;total=Number(result.usage?.total_tokens)||0;}
   }
 }
 if(typeof text!=='string')throw new PersonalAiError(502);
 return {text,usage:{promptTokens:pt,outputTokens:ot,totalTokens:total||pt+ot}};
}

/** Non-inference connection check. Provider monetary limits are NOT request quota. */
export async function inspectPersonalOpenRouter(credential:Credential){
 if(!personalFreeCredential([credential]))throw new PersonalAiError(401);
 const response=await boundedProviderJson('https://openrouter.ai/api/v1/key',{method:'GET',headers:{Authorization:'Bearer '+credential.value.trim()}},65536,10000);
 const d=response?.data;
 if(!d||typeof d!=='object'||typeof d.is_free_tier!=='boolean')throw new PersonalAiError(502);
 const numberOrNull=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
 return {connected:true,isFreeTier:d.is_free_tier,spendLimitUsd:numberOrNull(d.limit),spendRemainingUsd:numberOrNull(d.limit_remaining),spendTodayUsd:numberOrNull(d.usage_daily),freeRequestsRemaining:null,checkedAt:new Date().toISOString()};
}
