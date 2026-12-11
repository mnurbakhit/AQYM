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
