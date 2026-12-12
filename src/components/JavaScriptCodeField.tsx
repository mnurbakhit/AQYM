import React,{useEffect,useState} from 'react';
type Props={value:string;onChange:(v:string)=>void;readOnly?:boolean};
export function JavaScriptCodeField(props:Props){
 const [advanced,setAdvanced]=useState(false),[Editor,setEditor]=useState<React.ComponentType<Props>|null>(null),[error,setError]=useState(false);
 useEffect(()=>{
  if(!advanced||Editor)return;
  let active=true;setError(false);
  import('./MonacoJavaScriptEditor').then(m=>{if(active)setEditor(()=>m.default);}).catch(()=>{if(active)setError(true);});
  return()=>{active=false;};
 },[advanced,Editor]);
 return <div className="space-y-2">
  <div className="flex items-center justify-between gap-2"><label className="flex items-center gap-2 text-xs">Editor<select aria-label="JavaScript editor mode" value={advanced?'monaco':'default'} onChange={e=>setAdvanced(e.target.value==='monaco')} className="rounded border bg-white dark:bg-[#0D1017] px-2 py-1"><option value="default">Default Editor</option><option value="monaco">Monaco Editor</option></select></label><span className="text-[11px] text-slate-500">Editing only · execution stays in secure server sandbox</span></div>
  {advanced&&Editor?<Editor {...props}/>:<><textarea aria-label="JavaScript source" rows={14} spellCheck={false} readOnly={props.readOnly} value={props.value} onChange={e=>props.onChange(e.target.value)} className="w-full p-3 text-xs font-mono leading-relaxed bg-[#0D1017] text-slate-100 border border-slate-200 dark:border-[#262D3D] rounded-lg focus:outline-none focus:border-[#2563EB]"/>
  {advanced&&<p className="text-xs text-slate-500" role="status">{error?'Monaco unavailable; using plain editor. Select Default Editor and then Monaco Editor to retry.':'Loading local Monaco editor…'}</p>}</>}
 </div>;
}
