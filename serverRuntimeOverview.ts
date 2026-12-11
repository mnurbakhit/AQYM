import os from 'node:os';
import {readRuntimePulse} from './serverRuntimeHeartbeat.ts';
import fs from 'node:fs';
import {localSandboxStatus,localSandboxHealthy} from './serverLocalSandbox.ts';
import {getQueueStats} from './serverQueue.ts';
import {hasSqlConfig,getPool} from './src/db/index.ts';
export async function getRuntimeOverview(){
 const local=localSandboxStatus();
 const [queue,healthy]=await Promise.all([getQueueStats().catch(()=>null),local.configured?localSandboxHealthy():Promise.resolve(false)]);
 let disk:null|{totalBytes:number;availableBytes:number}=null;
 try{const stat=fs.statfsSync('/app/.flowcraft-data');disk={totalBytes:stat.blocks*stat.bsize,availableBytes:stat.bavail*stat.bsize};}catch{}
 const activity=hasSqlConfig()?await getPool().query("SELECT (SELECT min(next_run_at) FROM a2u_schedules WHERE active) AS next_due,(SELECT max(last_run_at) FROM a2u_schedules WHERE active) AS last_enqueued,(SELECT max(completed_at) FROM a2u_execution_jobs WHERE mode='schedule' AND status='completed') AS last_completed").then(r=>r.rows[0]).catch(()=>null):null;
 const [scheduler,worker]=await Promise.all([readRuntimePulse('scheduler'),readRuntimePulse('worker')]);
 const background={scheduler,worker,inlineSchedulerEnabled:process.env.A2U_DISABLE_INLINE_SCHEDULER!=='true',inlineWorkerEnabled:process.env.A2U_DISABLE_INLINE_WORKER!=='true',trustedOnly:process.env.A2U_BACKGROUND_TRUSTED_ONLY==='true',externalHealthVerified:scheduler.fresh&&worker.fresh,nextDue:activity?.next_due??null,lastEnqueued:activity?.last_enqueued??null,lastCompleted:activity?.last_completed??null};
 const memory=process.memoryUsage();
 return {release:process.env.A2U_SOURCE_COMMIT||null,uptimeSeconds:Math.floor(process.uptime()),scope:'application process and visible filesystem; not host-wide CPU or RAM utilization',
 background,sandbox:{...local,healthy},postgres:{configured:hasSqlConfig(),queueReadable:queue!==null},queue,
 process:{rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,heapTotalBytes:memory.heapTotal,loadAverage1m:os.loadavg()[0],visibleCpuCount:os.availableParallelism()},disk,backup:{status:'operator_verification_required'},checkedAt:new Date().toISOString()};
}
