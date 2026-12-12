import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Briefcase,
  Code2,
  CopyPlus,
  Database,
  LayoutGrid,
  Play,
  Search,
  Server,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { WORKFLOW_TEMPLATES, WorkflowTemplate } from '../data/starterWorkflows';
import { NODE_CATALOG_MAP } from '../data/nodeCatalog';
import { getCategoryAccent, NodeIcon } from './NodeIcon';

interface TemplatesViewProps {
  onCloneTemplate: (tpl: WorkflowTemplate) => void;
}

function getCategoryIcon(cat: string) {
  switch (cat) {
    case 'All':
      return <LayoutGrid className="w-3.5 h-3.5" />;
    case 'Realtime & Background':
      return <Server className="w-3.5 h-3.5" />;
    case 'AI & Agents':
      return <Sparkles className="w-3.5 h-3.5" />;
    case 'DevOps & Engineering':
      return <Code2 className="w-3.5 h-3.5" />;
    case 'E-Commerce & Finance':
      return <ShoppingBag className="w-3.5 h-3.5" />;
    case 'Reliability & Flow':
      return <ShieldCheck className="w-3.5 h-3.5" />;
    case 'Productivity & CRM':
      return <Briefcase className="w-3.5 h-3.5" />;
    case 'Notifications':
      return <Bell className="w-3.5 h-3.5" />;
    case 'API & Data':
      return <Database className="w-3.5 h-3.5" />;
    default:
      return <LayoutGrid className="w-3.5 h-3.5" />;
  }
}

export const TemplatesView: React.FC<TemplatesViewProps> = ({ onCloneTemplate }) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('All');

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    WORKFLOW_TEMPLATES.forEach((t) => set.add(t.category));
    return Array.from(set);
  }, []);

  const realtimeTemplate = useMemo(
    () => WORKFLOW_TEMPLATES.find((t) => t.featuredRealtime),
    []
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return WORKFLOW_TEMPLATES.filter((t) => {
      if (category !== 'All' && t.category !== category) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.platforms.some((p) => p.toLowerCase().includes(q))
      );
    });
  }, [search, category]);

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] mb-1">
              <LayoutGrid className="w-4 h-4" />
              <span>Template Library · {WORKFLOW_TEMPLATES.length} Blueprints</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Automation Templates
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Ready-to-run workflows for AI agents, background monitors, CRM sync, and Telegram bots.
            </p>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search templates or platforms..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        {/* Background Server Test Spotlight */}
        {realtimeTemplate && !search.trim() && (category === 'All' || category === 'Realtime & Background') && (
          <div className="p-5 rounded-xl border border-emerald-500/35 bg-emerald-500/6 dark:bg-emerald-500/8 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Server className="w-4 h-4" />
                <span>Background Server Test Template</span>
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {realtimeTemplate.name}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {realtimeTemplate.description} Sign in and publish to verify real-time execution on the backend server every 15 seconds even after closing the browser.
              </p>
            </div>
            <button
              onClick={() => onCloneTemplate(realtimeTemplate)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Open Test Flow
            </button>
          </div>
        )}

        {/* Category Filter Tabs with Icons */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                category === cat
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
              }`}
            >
              {getCategoryIcon(cat)}
              <span>{cat}</span>
            </button>
          ))}
        </div>

        {/* Template Grid */}
        {filtered.length === 0 ? (
          <div className="p-10 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-center text-xs text-slate-500 dark:text-slate-400">
            No templates match your search.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((tpl) => {
              const stepNodes = tpl.workflow.nodes
                .filter((n) => n.type !== 'sticky_note')
                .slice(0, 5);

              return (
                <div
                  key={tpl.id}
                  className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] hover:border-slate-300 dark:hover:border-[#364056] transition-colors flex flex-col justify-between gap-5"
                >
                  <div className="space-y-3">
                    {/* Unboxed Metadata */}
                    <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        {getCategoryIcon(tpl.category)}
                        <span>{tpl.category}</span>
                      </span>
                      <span>{tpl.nodeCount} nodes</span>
                    </div>

                    {/* Visual Node Chain Preview */}
                    <div className="flex items-center gap-1.5 py-1">
                      {stepNodes.map((n, idx) => {
                        const def = NODE_CATALOG_MAP[n.type];
                        const accent = getCategoryAccent(def?.category || 'network');
                        return (
                          <React.Fragment key={n.id}>
                            <div
                              title={n.name}
                              className={`w-8 h-8 rounded-lg flex items-center justify-center border shrink-0 ${accent.bg} ${accent.text} ${accent.border}`}
                            >
                              <NodeIcon type={n.type} className="w-4 h-4" />
                            </div>
                            {idx < stepNodes.length - 1 && (
                              <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                            )}
                          </React.Fragment>
                        );
                      })}
                    </div>

                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {tpl.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                        {tpl.description}
                      </p>
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tpl.platforms.join(' · ')}
                    </div>
                  </div>

                  <button
                    onClick={() => onCloneTemplate(tpl)}
                    className="w-full py-2 px-3 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CopyPlus className="w-3.5 h-3.5" />
                    Use Template
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
