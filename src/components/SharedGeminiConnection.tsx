import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { fetchJsonSafe } from '../utils/apiClient';
import { AdminDialog } from './AdminDialog';

const mutedClass = 'text-xs text-slate-500 dark:text-slate-400';

export function SharedGeminiConnection({ token }: { token: string }) {
  const [configured, setConfigured] = useState<boolean>();
  const [apiKey, setApiKey] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const secure = window.isSecureContext && (location.protocol === 'https:' || location.protocol === 'http:');
  const authorization = `Bearer ${token}`;

  useEffect(() => {
    const controller = new AbortController();
    fetchJsonSafe<{ configured: boolean }>('/api/admin/gemini', {
      headers: { Authorization: authorization }, signal: controller.signal,
    }, { retries: 0 }).then(({ data }) => {
      if (!controller.signal.aborted) setConfigured(data.configured);
    }).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [authorization]);

  const close = () => {
    setEditing(false);
    setApiKey('');
    setError('');
  };

  const save = async () => {
    if (busy || !secure || !apiKey.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await fetchJsonSafe<{ configured: boolean }>('/api/admin/gemini', {
        method: 'PUT',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey }),
      }, { retries: 0 });
      setConfigured(data.configured);
      close();
      setNotice('Shared Gemini key saved. Users can retry Gemini now.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the Gemini key.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Shared Gemini" className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#262D3D] dark:bg-[#141821]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-[#EA4B2B]" />Shared Gemini</h2>
          <p className={`${mutedClass} mt-1`}>Users share one server connection. AQYM applies each user’s plan quota.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={mutedClass}>{configured === undefined ? (error ? 'Status unavailable' : 'Checking…') : configured ? 'Configured' : 'Key needed'}</span>
          <button type="button" onClick={() => { setError(''); setNotice(''); setEditing(true); }}
            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-[#262D3D]">
            {configured ? 'Replace Gemini key' : 'Set up Gemini'}
          </button>
        </div>
      </div>
      {!editing && error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{notice}</p>}
      {editing && (
        <AdminDialog title="Shared Gemini" subtitle="Use a key from a Google project on the free tier." busy={busy} onClose={close}>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <p className={mutedClass}>
              Signed-in users can use Gemini nodes and the AI Workflow Error Fixer without their own keys. Google’s project quota is shared by the workspace.
              {' '}<a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="font-semibold text-[#EA4B2B] hover:underline">Get a key in Google AI Studio</a>
            </p>
            <label className="block space-y-1.5 text-xs font-semibold">Gemini API key
              <input type="password" autoComplete="new-password" spellCheck={false} required maxLength={256}
                value={apiKey} placeholder={configured ? '••••••••' : undefined} disabled={busy || !secure}
                onChange={(event) => setApiKey(event.target.value)}
                className="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-normal dark:border-[#262D3D] dark:bg-[#0D1017]" />
            </label>
            {!secure && <p role="alert" className={mutedClass}>Open AQYM over HTTPS or on localhost to update the key.</p>}
            {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-3 border-t border-slate-200 pt-3 dark:border-[#262D3D]">
              <button type="button" disabled={busy} onClick={close} className="px-2 text-xs text-slate-500">Cancel</button>
              <button type="submit" disabled={busy || !secure || !apiKey.trim()} className="rounded-lg bg-[#EA4B2B] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {busy ? 'Saving…' : 'Save Gemini key'}
              </button>
            </div>
          </form>
        </AdminDialog>
      )}
    </section>
  );
}
