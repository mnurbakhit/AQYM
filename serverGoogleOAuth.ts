import crypto from 'node:crypto';
import { encryptSecret, decryptSecret } from './serverCrypto.ts';
const AAD = 'a2u:google-oauth:state:v1';
type OAuthState = {state:string;nonce:string;verifier:string;expires:number};
function configuration() {
  const id=process.env.GOOGLE_CLIENT_ID?.trim(), secret=process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirect=process.env.GOOGLE_REDIRECT_URI?.trim();
  if (process.env.GOOGLE_AUTH_ENABLED!=='true'||!id||!secret||!redirect) return null;
  try {
    const uri=new URL(redirect);
    const site=new URL(process.env.A2U_SITE_ORIGIN||process.env.APP_URL||'');
    if (uri.protocol!=='https:'||uri.username||uri.password||uri.search||uri.hash||
        uri.pathname!=='/api/auth/google/callback'||uri.origin!==site.origin) return null;
  } catch { return null; }
  return {id,secret,redirect};
}
export function googleConfigured(){return configuration()!==null;}
const random=()=>crypto.randomBytes(32).toString('base64url');
export function beginGoogleOAuth(){
  const cfg=configuration(); if(!cfg) throw new Error('Google OAuth disabled');
  const state:OAuthState={state:random(),nonce:random(),verifier:random(),expires:Date.now()+300000};
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search=new URLSearchParams({client_id:cfg.id,redirect_uri:cfg.redirect,response_type:'code',
    scope:'openid email profile',state:state.state,nonce:state.nonce,
    code_challenge:crypto.createHash('sha256').update(state.verifier).digest('base64url'),
    code_challenge_method:'S256',prompt:'select_account'}).toString();
  return {url:url.href,cookie:encryptSecret(JSON.stringify(state),AAD)};
}
function equal(a:string,b:string){
  const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y);
}
async function googleJson(url:string,init:RequestInit={}) {
  const r=await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!r.ok||!r.body) throw new Error('Google authentication request failed');
  const reader=r.body.getReader();let size=0;const chunks:Buffer[]=[];
  try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
    if(size>131072){await reader.cancel();throw new Error('Google response too large');}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function finishGoogleOAuth(cookie:string,returnedState:string,code:string) {
  const cfg=configuration();if(!cfg||!cookie||cookie.length>4096||!returnedState||!code||code.length>4096) throw new Error('Invalid OAuth request');
  const raw=decryptSecret(cookie,AAD);if(!cookie.startsWith('enc:')||!raw) throw new Error('Invalid OAuth state');
  const st=JSON.parse(raw) as OAuthState;
  if(!Number.isFinite(st.expires)||st.expires<Date.now()||!equal(st.state,returnedState))throw new Error('Expired or invalid OAuth state');
  const token=await googleJson('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:cfg.id,client_secret:cfg.secret,redirect_uri:cfg.redirect,grant_type:'authorization_code',code,code_verifier:st.verifier})});
  if(typeof token.id_token!=='string'||token.id_token.length>16384)throw new Error('Invalid Google identity token');
  const parts=token.id_token.split('.');if(parts.length!==3)throw new Error('Invalid Google token');
  const [h,p,sig]=parts;
  const header=JSON.parse(Buffer.from(h,'base64url').toString('utf8'));
  const claims=JSON.parse(Buffer.from(p,'base64url').toString('utf8'));
  if(header.alg!=='RS256'||typeof header.kid!=='string')throw new Error('Invalid Google signature algorithm');
  const keys=await googleJson('https://www.googleapis.com/oauth2/v3/certs');
  const jwk=Array.isArray(keys.keys)?keys.keys.find((k:Record<string,unknown>)=>k.kid===header.kid&&k.kty==='RSA'&&k.alg==='RS256'):null;
  if(!jwk||!crypto.verify('RSA-SHA256',Buffer.from(h+'.'+p),crypto.createPublicKey({key:jwk,format:'jwk'}),Buffer.from(sig,'base64url')))throw new Error('Invalid Google signature');
  const now=Math.floor(Date.now()/1000);
  if(!['accounts.google.com','https://accounts.google.com'].includes(claims.iss)||claims.aud!==cfg.id||
    (claims.azp!==undefined&&claims.azp!==cfg.id)||!Number.isFinite(claims.exp)||claims.exp<=now||
    !Number.isFinite(claims.iat)||claims.iat>now+60||claims.nonce!==st.nonce||claims.email_verified!==true||
    typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255||typeof claims.email!=='string')throw new Error('Invalid Google identity claims');
  // Namespaced stable subject is stored in the existing external identity column.
  // Never link an account merely because the email matches.
  return {uid:'oidc:google:'+claims.sub,email:claims.email,name:typeof claims.name==='string'?claims.name:undefined,
    picture:typeof claims.picture==='string'?claims.picture:undefined};
}
