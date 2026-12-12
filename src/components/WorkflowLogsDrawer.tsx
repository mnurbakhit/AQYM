import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Info,
  Search,
  Server,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Workflow, WorkflowLogEntry } from '../types/workflow';

interface WorkflowLogsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  workflow: Workflow;
  logs: WorkflowLogEntry[];
  isSignedIn: boolean;
  onClearLogs: () => void;
  onOpenAuth: () => void;
}

type LogFilter = 'all' | 'server' | 'error';

export const WorkflowLogsDrawer: React.FC<WorkflowLogsDrawerProps> = ({
  isOpen,
  onClose,
  workflow,
  logs,
  isSignedIn,
  onClearLogs,
  onOpenAuth,
}) => {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [search, setSearch] = useState('');

  const workflowLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (entry.workflowId !== workflow.id) return false;
      if (filter === 'server' && entry.source !== 'server') return false;
      if (filter === 'error' && entry.level !== 'error') return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        (entry.nodeName || '').toLowerCase().includes(q)
      );
    });
  }, [logs, workflow.id, filter, search]);

  const counts = useMemo(() => {
    const scoped = logs.filter((l) => l.workflowId === workflow.id);
    return {
      all: scoped.length,
      server: scoped.filter((l) => l.source === 'server').length,
      error: scoped.filter((l) => l.level === 'error').length,
    };
  }, [logs, workflow.id]);

  if (!isOpen) return null;

  const formatTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="h-64 shrink-0 border-t border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#11151E] flex flex-col">
      {/* Drawer Header */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-[#242B3A] flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 dark:bg-[#141821]">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <Terminal className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
            <span>Workflow Logs</span>
          </div>

          <div className="flex items-center gap-1 text-[11px] tabular-nums">
            <button
              onClick={() => setFilter('all')}
              className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                filter === 'all'
                  ? 'bg-slate-200 dark:bg-[#232A3B] text-slate-900 dark:text-slate-100'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              All ({counts.all})
            </button>
            <button
              onClick={() => setFilter('server')}
              className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                filter === 'server'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Server ({counts.server})
            </button>
            <button
              onClick={() => setFilter('error')}
              className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer ${
                filter === 'error'
                  ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Errors ({counts.error})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isSignedIn && (
            <button
              onClick={onOpenAuth}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer"
            >
              <Server className="w-3 h-3" />
              Sign in for server logs
            </button>
          )}

          <div className="relative">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs..."
              className="pl-6 pr-2 py-1 text-[11px] w-40 rounded bg-white dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <button
            onClick={onClearLogs}
            disabled={counts.all === 0}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 cursor-pointer"
            title="Clear logs for this workflow"
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </button>

          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            title="Collapse logs drawer"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Log Stream */}
      <div className="flex-1 overflow-y-auto font-mono text-[11px] divide-y divide-slate-100 dark:divide-[#1C2230]">
        {workflowLogs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 text-slate-500 dark:text-slate-400 font-sans">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              No execution logs yet for &ldquo;{workflow.name}&rdquo;
            </p>
            <p className="text-[11px] mt-1">
              Click <span className="font-semibold">Test Workflow</span> to stream step logs, or{' '}
              <span className="font-semibold">Publish</span> while signed in to collect server logs.
            </p>
          </div>
        ) : (
          workflowLogs.map((entry) => (
            <div
              key={entry.id}
              className="px-4 py-1.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-[#171C27]"
            >
              <span
                data-no-translate
                className="text-slate-400 dark:text-slate-500 tabular-nums shrink-0 w-16"
              >
                {formatTime(entry.timestamp)}
              </span>

              <span
                className={`shrink-0 w-14 text-[10px] font-semibold uppercase tracking-wide ${
                  entry.source === 'server'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {entry.source === 'server' ? 'SERVER' : 'BROWSER'}
              </span>

              <span className="shrink-0">
                {entry.level === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                ) : entry.level === 'error' ? (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                ) : entry.level === 'warn' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                ) : (
                  <Info className="w-3.5 h-3.5 text-sky-500" />
                )}
              </span>

              {entry.nodeName && (
                <span
                  data-no-translate
                  className="text-slate-700 dark:text-slate-200 font-semibold shrink-0 max-w-[160px] truncate"
                >
                  {entry.nodeName}
                </span>
              )}

              <span
                className={`flex-1 truncate ${
                  entry.level === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
                title={entry.message}
              >
                {entry.message}
              </span>

              {typeof entry.durationMs === 'number' && (
                <span className="text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                  {entry.durationMs} ms
                </span>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
