import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BoxSelect,
  Check,
  Copy,
  FolderPlus,
  Hand,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minus,
  Play,
  Plus,
  Power,
  Settings2,
  Sparkles,
  StickyNote,
  Trash2,
  Ungroup,
  Unlink,
  X,
} from 'lucide-react';
import { getNodeSubtitleSummary, NODE_CATALOG_MAP } from '../data/nodeCatalog';
import {
  NodeExecutionResult,
  Workflow,
  WorkflowEdge,
  WorkflowGroup,
  WorkflowNode,
} from '../types/workflow';
import { getCategoryAccent, NodeIcon } from './NodeIcon';
import {minimapBounds,centerCanvas,canvasViewport,findCanvasNodes} from '../utils/canvasNavigation';
import {EditorHistoryToolbar} from './EditorHistoryToolbar';

interface WorkflowCanvasProps {
  workflow: Workflow;
  selectedNodeId: string | null;
  activeRunningNodeId: string | null;
  nodeResults: Record<string, NodeExecutionResult>;
  isExecuting: boolean;
  onSelectNode: (nodeId: string | null) => void;
  onOpenInspector: (nodeId: string) => void;
  onUpdateNodes: (nodes: WorkflowNode[]) => void;
  onUpdateEdges: (edges: WorkflowEdge[]) => void;
  onUpdateGroups: (groups: WorkflowGroup[]) => void;
  onUpdateWorkflowBatch: (patch: {
    nodes?: WorkflowNode[];
    edges?: WorkflowEdge[];
    groups?: WorkflowGroup[];
  }) => void;
  onDeleteNode: (nodeId: string) => void;
  onDuplicateNodes: (nodeIds: string[]) => void;
  onToggleDisableNode: (nodeId: string) => void;
  onRunSingleNode: (nodeId: string) => void;
  onOpenPaletteFromPort: (sourceNodeId: string, sourceHandle: string, position?: { x: number; y: number }) => void;
  onOpenPaletteAtPosition: (pos: { x: number; y: number }) => void;
  onInsertNodeOnEdge: (edge: WorkflowEdge) => void;
  onOpenPaletteBlank: () => void;
  onTidyLayout: () => void;
  onAddStickyNoteAt: (pos: { x: number; y: number }) => void;
  onFixNodeWithAi?: (nodeId: string) => void;
}

const NODE_WIDTH = 224;
const NODE_HEIGHT = 76;

const GROUP_STYLES: Record<
  WorkflowGroup['color'],
  { border: string; bg: string; title: string; swatch: string }
> = {
  slate: {
    border: 'border-slate-300/80 dark:border-slate-700/80',
    bg: 'bg-slate-200/35 dark:bg-slate-800/25',
    title: 'text-slate-700 dark:text-slate-300',
    swatch: 'bg-slate-500',
  },
  indigo: {
    border: 'border-indigo-400/50 dark:border-indigo-500/40',
    bg: 'bg-indigo-500/8 dark:bg-indigo-500/10',
    title: 'text-indigo-700 dark:text-indigo-300',
    swatch: 'bg-indigo-500',
  },
  emerald: {
    border: 'border-emerald-400/50 dark:border-emerald-500/40',
    bg: 'bg-emerald-500/8 dark:bg-emerald-500/10',
    title: 'text-emerald-700 dark:text-emerald-300',
    swatch: 'bg-emerald-500',
  },
  amber: {
    border: 'border-amber-400/50 dark:border-amber-500/40',
    bg: 'bg-amber-500/8 dark:bg-amber-500/10',
    title: 'text-amber-700 dark:text-amber-300',
    swatch: 'bg-amber-500',
  },
  coral: {
    border: 'border-[#2563EB]/50 dark:border-[#3B82F6]/45',
    bg: 'bg-[#2563EB]/8 dark:bg-[#3B82F6]/12',
    title: 'text-[#2563EB] dark:text-[#60A5FA]',
    swatch: 'bg-[#2563EB]',
  },
};

type ContextMenuState =
  | { kind: 'canvas'; screenX: number; screenY: number; canvasX: number; canvasY: number }
  | { kind: 'node'; screenX: number; screenY: number; nodeId: string }
  | { kind: 'edge'; screenX: number; screenY: number; edge: WorkflowEdge }
  | { kind: 'group'; screenX: number; screenY: number; groupId: string };

function getPortOffsetY(index: number, total: number, height: number): number {
  if (total <= 1) return height / 2;
  const padding = 20;
  const usable = height - padding * 2;
  return padding + (usable * index) / (total - 1);
}

function computeBezierPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { path: string; midX: number; midY: number } {
  const dx = Math.max(Math.abs(x2 - x1) * 0.5, 64);
  const cp1x = x1 + dx;
  const cp2x = x2 - dx;
  const path = `M ${x1} ${y1} C ${cp1x} ${y1}, ${cp2x} ${y2}, ${x2} ${y2}`;
  return { path, midX: (x1 + x2) / 2, midY: (y1 + y2) / 2 };
}

