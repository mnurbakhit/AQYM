import {useEffect,useState} from 'react';
import {Sparkles,Link2} from 'lucide-react';
import {fetchJsonSafe} from '../utils/apiClient';
export function PersonalAiConnection({token}:{token:string}){
 const [status,setStatus]=useState<{connected:boolean;oauthConfigured:boolean}>();
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 useEffect(()=>{
  const url=new URL(window.location.href),result=url.searchParams.get('personal_ai');
  if(!result)return;
  url.searchParams.delete('personal_ai');window.history.replaceState(null,'',url.href);
  if(result==='connected')setNotice('Your personal account was connected. Revoke any obsolete key at OpenRouter.');
  else if(result==='failed')setError('Connection was not completed. Sign in to A2U and retry, or save your own API key.');
 },[]);
 const [busy,setBusy]=useState(false);
 const [checking,setChecking]=useState(false);
 const [verified,setVerified]=useState<{isFreeTier:boolean;spendRemainingUsd:number|null;checkedAt:string}|null>(null);
 const check=async()=>{
  setChecking(true);setError('');setVerified(null);
  try{const {data}=await fetchJsonSafe<{isFreeTier:boolean;spendRemainingUsd:number|null;checkedAt:string}>('/api/ai/personal/check',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Requested-With':'A2U'}},{retries:0});setVerified(data);}
  catch(e){setError(e instanceof Error?e.message:'Provider connection check failed');}
  finally{setChecking(false);}
 };
 useEffect(()=>{
  const controller=new AbortController();
  const refresh=()=>fetchJsonSafe<{connected:boolean;oauthConfigured:boolean}>('/api/ai/personal/status',{headers:{Authorization:'Bearer '+token},signal:controller.signal},{retries:0}).then(({data})=>{if(!controller.signal.aborted)setStatus(data);}).catch(()=>{});
  void refresh();const timer=window.setInterval(refresh,5000);
  return()=>{controller.abort();window.clearInterval(timer)};
 },[token]);
 const connect=async()=>{
  setBusy(true);setError('');
  try{const {data}=await fetchJsonSafe<{url:string}>('/api/ai/openrouter/start',{method:'POST',headers:{Authorization:'Bearer '+token}},{retries:0});const url=new URL(data.url);if(url.origin!=='https://openrouter.ai'||url.pathname!=='/auth')throw Error('Invalid authorization destination');window.location.assign(url.href);}
  catch(e){setError(e instanceof Error?e.message:'Connection failed');setBusy(false);}
 };
 return <section aria-label="Personal AI" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#262D3D] dark:bg-[#141821]">
  <div className="flex flex-wrap items-center justify-between gap-3"><div>
   <h2 className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="w-4 h-4 text-violet-500"/>Personal AI Connection</h2>
   <p className="text-xs text-slate-500 mt-1">Use your own OpenRouter account. Automatic AI uses free models only. No shared keys.</p></div>
   <span className="text-xs">{status?.connected?'Personal key saved':status?'Not connected':'Checking…'}</span></div>
  <button type="button" disabled={busy||!status?.oauthConfigured} onClick={()=>void connect()} className="inline-flex gap-2 items-center rounded-lg bg-[#EA4B2B] text-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><Link2 className="w-4 h-4"/>{busy?'Connecting…':status?.connected?'Reconnect OpenRouter':'Connect OpenRouter'}</button>
  <button type="button" disabled={checking||!status?.connected} onClick={()=>void check()} className="ml-2 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50">{checking?'Checking…':'Test connection'}</button>
  {verified&&<div role="status" className="text-xs text-emerald-600 space-y-1"><p>Provider key verified · {verified.isFreeTier?'Free tier':'Provider account with credits'} · {new Date(verified.checkedAt).toLocaleTimeString()}</p><p>Key spending limit remaining: {verified.spendRemainingUsd===null?'Not reported / unlimited':(' for an independent provider quota. You can also save your own OpenRouter key below. Remove connections in Saved connections; revoke unused keys on <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" className="underline">OpenRouter</a>.</p>
  {status&&!status.oauthConfigured&&<p className="text-xs text-amber-600">OAuth requires the configured canonical HTTPS origin. Manual personal keys remain available.</p>}
  {notice&&<p role="status" className="text-xs text-emerald-600">{notice}</p>}
  {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}
 </section>;
}
+verified.spendRemainingUsd.toFixed(2))}. This is not the remaining free request count. Model availability is checked at generation time.</p></div>}
  <p className="text-xs text-slate-500">Use a separate provider account for an independent provider quota. You can also save your own OpenRouter key below. Remove connections in Saved connections; revoke unused keys on <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" className="underline">OpenRouter</a>.</p>
  {status&&!status.oauthConfigured&&<p className="text-xs text-amber-600">OAuth requires the configured canonical HTTPS origin. Manual personal keys remain available.</p>}
  {notice&&<p role="status" className="text-xs text-emerald-600">{notice}</p>}
  {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}
 </section>;
}
