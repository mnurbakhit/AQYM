import type {Workflow,WorkflowNode,WorkflowEdge,WorkflowGroup} from '../types/workflow.ts';
export type Graph={nodes:WorkflowNode[];edges:WorkflowEdge[];groups:WorkflowGroup[]};
export type Frame={graph:Graph;signature:string;at:number};
export type History={frames:Frame[];cursor:number};
const MAX_FRAMES=30,MAX_CHARS=2_000_000;
export function captureGraph(w:Pick<Workflow,'nodes'|'edges'|'groups'>):Frame{
 const signature=JSON.stringify({nodes:w.nodes,edges:w.edges,groups:w.groups??[]});
 return {graph:JSON.parse(signature),signature,at:Date.now()};
}
export function initialHistory(frame:Frame):History{return {frames:[frame],cursor:0};}
export function recordGraph(h:History,frame:Frame):History{
 if(h.frames[h.cursor]?.signature===frame.signature)return h;
 const frames=[...h.frames.slice(0,h.cursor+1),frame];
 let size=frames.reduce((n,x)=>n+x.signature.length,0);
 while(frames.length>1&&(frames.length>MAX_FRAMES||size>MAX_CHARS)){size-=frames.shift()!.signature.length;}
 return {frames,cursor:frames.length-1};
}
export function moveHistory(h:History,delta:-1|1):History{
 const cursor=h.cursor+delta;
 return cursor>=0&&cursor<h.frames.length?{...h,cursor}:h;
}
export function copyGraph(w:Pick<Workflow,'nodes'|'edges'>,ids:string[]):Pick<Graph,'nodes'|'edges'>{
 const chosen=new Set(ids),nodes=w.nodes.filter(n=>chosen.has(n.id));
 const present=new Set(nodes.map(n=>n.id));
 return JSON.parse(JSON.stringify({nodes,edges:w.edges.filter(e=>present.has(e.source)&&present.has(e.target))}));
}
export function pasteGraph(clip:Pick<Graph,'nodes'|'edges'>,id:()=>string,offset=40):Pick<Graph,'nodes'|'edges'>{
 const copy=JSON.parse(JSON.stringify(clip)) as typeof clip;
 const ids=new Map(copy.nodes.map(n=>[n.id,id()]));
 return {nodes:copy.nodes.map(n=>({...n,id:ids.get(n.id)!,position:{x:n.position.x+offset,y:n.position.y+offset}})),edges:copy.edges.filter(e=>ids.has(e.source)&&ids.has(e.target)).map(e=>({...e,id:id(),source:ids.get(e.source)!,target:ids.get(e.target)!}))};
}
