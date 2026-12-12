import React, {useMemo} from 'react';
type Props={value:string;onChange:(v:string)=>void;readOnly?:boolean};
// Lexical highlighting only: React escapes every token; never evaluate source.
export function highlightJavaScript(source:string){
 const pattern=/(\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?|`(?:\\[\s\S]|[^`\\])*`?|\b(?:const|let|var|function|return|if|else|for|while|async|await|throw|try|catch|new|class|import|export|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|[+*=!<>%&|?:-]+)/g;
 const tokens:{text:string;color:string}[]=[];let end=0;
 for(const m of source.matchAll(pattern)){
  const i=m.index??0,t=m[0];
  if(i>end)tokens.push({text:source.slice(end,i),color:'inherit'});
  tokens.push({text:t,color:t.startsWith('/')?'#94a3b8':/^["'`]/.test(t)?'#86efac':/^\d/.test(t)?'#fbbf24':/^[a-z]/.test(t)?'#c4b5fd':'#7dd3fc'});
  end=i+t.length;
 }
 if(end<source.length)tokens.push({text:source.slice(end),color:'inherit'});
 return tokens;
}
export function JavaScriptCodeField({value,onChange,readOnly}:Props){
 const tokens=useMemo(()=>value.length<=100000?highlightJavaScript(value):[{text:value,color:'inherit'}],[value]);
 return <div className="space-y-2">
 <label className="block text-xs font-semibold">Default JavaScript Editor</label>
 <textarea aria-label="JavaScript source" rows={14} spellCheck={false} readOnly={readOnly} value={value} onChange={e=>onChange(e.target.value)} className="w-full p-3 text-xs font-mono leading-relaxed bg-[#0D1017] text-slate-100 border border-slate-200 dark:border-[#262D3D] rounded-lg focus:outline-none focus:border-[#2563EB]"/>
 <details open><summary className="cursor-pointer text-xs font-medium">Syntax preview</summary><pre aria-label="Highlighted JavaScript preview" className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#0D1017] text-slate-100 p-3 text-xs font-mono">{tokens.map((t,i)=><span key={i} style={{color:t.color}}>{t.text}</span>)}</pre></details>
 <p className="text-xs text-slate-500">Editing only · execution stays in secure server sandbox.</p>
 </div>;
}
