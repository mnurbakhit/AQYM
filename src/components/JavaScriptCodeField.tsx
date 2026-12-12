import React, {useMemo,useRef,useState,useLayoutEffect} from 'react';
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
 const input=useRef<HTMLTextAreaElement>(null), paint=useRef<HTMLPreElement>(null), gutter=useRef<HTMLDivElement>(null);
 const [tabIndent,setTabIndent]=useState(false);
 const [position,setPosition]=useState({line:1,column:1});
 const sync=()=>{
  const el=input.current;if(!el)return;
  if(paint.current){paint.current.scrollTop=el.scrollTop;paint.current.scrollLeft=el.scrollLeft;}
  if(gutter.current)gutter.current.scrollTop=el.scrollTop;
  const before=el.value.slice(0,el.selectionStart), lines=before.split('\n');
  setPosition({line:lines.length,column:lines[lines.length-1].length+1});
 };
 useLayoutEffect(sync,[value]);
 const metrics:React.CSSProperties={fontFamily:'ui-monospace, SFMono-Regular, Consolas, monospace',fontSize:13,lineHeight:'22px',letterSpacing:'normal',tabSize:2,padding:'12px',margin:0,border:0,whiteSpace:'pre',overflowWrap:'normal',boxSizing:'border-box'};
 return <div className="space-y-2">
 <div className="flex items-center justify-between text-xs"><span className="font-semibold">Default JavaScript Editor</span><label className="flex items-center gap-1"><input type="checkbox" checked={tabIndent} onChange={e=>setTabIndent(e.target.checked)}/> Tab indents</label></div>
 <div className="flex h-80 min-w-0 overflow-hidden rounded-lg border border-slate-600 bg-[#0D1017] text-slate-100 focus-within:border-blue-500">
 <div ref={gutter} aria-hidden="true" className="shrink-0 overflow-hidden text-right text-slate-400 select-none" style={{...metrics,paddingRight:8,paddingLeft:8}}>{value.split('\n').map((_,i)=><div key={i}>{i+1}</div>)}</div>
 <div className="relative flex-1 min-w-0">
 <pre ref={paint} aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden" style={metrics}>{tokens.map((t,i)=><span key={i} style={{color:t.color}}>{t.text}</span>)}{'\n'}</pre>
 <textarea ref={input} aria-label="JavaScript source" aria-description="Enable Tab indents to indent code; disable it to navigate with Tab." wrap="off" spellCheck={false} readOnly={readOnly} value={value} onChange={e=>{onChange(e.target.value);sync();}} onScroll={sync} onSelect={sync} onKeyUp={sync} onClick={sync}
 onKeyDown={e=>{
  if(readOnly||e.nativeEvent.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.key==='Tab'&&tabIndent){
   const el=e.currentTarget,start=el.selectionStart,end=el.selectionEnd;
   const first=el.value.lastIndexOf('\n',start-1)+1;
   const last=end>start&&el.value[end-1]==='\n'?end-1:end;
   const blockEnd=el.value.indexOf('\n',last);
   const stop=blockEnd<0?el.value.length:blockEnd;
   const multiline=el.value.slice(start,end).includes('\n');
   const from=e.shiftKey||multiline?first:start;
   const to=e.shiftKey||multiline?stop:end;
   const original=el.value.slice(from,to);
   const replacement=e.shiftKey?original.replace(/^(?: {1,2}|\t)/gm,''):multiline?original.replace(/^/gm,'  '):'  ';
   e.preventDefault();
   el.setSelectionRange(from,to);
   if(!document.execCommand('insertText',false,replacement)){el.setRangeText(replacement,from,to,'end');onChange(el.value);}
   if(multiline)el.setSelectionRange(from,from+replacement.length);
   sync();return;
  }
  if(e.shiftKey||e.key!=='Enter')return;
  const el=e.currentTarget, start=el.selectionStart,end=el.selectionEnd;
  const line=el.value.slice(el.value.lastIndexOf('\n',start-1)+1,start);
  const indent=line.match(/^[ \t]*/)?.[0]??'';
  if(!indent&&!/[{[(]\s*$/.test(line))return;
  e.preventDefault();
  const insert='\n'+indent+(/[{[(]\s*$/.test(line)?'  ':'');
  // Native insertText preserves the browser undo stack when supported.
  if(!document.execCommand('insertText',false,insert)){
   el.setRangeText(insert,start,end,'end');onChange(el.value);
  }
  sync();
 }}
 className="absolute inset-0 w-full h-full resize-none bg-transparent outline-none overflow-auto" style={{...metrics,color:'transparent',caretColor:'#f8fafc',WebkitTextFillColor:'transparent'}}/>
 </div></div>
 <div className="flex justify-between text-xs text-slate-500"><span>Editing only · secure server execution</span><span>Ln {position.line}, Col {position.column}</span></div>
 </div>;
}
