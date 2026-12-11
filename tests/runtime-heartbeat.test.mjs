import test from 'node:test';
import assert from 'node:assert/strict';
import {pulseFresh,writeRuntimePulse,readRuntimePulse} from '../serverRuntimeHeartbeat.ts';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
test('heartbeat rejects stale, wrong release, wrong role, failed and future polls',()=>{
 const now=100000, p={role:'scheduler',release:'abc',state:'ok',at:now-5000};
 assert.equal(pulseFresh(p,'scheduler','abc',now),true);
 for(const x of [{...p,at:now-90001},{...p,release:'old'},{...p,role:'worker'},{...p,state:'error'},{...p,at:now+1},{...p,at:NaN},null])assert.equal(pulseFresh(x,'scheduler','abc',now),false);
});
test('atomic pulse persists and missing or failed pulse is not healthy',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'a2u-pulse-'));
 const prevDir=process.env.A2U_RUNTIME_HEARTBEAT_DIR,prevRelease=process.env.A2U_SOURCE_COMMIT;
 process.env.A2U_RUNTIME_HEARTBEAT_DIR=dir;process.env.A2U_SOURCE_COMMIT='test-release';
 try{
  assert.equal((await readRuntimePulse('worker')).fresh,false);
  await writeRuntimePulse('worker','ok');
  assert.equal((await readRuntimePulse('worker')).fresh,true);
  await writeRuntimePulse('worker','error');
  assert.equal((await readRuntimePulse('worker')).fresh,false);
 }finally{
  if(prevDir===undefined)delete process.env.A2U_RUNTIME_HEARTBEAT_DIR;else process.env.A2U_RUNTIME_HEARTBEAT_DIR=prevDir;
  if(prevRelease===undefined)delete process.env.A2U_SOURCE_COMMIT;else process.env.A2U_SOURCE_COMMIT=prevRelease;
  await fs.rm(dir,{recursive:true,force:true});
 }
});
