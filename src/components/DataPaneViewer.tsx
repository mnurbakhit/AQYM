import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { DataItem } from '../types/workflow';

interface DataPaneViewerProps {
  items: DataItem[];
  emptyMessage: string;
  enableExpressionCopy?: boolean;
}

type ViewMode = 'table' | 'json' | 'schema';

interface SchemaEntry {
  path: string;
  type: string;
  sample: string;
}

function extractSchema(obj: Record<string, unknown>, prefix = ''): SchemaEntry[] {
  const entries: SchemaEntry[] = [];
  for (const [key, val] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (val === null) {
      entries.push({ path, type: 'null', sample: 'null' });
    } else if (Array.isArray(val)) {
      entries.push({ path, type: `array[${val.length}]`, sample: JSON.stringify(val).slice(0, 40) });
    } else if (typeof val === 'object') {
      entries.push({ path, type: 'object', sample: '{...}' });
      entries.push(...extractSchema(val as Record<string, unknown>, path));
    } else {
      entries.push({
        path,
        type: typeof val,
        sample: String(val).slice(0, 48),
      });
    }
  }
  return entries;
}

export const DataPaneViewer: React.FC<DataPaneViewerProps> = ({
  items,
  emptyMessage,
  enableExpressionCopy = false,
}) => {
  const [mode, setMode] = useState<ViewMode>('table');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const columns = useMemo(() => {
    const keys = new Set<string>();
    items.slice(0, 50).forEach((item) => {
      Object.keys(item.json || {}).forEach((k) => keys.add(k));
    });
    return Array.from(keys);
  }, [items]);

  const schemaRows = useMemo(() => {
    if (!items[0]?.json) return [];
    return extractSchema(items[0].json);
  }, [items]);

  const handleCopyExpr = (expr: string) => {
    navigator.clipboard?.writeText(expr);
    setCopiedPath(expr);
    setTimeout(() => setCopiedPath(null), 1400);
  };

  if (items.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-center">
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[220px] leading-relaxed">
          {emptyMessage}
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Sub-toolbar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-[#0D1017] rounded-md">
          {(['table', 'json', 'schema'] as ViewMode[]).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`px-2 py-0.5 text-[11px] font-medium rounded capitalize transition-colors cursor-pointer ${
                mode === m
                  ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-3">
        {mode === 'json' && (
          <pre
            data-no-translate
            className="text-[11px] font-mono leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words"
          >
            {JSON.stringify(
              items.map((i) => i.json),
              null,
              2
            )}
          </pre>
        )}

        {mode === 'table' && (
          <div className="overflow-x-auto border border-slate-200 dark:border-[#262D3D] rounded-lg">
            <table data-no-translate className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0D1017] border-b border-slate-200 dark:border-[#262D3D]">
                  <th className="px-2.5 py-2 font-mono text-slate-400 w-8">#</th>
                  {columns.map((col) => (
                    <th
                      key={col}
                      className="px-2.5 py-2 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#262D3D]">
                {items.map((item, idx) => (
                  <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-[#191F2C]">
                    <td className="px-2.5 py-1.5 font-mono tabular-nums text-slate-400">
                      {idx + 1}
                    </td>
                    {columns.map((col) => {
                      const val = item.json[col];
                      const display =
                        val === undefined
                          ? '—'
                          : typeof val === 'object' && val !== null
                          ? JSON.stringify(val)
                          : String(val);
                      return (
                        <td
                          key={col}
                          className="px-2.5 py-1.5 font-mono text-slate-700 dark:text-slate-300 max-w-[180px] truncate"
                          title={display}
                        >
                          {display}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {mode === 'schema' && (
          <div className="space-y-1">
            {enableExpressionCopy && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                Click any field to copy its expression token.
              </p>
            )}
            {schemaRows.map((row) => {
              const expr = `{{ $json.${row.path} }}`;
              const isCopied = copiedPath === expr;
              return (
                <div
                  key={row.path}
                  onClick={() => enableExpressionCopy && handleCopyExpr(expr)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-slate-200/70 dark:border-[#262D3D] bg-slate-50/70 dark:bg-[#0D1017] ${
                    enableExpressionCopy
                      ? 'hover:border-[#EA4B2B]/60 cursor-pointer'
                      : ''
                  }`}
                >
                  <div data-no-translate className="min-w-0 flex items-center gap-2">
                    <span className="text-[11px] font-mono text-slate-800 dark:text-slate-200 truncate">
                      {row.path}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {row.type}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      data-no-translate
                      className="text-[11px] font-mono text-slate-500 dark:text-slate-400 max-w-[110px] truncate"
                    >
                      {row.sample}
                    </span>
                    {enableExpressionCopy &&
                      (isCopied ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3 text-slate-400" />
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
