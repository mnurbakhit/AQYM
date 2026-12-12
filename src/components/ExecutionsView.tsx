import React, { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Play, Sparkles, Trash2 } from 'lucide-react';
import { ExecutionRecord } from '../types/workflow';
import { DataPaneViewer } from './DataPaneViewer';
import {ExecutionQueuePanel} from './ExecutionQueuePanel';
import {newestExecutions,executionTimestamp,laterSuccessfulNodeRun,isJavaScriptRuntimePolicyError} from '../utils/executionHistory';

interface ExecutionsViewProps {
  executions: ExecutionRecord[];
  queueToken?:string|null;
  filterWorkflowId?: string;
  onClearExecutions: () => void;
  onRetry?: (workflowId:string,nodeId?:string)=>void;
  retryDisabled?:boolean;
  onOpenWorkflow?: (workflowId: string) => void;
  onFixExecutionError?: (workflowId: string, nodeId?: string) => void;
}

export const ExecutionsView: React.FC<ExecutionsViewProps> = ({
  executions,
  queueToken,
  filterWorkflowId,
  onClearExecutions,
  onRetry,retryDisabled,
  onOpenWorkflow,
  onFixExecutionError,
}) => {
  const scoped = useMemo(() => {
    return newestExecutions(executions,filterWorkflowId);
  }, [executions, filterWorkflowId]);

  const [selectedExecId, setSelectedExecId] = useState<string | null>(
    null
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [failedOnly,setFailedOnly]=useState(false);
  const [selectedHandle,setSelectedHandle]=useState<string|null>(null);

  const selectedExec = useMemo(() => {
    const list=failedOnly?scoped.filter(e=>e.status==='error'):scoped;
    return list.find((e) => e.id === selectedExecId) ?? list[0] ?? null;
  }, [scoped, selectedExecId,failedOnly]);

  const activeNodeResult = useMemo(() => {
    if (!selectedExec) return null;
    const nodeIds = selectedExec.executionOrder;
    const targetId =
      selectedNodeId && selectedExec.nodeResults[selectedNodeId]
        ? selectedNodeId
        : nodeIds[nodeIds.length - 1];
    return targetId ? selectedExec.nodeResults[targetId] : null;
  }, [selectedExec, selectedNodeId]);

  const activeItems = useMemo(() => {
    if (!activeNodeResult) return [];
    return selectedHandle&&activeNodeResult.outputByHandle[selectedHandle] ? activeNodeResult.outputByHandle[selectedHandle] : Object.values(activeNodeResult.outputByHandle).flat();
  }, [activeNodeResult,selectedHandle]);
  const laterSuccess=useMemo(()=>selectedExec&&activeNodeResult?.status==='error'?laterSuccessfulNodeRun(scoped,selectedExec,activeNodeResult.nodeId):undefined,[scoped,selectedExec,activeNodeResult]);
  const runtimePolicyError=isJavaScriptRuntimePolicyError(activeNodeResult?.error);
  const showLaterSuccess=()=>{
    if(!laterSuccess||!activeNodeResult)return;
    setFailedOnly(false);setSelectedExecId(laterSuccess.id);setSelectedNodeId(activeNodeResult.nodeId);setSelectedHandle(null);
  };
  const steps=selectedExec?.executionOrder.filter(id=>selectedExec.nodeResults[id])??[];
  const stepIndex=activeNodeResult?steps.indexOf(activeNodeResult.nodeId):-1;
  const moveStep=(offset:number)=>{const id=steps[stepIndex+offset];if(id){setSelectedNodeId(id);setSelectedHandle(null);}};

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-[#0D1017]">
      {/* Header */}
      <div className="px-4 md:px-6 py-4 border-b border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Execution History
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {scoped.length} recorded {scoped.length === 1 ? 'run' : 'runs'} · Newest first · UTC
          </p>
        </div>
        <button type="button" className="border rounded px-2 py-1 text-xs" onClick={()=>{setSelectedExecId(null);setSelectedNodeId(null);setSelectedHandle(null);setFailedOnly(false);}}>Latest run</button>
        <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={failedOnly} onChange={e=>{setFailedOnly(e.target.checked);setSelectedNodeId(null);setSelectedHandle(null);}}/> Failed only</label>
        {scoped.length > 0 && (
          <button
            onClick={onClearExecutions}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#283042] text-slate-600 dark:text-slate-300 hover:text-red-500 hover:border-red-500/40 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear History
          </button>
        )}
      </div>

      {queueToken&&<ExecutionQueuePanel key={queueToken+':'+(filterWorkflowId??'all')} token={queueToken} workflowId={filterWorkflowId}/>}
      {(!selectedExec) ? (
        <div className="flex-1 flex items-center justify-center p-8 text-center">
          <div className="max-w-sm">
            <Play className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {failedOnly?'No failed executions':'No executions recorded yet'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              Run a workflow from the Editor using "Test Workflow" to inspect step timings and JSON payloads here.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0 overflow-y-auto lg:overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-[#262D3D]">
          {/* Left: Executions Table List */}
          <div className="lg:col-span-4 min-w-0 max-h-[40vh] lg:max-h-none overflow-y-auto bg-white dark:bg-[#141821] divide-y divide-slate-200 dark:divide-[#262D3D]">
            {scoped.filter(e=>!failedOnly||e.status==='error').map((exec) => {
              const isSelected = selectedExec?.id === exec.id;
              return (
                <button
                  key={exec.id}
                  onClick={() => {
                    setSelectedExecId(exec.id);
                    setSelectedNodeId(null);
                    setSelectedHandle(null);
                  }}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#2563EB]/8 dark:bg-[#3B82F6]/15'
                      : 'hover:bg-slate-50 dark:hover:bg-[#191F2C]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {exec.status === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {exec.workflowName}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                      {exec.durationMs} ms
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {exec.status === 'success' ? 'Succeeded' : 'Failed'} · {exec.mode}
                    </span>
                    <time dateTime={exec.startedAt}>{executionTimestamp(exec.startedAt)}</time>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Middle: Steps Executed */}
          <div className="lg:col-span-3 min-w-0 max-h-[40vh] lg:max-h-none overflow-y-auto bg-slate-50/50 dark:bg-[#11151E] p-3 space-y-2">
            <div className="flex items-center justify-between px-1 pb-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Recorded nodes
              </span>
              {selectedExec && onOpenWorkflow && (
                <button
                  onClick={() => onOpenWorkflow(selectedExec.workflowId)}
                  className="text-[11px] text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                >
                  Open Editor
                </button>
              )}
            </div>

            {selectedExec&&<p className="px-1 text-xs text-slate-500">Recorded {executionTimestamp(selectedExec.startedAt)} · {selectedExec.mode}. Past errors are preserved; they are not current runtime status.</p>}
            {selectedExec&&<div className="flex flex-wrap items-center gap-2 px-1 py-2 text-xs">
              <button type="button" className="border rounded px-2 py-1 disabled:opacity-40" disabled={stepIndex<=0} onClick={()=>moveStep(-1)}>Previous</button>
              <span>{stepIndex+1}/{steps.length} steps</span>
              <button type="button" className="border rounded px-2 py-1 disabled:opacity-40" disabled={stepIndex<0||stepIndex>=steps.length-1} onClick={()=>moveStep(1)}>Next</button>
              <button type="button" className="border rounded px-2 py-1 disabled:opacity-40" disabled={!steps.some(id=>selectedExec.nodeResults[id].status==='error')} onClick={()=>{setSelectedNodeId(steps.find(id=>selectedExec.nodeResults[id].status==='error')??null);setSelectedHandle(null);}}>First error</button>
            </div>}
            {selectedExec?.executionOrder.map((nid) => {
              const nr = selectedExec.nodeResults[nid];
              if (!nr) return null;
              const isSelected = activeNodeResult?.nodeId === nid;
              const outCount = Object.values(nr.outputByHandle).reduce(
                (s, arr) => s + arr.length,
                0
              );

              return (
                <button
                  key={nid}
                  onClick={() => {setSelectedNodeId(nid);setSelectedHandle(null);}}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[#2563EB] bg-white dark:bg-[#171C27]'
                      : 'border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {nr.nodeName}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                      {nr.durationMs} ms
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1 text-[11px] tabular-nums">
                    <Clock className="w-3 h-3 text-slate-400" />
                    <span
                      className={
                        nr.status === 'error'
                          ? 'text-red-500'
                          : nr.status === 'skipped'
                          ? 'text-slate-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {nr.status === 'error'
                        ? 'Error'
                        : nr.status === 'skipped'
                        ? 'Skipped'
                        : `${outCount} ${outCount === 1 ? 'item' : 'items'}`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right: Node Output Payload */}
          <div className="lg:col-span-5 flex flex-col min-h-0 bg-white dark:bg-[#141821]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#262D3D] flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {activeNodeResult ? activeNodeResult.nodeName : 'Node Output'}
              </span>
              {activeNodeResult && (
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {activeNodeResult.durationMs} ms
                </span>
              )}
            </div>
            {selectedExec&&onRetry&&<div className="px-4 py-2 flex flex-wrap gap-2 border-b border-slate-200 dark:border-[#262D3D]">
              {selectedExec.status==='error'&&<button disabled={retryDisabled} onClick={()=>onRetry(selectedExec.workflowId)} className="text-xs border rounded px-2 py-1 disabled:opacity-50">Retry workflow</button>}
              {activeNodeResult&&<button disabled={retryDisabled} onClick={()=>onRetry(selectedExec.workflowId,activeNodeResult.nodeId)} className="text-xs border rounded px-2 py-1 disabled:opacity-50">Test selected node</button>}
            </div>}
            {activeNodeResult&&<details className="px-4 py-2 border-b border-slate-200 dark:border-[#262D3D]"><summary className="text-xs cursor-pointer">Recorded input ({activeNodeResult.inputItems.length} items)</summary><pre className="max-h-48 overflow-auto text-xs whitespace-pre-wrap break-words mt-2">{JSON.stringify(activeNodeResult.inputItems,null,2)}</pre></details>}
            {activeNodeResult&&Object.keys(activeNodeResult.outputByHandle).length>1&&<label className="px-4 py-2 text-xs flex items-center gap-2">Output handle<select aria-label="Output handle" value={selectedHandle&&activeNodeResult.outputByHandle[selectedHandle]?selectedHandle:''} onChange={e=>setSelectedHandle(e.target.value||null)} className="rounded border p-1 bg-transparent"><option value="">All handles</option>{Object.keys(activeNodeResult.outputByHandle).map(h=><option key={h} value={h}>{h} ({activeNodeResult.outputByHandle[h].length})</option>)}</select></label>}
            {activeNodeResult?.error ? (
              <div className="p-4 space-y-3">
                <div data-testid="recorded-execution-error" className="p-3.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-400 break-words">
                  <p className="font-semibold mb-1">Recorded error · {executionTimestamp(selectedExec?.startedAt??'')}</p>
                  <p className="font-mono">{activeNodeResult.error}</p>
                </div>
                {laterSuccess&&<div data-testid="later-success-notice" className="rounded-lg border border-slate-200 dark:border-[#262D3D] p-3 text-xs">
                  <p className="font-medium text-emerald-600 dark:text-emerald-400">This node succeeded in a later recorded run.</p>
                  <p className="mt-1 text-slate-500">{executionTimestamp(laterSuccess.startedAt)} · {laterSuccess.mode}. This does not certify current runner health.</p>
                  <button type="button" onClick={showLaterSuccess} className="mt-2 border rounded px-2 py-1">View later successful run</button>
                </div>}
                {runtimePolicyError&&<p className="text-xs text-slate-500">This is a recorded server permission or runner configuration error, not necessarily a JavaScript source error. Check the latest run and current runtime settings before editing code.</p>}
                {selectedExec && onFixExecutionError && !runtimePolicyError && !laterSuccess && (
                  <button
                    onClick={() =>
                      onFixExecutionError(selectedExec.workflowId, activeNodeResult.nodeId)
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Open & Fix with AI (Free)
                  </button>
                )}
              </div>
            ) : (
              <DataPaneViewer
                items={activeItems}
                emptyMessage="Select an executed node to inspect its output payload."
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
