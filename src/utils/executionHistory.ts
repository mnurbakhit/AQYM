export function newestExecutions<T extends {id:string;startedAt:string;workflowId:string}>(records:T[],workflowId?:string):T[]{
 return records.filter(r=>!workflowId||r.workflowId===workflowId).slice().sort((a,b)=>{
 const ta=Date.parse(a.startedAt),tb=Date.parse(b.startedAt);
 return (Number.isFinite(tb)?tb:0)-(Number.isFinite(ta)?ta:0)||b.id.localeCompare(a.id);
 });
}
export function executionTimestamp(value:string):string{
 const date=new Date(value);
 return Number.isFinite(date.getTime())?date.toISOString().replace('T',' ').replace(/\.\d{3}Z$/,' UTC'):'Unknown timestamp';
}

type HistoryRun={id:string;workflowId:string;mode:string;startedAt:string;status:string;nodeResults:Record<string,{status:string}>};
/** A later successful execution is evidence of recovery at that time, not live health. */
export function laterSuccessfulNodeRun<T extends HistoryRun>(records:T[],selected:T,nodeId:string):T|undefined{
 const time=Date.parse(selected.startedAt);
 if(!Number.isFinite(time)||selected.nodeResults[nodeId]?.status!=='error')return undefined;
 return newestExecutions(records,selected.workflowId).find(r=>r.id!==selected.id&&r.mode===selected.mode&&r.status==='success'&&r.nodeResults[nodeId]?.status==='success'&&Date.parse(r.startedAt)>time);
}
export function isJavaScriptRuntimePolicyError(message:string|undefined):boolean{
 return /(?:^|:\s*)(?:An active verified paid Usage Plan is required for custom JavaScript execution\.|Dedicated JavaScript Runner is not configured\.|JavaScript Code nodes are currently disabled by the Super Admin\.|JavaScript execution is not granted to this workspace\.)/i.test(message??'');
}
