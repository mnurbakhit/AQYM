import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { NODE_CATALOG } from '../data/nodeCatalog';
import { NodeCategory, NodeTypeId } from '../types/workflow';
import { getCategoryAccent, NodeIcon } from './NodeIcon';

interface NodePaletteDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectNode: (type: NodeTypeId) => void;
  contextHint?: string;
  enabledCategories?: Record<NodeCategory, boolean>;
}

const CATEGORY_LABELS: { id: 'all' | NodeCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'trigger', label: 'Triggers' },
  { id: 'ai', label: 'AI Models' },
  { id: 'integration', label: 'Platforms' },
  { id: 'network', label: 'HTTP' },
  { id: 'transform', label: 'Transform' },
  { id: 'flow', label: 'Flow' },
  { id: 'utility', label: 'Notes' },
];

export const NodePaletteDrawer: React.FC<NodePaletteDrawerProps> = ({
  isOpen,
  onClose,
  onSelectNode,
  contextHint,
  enabledCategories,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | NodeCategory>('all');

  const filteredNodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NODE_CATALOG.filter((n) => {
      if (n.type === 'payment_checkout') return false;
      if (enabledCategories && enabledCategories[n.category] === false) return false;
      if (category !== 'all' && n.category !== category) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        n.subtitle.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q)
      );
    });
  }, [query, category, enabledCategories]);

  if (!isOpen) return null;

  return (
    <aside className="absolute top-0 right-0 bottom-0 w-[360px] z-30 bg-white dark:bg-[#141821] border-l border-slate-200 dark:border-[#262D3D] flex flex-col shadow-xl">
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            Add Node
          </h2>
          {contextHint && (
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {contextHint}
            </p>
          )}
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label="Close node palette"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 border-b border-slate-200 dark:border-[#262D3D] space-y-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Gemini, GitHub, Slack, Stripe..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#EA4B2B]"
          />
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {CATEGORY_LABELS.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setCategory(cat.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                category === cat.id
                  ? 'bg-[#EA4B2B] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {filteredNodes.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No nodes match "{query}".
          </div>
        ) : (
          filteredNodes.map((item) => {
            const accent = getCategoryAccent(item.category);
            return (
              <button
                key={item.type}
                onClick={() => {
                  onSelectNode(item.type);
                  setQuery('');
                }}
                className="w-full text-left px-3 py-2.5 rounded-lg border border-transparent hover:border-slate-200 dark:hover:border-[#2B3242] hover:bg-slate-50 dark:hover:bg-[#1B202C] transition-colors flex items-start gap-3 group cursor-pointer"
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${accent.bg} ${accent.text} ${accent.border}`}
                >
                  <NodeIcon type={item.type} className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#EA4B2B] transition-colors truncate">
                      {item.name}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 capitalize shrink-0">
                      {item.isTrigger
                        ? 'Trigger'
                        : item.category === 'ai'
                        ? 'AI'
                        : item.category === 'integration'
                        ? 'Platform'
                        : item.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5 leading-relaxed">
                    {item.description}
                  </p>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
