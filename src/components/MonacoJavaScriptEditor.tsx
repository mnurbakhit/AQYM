import React,{useEffect,useRef,useState} from 'react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import 'monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';
import type {editor} from 'monaco-editor';
type Props={value:string;onChange:(v:string)=>void;readOnly?:boolean};
// Vite emits a same-origin worker. Never load editor code from a public CDN.
(globalThis as typeof globalThis & {MonacoEnvironment?:{getWorker:()=>Worker}}).MonacoEnvironment={getWorker:()=>new EditorWorker()};
export default function MonacoJavaScriptEditor({value,onChange,readOnly}:Props){
 const host=useRef<HTMLDivElement>(null),model=useRef<editor.ITextModel|null>(null),instance=useRef<editor.IStandaloneCodeEditor|null>(null);
 const latest=useRef({value,onChange,readOnly});latest.current={value,onChange,readOnly};
 const syncing=useRef(false);const [failed,setFailed]=useState(false);
 useEffect(()=>{
  if(!host.current)return;
  let listener:{dispose:()=>void}|undefined;
  try{
   const m=monaco.editor.createModel(latest.current.value,'javascript');model.current=m;
   const ed=monaco.editor.create(host.current,{model:m,theme:'vs-dark',automaticLayout:true,fontSize:13,
    lineNumbers:'on',wordWrap:'on',tabSize:2,minimap:{enabled:false},scrollBeyondLastLine:false,
    ariaLabel:'JavaScript Monaco editor',readOnly:latest.current.readOnly??false,
    quickSuggestions:false,wordBasedSuggestions:'off',contextmenu:false});
   instance.current=ed;
   listener=m.onDidChangeContent(()=>{if(!syncing.current)latest.current.onChange(m.getValue());});
  }catch{instance.current?.dispose();model.current?.dispose();instance.current=null;model.current=null;setFailed(true);}
  return()=>{listener?.dispose();instance.current?.dispose();model.current?.dispose();instance.current=null;model.current=null;};
 },[]);
 useEffect(()=>{
  const m=model.current;if(m&&m.getValue()!==value){syncing.current=true;try{m.setValue(value);}finally{syncing.current=false;}}
 },[value]);
 useEffect(()=>instance.current?.updateOptions({readOnly:readOnly??false}),[readOnly]);
 return failed?<><p role="alert" className="text-xs text-amber-500">Monaco could not initialize. Plain editor remains available.</p><textarea aria-label="JavaScript source" rows={14} readOnly={readOnly} value={value} onChange={e=>onChange(e.target.value)} className="w-full bg-[#0D1017] text-slate-100 p-3 font-mono text-xs rounded"/></>:<div data-testid="monaco-js-editor" ref={host} className="h-80 w-full min-w-0 border rounded overflow-hidden dark:border-[#262D3D]"/>;
}
