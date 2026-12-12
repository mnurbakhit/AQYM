import React, { useEffect, useState } from 'react';
import { Headphones, MessageSquare, Plus, Send } from 'lucide-react';
import { SUPPORT_TIER_LABELS } from '../data/support';
import type { SupportTicket, SupportTicketSummary, TicketStatus } from '../data/support';
import type { SupportTier } from '../types/workflow';

interface SupportViewProps {
  authToken: string;
  isSuperAdmin: boolean;
  live: boolean;
  revision: number;
  refresh: () => void;
}

const fieldClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-[#262D3D] dark:bg-[#0D1017]';
const primaryClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const panelClass = 'rounded-xl border border-slate-200 bg-white dark:border-[#262D3D] dark:bg-[#141821]';
const formatDate = (date: string) => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function supportRequest<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/support/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Could not reach ticket support.');
  return data as T;
}

export function SupportView({ authToken, isSuperAdmin, live, revision, refresh }: SupportViewProps) {
  const [tickets, setTickets] = useState<SupportTicketSummary[]>([]);
  const [tier, setTier] = useState<SupportTier>();
  const [selectedId, setSelectedId] = useState<string>();
  const [ticket, setTicket] = useState<SupportTicket>();
  const [newTicket, setNewTicket] = useState(false);
  const [filter, setFilter] = useState<TicketStatus | 'all' | 'new'>('all');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const thread = ticket?.id === selectedId ? ticket : undefined;
  const newCount = tickets.filter((item) => item.isNew).length;
  const visibleTickets = tickets.filter((item) => filter === 'all' || (filter === 'new' ? item.isNew : item.status === filter));
  const statusClass = (status: TicketStatus, isNew?: boolean) => isNew
    ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/70 dark:text-orange-300'
    : status === 'resolved' ? 'bg-slate-100 text-slate-600 dark:bg-[#202636] dark:text-slate-300'
    : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';


  useEffect(() => {
    const controller = new AbortController();
    supportRequest<{ tickets: SupportTicketSummary[]; supportTier: SupportTier }>(authToken, 'tickets', { signal: controller.signal })
      .then((data) => { setTickets(data.tickets); setTier(data.supportTier); })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [authToken, revision]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    supportRequest<SupportTicket>(authToken, `tickets/${encodeURIComponent(selectedId)}`, { signal: controller.signal })
      .then(setTicket)
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [authToken, selectedId, revision]);

  const mutate = async (path: string, method: 'POST' | 'PATCH', body: object) => {
    setBusy(true);
    setError('');
    try {
      const updated = await supportRequest<SupportTicket>(authToken, path, { method, body: JSON.stringify(body) });
      setTicket(updated);
      setSelectedId(updated.id);
      refresh();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the ticket.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-5 dark:bg-[#0D1017] md:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold"><Headphones className="h-6 w-6 text-[#2563EB] dark:text-[#60A5FA]" />{isSuperAdmin ? 'Support Inbox' : 'Ticket Support'}
              {isSuperAdmin && newCount > 0 && <button type="button" onClick={() => setFilter('new')} className="rounded-full bg-orange-100 px-2.5 py-1 text-xs font-semibold text-orange-800 dark:bg-orange-950/70 dark:text-orange-300">{newCount} new</button>}
            </h1>
            {tier && !isSuperAdmin && <p className="mt-1 text-xs text-slate-500">{SUPPORT_TIER_LABELS[tier]}</p>}
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-xs text-slate-500" role="status"><span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-amber-500'}`} />{live ? 'Live updates' : 'Connecting'}</span>
            {tier && tier !== 'none' && <button type="button" disabled={busy} onClick={() => { setNewTicket(true); setSelectedId(undefined); setError(''); }} className={primaryClass}><Plus className="h-4 w-4" />New ticket</button>}
          </div>
        </header>
        {error && <p role="alert" className="rounded-lg border border-red-200 p-3 text-sm text-red-700 dark:border-red-900 dark:text-red-400">{error}</p>}
        <div className="grid items-start gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
          <aside className={panelClass} aria-label="Ticket list">
            <div className="border-b border-slate-200 p-3 dark:border-[#262D3D]">
              <label className="flex items-center justify-between gap-2 text-xs font-medium">Ticket status
                <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)} className="rounded-md border border-slate-200 bg-transparent px-2 py-1 dark:border-[#262D3D]">
                  <option value="all">All</option>{isSuperAdmin && <option value="new">New</option>}<option value="open">Open</option><option value="resolved">Resolved</option>
                </select>
              </label>
            </div>
            <div className="max-h-[65vh] divide-y divide-slate-100 overflow-y-auto dark:divide-[#262D3D]">
              {visibleTickets.map((item) => (
                <button key={item.id} type="button" disabled={busy} onClick={() => { setSelectedId(item.id); setNewTicket(false); setReply(''); setError(''); }} className={`w-full px-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-[#191F2C] ${item.id === selectedId ? 'bg-orange-50 dark:bg-orange-950/30' : ''}`}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="truncate text-sm font-medium">{item.subject}</span>
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold capitalize ${statusClass(item.status, item.isNew)}`}>{item.isNew ? 'New' : item.status}</span>
                  </span>
                  <span className="mt-1 block text-[11px] capitalize text-slate-500">{item.priority}{isSuperAdmin ? ` · ${item.requester}` : ''}</span>
                </button>
              ))}
              {(loading || !visibleTickets.length) && <p className="p-4 text-xs text-slate-500">{loading ? 'Loading tickets…' : 'No tickets match this filter.'}</p>}
            </div>
          </aside>
          <section className={panelClass} aria-label="Ticket conversation">
            {newTicket ? (
              <form className="space-y-4 p-5" onSubmit={async (event) => {
                event.preventDefault();
                if (await mutate('tickets', 'POST', { subject, message })) { setNewTicket(false); setSubject(''); setMessage(''); }
              }}>
                <h2 className="font-semibold">Open a support ticket</h2>
                <label className="block space-y-1 text-xs font-medium"><span>Subject</span><input required maxLength={120} value={subject} onChange={(event) => setSubject(event.target.value)} className={fieldClass} /></label>
                <label className="block space-y-1 text-xs font-medium"><span>Message</span><textarea required rows={6} maxLength={4000} value={message} onChange={(event) => setMessage(event.target.value)} className={fieldClass} /></label>
                <button disabled={busy || !subject.trim() || !message.trim()} className={primaryClass}>Submit ticket</button>
              </form>
            ) : thread ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-5 dark:border-[#262D3D]">
                  <div className="min-w-0"><h2 className="break-words font-semibold">{thread.subject}</h2><p className="mt-1 text-xs text-slate-500">{thread.requester} · {SUPPORT_TIER_LABELS[thread.priority]}</p></div>
                  <button type="button" disabled={busy} onClick={() => mutate(`tickets/${thread.id}`, 'PATCH', { status: thread.status === 'open' ? 'resolved' : 'open' })} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-[#262D3D]">{thread.status === 'open' ? 'Resolve ticket' : 'Reopen ticket'}</button>
                </div>
                <div className="max-h-[52vh] space-y-3 overflow-y-auto p-5" aria-live="polite">
                  {thread.messages.map((entry) => <article key={entry.id} className={`rounded-lg p-3 ${entry.fromSupport ? 'bg-orange-50 dark:bg-orange-950/30' : 'bg-slate-50 dark:bg-[#0D1017]'}`}>
                    <div className="flex flex-wrap justify-between gap-1 text-xs"><strong>{entry.author}{entry.fromSupport ? ' · Support' : ''}</strong><time className="text-slate-500" dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time></div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm">{entry.text}</p>
                  </article>)}
                </div>
                {thread.status === 'open' ? <form className="space-y-2 border-t border-slate-200 p-5 dark:border-[#262D3D]" onSubmit={async (event) => {
                  event.preventDefault();
                  if (await mutate(`tickets/${thread.id}`, 'PATCH', { message: reply })) setReply('');
                }}>
                  <label className="block space-y-1 text-xs font-medium"><span>Reply</span><textarea required rows={3} maxLength={4000} value={reply} onChange={(event) => setReply(event.target.value)} className={fieldClass} /></label>
                  <button disabled={busy || !reply.trim()} className={primaryClass}><Send className="h-3.5 w-3.5" />Send reply</button>
                </form> : <p className="border-t border-slate-200 p-5 text-sm text-slate-500 dark:border-[#262D3D]">This ticket is resolved.</p>}
              </>
            ) : <div className="p-10 text-center text-sm text-slate-500"><MessageSquare className="mx-auto mb-3 h-6 w-6" />{selectedId ? 'Loading conversation…' : 'Select a ticket to view its conversation.'}</div>}
          </section>
        </div>
      </div>
    </div>
  );
}
