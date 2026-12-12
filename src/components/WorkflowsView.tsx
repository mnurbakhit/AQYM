import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { FLOW_TYPE_OPTIONS } from '../data/nodeCatalog';
import { WORKFLOW_TEMPLATES, WorkflowTemplate } from '../data/starterWorkflows';
import { Workflow, WorkflowFlowType } from '../types/workflow';

interface WorkflowsViewProps {
  workflows: Workflow[];
  activeWorkflowId: string;
  onOpenWorkflow: (id: string) => void;
  onCreateBlankWorkflow: () => void;
  onCloneTemplate: (tpl: WorkflowTemplate) => void;
  onDuplicateWorkflow: (wf: Workflow) => void;
  onDeleteWorkflow: (id: string) => void;
  onToggleActive: (id: string) => void;
  onImportWorkflow: (wf: Workflow) => void;
}

export const WorkflowsView: React.FC<WorkflowsViewProps> = ({
  workflows,
  activeWorkflowId,
  onOpenWorkflow,
  onCreateBlankWorkflow,
  onCloneTemplate,
  onDuplicateWorkflow,
  onDeleteWorkflow,
  onToggleActive,
  onImportWorkflow,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [flowTypeFilter, setFlowTypeFilter] = useState<'all' | WorkflowFlowType>('all');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workflows.filter((wf) => {
      if (statusFilter === 'active' && !wf.active) return false;
      if (statusFilter === 'inactive' && wf.active) return false;
      if (flowTypeFilter !== 'all' && (wf.flowType || 'standard') !== flowTypeFilter) return false;
      if (!q) return true;
      return (
        wf.name.toLowerCase().includes(q) ||
        wf.description.toLowerCase().includes(q)
      );
    });
  }, [workflows, search, statusFilter, flowTypeFilter]);

  const handleExport = (wf: Workflow) => {
    const blob = new Blob([JSON.stringify(wf, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
          setImportError('Invalid workflow JSON: missing nodes or edges array.');
          return;
        }
        onImportWorkflow({
          ...parsed,
          id: `wf_${Date.now()}`,
          name: parsed.name ? `${parsed.name} (Imported)` : 'Imported Workflow',
          description: parsed.description || 'Imported workflow definition.',
          active: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      } catch {
        setImportError('Could not parse JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
              Studio Directory
            </div>
            <h1 className="mt-0.5 text-2xl font-bold font-display tracking-tight text-slate-950 dark:text-slate-100">
              Workflows
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Create, configure, and run multi-step automations across APIs and webhooks.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileImport}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#222836] bg-white dark:bg-[#101318] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON
            </button>
            <button
              onClick={onCreateBlankWorkflow}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Workflow
            </button>
          </div>
        </div>

        {importError && (
          <div className="px-4 py-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
            {importError}
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter workflows..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-[#101318] border border-slate-200 dark:border-[#222836] rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={flowTypeFilter}
              onChange={(e) => setFlowTypeFilter(e.target.value as 'all' | WorkflowFlowType)}
              className="px-3 py-1.5 text-xs bg-white dark:bg-[#101318] border border-slate-200 dark:border-[#222836] rounded-lg text-slate-700 dark:text-slate-200 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="all">All Flow Types</option>
              {FLOW_TYPE_OPTIONS.map((ft) => (
                <option key={ft.id} value={ft.id}>
                  {ft.label}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D] rounded-lg">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Published' },
                  { id: 'inactive', label: 'Draft' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === st.id
                      ? 'bg-white dark:bg-[#1E2534] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Workflows List */}
        {filtered.length === 0 ? (
          <div className="p-10 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No workflows found
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Create a new blank workflow or clone one of the starter templates below.
            </p>
          </div>
        ) : (
          <div className="border border-slate-200 dark:border-[#1D222E] rounded-xl bg-white dark:bg-[#101318] divide-y divide-slate-200 dark:divide-[#1D222E] overflow-hidden">
            {filtered.map((wf) => {
              const nodeCount = wf.nodes.filter((n) => n.type !== 'sticky_note').length;
              const isCurrent = wf.id === activeWorkflowId;
              return (
                <div
                  key={wf.id}
                  className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/80 dark:hover:bg-[#161A22] transition-colors"
                >
                  <div
                    onClick={() => onOpenWorkflow(wf.id)}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <h3 className="text-sm font-semibold font-display text-slate-900 dark:text-slate-100 hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors truncate">
                        {wf.name}
                      </h3>
                      {isCurrent && (
                        <span className="text-[11px] font-medium font-mono text-[#2563EB] dark:text-[#60A5FA] shrink-0">
                          · Open in editor
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                      {wf.description || 'No description'}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 mt-1.5 tabular-nums">
                      <span>
                        {FLOW_TYPE_OPTIONS.find((f) => f.id === (wf.flowType || 'standard'))?.label ||
                          'Standard Pipeline'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{nodeCount} nodes</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {(wf.groups?.length || 0) > 0 ? `${wf.groups?.length} group · ` : ''}
                        {wf.active
                          ? `Published${wf.publishedVersion ? ` v${wf.publishedVersion}` : ''}`
                          : 'Draft'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Updated {new Date(wf.updatedAt).toLocaleDateString()}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onToggleActive(wf.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                        wf.active
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15'
                          : 'border-slate-200 dark:border-[#283042] text-slate-600 dark:text-slate-300 hover:border-emerald-500/40 hover:text-emerald-600 dark:hover:text-emerald-400'
                      }`}
                      title={wf.active ? 'Unpublish workflow back to draft' : 'Publish workflow'}
                    >
                      {wf.active ? 'Unpublish' : 'Publish'}
                    </button>

                    <button
                      onClick={() => onOpenWorkflow(wf.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#222836] text-slate-700 dark:text-slate-200 hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Open
                    </button>
                    <button
                      onClick={() => onDuplicateWorkflow(wf)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title="Duplicate workflow"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleExport(wf)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      title="Export JSON"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {workflows.length > 1 && (
                      <button
                        onClick={() => onDeleteWorkflow(wf.id)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        title="Delete workflow"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Templates Section */}
        <div className="space-y-4 pt-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Starter Templates
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Clone a working automation blueprint with real API endpoints and branching logic.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {WORKFLOW_TEMPLATES.map((tpl) => (
              <div
                key={tpl.id}
                className="p-5 rounded-xl border border-slate-200 dark:border-[#1D222E] bg-white dark:bg-[#101318] flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="text-[11px] font-mono font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    {tpl.category} · {tpl.nodeCount} nodes
                  </div>
                  <h3 className="text-sm font-semibold font-display text-slate-900 dark:text-slate-100 mt-1">
                    {tpl.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    {tpl.description}
                  </p>
                </div>
                <button
                  onClick={() => onCloneTemplate(tpl)}
                  className="w-full py-2 px-3 rounded-lg text-xs font-semibold border border-slate-200 dark:border-[#222836] text-slate-800 dark:text-slate-100 hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
                >
                  Use Template
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
