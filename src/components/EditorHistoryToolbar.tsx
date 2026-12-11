import React,{useEffect,useRef,useState} from 'react';
import {Undo2,Redo2,Copy,ClipboardPaste,History as HistoryIcon} from 'lucide-react';
import type {Workflow} from '../types/workflow';
import {captureGraph,initialHistory,recordGraph,moveHistory,copyGraph,pasteGraph,type Graph,type History} from '../utils/editorHistory';
export function EditorHistoryToolbar({workflow,selection,dragging,disabled,onApply,onSelect}:{workflow:Workflow;selection:string[];dragging:boolean;disabled:boolean;onApply:(g:Graph)=>void;onSelect:(ids:string[])=>void}){
 const [history,setHistory]=useState<History>(()=>initialHistory(captureGraph(workflow)));
 const current=useRef(history);const clip=useRef<Pick<Graph,'nodes'|'edges'>|null>(null);
 const [copied,setCopied]=useState(0),[show,setShow]=useState(false);
 const expected=useRef<string|null>(null),pasteCount=useRef(0);
 const commit=(next:History)=>{current.current=next;setHistory(next);};
 useEffect(()=>{
  if(dragging)return;
  const frame=captureGraph(workflow);
  if(expected.current===frame.signature){expected.current=null;return;}
  expected.current=null;
  const next=recordGraph(current.current,frame);
  if(next!==current.current)commit(next);
 },[workflow.nodes,workflow.edges,workflow.groups,dragging]);
 const sync=()=>{const frame=captureGraph(workflow);const h=recordGraph(current.current,frame);if(h!==current.current)commit(h);return h;};
 const restore=(next:History)=>{
  if(disabled||dragging||next===current.current)return;
  const frame=next.frames[next.cursor];
  expected.current=frame.signature;commit(next);onApply(JSON.parse(frame.signature));onSelect([]);
 };
 const undo=()=>{const h=sync();restore(moveHistory(h,-1));};
 const redo=()=>{const h=sync();restore(moveHistory(h,1));};
 const copy=()=>{const c=copyGraph(workflow,selection);if(!c.nodes.length)return;clip.current=c;pasteCount.current=0;setCopied(c.nodes.length);};
 const paste=()=>{if(disabled||dragging||!clip.current)return;const g=pasteGraph(clip.current,()=> 'editor_'+crypto.randomUUID(),40*++pasteCount.current);onApply({nodes:[...workflow.nodes,...g.nodes],edges:[...workflow.edges,...g.edges],groups:workflow.groups??[]});onSelect(g.nodes.map(n=>n.id));};
 const cls='inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs border border-slate-200 dark:border-[#2B3345] hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40';
 return <div className="flex items-center flex-wrap gap-1 rounded-lg bg-white dark:bg-[#171C27] p-1 shadow-sm" onMouseDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
  <button type="button" title="Undo graph edit" aria-label="Undo graph edit" className={cls} disabled={disabled||dragging||history.cursor===0} onClick={undo}><Undo2 size={14}/></button>
  <button type="button" title="Redo graph edit" aria-label="Redo graph edit" className={cls} disabled={disabled||dragging||history.cursor===history.frames.length-1} onClick={redo}><Redo2 size={14}/></button>
  <button type="button" title="Copy selected nodes inside this editor" className={cls} disabled={!selection.length||dragging} onClick={copy}><Copy size={14}/> Copy</button>
  <button type="button" title="Paste local graph selection" className={cls} disabled={disabled||dragging||!copied} onClick={paste}><ClipboardPaste size={14}/> Paste{copied?' ('+copied+')':''}</button>
  <div className="relative"><button type="button" aria-expanded={show} className={cls} onClick={()=>setShow(v=>!v)}><HistoryIcon size={14}/> History</button>
  {show&&<div className="absolute right-0 top-full mt-1 w-64 max-h-60 overflow-auto rounded-lg border bg-white dark:bg-[#171C27] dark:border-[#2B3345] p-2 shadow-xl z-40">
   <p className="text-xs text-slate-500 mb-2">This editor session only. Restores graph, not publishing or execution state.</p>
   {history.frames.map((frame,i)=><button type="button" key={i} disabled={disabled||dragging||i===history.cursor} className="block w-full text-left text-xs py-2 border-b dark:border-[#2B3345] disabled:opacity-50" onClick={()=>{const h=sync();if(h.frames[i]?.signature!==frame.signature)return;if(window.confirm('Restore this graph revision? Current publishing status is unchanged.'))restore({...h,cursor:i});setShow(false);}}>{i+1}. {new Date(frame.at).toLocaleTimeString()} · {frame.graph.nodes.length} nodes {i===history.cursor?'(current)':''}</button>)}
  </div>}</div>
 </div>;
}
