import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { AdminDialog } from './AdminDialog';
import { checkoutNodeGateway } from '../data/billing';
import { NODE_CATALOG } from '../data/nodeCatalog';
import { NodeCategory, NodeTypeId } from '../types/workflow';
import { getCategoryAccent, NodeIcon } from './NodeIcon';

interface NodePaletteDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectNode: (type: NodeTypeId) => void;
  contextHint?: string;
  enabledCategories?: Record<NodeCategory, boolean>;
  disabledConnectorTypes?: string[];
  codeNodeEnabled?: boolean;
}

const SOCIAL_NODES = new Set<string>(['bluesky', 'telegram', 'youtube', 'instagram', 'facebook', 'threads', 'tiktok', 'linkedin', 'x_twitter']);
type LibraryCategory = 'all' | 'social' | NodeCategory;
const CATEGORY_LABELS: { id: LibraryCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'trigger', label: 'Triggers' },
  { id: 'ai', label: 'AI Models' },
  { id: 'social', label: 'Social & Publishing' },
  { id: 'integration', label: 'Platforms' },
  { id: 'network', label: 'HTTP' },
  { id: 'transform', label: 'Transform' },
  { id: 'flow', label: 'Flow' },
  { id: 'utility', label: 'Notes' },
];

export const NodePaletteDialog: React.FC<NodePaletteDialogProps> = ({
  isOpen,
  onClose,
  onSelectNode,
  contextHint,
  enabledCategories,
  disabledConnectorTypes = [],
  codeNodeEnabled = true,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<LibraryCategory>('all');
  const [recent,setRecent]=useState<NodeTypeId[]>([]);
  const [recentOnly,setRecentOnly]=useState(false);

  const filteredNodes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const disabledSet = new Set(disabledConnectorTypes);
    return NODE_CATALOG.filter((n) => {
      if (n.type === 'payment_checkout' || checkoutNodeGateway(n.type)) return false;
      if (n.type === 'code' && !codeNodeEnabled) return false;
      if (disabledSet.has(n.type)) return false;
      if (enabledCategories && enabledCategories[n.category] === false) return false;
      if (category === 'social' ? !SOCIAL_NODES.has(n.type) : category !== 'all' && n.category !== category) return false;
      if(recentOnly&&!recent.includes(n.type))return false;
      if (!q) return true;
      return (
        (SOCIAL_NODES.has(n.type) && 'social publishing'.includes(q)) ||
        n.name.toLowerCase().includes(q) ||
        n.subtitle.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q)
      );
    });
  }, [query, category, enabledCategories, disabledConnectorTypes, codeNodeEnabled,recentOnly,recent]);

  if (!isOpen) return null;

  return (
    <AdminDialog title="Node Library" subtitle={contextHint} onClose={onClose}>
      <div className="sticky top-0 z-10 space-y-3 border-b border-slate-200 bg-white pb-3 dark:border-[#262D3D] dark:bg-[#141821]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Search nodes"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="flex justify-between items-center gap-2 text-xs text-slate-500"><span role="status">{filteredNodes.length} available nodes</span><button type="button" aria-pressed={recentOnly} onClick={()=>setRecentOnly(v=>!v)} className="rounded border px-2 py-1">{recentOnly?'All available':'Recently used'}</button></div>
        <div className="flex flex-wrap items-center gap-1.5 pb-1">
          {CATEGORY_LABELS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={category === cat.id}
              onClick={() => setCategory(cat.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                category === cat.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 pt-3 sm:grid-cols-2">
        {filteredNodes.length === 0 ? (
          <div className="col-span-full py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No available nodes match your filters.
            <button type="button" onClick={() => { setQuery(''); setCategory('all'); setRecentOnly(false); }} className="mx-auto mt-3 block rounded-lg border px-3 py-2 font-medium">Clear filters</button>
          </div>
        ) : (
          filteredNodes.map((item) => {
            const accent = getCategoryAccent(item.category);
            return (
              <button
                key={item.type}
                type="button"
                onClick={() => {
                  setRecent(prev=>[item.type,...prev.filter(t=>t!==item.type)].slice(0,12));
                  onSelectNode(item.type);
                  setQuery('');
                }}
                className="a2u-library-card w-full text-left px-3 py-3 rounded-xl border border-slate-200 dark:border-[#2B3242] hover:border-slate-400 dark:hover:border-[#2B3242] hover:bg-slate-50 dark:hover:bg-[#1B202C] transition-colors flex items-start gap-3 group cursor-pointer"
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${accent.bg} ${accent.text} ${accent.border}`}
                >
                  <NodeIcon type={item.type} className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[#2563EB] dark:group-hover:text-[#60A5FA] transition-colors truncate">
                      {item.name}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 capitalize shrink-0">
                      {item.isTrigger
                        ? 'Trigger'
                        : item.category === 'ai'
                        ? 'AI'
                        : SOCIAL_NODES.has(item.type)
                        ? 'Social'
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
    </AdminDialog>
  );
};
