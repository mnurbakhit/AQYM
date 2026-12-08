import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

export function AdminDialog({ title, subtitle, busy, wide, onClose, children }: {
  title: string;
  subtitle?: string;
  busy?: boolean;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className={`fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] ${wide ? 'max-w-4xl' : 'max-w-2xl'} overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[2px] dark:border-[#283042] dark:bg-[#141821] dark:text-slate-100`}>
      <div className="flex max-h-[90dvh] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-[#262D3D]">
          <div>
            <h2 id={titleId} className="text-base font-semibold">{title}</h2>
            {subtitle && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>}
          </div>
          <button type="button" aria-label="Close dialog" onClick={onClose} disabled={busy}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-[#262D3D]"><X className="h-4 w-4" /></button>
        </header>
        <div className="min-h-0 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </dialog>
  );
}
