import React,{useState} from 'react';
import type {DataItem} from '../types/workflow';
import {resolveExpression} from '../engine/executor';
export function ExpressionField({label,value,onChange,items,readOnly}:{label:string;value:string;onChange:(v:string)=>void;items:DataItem[];readOnly?:boolean}){
 const [index,setIndex]=useState(0),[preview,setPreview]=useState(false);
 const actualIndex=Math.min(index,Math.max(0,items.length-1));const item=items[actualIndex];
 const keys=item&&item.json&&typeof item.json==='object'?Object.keys(item.json).filter(k=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)&&!['__proto__','constructor','prototype'].includes(k)).slice(0,20):[];
 let output='';
 if(preview&&item){
  try{
   // Existing allowlisted resolver, not eval/Function; cross-node outputs are not available in this preview.
   const result=resolveExpression(value,item,actualIndex,Object.create(null));
   output=(JSON.stringify(result,null,2)??'undefined').slice(0,4000);
  }catch(e){output=e instanceof Error?e.message:'Expression unavailable';}
 }
 const insert=(expression:string)=>onChange(value+expression);
 return <div className="space-y-1.5"><label className="block text-xs font-medium">{label}<input aria-label={label} value={value} readOnly={readOnly} onChange={e=>onChange(e.target.value)} className="block mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#0D1017]" placeholder="{{ $json.field }}"/></label>
 <div className="flex flex-wrap gap-1">{['$json','$itemIndex','$now',...keys.map(k=>'$json.'+k)].map(expr=><button key={expr} type="button" disabled={readOnly} className="text-[10px] border rounded px-1.5 py-1 disabled:opacity-50" onClick={()=>insert('{{ '+expr+' }}')}>{expr}</button>)}</div>
 <div className="flex items-center gap-2"><button type="button" className="text-xs rounded border px-2 py-1" aria-expanded={preview} onClick={()=>setPreview(v=>!v)}>{preview?'Hide preview':'Preview expression'}</button>{items.length>1&&<label className="text-xs">Item <input aria-label="Input item number" type="number" min={1} max={items.length} value={actualIndex+1} onChange={e=>setIndex(Math.max(0,Math.min(items.length-1,Number(e.target.value||1)-1)))} className="w-16 rounded border p-1 bg-transparent"/></label>}</div>
 {preview&&<div className="rounded bg-slate-100 dark:bg-[#10151F] p-2 text-xs"><p className="text-slate-500 mb-1">Recorded input preview only; no workflow execution or cross-node context.</p><pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words">{item?output:'Run upstream nodes first to collect input.'}</pre></div>}
 </div>;
}