export const WorkflowCanvas: React.FC<WorkflowCanvasProps> = ({
  workflow,
  selectedNodeId,
  activeRunningNodeId,
  nodeResults,
  isExecuting,
  onSelectNode,
  onOpenInspector,
  onUpdateNodes,
  onUpdateEdges,
  onUpdateGroups,
  onUpdateWorkflowBatch,
  onDeleteNode,
  onDuplicateNodes,
  onToggleDisableNode,
  onRunSingleNode,
  onOpenPaletteFromPort,
  onOpenPaletteAtPosition,
  onInsertNodeOnEdge,
  onOpenPaletteBlank,
  onTidyLayout,
  onAddStickyNoteAt,
  onFixNodeWithAi,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  const [pan, setPan] = useState({ x: 60, y: 80 });
  const [zoom, setZoom] = useState(1);
  const [nodeQuery,setNodeQuery]=useState('');
  const [showMinimap,setShowMinimap]=useState(true);
  const [viewport,setViewport]=useState({width:0,height:0});
  useEffect(()=>{
    const el=containerRef.current;if(!el)return;
    const measure=()=>setViewport({width:el.clientWidth,height:el.clientHeight});
    measure();const observer=new ResizeObserver(measure);observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>setNodeQuery(''),[workflow.id]);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [interactionMode, setInteractionMode] = useState<'pan' | 'select'>('pan');

  // Multi-select state (synced with single selectedNodeId)
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Drag states
  const [panning, setPanning] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  const [draggingNodes, setDraggingNodes] = useState<{
    startMouseX: number;
    startMouseY: number;
    origPositions: Record<string, { x: number; y: number }>;
  } | null>(null);

  const [draggingGroup, setDraggingGroup] = useState<{
    groupId: string;
    startMouseX: number;
    startMouseY: number;
    origGroupPos: { x: number; y: number };
    containedNodeOrigPos: Record<string, { x: number; y: number }>;
  } | null>(null);

  const [resizingGroup, setResizingGroup] = useState<{
    groupId: string;
    startMouseX: number;
    startMouseY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const [connecting, setConnecting] = useState<{
    sourceNodeId: string;
    sourceHandle: string;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  const groups = useMemo(()=>workflow.groups ?? [],[workflow.groups]);

  const activeSelectedSet = useMemo(() => {
    const existing=new Set(workflow.nodes.map(n=>n.id));
    const s = new Set<string>(multiSelectedIds.filter(id=>existing.has(id)));
    if (selectedNodeId&&existing.has(selectedNodeId)) s.add(selectedNodeId);
    return s;
  }, [multiSelectedIds, selectedNodeId,workflow.nodes]);

  const screenToCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const handleFitView = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || (workflow.nodes.length === 0 && groups.length === 0)) {
      setPan({ x: 80, y: 80 });
      setZoom(1);
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of workflow.nodes) {
      const w = n.type === 'sticky_note' ? Number(n.parameters.width || 260) : NODE_WIDTH;
      const h = n.type === 'sticky_note' ? Number(n.parameters.height || 130) : NODE_HEIGHT;
      minX = Math.min(minX, n.position.x);
      minY = Math.min(minY, n.position.y);
      maxX = Math.max(maxX, n.position.x + w);
      maxY = Math.max(maxY, n.position.y + h);
    }
    for (const g of groups) {
      minX = Math.min(minX, g.position.x);
      minY = Math.min(minY, g.position.y);
      maxX = Math.max(maxX, g.position.x + g.size.width);
      maxY = Math.max(maxY, g.position.y + g.size.height);
    }
    const contentW = Math.max(maxX - minX, 300);
    const contentH = Math.max(maxY - minY, 200);
    const pad = 90;
    const nextZoom = Math.min(
      1.1,
      Math.max(0.45, Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH))
    );
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: (rect.width - contentW * nextZoom) / 2 - minX * nextZoom,
      y: (rect.height - contentH * nextZoom) / 2 - minY * nextZoom,
    });
  }, [workflow.nodes, groups]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setEditingGroupId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (panning) {
        setPan({
          x: panning.origX + (e.clientX - panning.startX),
          y: panning.origY + (e.clientY - panning.startY),
        });
      } else if (marquee) {
        const pt = screenToCanvas(e.clientX, e.clientY);
        setMarquee((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
      } else if (draggingNodes) {
        const dx = (e.clientX - draggingNodes.startMouseX) / zoom;
        const dy = (e.clientY - draggingNodes.startMouseY) / zoom;
        let changed=false;
        const nextNodes=workflow.nodes.map((n) => {
            const orig = draggingNodes.origPositions[n.id];
            if (!orig) return n;
            const x=Math.round((orig.x+dx)/10)*10,y=Math.round((orig.y+dy)/10)*10;
            if(n.position.x===x&&n.position.y===y)return n;
            changed=true;return {...n,position:{x,y}};
          });
        if(changed)onUpdateNodes(nextNodes);
      } else if (draggingGroup) {
        const dx = Math.round(((e.clientX - draggingGroup.startMouseX) / zoom) / 10) * 10;
        const dy = Math.round(((e.clientY - draggingGroup.startMouseY) / zoom) / 10) * 10;
        const nextGroups = groups.map((g) =>
          g.id === draggingGroup.groupId
            ? {
                ...g,
                position: {
                  x: draggingGroup.origGroupPos.x + dx,
                  y: draggingGroup.origGroupPos.y + dy,
                },
              }
            : g
        );
        const nextNodes = workflow.nodes.map((n) => {
          const orig = draggingGroup.containedNodeOrigPos[n.id];
          if (!orig) return n;
          return {
            ...n,
            position: { x: orig.x + dx, y: orig.y + dy },
          };
        });
        onUpdateWorkflowBatch({ groups: nextGroups, nodes: nextNodes });
      } else if (resizingGroup) {
        const dx = (e.clientX - resizingGroup.startMouseX) / zoom;
        const dy = (e.clientY - resizingGroup.startMouseY) / zoom;
        const nextW = Math.max(240, Math.round((resizingGroup.origW + dx) / 10) * 10);
        const nextH = Math.max(150, Math.round((resizingGroup.origH + dy) / 10) * 10);
        onUpdateGroups(
          groups.map((g) =>
            g.id === resizingGroup.groupId ? { ...g, size: { width: nextW, height: nextH } } : g
          )
        );
      } else if (connecting) {
        const pt = screenToCanvas(e.clientX, e.clientY);
        setConnecting((prev) => (prev ? { ...prev, currentX: pt.x, currentY: pt.y } : null));
      }
    };

    const handleMouseUp = () => {
      if (marquee) {
        const x1 = Math.min(marquee.startX, marquee.currentX);
        const y1 = Math.min(marquee.startY, marquee.currentY);
        const x2 = Math.max(marquee.startX, marquee.currentX);
        const y2 = Math.max(marquee.startY, marquee.currentY);
        if (Math.abs(x2 - x1) > 8 && Math.abs(y2 - y1) > 8) {
          const hits = workflow.nodes
            .filter((n) => {
              const w = n.type === 'sticky_note' ? Number(n.parameters.width || 260) : NODE_WIDTH;
              const h = n.type === 'sticky_note' ? Number(n.parameters.height || 130) : NODE_HEIGHT;
              const cx = n.position.x + w / 2;
              const cy = n.position.y + h / 2;
              return cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2;
            })
            .map((n) => n.id);
          setMultiSelectedIds(hits);
          onSelectNode(hits[0] ?? null);
        }
        setMarquee(null);
      }
      setPanning(null);
      setDraggingNodes(null);
      setDraggingGroup(null);
      setResizingGroup(null);
      setConnecting(null);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    panning,
    marquee,
    draggingNodes,
    draggingGroup,
    resizingGroup,
    connecting,
    zoom,
    workflow.nodes,
    groups,
    onUpdateNodes,
    onUpdateGroups,
    onUpdateWorkflowBatch,
    onSelectNode,
    screenToCanvas,
  ]);

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.07 : 0.93;
      const nextZoom = Math.min(1.8, Math.max(0.35, Number((zoom * factor).toFixed(3))));
      const ratio = nextZoom / zoom;
      setPan({
        x: mouseX - (mouseX - pan.x) * ratio,
        y: mouseY - (mouseY - pan.y) * ratio,
      });
      setZoom(nextZoom);
    }
  };

  const nodeMap = useMemo(
    () => new Map(workflow.nodes.map((n) => [n.id, n])),
    [workflow.nodes]
  );

  const getOutputPortCoords = (node: WorkflowNode, handleId: string) => {
    const def = NODE_CATALOG_MAP[node.type];
    const outputs = def?.outputs ?? [{ id: 'main' }];
    const idx = Math.max(0, outputs.findIndex((o) => o.id === handleId));
    return {
      x: node.position.x + NODE_WIDTH,
      y: node.position.y + getPortOffsetY(idx, outputs.length, NODE_HEIGHT),
    };
  };

  const getInputPortCoords = (node: WorkflowNode, handleId: string) => {
    const def = NODE_CATALOG_MAP[node.type];
    const inputs = def?.inputs ?? [{ id: 'main' }];
    const idx = Math.max(0, inputs.findIndex((i) => i.id === handleId));
    return {
      x: node.position.x,
      y: node.position.y + getPortOffsetY(idx, inputs.length, NODE_HEIGHT),
    };
  };

  const completeConnection = (targetNodeId: string, targetHandle: string) => {
    if (!connecting) return;
    if (connecting.sourceNodeId === targetNodeId) {
      setConnecting(null);
      return;
    }
    const exists = workflow.edges.some(
      (edge) =>
        edge.source === connecting.sourceNodeId &&
        edge.sourceHandle === connecting.sourceHandle &&
        edge.target === targetNodeId &&
        edge.targetHandle === targetHandle
    );
    if (!exists) {
      onUpdateEdges([
        ...workflow.edges,
        {
          id: `edge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          source: connecting.sourceNodeId,
          sourceHandle: connecting.sourceHandle,
          target: targetNodeId,
          targetHandle,
        },
      ]);
    }
    setConnecting(null);
  };

  const createGroupFromSelection = useCallback(
    (nodeIds: string[]) => {
      const targetNodes = workflow.nodes.filter((n) => nodeIds.includes(n.id));
      if (targetNodes.length === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of targetNodes) {
        const w = n.type === 'sticky_note' ? Number(n.parameters.width || 260) : NODE_WIDTH;
        const h = n.type === 'sticky_note' ? Number(n.parameters.height || 130) : NODE_HEIGHT;
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + w);
        maxY = Math.max(maxY, n.position.y + h);
      }
      const padX = 36;
      const padTop = 52;
      const padBottom = 32;
      const newGroup: WorkflowGroup = {
        id: `grp_${Date.now()}`,
        title: `Flow Group ${groups.length + 1}`,
        color: 'indigo',
        position: { x: minX - padX, y: minY - padTop },
        size: {
          width: Math.max(280, maxX - minX + padX * 2),
          height: Math.max(170, maxY - minY + padTop + padBottom),
        },
      };
      onUpdateGroups([...groups, newGroup]);
      setSelectedGroupId(newGroup.id);
      setEditingGroupId(newGroup.id);
    },
    [workflow.nodes, groups, onUpdateGroups]
  );

  const createGroupAtPoint = (canvasX: number, canvasY: number) => {
    const newGroup: WorkflowGroup = {
      id: `grp_${Date.now()}`,
      title: `Flow Group ${groups.length + 1}`,
      color: 'slate',
      position: { x: Math.round(canvasX / 10) * 10, y: Math.round(canvasY / 10) * 10 },
      size: { width: 420, height: 240 },
    };
    onUpdateGroups([...groups, newGroup]);
    setSelectedGroupId(newGroup.id);
    setEditingGroupId(newGroup.id);
  };

  const getContainedNodeIds = (group: WorkflowGroup) => {
    return workflow.nodes
      .filter((n) => {
        const w = n.type === 'sticky_note' ? Number(n.parameters.width || 260) : NODE_WIDTH;
        const h = n.type === 'sticky_note' ? Number(n.parameters.height || 130) : NODE_HEIGHT;
        const cx = n.position.x + w / 2;
        const cy = n.position.y + h / 2;
        return (
          cx >= group.position.x &&
          cx <= group.position.x + group.size.width &&
          cy >= group.position.y &&
          cy <= group.position.y + group.size.height
        );
      })
      .map((n) => n.id);
  };

  const stickyNotes = workflow.nodes.filter((n) => n.type === 'sticky_note');
  const standardNodes = workflow.nodes.filter((n) => n.type !== 'sticky_note');
  const minorStep = 24 * zoom;
  const majorStep = 120 * zoom;

  const selectedIdsList = Array.from(activeSelectedSet);
  const searchResults=useMemo(()=>findCanvasNodes(workflow.nodes,nodeQuery),[workflow.nodes,nodeQuery]);
  const miniBounds=useMemo(()=>minimapBounds([
    ...workflow.nodes.map(n=>({x:n.position.x,y:n.position.y,width:n.type==='sticky_note'?Number(n.parameters.width||260):NODE_WIDTH,height:n.type==='sticky_note'?Number(n.parameters.height||130):NODE_HEIGHT})),
    ...(workflow.groups??[]).map(g=>({x:g.position.x,y:g.position.y,width:g.size.width,height:g.size.height}))
  ]),[workflow.nodes,workflow.groups]);
  const viewRect=canvasViewport(pan,viewport,zoom);
  const focusNode=(node:WorkflowNode)=>{
    setMultiSelectedIds([]);setSelectedGroupId(null);onSelectNode(node.id);
    const w=node.type==='sticky_note'?Number(node.parameters.width||260):NODE_WIDTH;
    const h=node.type==='sticky_note'?Number(node.parameters.height||130):NODE_HEIGHT;
    setPan(centerCanvas({x:node.position.x+w/2,y:node.position.y+h/2},viewport,zoom));
    setNodeQuery('');
  };

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="Workflow studio canvas"
      onWheel={handleWheel}
      onContextMenu={(e) => {
        e.preventDefault();
        const pt = screenToCanvas(e.clientX, e.clientY);
        const rect = containerRef.current?.getBoundingClientRect();
        setContextMenu({
          kind: 'canvas',
          screenX: e.clientX - (rect?.left || 0),
          screenY: e.clientY - (rect?.top || 0),
          canvasX: pt.x,
          canvasY: pt.y,
        });
      }}
      onMouseUp={(event) => {
        if (!connecting || event.button !== 0 ||
            (event.target !== event.currentTarget && !(event.target instanceof HTMLElement && event.target.dataset.canvasBg === 'true'))) return;
        const { x, y } = screenToCanvas(event.clientX, event.clientY);
        if (Math.hypot(x - connecting.startX, y - connecting.startY) * zoom < 12) return;
        onOpenPaletteFromPort(connecting.sourceNodeId, connecting.sourceHandle, {
          x: Math.round(x / 10) * 10,
          y: Math.round(y / 10) * 10,
        });
      }}
      onMouseDown={(e) => {
        setContextMenu(null);
        if (e.button !== 0) return;
        if (
          e.target === containerRef.current ||
          (e.target as HTMLElement).dataset.canvasBg === 'true'
        ) {
          setSelectedGroupId(null);
          if (e.shiftKey || interactionMode === 'select') {
            const pt = screenToCanvas(e.clientX, e.clientY);
            setMarquee({ startX: pt.x, startY: pt.y, currentX: pt.x, currentY: pt.y });
          } else {
            onSelectNode(null);
            setMultiSelectedIds([]);
            setPanning({
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            });
          }
        }
      }}
      className={`relative flex-1 h-full overflow-hidden bg-[#F7F8FA] dark:bg-[#090B0E] select-none ${
        interactionMode === 'select' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
      }`}
      style={{
        backgroundImage: `
          linear-gradient(to right, rgba(37, 99, 235, 0.08) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(37, 99, 235, 0.08) 1px, transparent 1px),
          linear-gradient(to right, rgba(100, 116, 139, 0.065) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(100, 116, 139, 0.065) 1px, transparent 1px)
        `,
        backgroundSize: `${majorStep}px ${majorStep}px, ${majorStep}px ${majorStep}px, ${minorStep}px ${minorStep}px, ${minorStep}px ${minorStep}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
      }}
    >
      {/* Local node search: does not change workflow content or request server data. */}
      <div className="absolute left-4 top-4 z-30 w-52 max-w-[40%]" onMouseDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
        <input aria-label="Find workflow node" placeholder="Find node…" value={nodeQuery}
          onChange={e=>setNodeQuery(e.target.value)}
          onKeyDown={e=>{if(e.key==='Escape')setNodeQuery('');if(e.key==='Enter'&&searchResults[0])focusNode(searchResults[0]);}}
          className="w-full rounded-lg border border-slate-200 dark:border-[#222836] bg-white/95 dark:bg-[#101318]/95 px-3 py-2 text-xs shadow-sm focus:outline-none focus:border-[#2563EB]"/>
        {nodeQuery.trim()&&<div className="mt-1 rounded-lg border border-slate-200 dark:border-[#222836] bg-white dark:bg-[#101318] shadow-lg max-h-56 overflow-auto">
          {searchResults.length===0?<p className="p-3 text-xs text-slate-500">No matching nodes</p>:searchResults.map(n=><button key={n.id} data-testid="canvas-search-result" type="button" onClick={()=>focusNode(n)} className="block w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-[#181D27] text-xs"><span className="block truncate font-medium">{n.name}</span><span className="font-mono text-slate-500">{n.type}</span></button>)}
        </div>}
      </div>
      {/* Multi-Select Floating Action Bar */}
      {selectedIdsList.length > 1 && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white dark:bg-[#101318] border border-slate-200 dark:border-[#222836] shadow-md"
        >
          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
            {selectedIdsList.length} selected
          </span>
          <div className="w-px h-4 bg-slate-200 dark:bg-[#222836]" />
          <button
            onClick={() => createGroupFromSelection(selectedIdsList)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:bg-[#2563EB]/10 cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            Group Flows
          </button>
          <button
            onClick={() => onDuplicateNodes(selectedIdsList)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Copy className="w-3.5 h-3.5" />
            Duplicate
          </button>
          <button
            onClick={() => {
              const setDel = new Set(selectedIdsList);
              onUpdateWorkflowBatch({
                nodes: workflow.nodes.filter((n) => !setDel.has(n.id)),
                edges: workflow.edges.filter(
                  (edge) => !setDel.has(edge.source) && !setDel.has(edge.target)
                ),
              });
              setMultiSelectedIds([]);
              onSelectNode(null);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
        </div>
      )}

      {/* Empty Canvas Prompt */}
      {standardNodes.length === 0 && groups.length === 0 && (
        <div
          data-canvas-bg="true"
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <div className="pointer-events-auto text-center max-w-sm px-6 py-7 rounded-xl bg-white/95 dark:bg-[#101318]/95 border border-slate-200 dark:border-[#222836] shadow-sm">
            <h3 className="text-sm font-semibold font-display text-slate-900 dark:text-slate-100">
              Start building your workflow
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
              Add a trigger node or right-click anywhere on the canvas to insert nodes, sticky notes, or flow groups.
            </p>
            <button
              onClick={onOpenPaletteBlank}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add First Step
            </button>
          </div>
        </div>
      )}

      {/* Transformed Canvas Layer */}
      <div
        data-canvas-bg="true"
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          width: '4000px',
          height: '4000px',
        }}
      >
        {/* FLOW GROUPS (Visual Containers behind nodes) */}
        {groups.map((grp) => {
          const style = GROUP_STYLES[grp.color] || GROUP_STYLES.slate;
          const isSelected = selectedGroupId === grp.id;
          const memberCount = getContainedNodeIds(grp).length;

          return (
            <div
              key={grp.id}
              style={{
                left: grp.position.x,
                top: grp.position.y,
                width: grp.size.width,
                height: grp.size.height,
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rect = containerRef.current?.getBoundingClientRect();
                setSelectedGroupId(grp.id);
                setContextMenu({
                  kind: 'group',
                  screenX: e.clientX - (rect?.left || 0),
                  screenY: e.clientY - (rect?.top || 0),
                  groupId: grp.id,
                });
              }}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                setContextMenu(null);
                setSelectedGroupId(grp.id);
                const containedIds = getContainedNodeIds(grp);
                const containedNodeOrigPos: Record<string, { x: number; y: number }> = {};
                for (const id of containedIds) {
                  const found = nodeMap.get(id);
                  if (found) containedNodeOrigPos[id] = { ...found.position };
                }
                setDraggingGroup({
                  groupId: grp.id,
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origGroupPos: { ...grp.position },
                  containedNodeOrigPos,
                });
              }}
              className={`group/grp absolute rounded-xl border border-dashed transition-colors cursor-move ${style.bg} ${
                isSelected ? 'border-[#2563EB]' : style.border
              }`}
            >
              {/* Group Header */}
              <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                {editingGroupId === grp.id ? (
                  <input
                    autoFocus
                    type="text"
                    value={grp.title}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      onUpdateGroups(
                        groups.map((g) =>
                          g.id === grp.id ? { ...g, title: e.target.value } : g
                        )
                      )
                    }
                    onBlur={() => setEditingGroupId(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setEditingGroupId(null);
                    }}
                    className={`text-xs font-semibold bg-white/80 dark:bg-[#0D1017]/80 px-2 py-0.5 rounded border border-[#2563EB] focus:outline-none ${style.title}`}
                  />
                ) : (
                  <div
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setEditingGroupId(grp.id);
                    }}
                    className="flex items-center gap-2 min-w-0"
                  >
                    <span className={`text-xs font-semibold truncate ${style.title}`}>
                      {grp.title}
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      · {memberCount} {memberCount === 1 ? 'node' : 'nodes'}
                    </span>
                  </div>
                )}

                <div className="opacity-0 group-hover/grp:opacity-100 transition-opacity flex items-center gap-1">
                  {(['slate', 'indigo', 'emerald', 'amber', 'coral'] as const).map((c) => (
                    <button
                      key={c}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateGroups(
                          groups.map((g) => (g.id === grp.id ? { ...g, color: c } : g))
                        );
                      }}
                      className={`w-3 h-3 rounded-full ${GROUP_STYLES[c].swatch} ${
                        grp.color === c ? 'ring-2 ring-offset-1 ring-slate-400' : 'opacity-70 hover:opacity-100'
                      } cursor-pointer`}
                      title={`Tint ${c}`}
                    />
                  ))}
                  <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateGroups(groups.filter((g) => g.id !== grp.id));
                    }}
                    className="ml-1 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    title="Ungroup (Keep nodes)"
                  >
                    <Ungroup className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Bottom-Right Resize Handle */}
              <div
                onMouseDown={(e) => {
                  e.stopPropagation();
                  setResizingGroup({
                    groupId: grp.id,
                    startMouseX: e.clientX,
                    startMouseY: e.clientY,
                    origW: grp.size.width,
                    origH: grp.size.height,
                  });
                }}
                className="absolute bottom-1 right-1 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-0.5 text-slate-400 hover:text-[#2563EB]"
                title="Resize group"
              >
                <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 fill-current">
                  <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </div>
            </div>
          );
        })}

        {/* Sticky Notes */}
        {stickyNotes.map((note) => {
          const w = Number(note.parameters.width || 260);
          const h = Number(note.parameters.height || 130);
          const isSelected = activeSelectedSet.has(note.id);
          return (
            <div
              key={note.id}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rect = containerRef.current?.getBoundingClientRect();
                onSelectNode(note.id);
                setContextMenu({
                  kind: 'node',
                  screenX: e.clientX - (rect?.left || 0),
                  screenY: e.clientY - (rect?.top || 0),
                  nodeId: note.id,
                });
              }}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                setContextMenu(null);
                onSelectNode(note.id);
                setDraggingNodes({
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origPositions: { [note.id]: { ...note.position } },
                });
              }}
              style={{
                left: note.position.x,
                top: note.position.y,
                width: w,
                minHeight: h,
              }}
              className={`absolute rounded-lg p-3 border transition-colors cursor-move ${
                isSelected
                  ? 'border-[#2563EB] bg-amber-50/90 dark:bg-[#1A1F2B]/95'
                  : 'border-amber-300/70 dark:border-amber-500/25 bg-amber-50/75 dark:bg-[#141822]/90'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 truncate">
                  {note.name}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteNode(note.id);
                  }}
                  className="p-0.5 rounded text-slate-400 hover:text-red-500 cursor-pointer"
                  title="Delete note"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <textarea
                value={String(note.parameters.content || '')}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  onUpdateNodes(
                    workflow.nodes.map((n) =>
                      n.id === note.id
                        ? { ...n, parameters: { ...n.parameters, content: e.target.value } }
                        : n
                    )
                  );
                }}
                rows={3}
                className="w-full bg-transparent text-xs text-slate-700 dark:text-slate-300 leading-relaxed resize-none focus:outline-none"
              />
            </div>
          );
        })}

        {/* SVG Edges Layer */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none overflow-visible">
          {workflow.edges.map((edge) => {
            const srcNode = nodeMap.get(edge.source);
            const tgtNode = nodeMap.get(edge.target);
            if (!srcNode || !tgtNode) return null;

            const start = getOutputPortCoords(srcNode, edge.sourceHandle);
            const end = getInputPortCoords(tgtNode, edge.targetHandle);
            const { path } = computeBezierPath(start.x, start.y, end.x, end.y);

            const srcRes = nodeResults[edge.source];
            const itemsThroughEdge = srcRes?.outputByHandle[edge.sourceHandle] ?? [];
            const hasFlow = srcRes?.status === 'success' && itemsThroughEdge.length > 0;
            const isHovered = hoveredEdgeId === edge.id;
            const isActiveFlow = isExecuting && activeRunningNodeId === edge.target;

            return (
              <g key={edge.id}>
                <path
                  d={path}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={18}
                  className="pointer-events-auto cursor-pointer"
                  onMouseEnter={() => setHoveredEdgeId(edge.id)}
                  onMouseLeave={() => setHoveredEdgeId(null)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = containerRef.current?.getBoundingClientRect();
                    setContextMenu({
                      kind: 'edge',
                      screenX: e.clientX - (rect?.left || 0),
                      screenY: e.clientY - (rect?.top || 0),
                      edge,
                    });
                  }}
                />
                <path
                  d={path}
                  fill="none"
                  stroke={
                    isActiveFlow
                      ? '#2563EB'
                      : isHovered
                      ? '#2563EB'
                      : hasFlow
                      ? '#059669'
                      : '#64748B'
                  }
                  strokeOpacity={isHovered || hasFlow || isActiveFlow ? 0.95 : 0.45}
                  strokeWidth={isHovered || isActiveFlow ? 2.5 : 2}
                  className={isActiveFlow ? 'animate-edge-flow' : 'transition-colors duration-150'}
                />
              </g>
            );
          })}

          {connecting && (
            <path
              d={
                computeBezierPath(
                  connecting.startX,
                  connecting.startY,
                  connecting.currentX,
                  connecting.currentY
                ).path
              }
              fill="none"
              stroke="#2563EB"
              strokeWidth={2}
              strokeDasharray="5 5"
            />
          )}

          {/* Marquee Selection Rectangle */}
          {marquee && (
            <rect
              x={Math.min(marquee.startX, marquee.currentX)}
              y={Math.min(marquee.startY, marquee.currentY)}
              width={Math.abs(marquee.currentX - marquee.startX)}
              height={Math.abs(marquee.currentY - marquee.startY)}
              fill="#2563EB"
              fillOpacity={0.08}
              stroke="#2563EB"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          )}
        </svg>

        {/* Edge Midpoint Badges & Hover Actions */}
        {workflow.edges.map((edge) => {
          const srcNode = nodeMap.get(edge.source);
          const tgtNode = nodeMap.get(edge.target);
          if (!srcNode || !tgtNode) return null;

          const start = getOutputPortCoords(srcNode, edge.sourceHandle);
          const end = getInputPortCoords(tgtNode, edge.targetHandle);
          const { midX, midY } = computeBezierPath(start.x, start.y, end.x, end.y);
          const isHovered = hoveredEdgeId === edge.id;
          const srcRes = nodeResults[edge.source];
          const count = srcRes?.outputByHandle[edge.sourceHandle]?.length;

          return (
            <div
              key={`ctrl_${edge.id}`}
              onMouseEnter={() => setHoveredEdgeId(edge.id)}
              onMouseLeave={() => setHoveredEdgeId(null)}
              style={{ left: midX, top: midY }}
              className="absolute -translate-x-1/2 -translate-y-1/2 z-10 flex items-center gap-1"
            >
              {isHovered ? (
                <div className="flex items-center gap-1 px-1 py-0.5 rounded-md bg-white dark:bg-[#1A202E] border border-slate-200 dark:border-[#2E3648] shadow-sm">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onInsertNodeOnEdge(edge);
                    }}
                    className="p-1 rounded text-slate-600 dark:text-slate-300 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="Insert node between"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateEdges(workflow.edges.filter((ed) => ed.id !== edge.id));
                    }}
                    className="p-1 rounded text-slate-600 dark:text-slate-300 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="Delete connection"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ) : typeof count === 'number' && srcRes?.status === 'success' ? (
                <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums font-medium rounded bg-white/95 dark:bg-[#141821]/95 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                  {count} {count === 1 ? 'item' : 'items'}
                </span>
              ) : null}
            </div>
          );
        })}

        {/* Standard Workflow Nodes */}
        {standardNodes.map((node) => {
          const def = NODE_CATALOG_MAP[node.type];
          const accent = getCategoryAccent(def?.category || 'network');
          const isSelected = activeSelectedSet.has(node.id);
          const isRunning = activeRunningNodeId === node.id;
          const result = nodeResults[node.id];
          const summary = getNodeSubtitleSummary(node.type, node.parameters);

          const totalOutItems = result
            ? Object.values(result.outputByHandle).reduce((sum, arr) => sum + arr.length, 0)
            : 0;

          return (
            <div
              key={node.id}
              data-testid="canvas-node"
              data-node-id={node.id}
              data-node-type={node.type}
              style={{
                left: node.position.x,
                top: node.position.y,
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rect = containerRef.current?.getBoundingClientRect();
                if (!activeSelectedSet.has(node.id)) {
                  onSelectNode(node.id);
                  setMultiSelectedIds([node.id]);
                }
                setContextMenu({
                  kind: 'node',
                  screenX: e.clientX - (rect?.left || 0),
                  screenY: e.clientY - (rect?.top || 0),
                  nodeId: node.id,
                });
              }}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                setContextMenu(null);

                let nextSelected = new Set(activeSelectedSet);
                if (e.ctrlKey || e.metaKey || e.shiftKey) {
                  if (nextSelected.has(node.id)) nextSelected.delete(node.id);
                  else nextSelected.add(node.id);
                  const arr = Array.from(nextSelected);
                  setMultiSelectedIds(arr);
                  onSelectNode(arr[0] ?? null);
                } else {
                  if (!nextSelected.has(node.id)) {
                    nextSelected = new Set([node.id]);
                    setMultiSelectedIds([node.id]);
                  }
                  onSelectNode(node.id);
                }

                const origPositions: Record<string, { x: number; y: number }> = {};
                Array.from(nextSelected).forEach((id) => {
                  const found = nodeMap.get(id);
                  if (found) origPositions[id] = { ...found.position };
                });

                setDraggingNodes({
                  startMouseX: e.clientX,
                  startMouseY: e.clientY,
                  origPositions,
                });
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onOpenInspector(node.id);
              }}
              className={`a2u-studio-node group absolute flex flex-col rounded-lg bg-white dark:bg-[#101318] border transition-colors cursor-pointer ${
                node.disabled ? 'opacity-55' : ''
              } ${
                isRunning
                  ? 'border-[#2563EB] ring-2 ring-[#2563EB]/30'
                  : isSelected
                  ? 'border-[#2563EB] ring-1 ring-[#2563EB]/40'
                  : result?.status === 'error'
                  ? 'border-red-500/80'
                  : result?.status === 'success'
                  ? 'border-emerald-500/50'
                  : 'border-slate-200 dark:border-[#222836] hover:border-slate-300 dark:hover:border-[#343E54]'
              }`}
            >
              {/* Hover Quick Actions */}
              <div className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute -top-8 right-1 flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-white dark:bg-[#161A22] border border-slate-200 dark:border-[#262D3D] shadow-sm z-20">
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRunSingleNode(node.id);
                  }}
                  className="p-1 rounded text-slate-600 dark:text-slate-300 hover:text-[#2563EB] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="Test up to this node"
                >
                  <Play className="w-3 h-3" />
                </button>
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleDisableNode(node.id);
                  }}
                  className="p-1 rounded text-slate-600 dark:text-slate-300 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title={node.disabled ? 'Enable node' : 'Disable node'}
                >
                  <Power className="w-3 h-3" />
                </button>
                <button
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteNode(node.id);
                  }}
                  className="p-1 rounded text-slate-600 dark:text-slate-300 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  title="Delete node"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>

              {/* Top Architectural Blueprint Band */}
              <div
                className={`h-5 px-2.5 rounded-t-[7px] border-b flex items-center justify-between gap-2 shrink-0 ${
                  def?.isTrigger
                    ? 'bg-[#2563EB]/8 dark:bg-[#3B82F6]/12 border-[#2563EB]/20 dark:border-[#3B82F6]/25'
                    : 'bg-slate-50/90 dark:bg-[#141820] border-slate-100 dark:border-[#1B202C]'
                }`}
              >
                <span
                  className={`font-mono text-[9px] font-semibold uppercase tracking-wider truncate ${
                    def?.isTrigger
                      ? 'text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {def?.isTrigger ? 'Trigger' : def?.category || 'step'}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {result && result.status !== 'skipped' && (
                    <span className="font-mono text-[9px] tabular-nums text-slate-400 dark:text-slate-500">
                      {result.status === 'error' ? 'Err' : `${totalOutItems} · ${result.durationMs}ms`}
                    </span>
                  )}
                  {isRunning ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#2563EB]" />
                  ) : result?.status === 'success' ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : result?.status === 'error' ? (
                    <AlertCircle className="w-3 h-3 text-red-500" />
                  ) : null}
                </div>
              </div>

              {/* Input Ports (Diamond Blueprint Pins) */}
              {def?.inputs.map((inp, idx) => {
                const topPx = getPortOffsetY(idx, def.inputs.length, NODE_HEIGHT);
                return (
                  <div
                    key={inp.id}
                    style={{ top: topPx }}
                    onMouseUp={(e) => {
                      e.stopPropagation();
                      completeConnection(node.id, inp.id);
                    }}
                    className="absolute -left-1.5 -translate-y-1/2 flex items-center"
                  >
                    <div
                      className={`w-3 h-3 rounded-[2px] rotate-45 border-2 bg-white dark:bg-[#090B0E] transition-transform ${
                        connecting
                          ? 'border-[#2563EB] scale-125'
                          : 'border-slate-400 dark:border-slate-500 hover:border-[#2563EB]'
                      }`}
                    />
                    {inp.label && (
                      <span className="ml-2 text-[10px] font-mono text-slate-400 pointer-events-none">
                        {inp.label}
                      </span>
                    )}
                  </div>
                );
              })}

              {/* Lower Body: Icon + Title & Summary */}
              <div className="flex-1 flex items-center gap-2.5 px-2.5 min-h-0">
                <div
                  className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 border ${accent.bg} ${accent.text} ${accent.border}`}
                >
                  <NodeIcon type={node.type} className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold font-display text-slate-900 dark:text-slate-100 truncate">
                    {node.name}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {node.disabled ? 'Disabled' : summary}
                  </p>
                </div>
              </div>

              {/* Output Ports (Diamond Blueprint Pins) */}
              {def?.outputs.map((out, idx) => {
                const topPx = getPortOffsetY(idx, def.outputs.length, NODE_HEIGHT);
                const hasConnection = workflow.edges.some(
                  (e) => e.source === node.id && e.sourceHandle === out.id
                );

                return (
                  <div
                    key={out.id}
                    style={{ top: topPx }}
                    className="absolute -right-1.5 -translate-y-1/2 flex items-center"
                  >
                    {out.label && (
                      <span className="mr-3 text-[10px] font-mono text-slate-500 dark:text-slate-400 bg-white/90 dark:bg-[#101318]/90 px-1 rounded pointer-events-none">
                        {out.label}
                      </span>
                    )}
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        const coords = getOutputPortCoords(node, out.id);
                        setConnecting({
                          sourceNodeId: node.id,
                          sourceHandle: out.id,
                          startX: coords.x,
                          startY: coords.y,
                          currentX: coords.x,
                          currentY: coords.y,
                        });
                      }}
                      title="Drag to connect"
                      className="w-3 h-3 rounded-[2px] rotate-45 border-2 border-slate-400 dark:border-slate-500 hover:border-[#2563EB] bg-white dark:bg-[#090B0E] cursor-crosshair transition-colors"
                    />
                    {!hasConnection && (
                      <button
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenPaletteFromPort(node.id, out.id);
                        }}
                        title="Add connected node"
                        className="ml-2.5 w-5 h-5 rounded-md border border-slate-300 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-500 dark:text-slate-300 hover:border-[#2563EB] hover:text-[#2563EB] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Bottom-Left Canvas Controls (Pan/Select Mode + Zoom + Fit + Tidy) */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="a2u-studio-controls absolute bottom-4 left-4 z-20 flex items-center gap-1 p-1 rounded-lg bg-white/95 dark:bg-[#141821]/95 border border-slate-200 dark:border-[#262D3D] shadow-sm"
      >
        <button
          onClick={() => setInteractionMode('pan')}
          className={`p-1.5 rounded cursor-pointer ${
            interactionMode === 'pan'
              ? 'bg-[#2563EB]/15 text-[#2563EB] dark:text-[#60A5FA]'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
          aria-pressed={interactionMode === 'pan'}
          aria-label="Pan mode"
          title="Pan mode (Hold Shift to marquee select)"
        >
          <Hand className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => setInteractionMode('select')}
          className={`p-1.5 rounded cursor-pointer ${
            interactionMode === 'select'
              ? 'bg-[#2563EB]/15 text-[#2563EB] dark:text-[#60A5FA]'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
          aria-pressed={interactionMode === 'select'}
          aria-label="Box select mode"
          title="Box select mode (Marquee to group flows)"
        >
          <BoxSelect className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-slate-200 dark:bg-[#262D3D] mx-0.5" />
        <button
          onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}
          className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Zoom in"
          title="Zoom in"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 min-w-[44px] text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.1).toFixed(2))))}
          className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Zoom out"
          title="Zoom out"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-slate-200 dark:bg-[#262D3D] mx-0.5" />
        <button
          onClick={handleFitView}
          className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Fit workflow to view"
          title="Fit view"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onTidyLayout}
          className="px-2 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          aria-label="Auto-arrange workflow"
          title="Auto-arrange workflow"
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          Arrange
        </button>
      </div>

      {/* Editing tools; history and clipboard remain local to this mounted workflow. */}
      <div className="absolute left-4 bottom-16 z-20 max-w-[90%]">
        <EditorHistoryToolbar workflow={workflow} selection={selectedIdsList}
          dragging={Boolean(draggingNodes||draggingGroup||resizingGroup)} disabled={isExecuting}
          onApply={onUpdateWorkflowBatch} onSelect={ids=>{setMultiSelectedIds(ids);setSelectedGroupId(null);onSelectNode(ids[0]??null);}}/>
      </div>
      {/* Studio creation tools */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute top-4 right-4 z-20 flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 p-1.5 shadow-sm dark:border-[#222836] dark:bg-[#101318]"
      >
        <button
          onClick={() => createGroupAtPoint((200 - pan.x) / zoom, (140 - pan.y) / zoom)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#222836] hover:border-[#2563EB] shadow-sm transition-colors cursor-pointer whitespace-nowrap"
        >
          <FolderPlus className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
          Group
        </button>
        <button
          onClick={onOpenPaletteBlank}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-sm transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Node
        </button>
      </div>

      {/* Interactive minimap; world coordinates include negative and distant nodes. */}
      <div className="hidden md:block absolute bottom-4 right-4 z-20" onMouseDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}>
        <div className="flex justify-end mb-1"><button type="button" aria-expanded={showMinimap} onClick={()=>setShowMinimap(v=>!v)} className="rounded border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] px-2 py-1 text-xs">{showMinimap?'Hide map':'Show map'}</button></div>
      {showMinimap && (workflow.nodes.length>0 || groups.length>0) && (
        <div className="w-52 h-32 rounded-lg bg-white/90 dark:bg-[#141821]/90 border border-slate-200 dark:border-[#262D3D] p-1.5">
          <svg aria-label="Workflow minimap. Click to navigate or use arrow keys." role="group" tabIndex={0}
            viewBox={`${miniBounds.x} ${miniBounds.y} ${miniBounds.width} ${miniBounds.height}`} className="w-full h-full cursor-crosshair"
            onClick={e=>{const svg=e.currentTarget;const matrix=svg.getScreenCTM();if(!matrix)return;const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;const world=p.matrixTransform(matrix.inverse());setPan(centerCanvas(world,viewport,zoom));}}
            onKeyDown={e=>{const delta:Record<string,[number,number]>={ArrowLeft:[80,0],ArrowRight:[-80,0],ArrowUp:[0,80],ArrowDown:[0,-80]};const d=delta[e.key];if(d){e.preventDefault();setPan(p=>({x:p.x+d[0],y:p.y+d[1]}));}}}>
            {groups.map((g) => (
              <rect
                key={`mini_g_${g.id}`}
                x={g.position.x}
                y={g.position.y}
                width={g.size.width}
                height={g.size.height}
                rx={18}
                fill="#6366F1"
                fillOpacity={0.12}
                stroke="#6366F1"
                strokeWidth={4}
                strokeOpacity={0.35}
              />
            ))}
            {workflow.edges.map((edge) => {
              const s = nodeMap.get(edge.source);
              const t = nodeMap.get(edge.target);
              if (!s || !t) return null;
              return (
                <line
                  key={`mini_${edge.id}`}
                  x1={s.position.x + NODE_WIDTH / 2}
                  y1={s.position.y + NODE_HEIGHT / 2}
                  x2={t.position.x + NODE_WIDTH / 2}
                  y2={t.position.y + NODE_HEIGHT / 2}
                  stroke="#64748B"
                  strokeWidth={6}
                  strokeOpacity={0.45}
                />
              );
            })}
            {workflow.nodes.map((n) => (
              <rect
                key={`mini_n_${n.id}`}
                x={n.position.x}
                y={n.position.y}
                width={n.type==='sticky_note'?Number(n.parameters.width||260):NODE_WIDTH}
                height={n.type==='sticky_note'?Number(n.parameters.height||130):NODE_HEIGHT}
                rx={18}
                fill={
                  activeSelectedSet.has(n.id)
                    ? '#2563EB'
                    : nodeResults[n.id]?.status === 'success'
                    ? '#059669'
                    : '#475569'
                }
              />
            ))}
            <rect x={viewRect.x} y={viewRect.y} width={viewRect.width} height={viewRect.height} fill="#2563EB" fillOpacity={0.06} stroke="#2563EB" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none"/>
          </svg>
        </div>
      )}
      </div>

      {/* RIGHT-CLICK CONTEXT MENU */}
      {contextMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setContextMenu(null)}
          style={{
            left: Math.min(contextMenu.screenX, (containerRef.current?.clientWidth || 800) - 220),
            top: Math.min(contextMenu.screenY, (containerRef.current?.clientHeight || 600) - 260),
          }}
          className="absolute z-40 w-52 py-1.5 rounded-xl bg-white dark:bg-[#171C27] border border-slate-200 dark:border-[#2B3345] shadow-xl text-xs"
        >
          {contextMenu.kind === 'node' && (() => {
            const targetNode = nodeMap.get(contextMenu.nodeId);
            if (!targetNode) return null;
            const isNote = targetNode.type === 'sticky_note';
            const idsToAct =
              activeSelectedSet.size > 1 && activeSelectedSet.has(targetNode.id)
                ? Array.from(activeSelectedSet)
                : [targetNode.id];

            return (
              <>
                {!isNote && (
                  <>
                    {nodeResults[targetNode.id]?.status === 'error' && onFixNodeWithAi && (
                      <ContextMenuItem
                        icon={<Sparkles className="w-3.5 h-3.5 text-violet-500" />}
                        label="Fix Error with AI (Free)"
                        onClick={() => onFixNodeWithAi(targetNode.id)}
                      />
                    )}
                    <ContextMenuItem
                      icon={<Settings2 className="w-3.5 h-3.5" />}
                      label="Open Parameters"
                      onClick={() => onOpenInspector(targetNode.id)}
                    />
                    <ContextMenuItem
                      icon={<Play className="w-3.5 h-3.5" />}
                      label="Test up to this Node"
                      onClick={() => onRunSingleNode(targetNode.id)}
                    />
                  </>
                )}
                <ContextMenuItem
                  icon={<Copy className="w-3.5 h-3.5" />}
                  label={idsToAct.length > 1 ? `Duplicate (${idsToAct.length})` : 'Duplicate Node'}
                  onClick={() => onDuplicateNodes(idsToAct)}
                />
                {!isNote && (
                  <ContextMenuItem
                    icon={<Power className="w-3.5 h-3.5" />}
                    label={targetNode.disabled ? 'Enable Node' : 'Disable Node'}
                    onClick={() => onToggleDisableNode(targetNode.id)}
                  />
                )}
                <ContextMenuItem
                  icon={<FolderPlus className="w-3.5 h-3.5" />}
                  label={idsToAct.length > 1 ? 'Group Selected Nodes' : 'Create Group Around Node'}
                  onClick={() => createGroupFromSelection(idsToAct)}
                />
                {!isNote && (
                  <ContextMenuItem
                    icon={<Unlink className="w-3.5 h-3.5" />}
                    label="Disconnect All Edges"
                    onClick={() =>
                      onUpdateEdges(
                        workflow.edges.filter(
                          (e) => e.source !== targetNode.id && e.target !== targetNode.id
                        )
                      )
                    }
                  />
                )}
                <div className="my-1 border-t border-slate-200 dark:border-[#262D3D]" />
                <ContextMenuItem
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                  label={idsToAct.length > 1 ? `Delete (${idsToAct.length})` : 'Delete Node'}
                  danger
                  onClick={() => {
                    const delSet = new Set(idsToAct);
                    onUpdateWorkflowBatch({
                      nodes: workflow.nodes.filter((n) => !delSet.has(n.id)),
                      edges: workflow.edges.filter(
                        (e) => !delSet.has(e.source) && !delSet.has(e.target)
                      ),
                    });
                    setMultiSelectedIds([]);
                    onSelectNode(null);
                  }}
                />
              </>
            );
          })()}

          {contextMenu.kind === 'edge' && (
            <>
              <ContextMenuItem
                icon={<Plus className="w-3.5 h-3.5" />}
                label="Insert Node Between"
                onClick={() => onInsertNodeOnEdge(contextMenu.edge)}
              />
              <ContextMenuItem
                icon={<Trash2 className="w-3.5 h-3.5" />}
                label="Delete Connection"
                danger
                onClick={() =>
                  onUpdateEdges(workflow.edges.filter((e) => e.id !== contextMenu.edge.id))
                }
              />
            </>
          )}

          {contextMenu.kind === 'group' && (() => {
            const grp = groups.find((g) => g.id === contextMenu.groupId);
            if (!grp) return null;
            return (
              <>
                <ContextMenuItem
                  icon={<Settings2 className="w-3.5 h-3.5" />}
                  label="Rename Group"
                  onClick={() => setEditingGroupId(grp.id)}
                />
                <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">Group Tint</span>
                  <div className="flex items-center gap-1.5">
                    {(['slate', 'indigo', 'emerald', 'amber', 'coral'] as const).map((c) => (
                      <button
                        key={c}
                        onClick={() =>
                          onUpdateGroups(
                            groups.map((g) => (g.id === grp.id ? { ...g, color: c } : g))
                          )
                        }
                        className={`w-3.5 h-3.5 rounded-full ${GROUP_STYLES[c].swatch} cursor-pointer`}
                      />
                    ))}
                  </div>
                </div>
                <ContextMenuItem
                  icon={<Ungroup className="w-3.5 h-3.5" />}
                  label="Ungroup (Keep Nodes)"
                  onClick={() => onUpdateGroups(groups.filter((g) => g.id !== grp.id))}
                />
                <div className="my-1 border-t border-slate-200 dark:border-[#262D3D]" />
                <ContextMenuItem
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                  label="Delete Group & Nodes"
                  danger
                  onClick={() => {
                    const delIds = new Set(getContainedNodeIds(grp));
                    onUpdateWorkflowBatch({
                      groups: groups.filter((g) => g.id !== grp.id),
                      nodes: workflow.nodes.filter((n) => !delIds.has(n.id)),
                      edges: workflow.edges.filter(
                        (e) => !delIds.has(e.source) && !delIds.has(e.target)
                      ),
                    });
                  }}
                />
              </>
            );
          })()}

          {contextMenu.kind === 'canvas' && (
            <>
              <ContextMenuItem
                icon={<Plus className="w-3.5 h-3.5" />}
                label="Add Node Here"
                onClick={() =>
                  onOpenPaletteAtPosition({
                    x: Math.round(contextMenu.canvasX / 10) * 10,
                    y: Math.round(contextMenu.canvasY / 10) * 10,
                  })
                }
              />
              <ContextMenuItem
                icon={<FolderPlus className="w-3.5 h-3.5" />}
                label="New Flow Group Here"
                onClick={() => createGroupAtPoint(contextMenu.canvasX, contextMenu.canvasY)}
              />
              <ContextMenuItem
                icon={<StickyNote className="w-3.5 h-3.5" />}
                label="Add Sticky Note Here"
                onClick={() =>
                  onAddStickyNoteAt({
                    x: Math.round(contextMenu.canvasX / 10) * 10,
                    y: Math.round(contextMenu.canvasY / 10) * 10,
                  })
                }
              />
              <div className="my-1 border-t border-slate-200 dark:border-[#262D3D]" />
              <ContextMenuItem
                icon={<BoxSelect className="w-3.5 h-3.5" />}
                label="Select All Nodes"
                onClick={() => {
                  const allIds = workflow.nodes.map((n) => n.id);
                  setMultiSelectedIds(allIds);
                  onSelectNode(allIds[0] ?? null);
                }}
              />
              <ContextMenuItem
                icon={<LayoutGrid className="w-3.5 h-3.5" />}
                label="Tidy Layout"
                onClick={onTidyLayout}
              />
              <ContextMenuItem
                icon={<Maximize2 className="w-3.5 h-3.5" />}
                label="Fit View"
                onClick={handleFitView}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};

const ContextMenuItem: React.FC<{
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}> = ({ icon, label, onClick, danger }) => (
  <button
    onClick={onClick}
    className={`w-full px-3 py-1.5 text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
      danger
        ? 'text-red-600 dark:text-red-400 hover:bg-red-500/10'
        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#222938]'
    }`}
  >
    <span className="shrink-0 opacity-80">{icon}</span>
    <span className="truncate">{label}</span>
  </button>
);
