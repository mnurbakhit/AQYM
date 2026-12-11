import fs from 'node:fs';
import http from 'node:http';
const socketPath='/run/a2u-sandbox/runner.sock';
function token(){return process.env.A2U_LOCAL_SANDBOX_TOKEN||'';}
export function localSandboxStatus(){
 const enabled=process.env.A2U_LOCAL_SANDBOX_ENABLED==='true',approved=process.env.A2U_LOCAL_SANDBOX_APPROVED==='true';
 const credentialReady=token().length>=32&&token()!==process.env.A2U_ISOLATED_JS_RUNNER_TOKEN&&token()!==process.env.A2U_PAID_JS_RUNNER_TOKEN;
 let socketReady=false;
 try{socketReady=fs.lstatSync(socketPath).isSocket();}catch{}
 const reason=!enabled?'disabled':!approved?'approval_required':!credentialReady?'credential_missing_or_invalid':!socketReady?'socket_missing':'configured';
 return {enabled,approved,credentialReady,socketReady,configured:reason==='configured',reason};
}
export function localSandboxConfigured():boolean {return localSandboxStatus().configured;}
async function request(path:string,body?:string,signal?:AbortSignal):Promise<any>{
 if(!localSandboxConfigured())throw Error('Local sandbox unavailable');
 const timeout=AbortSignal.timeout(5500);
 return new Promise((resolve,reject)=>{
  const req=http.request({socketPath,path,method:body?'POST':'GET',agent:false,signal:signal?AbortSignal.any([signal,timeout]):timeout,
   headers:{Authorization:'Bearer '+token(),...(body?{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}:{})}},res=>{
   if(res.statusCode!==200){res.destroy();reject(Error('Local sandbox rejected execution'));return;}
   const chunks:Buffer[]=[];let size=0;
   res.on('data',(c:Buffer)=>{size+=c.length;if(size>1048576+4096){res.destroy();reject(Error('Sandbox output too large'));}else chunks.push(c);});
   res.on('error',reject);res.on('aborted',()=>reject(Error('Sandbox disconnected')));
   res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{reject(Error('Invalid sandbox response'));}});
  });req.on('error',reject);req.end(body);
 });
}
export async function localSandboxHealthy():Promise<boolean>{
 try{const r=await request('/health');return r.ok===true&&r.mode==='local-seccomp-v1'&&r.maxActive===1;}catch{return false;}
}
export async function executeLocalSandbox(code:unknown,items:unknown,signal?:AbortSignal):Promise<unknown[]>{
 if(typeof code!=='string'||Buffer.byteLength(code)>32768||!Array.isArray(items))throw Error('Invalid code or items');
 const body=JSON.stringify({code,items});if(Buffer.byteLength(body)>1048576)throw Error('Sandbox input too large');
 const r=await request('/execute',body,signal);if(!Array.isArray(r.items))throw Error('Invalid sandbox output');
 return r.items;
}
