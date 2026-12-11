import os from 'node:os';
import fs from 'node:fs';
import {localSandboxStatus,localSandboxHealthy} from './serverLocalSandbox.ts';
import {getQueueStats} from './serverQueue.ts';
import {hasSqlConfig} from './src/db/index.ts';
export async function getRuntimeOverview(){
 const local=localSandboxStatus();
 const [queue,healthy]=await Promise.all([getQueueStats().catch(()=>null),local.configured?localSandboxHealthy():Promise.resolve(false)]);
 let disk:null|{totalBytes:number;availableBytes:number}=null;
 try{const stat=fs.statfsSync('/app/.flowcraft-data');disk={totalBytes:stat.blocks*stat.bsize,availableBytes:stat.bavail*stat.bsize};}catch{}
 const memory=process.memoryUsage();
 return {release:process.env.A2U_SOURCE_COMMIT||null,uptimeSeconds:Math.floor(process.uptime()),scope:'application process and visible filesystem; not host-wide CPU or RAM utilization',
 sandbox:{...local,healthy},postgres:{configured:hasSqlConfig(),queueReadable:queue!==null},queue,
 process:{rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,heapTotalBytes:memory.heapTotal,loadAverage1m:os.loadavg()[0],visibleCpuCount:os.availableParallelism()},disk,backup:{status:'operator_verification_required'},checkedAt:new Date().toISOString()};
}
