import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export type RuntimeRole = 'scheduler' | 'worker';
export type RuntimePulse = {role:RuntimeRole;release:string;state:'ok'|'error';at:number};
const directory=()=>process.env.A2U_RUNTIME_HEARTBEAT_DIR||'/app/logs';
const file=(role:RuntimeRole)=>path.join(directory(),'runtime-'+role+'.json');
export function pulseFresh(p:unknown,role:RuntimeRole,release:string,now=Date.now(),maxAgeMs=90000):boolean{
 if(!p||typeof p!=='object')return false;
 const x=p as Partial<RuntimePulse>;
 return x.role===role&&x.release===release&&!!release&&x.state==='ok'&&typeof x.at==='number'&&Number.isFinite(x.at)&&x.at<=now&&now-x.at<=maxAgeMs;
}
export async function writeRuntimePulse(role:RuntimeRole,state:'ok'|'error'){
 const target=file(role),tmp=target+'.'+crypto.randomUUID();
 const pulse:RuntimePulse={role,release:process.env.A2U_SOURCE_COMMIT||'',state,at:Date.now()};
 try{await fs.writeFile(tmp,JSON.stringify(pulse),{mode:0o600,flag:'wx'});await fs.rename(tmp,target);}
 finally{await fs.unlink(tmp).catch(()=>{});}
}
export async function readRuntimePulse(role:RuntimeRole){
 try{
  const p=JSON.parse(await fs.readFile(file(role),'utf8'));
  return {fresh:pulseFresh(p,role,process.env.A2U_SOURCE_COMMIT||''),lastAt:typeof p.at==='number'&&Number.isFinite(p.at)?new Date(p.at).toISOString():null};
 }catch{return {fresh:false,lastAt:null};}
}
