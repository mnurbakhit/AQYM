import React,{useEffect,useState} from 'react';
type Job={id:string;workflowId:string;mode:string;status:string;attempts:number;maxAttempts:number;runAfter:string;createdAt:string;updatedAt:string;completedAt:string|null;cancellable:boolean};
export function ExecutionQueuePanel({token,workflowId}:{token:string;workflowId?:string}){
 const [jobs,setJobs]=useState<Job[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState<string|null>(null),[revision,setRevision]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();let inFlight=false;
  async function refresh(){
   if(inFlight||controller.signal.aborted||document.visibilityState==='hidden')return;
   inFlight=true;
   try{
    const r=await fetch('/api/workspace/queue'+(workflowId?'?workflowId='+encodeURIComponent(workflowId):''),{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:controller.signal});
    if(!r.ok)throw Error('Queue unavailable (HTTP '+r.status+').');
    const data=await r.json();
    if(!controller.signal.aborted){setJobs(Array.isArray(data.jobs)?data.jobs:[]);setError('');}
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Queue unavailable.');}
   finally{inFlight=false;if(!controller.signal.aborted)setLoading(false);}
  }
  void refresh();const timer=window.setInterval(refresh,15000);
  return()=>{controller.abort();window.clearInterval(timer);};
 },[token,workflowId,revision]);
 const cancel=async(id:string)=>{
  if(busy||!window.confirm('Cancel this queued job before dispatch? This does not stop an already running workflow.'))return;
  setBusy(id);
  try{
   const r=await fetch('/api/workspace/queue/'+encodeURIComponent(id)+'/cancel',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Requested-With':'A2U'},signal:AbortSignal.timeout(10000)});
   if(!r.ok)throw Error(r.status===409?'Job already dispatched or finished.':'Cancellation failed (HTTP '+r.status+').');
   setJobs(old=>old.map(j=>j.id===id?{...j,status:'cancelled',cancellable:false}:j));setError('');
  }catch(e){setError(e instanceof Error?e.message:'Cancellation failed.');}
  finally{setBusy(null);}
 };
 return <section className="shrink-0 border-b border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] px-4 py-3">
  <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">Persistent execution queue</h2><button type="button" className="text-xs border rounded px-2 py-1" onClick={()=>setRevision(v=>v+1)}>Refresh</button></div>
  <p className="text-xs text-slate-500 mt-1">Your latest 100 jobs. Queued cancellation is safe only before dispatch. Background execution requires an enabled server worker; browser tests are recorded in history.</p>
  {error&&<p role="alert" className="text-xs text-red-500 mt-2">{error}</p>}
  {loading?<p className="text-xs mt-2">Loading queue…</p>:jobs.length===0?<p className="text-xs mt-2">No persistent jobs.</p>:
  <div className="max-h-52 overflow-auto mt-2"><table className="w-full text-xs text-left"><thead><tr><th className="py-1">Workflow / trigger</th><th>Status</th><th>Attempts</th><th>Scheduled</th><th>Action</th></tr></thead><tbody>{jobs.map(j=><tr key={j.id} className="border-t border-slate-200 dark:border-[#262D3D]"><td className="py-2 break-all">{j.workflowId}<span className="block text-slate-500">{j.mode}</span></td><td>{j.status}</td><td>{j.attempts}/{j.maxAttempts}</td><td>{new Date(j.runAfter).toLocaleString()}</td><td>{j.cancellable&&<button type="button" disabled={busy!==null} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void cancel(j.id)}>{busy===j.id?'Cancelling…':'Cancel'}</button>}</td></tr>)}</tbody></table></div>}
 </section>;
}
