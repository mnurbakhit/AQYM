import https from 'node:https';
import fs from 'node:fs';
import { isIP } from 'node:net';

function config(){
 const url=new URL(process.env.A2U_PAID_JS_RUNNER_URL||'');
 const token=process.env.A2U_PAID_JS_RUNNER_TOKEN||'';
 const ca=process.env.A2U_PAID_JS_CA_FILE,cert=process.env.A2U_PAID_JS_CERT_FILE,key=process.env.A2U_PAID_JS_KEY_FILE;
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/execute'||
    url.hostname==='localhost'||isIP(url.hostname.replace(/^\[|\]$/g,''))||token.length<32||token===process.env.A2U_ISOLATED_JS_RUNNER_TOKEN||
    !ca||!cert||!key||!fs.existsSync(ca)||!fs.existsSync(cert)||!fs.existsSync(key))throw Error('Invalid paid runner configuration');
 return {url,token,ca,cert,key};
}
/** Dedicated host approval is an operator release gate, not evidence of isolation. */
export function paidRunnerConfigured():boolean {
 if(process.env.A2U_PAID_JS_ENABLED!=='true'||process.env.A2U_PAID_JS_DEDICATED_HOST_APPROVED!=='true')return false;
 try{config();return true;}catch{return false;}
}
export async function executePaidCode(code:unknown,items:unknown,signal?:AbortSignal):Promise<unknown[]>{
 if(!paidRunnerConfigured())throw Error('Paid runner is unavailable');
 if(typeof code!=='string'||Buffer.byteLength(code)>32768||!Array.isArray(items))throw Error('Invalid code or items');
 const body=JSON.stringify({code,items});if(Buffer.byteLength(body)>1048576)throw Error('Input too large');
 const c=config();
 return new Promise((resolve,reject)=>{
  const timeout=AbortSignal.timeout(3500);
  const req=https.request(c.url,{method:'POST',agent:false,rejectUnauthorized:true,minVersion:'TLSv1.3',
   ca:fs.readFileSync(c.ca),cert:fs.readFileSync(c.cert),key:fs.readFileSync(c.key),
   signal:signal?AbortSignal.any([signal,timeout]):timeout,
   headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
   if(res.statusCode!==200){res.destroy();reject(Error('Paid runner rejected execution'));return;}
   let size=0;const chunks:Buffer[]=[];
   res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>1048576+4096){res.destroy();reject(Error('Runner output too large'));}else chunks.push(chunk);});
   res.on('error',reject);res.on('aborted',()=>reject(Error('Runner disconnected')));
   res.on('end',()=>{try{const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!Array.isArray(r.items))throw Error();resolve(r.items);}catch{reject(Error('Invalid runner result'));}});
  });
  req.on('error',reject);req.end(body);
 });
}
