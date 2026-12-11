import {useEffect,useState} from 'react';
type Overview={background?:{scheduler?:{fresh:boolean;lastAt:string|null};worker?:{fresh:boolean;lastAt:string|null};inlineSchedulerEnabled:boolean;inlineWorkerEnabled:boolean;trustedOnly:boolean;externalHealthVerified:boolean;nextDue:string|null;lastEnqueued:string|null;lastCompleted:string|null};release:string|null;uptimeSeconds:number;scope:string;checkedAt:string;sandbox:{enabled:boolean;approved:boolean;configured:boolean;healthy:boolean;reason:string};postgres:{configured:boolean;queueReadable:boolean};queue:{queued:number;running:number;completed:number;failed:number;activeSchedules:number}|null;process:{rssBytes:number;heapUsedBytes:number;heapTotalBytes:number;loadAverage1m:number;visibleCpuCount:number};disk:{totalBytes:number;availableBytes:number}|null;backup:{status:string}};
const time=(v:string|null|undefined)=>v?new Date(v).toLocaleString():'No recorded activity';
const mib=(v:number)=>Math.round(v/1048576).toLocaleString()+' MiB';
export function RuntimeOverviewCard({token}:{token:string}){
 const [data,setData]=useState<Overview|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  const c=new AbortController();let active=false;setData(null);setError('');
  const refresh=async()=>{if(active||c.signal.aborted)return;active=true;try{const r=await fetch('/api/admin/runtime-overview',{headers:{Authorization:'Bearer '+token},signal:c.signal,cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);const d=await r.json();if(!c.signal.aborted){setData(d);setError('');}}catch{if(!c.signal.aborted)setError('Runtime status unavailable. Last snapshot may be stale.');}finally{active=false;}};
  void refresh();const timer=window.setInterval(refresh,15000);return()=>{c.abort();window.clearInterval(timer)};
 },[token]);
 return <section aria-label="Runtime overview" className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] p-4 space-y-3">
  <h2 className="font-semibold text-sm">Production Runtime</h2>
  {error&&<p role="alert" className="text-xs text-amber-600">{error}</p>}
  {data?<><p className="text-xs text-slate-500">Release {data.release?.slice(0,12)||'unknown'} · checked {new Date(data.checkedAt).toLocaleTimeString()}</p>
  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">{[
   ['Sandbox',data.sandbox.healthy?'Healthy':data.sandbox.reason==='configured'?'Unreachable / busy':data.sandbox.reason],
   ['PostgreSQL',data.postgres.configured&&data.postgres.queueReadable?'Reachable':'Unavailable / not configured'],
   ['App RSS',mib(data.process.rssBytes)],['App heap',mib(data.process.heapUsedBytes)],
   ['Visible disk free',data.disk?mib(data.disk.availableBytes):'Unknown'],['1m load (OS)',data.process.loadAverage1m.toFixed(2)],
   ['Queue pending / running',data.queue?data.queue.queued+' / '+data.queue.running:'Unknown'],
   ['Queue completed / failed',data.queue?data.queue.completed+' / '+data.queue.failed:'Unknown']
  ].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 dark:border-[#262D3D] p-2"><div className="text-slate-500">{label}</div><div className="font-semibold break-words">{value}</div></div>)}</div>
  {data.background&&<div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">{[
   ['Inline scheduler',data.background.inlineSchedulerEnabled?'Configured on':'Disabled'],
   ['Inline worker',data.background.inlineWorkerEnabled?'Configured on':'Disabled'],
   ['Dedicated runtime',data.background.externalHealthVerified?'Recent successful polls':'Health not verified'],
   ['Scheduler last poll',time(data.background.scheduler?.lastAt)],
   ['Worker last poll',time(data.background.worker?.lastAt)],
   ['Trusted-only setting',data.background.trustedOnly?'Enabled':'Not set'],
   ['Active schedules',String(data.queue?.activeSchedules??'Unknown')],
   ['Next stored due time',time(data.background.nextDue)],
   ['Last enqueue',time(data.background.lastEnqueued)],
   ['Last completed scheduled job',time(data.background.lastCompleted)]
  ].map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 dark:border-[#262D3D] p-2"><div className="text-slate-500">{label}</div><div className="font-semibold break-words">{value}</div></div>)}</div>}
  <p className="text-[11px] text-slate-500">{data.scope}. Backup verification: use host release logs; not inferred from API health. Background queue may be disabled.</p></>:<p className="text-xs text-slate-500">Checking runtime…</p>}
 </section>;
}
