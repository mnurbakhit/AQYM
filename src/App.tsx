import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  GitBranch,
  Globe,
  KeyRound,
  LayoutTemplate,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  PauseCircle,
  Play,
  Rocket,
  Save,
  Server,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { AiErrorFixModal } from './components/AiErrorFixModal';
import { AiUsageSidebarCard } from './components/AiUsageSidebarCard';
import { AqymHomePage } from './components/AqymHomePage';
import { AuthModal } from './components/AuthModal';
import { CredentialsView } from './components/CredentialsView';
import { ExecutionsView } from './components/ExecutionsView';
import { InsightsView } from './components/InsightsView';
import { LanguageSelector } from './components/LanguageSelector';
import { NodeInspectorModal } from './components/NodeInspectorModal';
import { NodePaletteDrawer } from './components/NodePaletteDrawer';
import { SuperAdminView } from './components/SuperAdminView';
import { TemplatesView } from './components/TemplatesView';
import { WorkflowCanvas } from './components/WorkflowCanvas';
import { WorkflowLogsDrawer } from './components/WorkflowLogsDrawer';
import { WorkflowsView } from './components/WorkflowsView';
import { FLOW_TYPE_OPTIONS, NODE_CATALOG_MAP } from './data/nodeCatalog';
import { STARTER_WORKFLOWS, WorkflowTemplate } from './data/starterWorkflows';
import { resolvePlanLimits } from './data/usagePlans';
import { executeWorkflow } from './engine/executor';
import { useI18n } from './i18n/I18nContext';
import { setApiSessionToken } from './utils/apiClient';
import {
  AiFixResult,
  AiUsageStats,
  AppLocale,
  AuthUser,
  Credential,
  ExecutionRecord,
  NodeExecutionResult,
  NodeTypeId,
  PlatformModuleSettings,
  Workflow,
  WorkflowEdge,
  WorkflowFlowType,
  WorkflowGroup,
  WorkflowLogEntry,
  WorkflowNode,
} from './types/workflow';
import { AI_USAGE_EVENT, loadAiUsageStats } from './utils/aiUsage';
import { applyAiFixToWorkflow, validateWorkflowIssues } from './utils/workflowValidator';

type MainSection =
  | 'editor'
  | 'workflows'
  | 'templates'
  | 'executions'
  | 'insights'
  | 'credentials'
  | 'super_admin';
type EditorSubTab = 'canvas' | 'executions';

const STORAGE_KEYS = {
  workflows: 'flowcraft_workflows_v1',
  executions: 'flowcraft_executions_v1',
  credentials: 'flowcraft_credentials_v1',
  logs: 'flowcraft_logs_v1',
  activeId: 'flowcraft_active_workflow_v1',
  theme: 'flowcraft_theme_v1',
};

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const { setLocale, configureLanguages, translateTexts, t } = useI18n();
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    return saved ? saved === 'dark' : true;
  });

  const [section, setSection] = useState<MainSection>('editor');
  const [editorSubTab, setEditorSubTab] = useState<EditorSubTab>('canvas');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showPublicHome, setShowPublicHome] = useState(false);

  // In-memory account session (never stored in localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [hasSuperAdmin, setHasSuperAdmin] = useState<boolean>(true);
  const [platformSettings, setPlatformSettings] = useState<PlatformModuleSettings | null>(null);
  const [authModalState, setAuthModalState] = useState<{
    open: boolean;
    mode: 'login' | 'register';
  }>({ open: false, mode: 'login' });

  const [workflows, setWorkflows] = useState<Workflow[]>(() => {
    const stored = loadJsonStorage<Workflow[]>(STORAGE_KEYS.workflows, STARTER_WORKFLOWS);
    const starterById = new Map(STARTER_WORKFLOWS.map((s) => [s.id, s]));
    const hydrated = stored.map((w) => {
      const starter = starterById.get(w.id);
      return {
        ...w,
        flowType: w.flowType ?? starter?.flowType ?? 'standard',
        groups: w.groups ?? starter?.groups ?? [],
      };
    });
    const existingIds = new Set(hydrated.map((w) => w.id));
    const missingStarters = STARTER_WORKFLOWS.filter((s) => !existingIds.has(s.id));
    return missingStarters.length > 0 ? [...hydrated, ...missingStarters] : hydrated;
  });
  const [activeWorkflowId, setActiveWorkflowId] = useState<string>(() => {
    const savedId = localStorage.getItem(STORAGE_KEYS.activeId);
    return savedId || STARTER_WORKFLOWS[0].id;
  });
  const [executions, setExecutions] = useState<ExecutionRecord[]>(() =>
    loadJsonStorage(STORAGE_KEYS.executions, [])
  );
  const [credentials, setCredentials] = useState<Credential[]>(() =>
    loadJsonStorage(STORAGE_KEYS.credentials, [])
  );
  const [workflowLogs, setWorkflowLogs] = useState<WorkflowLogEntry[]>(() =>
    loadJsonStorage(STORAGE_KEYS.logs, [])
  );
  const [logsOpen, setLogsOpen] = useState(false);

  // Canvas & Execution states
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [inspectorNodeId, setInspectorNodeId] = useState<string | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [activeRunningNodeId, setActiveRunningNodeId] = useState<string | null>(null);
  const [nodeResults, setNodeResults] = useState<Record<string, NodeExecutionResult>>({});
  const [runNotice, setRunNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [dirty, setDirty] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageStats>(() => loadAiUsageStats());
  const [aiFixModalState, setAiFixModalState] = useState<{
    open: boolean;
    mode: 'fix' | 'publish';
    focusNodeId?: string | null;
  }>({ open: false, mode: 'fix', focusNodeId: null });

  const [paletteState, setPaletteState] = useState<{
    open: boolean;
    connectFrom?: { nodeId: string; handleId: string };
    insertOnEdge?: WorkflowEdge;
    atPosition?: { x: number; y: number };
  }>({ open: false });

  // Prevent sync races when loading workspace from server
  const skipNextSyncRef = useRef(false);

  useEffect(() => {
    const onUsageUpdate = (e: Event) => {
      const detail = (e as CustomEvent<AiUsageStats>).detail;
      setAiUsage(detail ?? loadAiUsageStats());
    };
    window.addEventListener(AI_USAGE_EVENT, onUsageUpdate);
    return () => window.removeEventListener(AI_USAGE_EVENT, onUsageUpdate);
  }, []);

  useEffect(() => {
    fetch('/api/platform/public')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            hasSuperAdmin?: boolean;
            settings?: PlatformModuleSettings;
          } | null
        ) => {
          if (!data) return;
          if (typeof data.hasSuperAdmin === 'boolean') {
            setHasSuperAdmin(data.hasSuperAdmin);
          }
          if (data.settings) {
            setPlatformSettings(data.settings);
          }
        }
      )
      .catch(() => {
        // Ignore silent probe error
      });
  }, [currentUser?.id]);

  useEffect(() => {
    if (!platformSettings) return;
    configureLanguages(platformSettings.customLanguages ?? [], platformSettings.defaultLanguage);
  }, [platformSettings, configureLanguages]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem(STORAGE_KEYS.theme, darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.workflows, JSON.stringify(workflows));
  }, [workflows]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.executions, JSON.stringify(executions.slice(0, 60)));
  }, [executions]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(credentials));
  }, [credentials]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.logs, JSON.stringify(workflowLogs.slice(0, 200)));
  }, [workflowLogs]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.activeId, activeWorkflowId);
  }, [activeWorkflowId]);

  const pushWorkspaceToServer = useCallback(
    async (
      token: string,
      payload: {
        workflows?: Workflow[];
        credentials?: Credential[];
        executions?: ExecutionRecord[];
        logs?: WorkflowLogEntry[];
      }
    ) => {
      try {
        await fetch('/api/workspace/state', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
      } catch {
        // Silent retry on next workspace change
      }
    },
    []
  );

  // Sync local changes to authenticated user workspace (debounced)
  useEffect(() => {
    if (!authToken) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      pushWorkspaceToServer(authToken, {
        workflows,
        credentials,
        executions: executions.slice(0, 40),
        logs: workflowLogs.slice(0, 120),
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [authToken, workflows, credentials, executions, workflowLogs, pushWorkspaceToServer]);

  // Poll server workspace every 6 seconds while signed in so background runs & logs stream into UI
  useEffect(() => {
    if (!authToken) return;
    const pollServer = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/api/workspace/state', {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          executions?: ExecutionRecord[];
          logs?: WorkflowLogEntry[];
        };
        if (Array.isArray(data.executions) && data.executions.length > 0) {
          setExecutions((prev) => {
            const seen = new Set(prev.map((e) => e.id));
            const incoming = data.executions!.filter((e) => e?.id && !seen.has(e.id));
            if (incoming.length === 0) return prev;
            skipNextSyncRef.current = true;
            return [...incoming, ...prev]
              .sort(
                (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
              )
              .slice(0, 60);
          });
        }
        if (Array.isArray(data.logs) && data.logs.length > 0) {
          setWorkflowLogs((prev) => {
            const seen = new Set(prev.map((l) => l.id));
            const incoming = data.logs!.filter((l) => l?.id && !seen.has(l.id));
            if (incoming.length === 0) return prev;
            skipNextSyncRef.current = true;
            return [...incoming, ...prev]
              .sort(
                (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
              )
              .slice(0, 200);
          });
        }
      } catch {
        // Ignore transient network poll error
      }
    };

    const interval = window.setInterval(pollServer, 6000);
    return () => window.clearInterval(interval);
  }, [authToken]);

  const handleAuthenticated = async (user: AuthUser, token: string) => {
    const response = await fetch('/api/workspace/state', { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error('Could not load your AQYM workspace.');
    const data = await response.json() as {
      workflows: Workflow[];
      credentials: Credential[];
      executions: ExecutionRecord[];
      logs: WorkflowLogEntry[];
    };
    const existingWorkflows = data.workflows ?? [];
    const userWorkflows = existingWorkflows.length ? existingWorkflows : STARTER_WORKFLOWS.map((workflow) => ({
      ...workflow,
      createdByUserId: user.id,
      createdByName: user.name,
      createdByEmail: user.email,
    }));
    skipNextSyncRef.current = existingWorkflows.length > 0;
    setWorkflows(userWorkflows);
    setCredentials(data.credentials ?? []);
    setExecutions(data.executions ?? []);
    setWorkflowLogs(data.logs ?? []);
    setNodeResults({});
    if (!userWorkflows.some((workflow) => workflow.id === activeWorkflowId)) {
      setActiveWorkflowId(userWorkflows[0].id);
    }
    setCurrentUser(user);
    setAuthToken(token);
    setApiSessionToken(token);
    setShowPublicHome(false);
    if (user.preferredLocale) setLocale(user.preferredLocale);
    setRunNotice({ type: 'success', text: `Signed in as ${user.name} · AQYM workspace synced` });
  };

  const saveWorkspaceLanguage = async (locale: AppLocale) => {
    if (!authToken) return;
    try {
      const response = await fetch('/api/workspace/language', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ locale }),
      });
      if (!response.ok) throw new Error('Could not save your workspace language.');
      setCurrentUser((user) => user ? { ...user, preferredLocale: locale } : user);
    } catch {
      setRunNotice({ type: 'error', text: 'Could not save your workspace language on the server.' });
    }
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setApiSessionToken(null);
    setCurrentUser(null);
    setSection('editor');
    setShowPublicHome(false);
    setRunNotice({
      type: 'success',
      text: 'Signed out from this browser session',
    });
  };

  const handleClaimSuperAdmin = async () => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { user?: AuthUser; error?: string };
      if (!res.ok || !json.user) {
        setRunNotice({
          type: 'error',
          text: json.error || 'Could not claim Super Admin access.',
        });
        return;
      }
      setCurrentUser(json.user);
      setHasSuperAdmin(true);
      setSection('super_admin');
      setRunNotice({
        type: 'success',
        text: 'Super Admin control unlocked.',
      });
    } catch {
      setRunNotice({
        type: 'error',
        text: 'Failed to claim Super Admin access.',
      });
    }
  };

  const activeWorkflow = useMemo(() => {
    return workflows.find((w) => w.id === activeWorkflowId) ?? workflows[0];
  }, [workflows, activeWorkflowId]);

  const handleTranslateActiveWorkflow = useCallback(
    async (targetLocale: AppLocale) => {
      if (!activeWorkflow || targetLocale === 'en') return;
      const payload: Record<string, string> = {
        wf_name: activeWorkflow.name,
      };
      if (activeWorkflow.description) {
        payload.wf_desc = activeWorkflow.description;
      }
      activeWorkflow.nodes.forEach((node) => {
        payload[`node_${node.id}`] = node.name;
        if (node.type === 'sticky_note' && typeof node.parameters.content === 'string') {
          payload[`note_${node.id}`] = node.parameters.content;
        }
      });

      try {
        const translated = await translateTexts(payload, targetLocale);
        setWorkflows((prev) =>
          prev.map((w) => {
            if (w.id !== activeWorkflow.id) return w;
            return {
              ...w,
              name: translated.wf_name || w.name,
              description: translated.wf_desc || w.description,
              nodes: w.nodes.map((n) => ({
                ...n,
                name: translated[`node_${n.id}`] || n.name,
                parameters:
                  n.type === 'sticky_note' && translated[`note_${n.id}`]
                    ? { ...n.parameters, content: translated[`note_${n.id}`] }
                    : n.parameters,
              })),
              updatedAt: new Date().toISOString(),
            };
          })
        );
        setDirty(true);
        setRunNotice({
          type: 'success',
          text: `Translated "${activeWorkflow.name}" to ${targetLocale.toUpperCase()}`,
        });
      } catch (err) {
        setRunNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Automatic translation failed.',
        });
      }
    },
    [activeWorkflow, translateTexts]
  );

  const openAiErrorFixModal = useCallback(
    (mode: 'fix' | 'publish', focusNodeId: string | null = null) => {
      if (platformSettings && platformSettings.aiErrorFixerEnabled === false) {
        setRunNotice({
          type: 'error',
          text: 'AI Workflow Error Fixer is currently disabled by Super Admin.',
        });
        return;
      }
      setAiFixModalState({ open: true, mode, focusNodeId });
    },
    [platformSettings]
  );

  const updateActiveWorkflow = useCallback(
    (updater: (wf: Workflow) => Workflow) => {
      setWorkflows((prev) =>
        prev.map((w) =>
          w.id === activeWorkflow.id
            ? { ...updater(w), updatedAt: new Date().toISOString() }
            : w
        )
      );
      setDirty(true);
    },
    [activeWorkflow?.id]
  );

  const handleSaveWorkflow = useCallback(() => {
    localStorage.setItem(STORAGE_KEYS.workflows, JSON.stringify(workflows));
    if (authToken) {
      pushWorkspaceToServer(authToken, { workflows, credentials });
    }
    setDirty(false);
  }, [workflows, credentials, authToken, pushWorkspaceToServer]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveWorkflow();
        return;
      }

      if (
        !isEditingText &&
        !inspectorNodeId &&
        section === 'editor' &&
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedNodeId
      ) {
        e.preventDefault();
        updateActiveWorkflow((wf) => ({
          ...wf,
          nodes: wf.nodes.filter((n) => n.id !== selectedNodeId),
          edges: wf.edges.filter(
            (edge) => edge.source !== selectedNodeId && edge.target !== selectedNodeId
          ),
        }));
        setSelectedNodeId(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveWorkflow, inspectorNodeId, section, selectedNodeId, updateActiveWorkflow]);

  const handleAddNode = (type: NodeTypeId) => {
    if (!activeWorkflow) return;
    const def = NODE_CATALOG_MAP[type];
    const existingCount = activeWorkflow.nodes.filter((n) => n.type === type).length;
    const nodeName = existingCount > 0 ? `${def.name} ${existingCount + 1}` : def.name;
    const newId = `node_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    let pos = { x: 140, y: 220 };
    let nextEdges = [...activeWorkflow.edges];

    if (paletteState.connectFrom) {
      const src = activeWorkflow.nodes.find((n) => n.id === paletteState.connectFrom?.nodeId);
      if (src) {
        const siblingOutEdges = activeWorkflow.edges.filter(
          (e) => e.source === src.id
        ).length;
        pos = {
          x: src.position.x + 290,
          y: src.position.y + siblingOutEdges * 120,
        };
        if (def.inputs.length > 0) {
          nextEdges.push({
            id: `edge_${Date.now()}`,
            source: src.id,
            sourceHandle: paletteState.connectFrom.handleId,
            target: newId,
            targetHandle: def.inputs[0].id,
          });
        }
      }
    } else if (paletteState.insertOnEdge) {
      const edge = paletteState.insertOnEdge;
      const src = activeWorkflow.nodes.find((n) => n.id === edge.source);
      const tgt = activeWorkflow.nodes.find((n) => n.id === edge.target);
      if (src && tgt) {
        pos = {
          x: Math.round((src.position.x + tgt.position.x) / 2),
          y: Math.round((src.position.y + tgt.position.y) / 2),
        };
      }
      if (def.inputs.length > 0 && def.outputs.length > 0) {
        nextEdges = nextEdges.filter((e) => e.id !== edge.id);
        nextEdges.push(
          {
            id: `edge_${Date.now()}_a`,
            source: edge.source,
            sourceHandle: edge.sourceHandle,
            target: newId,
            targetHandle: def.inputs[0].id,
          },
          {
            id: `edge_${Date.now()}_b`,
            source: newId,
            sourceHandle: def.outputs[0].id,
            target: edge.target,
            targetHandle: edge.targetHandle,
          }
        );
      }
    } else if (paletteState.atPosition) {
      pos = {
        x: Math.round(paletteState.atPosition.x),
        y: Math.round(paletteState.atPosition.y),
      };
    } else {
      const nonNotes = activeWorkflow.nodes.filter((n) => n.type !== 'sticky_note');
      if (nonNotes.length > 0) {
        const rightmost = nonNotes.reduce((a, b) => (a.position.x > b.position.x ? a : b));
        pos = {
          x: rightmost.position.x + 280,
          y: rightmost.position.y,
        };
      }
    }

    const newNode: WorkflowNode = {
      id: newId,
      type,
      name: nodeName,
      position: pos,
      parameters: JSON.parse(JSON.stringify(def.defaultParams)),
    };

    updateActiveWorkflow((wf) => ({
      ...wf,
      nodes: [...wf.nodes, newNode],
      edges: nextEdges,
    }));

    setPaletteState({ open: false });
    setSelectedNodeId(newId);
    if (type !== 'sticky_note') {
      setInspectorNodeId(newId);
    }
  };

  const handleDuplicateNodes = (nodeIds: string[]) => {
    if (!activeWorkflow || nodeIds.length === 0) return;
    const idSet = new Set(nodeIds);
    const toClone = activeWorkflow.nodes.filter((n) => idSet.has(n.id));
    if (toClone.length === 0) return;

    const idMap = new Map<string, string>();
    const clonedNodes: WorkflowNode[] = toClone.map((orig, idx) => {
      const nextId = `node_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
      idMap.set(orig.id, nextId);
      return {
        ...JSON.parse(JSON.stringify(orig)),
        id: nextId,
        name: `${orig.name} (Copy)`,
        position: {
          x: orig.position.x + 40,
          y: orig.position.y + 40,
        },
      };
    });

    const clonedEdges: WorkflowEdge[] = activeWorkflow.edges
      .filter((e) => idMap.has(e.source) && idMap.has(e.target))
      .map((e, idx) => ({
        ...e,
        id: `edge_${Date.now()}_${idx}`,
        source: idMap.get(e.source)!,
        target: idMap.get(e.target)!,
      }));

    updateActiveWorkflow((wf) => ({
      ...wf,
      nodes: [...wf.nodes, ...clonedNodes],
      edges: [...wf.edges, ...clonedEdges],
    }));
    if (clonedNodes.length === 1) {
      setSelectedNodeId(clonedNodes[0].id);
    }
  };

  const handleAddStickyNoteAt = (pos: { x: number; y: number }) => {
    if (!activeWorkflow) return;
    const def = NODE_CATALOG_MAP['sticky_note'];
    const newId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const noteNode: WorkflowNode = {
      id: newId,
      type: 'sticky_note',
      name: 'Sticky Note',
      position: { x: Math.round(pos.x), y: Math.round(pos.y) },
      parameters: JSON.parse(JSON.stringify(def.defaultParams)),
    };
    updateActiveWorkflow((wf) => ({
      ...wf,
      nodes: [...wf.nodes, noteNode],
    }));
    setSelectedNodeId(newId);
  };

  const handleTidyLayout = () => {
    if (!activeWorkflow) return;
    const standard = activeWorkflow.nodes.filter((n) => n.type !== 'sticky_note');
    const triggers = standard.filter((n) => NODE_CATALOG_MAP[n.type]?.isTrigger);
    const roots = triggers.length > 0 ? triggers : standard.slice(0, 1);

    const depths = new Map<string, number>();
    const queue = roots.map((r) => ({ id: r.id, d: 0 }));
    while (queue.length > 0) {
      const { id, d } = queue.shift()!;
      if ((depths.get(id) ?? -1) >= d) continue;
      depths.set(id, d);
      for (const edge of activeWorkflow.edges) {
        if (edge.source === id) {
          queue.push({ id: edge.target, d: d + 1 });
        }
      }
    }

    for (const n of standard) {
      if (!depths.has(n.id)) depths.set(n.id, 0);
    }

    const columns = new Map<number, WorkflowNode[]>();
    for (const n of standard) {
      const col = depths.get(n.id) ?? 0;
      const arr = columns.get(col) ?? [];
      arr.push(n);
      columns.set(col, arr);
    }

    const nextPositions = new Map<string, { x: number; y: number }>();
    columns.forEach((nodesInCol, colIdx) => {
      nodesInCol.forEach((n, rowIdx) => {
        nextPositions.set(n.id, {
          x: 90 + colIdx * 290,
          y: 160 + rowIdx * 130,
        });
      });
    });

    updateActiveWorkflow((wf) => ({
      ...wf,
      nodes: wf.nodes.map((n) =>
        nextPositions.has(n.id) ? { ...n, position: nextPositions.get(n.id)! } : n
      ),
    }));
  };

  const userLimits = useMemo(
    () =>
      resolvePlanLimits(
        currentUser?.plan || (currentUser?.role === 'super_admin' ? 'pro' : 'free'),
        currentUser?.customLimits,
        platformSettings?.customPlans,
        currentUser?.role === 'super_admin'
      ),
    [currentUser?.plan, currentUser?.role, currentUser?.customLimits, platformSettings?.customPlans]
  );

  const runWorkflowExecution = async (
    targetNodeId?: string,
    webhookOverride?: unknown,
    workflowOverride?: Workflow
  ) => {
    const targetWf = workflowOverride ?? activeWorkflow;
    if (!targetWf || isExecuting) return;

    if (authToken) {
      try {
        const qRes = await fetch('/api/workspace/usage/execution', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!qRes.ok) {
          const qJson = (await qRes.json().catch(() => ({}))) as { error?: string };
          setRunNotice({
            type: 'error',
            text: qJson.error || 'Daily execution limit reached for your plan. Upgrade in Insights.',
          });
          return;
        }
      } catch {
        // Proceed cleanly if offline
      }
    }

    setIsExecuting(true);
    setRunNotice(null);
    if (!targetNodeId) {
      setNodeResults({});
    }

    const collectedLogs: WorkflowLogEntry[] = [
      {
        id: `log_start_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        workflowId: targetWf.id,
        workflowName: targetWf.name,
        timestamp: new Date().toISOString(),
        source: 'browser',
        level: 'info',
        message: targetNodeId
          ? `Single-node test started on "${targetWf.name}"`
          : `Test execution started for "${targetWf.name}"`,
      },
    ];

    const record = await executeWorkflow({
      workflow: targetWf,
      allWorkflows: workflows.map((w) => (w.id === targetWf.id ? targetWf : w)),
      credentials,
      mode: targetNodeId ? 'single_node' : 'manual',
      targetNodeId,
      webhookPayload: webhookOverride,
      onNodeStart: (nodeId) => {
        setActiveRunningNodeId(nodeId);
      },
      onNodeComplete: (res) => {
        setNodeResults((prev) => ({
          ...prev,
          [res.nodeId]: res,
        }));
        const outCount = Object.values(res.outputByHandle).reduce(
          (acc, list) => acc + list.length,
          0
        );
        collectedLogs.unshift({
          id: `log_node_${Date.now()}_${res.nodeId}_${Math.random().toString(36).slice(2, 5)}`,
          workflowId: targetWf.id,
          workflowName: targetWf.name,
          timestamp: new Date().toISOString(),
          source: 'browser',
          level:
            res.status === 'error'
              ? 'error'
              : res.status === 'skipped'
              ? 'warn'
              : 'success',
          nodeId: res.nodeId,
          nodeName: res.nodeName,
          durationMs: res.durationMs,
          message:
            res.status === 'error'
              ? res.error || `${res.nodeName} failed`
              : res.status === 'skipped'
              ? `${res.nodeName} skipped (no matching input)`
              : `${res.nodeName} output ${outCount} ${outCount === 1 ? 'item' : 'items'}`,
        });
      },
    });

    const attributedRecord: ExecutionRecord = {
      ...record,
      triggeredByName: currentUser?.name || targetWf.createdByName || 'Workspace User',
    };

    setActiveRunningNodeId(null);
    setIsExecuting(false);
    setExecutions((prev) => [attributedRecord, ...prev]);

    collectedLogs.unshift({
      id: `log_end_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      workflowId: targetWf.id,
      workflowName: targetWf.name,
      executionId: record.id,
      timestamp: new Date().toISOString(),
      source: 'browser',
      level: record.status === 'success' ? 'success' : 'error',
      durationMs: record.durationMs,
      message:
        record.status === 'success'
          ? `Run completed (${record.executionOrder.length} steps)`
          : record.errorMessage || 'Workflow execution failed',
    });

    setWorkflowLogs((prev) => [...collectedLogs, ...prev].slice(0, 200));

    if (record.status === 'success') {
      const ranCount = record.executionOrder.length;
      setRunNotice({
        type: 'success',
        text: `Executed ${ranCount} ${ranCount === 1 ? 'step' : 'steps'} in ${record.durationMs} ms`,
      });
    } else {
      setRunNotice({
        type: 'error',
        text: record.errorMessage || 'Workflow execution failed',
      });
    }
  };

  const workflowIssues = useMemo(() => {
    if (!activeWorkflow) return [];
    return validateWorkflowIssues(activeWorkflow, workflows, nodeResults);
  }, [activeWorkflow, workflows, nodeResults]);

  const errorIssueCount = useMemo(
    () => workflowIssues.filter((i) => i.severity === 'error').length,
    [workflowIssues]
  );

  const activeWorkflowLogsStats = useMemo(() => {
    if (!activeWorkflow) return { total: 0, errors: 0, server: 0 };
    const scoped = workflowLogs.filter((l) => l.workflowId === activeWorkflow.id);
    return {
      total: scoped.length,
      errors: scoped.filter((l) => l.level === 'error').length,
      server: scoped.filter((l) => l.source === 'server').length,
    };
  }, [workflowLogs, activeWorkflow]);

  const publishWorkflowById = useCallback(
    (targetId: string) => {
      const target = workflows.find((w) => w.id === targetId);
      const currentPublished = workflows.filter((w) => w.active).length;
      if (target && !target.active && currentPublished >= userLimits.maxPublishedWorkflows) {
        setRunNotice({
          type: 'error',
          text: `Published workflow limit reached (${currentPublished}/${userLimits.maxPublishedWorkflows}). Upgrade your plan in Insights.`,
        });
        return;
      }

      const now = new Date().toISOString();
      let publishedVer = 1;
      const nextList = workflows.map((w) => {
        if (w.id !== targetId) return w;
        publishedVer = (w.publishedVersion || 0) + 1;
        return {
          ...w,
          active: true,
          publishedVersion: publishedVer,
          publishedAt: now,
          updatedAt: now,
          createdByUserId: w.createdByUserId || currentUser?.id,
          createdByName: w.createdByName || currentUser?.name,
          createdByEmail: w.createdByEmail || currentUser?.email,
        };
      });
      setWorkflows(nextList);
      setDirty(false);
      if (authToken) {
        pushWorkspaceToServer(authToken, { workflows: nextList, credentials });
      }
      setRunNotice({
        type: 'success',
        text: authToken
          ? `Published v${publishedVer} · Running on server`
          : `Published v${publishedVer} · Sign in to keep running when browser closes`,
      });
    },
    [workflows, credentials, authToken, pushWorkspaceToServer, userLimits.maxPublishedWorkflows, currentUser]
  );

  const unpublishWorkflowById = useCallback(
    (targetId: string) => {
      const now = new Date().toISOString();
      const nextList = workflows.map((w) =>
        w.id === targetId
          ? {
              ...w,
              active: false,
              updatedAt: now,
            }
          : w
      );
      setWorkflows(nextList);
      if (authToken) {
        pushWorkspaceToServer(authToken, { workflows: nextList });
      }
      setRunNotice({
        type: 'success',
        text: 'Workflow unpublished · Switched back to Draft mode',
      });
    },
    [workflows, authToken, pushWorkspaceToServer]
  );

  const handleTogglePublishEditor = () => {
    if (!activeWorkflow) return;
    if (activeWorkflow.active) {
      unpublishWorkflowById(activeWorkflow.id);
      return;
    }
    if (workflowIssues.length > 0) {
      openAiErrorFixModal('publish', null);
      return;
    }
    publishWorkflowById(activeWorkflow.id);
  };

  const handleApplyAiFix = async (
    fix: AiFixResult,
    options?: { rerunAfter?: boolean; publishAfter?: boolean }
  ) => {
    if (!activeWorkflow) return;
    const patchedWf = applyAiFixToWorkflow(activeWorkflow, fix);
    const now = new Date().toISOString();
    const nextVersion = options?.publishAfter
      ? (patchedWf.publishedVersion || 0) + 1
      : patchedWf.publishedVersion;

    const finalWf: Workflow = {
      ...patchedWf,
      ...(options?.publishAfter
        ? {
            active: true,
            publishedVersion: nextVersion,
            publishedAt: now,
          }
        : {}),
      updatedAt: now,
    };

    setWorkflows((prev) => prev.map((w) => (w.id === activeWorkflow.id ? finalWf : w)));
    setNodeResults((prev) => {
      const next = { ...prev };
      for (const nf of fix.nodeFixes) {
        delete next[nf.nodeId];
      }
      return next;
    });
    setDirty(!options?.publishAfter);

    if (options?.publishAfter) {
      setRunNotice({
        type: 'success',
        text: `Applied AI fix and published v${nextVersion}`,
      });
    } else if (options?.rerunAfter) {
      await runWorkflowExecution(undefined, undefined, finalWf);
    } else {
      setRunNotice({
        type: 'success',
        text: `Applied AI fix: ${fix.fixSummary}`,
      });
    }
  };

  const handleClearWorkflowLogs = async (workflowId: string) => {
    setWorkflowLogs((prev) => prev.filter((l) => l.workflowId !== workflowId));
    if (authToken) {
      try {
        await fetch(`/api/workspace/logs?workflowId=${encodeURIComponent(workflowId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        });
      } catch {
        // Ignore transient network errors
      }
    }
  };

  const handleCreateBlankWorkflow = () => {
    if (workflows.length >= userLimits.maxWorkflows) {
      setRunNotice({
        type: 'error',
        text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
      });
      setSection('insights');
      return;
    }
    const now = new Date().toISOString();
    const newWf: Workflow = {
      id: `wf_${Date.now()}`,
      name: `Untitled Workflow ${workflows.length + 1}`,
      description: 'New automation workflow',
      flowType: 'standard',
      active: false,
      createdAt: now,
      updatedAt: now,
      createdByUserId: currentUser?.id,
      createdByName: currentUser?.name,
      createdByEmail: currentUser?.email,
      groups: [],
      nodes: [],
      edges: [],
    };
    setWorkflows((prev) => [newWf, ...prev]);
    setActiveWorkflowId(newWf.id);
    setNodeResults({});
    setRunNotice(null);
    setSection('editor');
    setEditorSubTab('canvas');
  };

  const handleCloneTemplate = (tpl: WorkflowTemplate) => {
    if (workflows.length >= userLimits.maxWorkflows) {
      setRunNotice({
        type: 'error',
        text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
      });
      setSection('insights');
      return;
    }
    const now = new Date().toISOString();
    const workflowId = `wf_${crypto.randomUUID()}`;
    const source = structuredClone(tpl.workflow);
    const cloned: Workflow = {
      ...source,
      id: workflowId,
      nodes: source.nodes.map((node) => node.type === 'webhook' ? {
        ...node,
        parameters: { ...node.parameters, hookId: `${node.parameters.hookId || 'template'}-${workflowId.slice(3)}` },
      } : node),
      createdAt: now,
      updatedAt: now,
      createdByUserId: currentUser?.id,
      createdByName: currentUser?.name,
      createdByEmail: currentUser?.email,
    };
    setWorkflows((prev) => [cloned, ...prev]);
    setActiveWorkflowId(cloned.id);
    setNodeResults({});
    setRunNotice(null);
    setSection('editor');
    setEditorSubTab('canvas');
  };

  const handleDuplicateWorkflow = (wf: Workflow) => {
    if (workflows.length >= userLimits.maxWorkflows) {
      setRunNotice({
        type: 'error',
        text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
      });
      setSection('insights');
      return;
    }
    const now = new Date().toISOString();
    const dup: Workflow = {
      ...JSON.parse(JSON.stringify(wf)),
      id: `wf_${Date.now()}`,
      name: `${wf.name} (Copy)`,
      active: false,
      createdAt: now,
      updatedAt: now,
      createdByUserId: currentUser?.id,
      createdByName: currentUser?.name,
      createdByEmail: currentUser?.email,
    };
    setWorkflows((prev) => [dup, ...prev]);
  };

  const handleDeleteWorkflow = (id: string) => {
    if (workflows.length <= 1) return;
    const remaining = workflows.filter((w) => w.id !== id);
    setWorkflows(remaining);
    if (activeWorkflowId === id && remaining[0]) {
      setActiveWorkflowId(remaining[0].id);
      setNodeResults({});
    }
  };

  const inspectedNode = useMemo(() => {
    if (!inspectorNodeId || !activeWorkflow) return null;
    return activeWorkflow.nodes.find((n) => n.id === inspectorNodeId) ?? null;
  }, [inspectorNodeId, activeWorkflow]);

  const publishedWorkflowCount = useMemo(
    () => workflows.filter((w) => w.active).length,
    [workflows]
  );

  const navItems: {
    id: MainSection;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    { id: 'editor', label: t('nav.editor'), icon: <WorkflowIcon className="w-4 h-4" /> },
    {
      id: 'workflows',
      label: t('nav.workflows'),
      icon: <FolderKanban className="w-4 h-4" />,
      badge: workflows.length,
    },
    { id: 'templates', label: t('nav.templates'), icon: <LayoutTemplate className="w-4 h-4" /> },
    {
      id: 'executions',
      label: t('nav.executions'),
      icon: <Activity className="w-4 h-4" />,
      badge: executions.length > 0 ? executions.length : undefined,
    },
    { id: 'insights', label: t('nav.insights'), icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'credentials', label: t('nav.credentials'), icon: <KeyRound className="w-4 h-4" /> },
    ...(currentUser?.role === 'super_admin'
      ? [
          {
            id: 'super_admin' as MainSection,
            label: t('nav.super_admin'),
            icon: <ShieldCheck className="w-4 h-4" />,
          },
        ]
      : []),
  ];

  // Show AQYM public website homepage before login or when user toggles back to Website
  if (!currentUser || showPublicHome) {
    return (
      <>
        <AqymHomePage
          currentUser={currentUser}
          customPlans={platformSettings?.customPlans}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onOpenAuth={(mode) => setAuthModalState({ open: true, mode })}
          onEnterWorkspace={() => {
            if (currentUser) {
              setShowPublicHome(false);
            } else {
              setAuthModalState({ open: true, mode: 'login' });
            }
          }}
        />
        <AuthModal
          isOpen={authModalState.open}
          initialMode={authModalState.mode}
          onClose={() => setAuthModalState((s) => ({ ...s, open: false }))}
          onAuthenticated={handleAuthenticated}
        />
      </>
    );
  }

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-slate-50 dark:bg-[#0D1017] text-slate-900 dark:text-slate-100">
      {/* Left Navigation Sidebar */}
      <aside
        className={`${
          sidebarCollapsed ? 'w-16' : 'w-[228px]'
        } shrink-0 bg-white dark:bg-[#11151E] border-r border-slate-200 dark:border-[#242B3A] flex flex-col justify-between transition-[width] duration-150`}
      >
        <div>
          {/* Brand */}
          <div className="h-14 px-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <svg
                viewBox="0 0 28 28"
                className="w-7 h-7 shrink-0"
                fill="none"
                aria-hidden="true"
              >
                <rect width="28" height="28" rx="7" fill="#EA4B2B" />
                <circle cx="8.5" cy="14" r="2.75" fill="#FFFFFF" />
                <circle cx="19.5" cy="9" r="2.5" fill="#FFFFFF" />
                <circle cx="19.5" cy="19" r="2.5" fill="#FFFFFF" />
                <path
                  d="M11 14H14.5C15.5 14 15.5 9 17 9M11 14H14.5C15.5 14 15.5 19 17 19"
                  stroke="#FFFFFF"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
              {!sidebarCollapsed && (
                <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap truncate">
                  {t('brand.name')}
                </span>
              )}
            </div>
            <button
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
          </div>

          {authToken && <AiUsageSidebarCard key={authToken} authToken={authToken} collapsed={sidebarCollapsed} onOpenInsights={() => setSection('insights')} />}

          {/* Nav Links */}
          <nav className="p-2.5 space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  title={sidebarCollapsed ? item.label : undefined}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#EA4B2B]/12 text-[#EA4B2B]'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#191F2C]'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span className="shrink-0">{item.icon}</span>
                    {!sidebarCollapsed && <span>{item.label}</span>}
                  </span>
                  {!sidebarCollapsed && item.badge !== undefined && (
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Corner: Account & Sync + Free AI Model Usage + Theme */}
        <div className="pt-2 border-t border-slate-200 dark:border-[#242B3A]">
          {/* Account & Sync Card */}
          <div className="px-2.5 pb-2">
            {currentUser ? (
              <div
                className={`rounded-xl border border-emerald-500/30 bg-emerald-500/8 ${
                  sidebarCollapsed ? 'p-2 flex justify-center' : 'p-2.5 space-y-2'
                }`}
              >
                {sidebarCollapsed ? (
                  <button
                    onClick={handleSignOut}
                    title={`Signed in as ${currentUser.name} · Click to sign out`}
                    className="w-7 h-7 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center justify-center cursor-pointer"
                  >
                    {currentUser.name.slice(0, 1).toUpperCase()}
                  </button>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          {currentUser.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {currentUser.name}
                          </div>
                          <div className="text-[10px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1 tabular-nums">
                            <Server className="w-2.5 h-2.5 shrink-0" />
                            <span>
                              {currentUser.role === 'super_admin'
                                ? 'Super Admin'
                                : `Server Sync (${publishedWorkflowCount})`}
                            </span>
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={handleSignOut}
                        title={t('auth.signout')}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {currentUser.role !== 'super_admin' && !hasSuperAdmin && (
                      <button
                        onClick={handleClaimSuperAdmin}
                        className="w-full py-1 px-2 rounded-md bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-semibold cursor-pointer"
                      >
                        Claim Super Admin
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              <button
                onClick={() => setAuthModalState({ open: true, mode: 'login' })}
                title="Sign in or register to enable background server execution"
                className={`w-full flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-slate-50 dark:bg-[#141821] hover:border-[#EA4B2B] transition-colors cursor-pointer ${
                  sidebarCollapsed ? 'p-2 justify-center' : 'px-3 py-2'
                }`}
              >
                <LogIn className="w-4 h-4 text-[#EA4B2B] shrink-0" />
                {!sidebarCollapsed && (
                  <div className="text-left min-w-0">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      Sign In / Register
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      Sync & Background Runner
                    </div>
                  </div>
                )}
              </button>
            )}
          </div>



          {!sidebarCollapsed && (
            <div className="px-2.5 pb-2">
              <LanguageSelector
                hasActiveWorkflow={Boolean(activeWorkflow)}
                onSelectLanguage={saveWorkspaceLanguage}
                onTranslateActiveWorkflow={handleTranslateActiveWorkflow}
              />
            </div>
          )}

          <div className="px-2.5 pb-2.5 space-y-1">
            <button
              onClick={() => setShowPublicHome(true)}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#191F2C] transition-colors cursor-pointer whitespace-nowrap"
              title={t('nav.home')}
            >
              <Globe className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>{t('nav.home')}</span>}
            </button>
            <button
              onClick={() => setDarkMode((d) => !d)}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#191F2C] transition-colors cursor-pointer whitespace-nowrap"
              title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {darkMode ? (
                <Sun className="w-4 h-4 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 shrink-0" />
              )}
              {!sidebarCollapsed && <span>{darkMode ? 'Light Theme' : 'Dark Theme'}</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {section === 'editor' && activeWorkflow && (
          <>
            {/* Editor Contextual Header */}
            <header className="h-14 px-4 md:px-5 border-b border-slate-200 dark:border-[#242B3A] bg-white dark:bg-[#141821] flex items-center justify-between gap-3 shrink-0">
              {/* Left: Workflow Name + Publish State + Flow Type */}
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <input
                  type="text"
                  value={activeWorkflow.name}
                  onChange={(e) =>
                    updateActiveWorkflow((wf) => ({ ...wf, name: e.target.value }))
                  }
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100 bg-transparent border-b border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-[#EA4B2B] focus:outline-none py-0.5 min-w-[140px] max-w-xs truncate"
                />

                <div className="hidden sm:flex items-center gap-2 shrink-0 text-xs tabular-nums whitespace-nowrap">
                  <span
                    className={`font-medium ${
                      activeWorkflow.active
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {activeWorkflow.active
                      ? `${t('editor.published')}${
                          activeWorkflow.publishedVersion
                            ? ` v${activeWorkflow.publishedVersion}`
                            : ''
                        }`
                      : t('editor.draft')}
                  </span>
                </div>

                {activeWorkflow.active && (
                  <button
                    onClick={() => {
                      if (!currentUser) {
                        setAuthModalState({ open: true, mode: 'login' });
                      } else {
                        setLogsOpen(true);
                      }
                    }}
                    className={`hidden xl:inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                      currentUser
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400 hover:underline'
                    }`}
                    title={
                      currentUser
                        ? 'Running on server continuously even when browser closes'
                        : 'Sign in so this published workflow keeps running on the server after you exit'
                    }
                  >
                    <Server className="w-3 h-3" />
                    <span>{currentUser ? t('editor.server_live') : 'Sign in for server runs'}</span>
                  </button>
                )}

                <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]">
                  <GitBranch className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    value={activeWorkflow.flowType || 'standard'}
                    onChange={(e) =>
                      updateActiveWorkflow((wf) => ({
                        ...wf,
                        flowType: e.target.value as WorkflowFlowType,
                      }))
                    }
                    title="Workflow flow type"
                    className="text-xs font-medium bg-transparent text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer"
                  >
                    {FLOW_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Center: Canvas / Executions Sub-tabs */}
              <div className="hidden md:flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg shrink-0">
                <button
                  onClick={() => setEditorSubTab('canvas')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    editorSubTab === 'canvas'
                      ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <WorkflowIcon className="w-3.5 h-3.5" />
                  <span>{t('editor.canvas')}</span>
                </button>
                <button
                  onClick={() => setEditorSubTab('executions')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    editorSubTab === 'executions'
                      ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>{t('editor.executions')}</span>
                </button>
              </div>

              {/* Right: Issues AI Fix + Language + Logs + Save + Publish + Test */}
              <div className="flex items-center gap-2 shrink-0">
                <div className="hidden xl:block">
                  <LanguageSelector
                    compact
                    hasActiveWorkflow={Boolean(activeWorkflow)}
                    onSelectLanguage={saveWorkspaceLanguage}
                    onTranslateActiveWorkflow={handleTranslateActiveWorkflow}
                  />
                </div>

                {workflowIssues.length > 0 && (
                  <button
                    onClick={() => openAiErrorFixModal('fix', null)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      errorIssueCount > 0
                        ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/15'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 hover:bg-amber-500/15'
                    }`}
                    title="Inspect detected workflow issues and fix with free AI models"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>
                      {workflowIssues.length} {t('editor.issues')}
                    </span>
                    <Sparkles className="w-3 h-3 text-violet-500" />
                  </button>
                )}

                {editorSubTab === 'canvas' && (
                  <button
                    onClick={() => setLogsOpen((o) => !o)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      logsOpen
                        ? 'border-[#EA4B2B]/50 bg-[#EA4B2B]/10 text-[#EA4B2B]'
                        : 'border-slate-200 dark:border-[#283042] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                    title="Toggle real-time workflow logs panel"
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t('editor.logs')}</span>
                    {activeWorkflowLogsStats.total > 0 && (
                      <span
                        className={`text-[10px] font-mono ${
                          activeWorkflowLogsStats.errors > 0
                            ? 'text-red-500 font-semibold'
                            : 'text-slate-400'
                        }`}
                      >
                        {activeWorkflowLogsStats.total}
                      </span>
                    )}
                  </button>
                )}

                <button
                  onClick={handleSaveWorkflow}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#283042] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {dirty ? (
                    <Save className="w-3.5 h-3.5 text-[#EA4B2B]" />
                  ) : (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  )}
                  <span className="hidden sm:inline">
                    {dirty ? t('editor.save') : t('editor.saved')}
                  </span>
                </button>

                <button
                  onClick={handleTogglePublishEditor}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    activeWorkflow.active
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15'
                      : 'border-slate-200 dark:border-[#283042] text-slate-700 dark:text-slate-200 hover:border-emerald-500/40 hover:text-emerald-600 dark:hover:text-emerald-400'
                  }`}
                  title={
                    activeWorkflow.active
                      ? 'Unpublish workflow back to Draft'
                      : 'Validate and publish workflow'
                  }
                >
                  {activeWorkflow.active ? (
                    <PauseCircle className="w-3.5 h-3.5" />
                  ) : (
                    <Rocket className="w-3.5 h-3.5" />
                  )}
                  {activeWorkflow.active ? t('editor.unpublish') : t('editor.publish')}
                </button>

                <button
                  onClick={() => runWorkflowExecution()}
                  disabled={isExecuting || activeWorkflow.nodes.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-55 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isExecuting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {isExecuting ? t('editor.running') : t('editor.test_workflow')}
                </button>
              </div>
            </header>

            {/* Editor Viewport */}
            {editorSubTab === 'canvas' ? (
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <div className="relative flex-1 flex min-h-0 overflow-hidden">
                  <WorkflowCanvas
                    workflow={activeWorkflow}
                    selectedNodeId={selectedNodeId}
                    activeRunningNodeId={activeRunningNodeId}
                    nodeResults={nodeResults}
                    isExecuting={isExecuting}
                    onSelectNode={setSelectedNodeId}
                    onOpenInspector={(nid) => setInspectorNodeId(nid)}
                    onUpdateNodes={(nodes) =>
                      updateActiveWorkflow((wf) => ({ ...wf, nodes }))
                    }
                    onUpdateEdges={(edges) =>
                      updateActiveWorkflow((wf) => ({ ...wf, edges }))
                    }
                    onUpdateGroups={(groups: WorkflowGroup[]) =>
                      updateActiveWorkflow((wf) => ({ ...wf, groups }))
                    }
                    onUpdateWorkflowBatch={(patch) =>
                      updateActiveWorkflow((wf) => ({
                        ...wf,
                        ...(patch.nodes ? { nodes: patch.nodes } : {}),
                        ...(patch.edges ? { edges: patch.edges } : {}),
                        ...(patch.groups ? { groups: patch.groups } : {}),
                      }))
                    }
                    onDeleteNode={(nid) => {
                      updateActiveWorkflow((wf) => ({
                        ...wf,
                        nodes: wf.nodes.filter((n) => n.id !== nid),
                        edges: wf.edges.filter((e) => e.source !== nid && e.target !== nid),
                      }));
                      if (selectedNodeId === nid) setSelectedNodeId(null);
                    }}
                    onDuplicateNodes={handleDuplicateNodes}
                    onToggleDisableNode={(nid) => {
                      updateActiveWorkflow((wf) => ({
                        ...wf,
                        nodes: wf.nodes.map((n) =>
                          n.id === nid ? { ...n, disabled: !n.disabled } : n
                        ),
                      }));
                    }}
                    onRunSingleNode={(nid) => runWorkflowExecution(nid)}
                    onOpenPaletteFromPort={(sourceNodeId, sourceHandle) =>
                      setPaletteState({
                        open: true,
                        connectFrom: { nodeId: sourceNodeId, handleId: sourceHandle },
                      })
                    }
                    onOpenPaletteAtPosition={(pos) =>
                      setPaletteState({
                        open: true,
                        atPosition: pos,
                      })
                    }
                    onInsertNodeOnEdge={(edge) =>
                      setPaletteState({
                        open: true,
                        insertOnEdge: edge,
                      })
                    }
                    onOpenPaletteBlank={() => setPaletteState({ open: true })}
                    onTidyLayout={handleTidyLayout}
                    onAddStickyNoteAt={handleAddStickyNoteAt}
                    onFixNodeWithAi={(nid) => openAiErrorFixModal('fix', nid)}
                  />

                  <NodePaletteDrawer
                    isOpen={paletteState.open}
                    onClose={() => setPaletteState({ open: false })}
                    onSelectNode={handleAddNode}
                    enabledCategories={platformSettings?.enabledCategories}
                    contextHint={
                      paletteState.connectFrom
                        ? 'Connects automatically from selected output'
                        : paletteState.insertOnEdge
                        ? 'Inserts between connected nodes'
                        : paletteState.atPosition
                        ? 'Places node at selected canvas location'
                        : undefined
                    }
                  />

                  {/* Execution Toast Feedback */}
                  {runNotice && (
                    <div
                      className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-lg border text-xs font-medium flex items-center gap-3 shadow-md ${
                        runNotice.type === 'success'
                          ? 'bg-white dark:bg-[#141821] border-emerald-500/40 text-emerald-700 dark:text-emerald-400'
                          : 'bg-white dark:bg-[#141821] border-red-500/40 text-red-600 dark:text-red-400'
                      }`}
                    >
                      <span className="tabular-nums">{runNotice.text}</span>
                      {runNotice.type === 'error' && (
                        <button
                          onClick={() => openAiErrorFixModal('fix', null)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-white bg-violet-600 hover:bg-violet-500 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Sparkles className="w-3 h-3" />
                          Fix with AI
                        </button>
                      )}
                      <button
                        onClick={() => setRunNotice(null)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>

                {/* Collapsible Editor Logs Panel */}
                <WorkflowLogsDrawer
                  isOpen={logsOpen}
                  onClose={() => setLogsOpen(false)}
                  workflow={activeWorkflow}
                  logs={workflowLogs}
                  isSignedIn={Boolean(authToken)}
                  onClearLogs={() => handleClearWorkflowLogs(activeWorkflow.id)}
                  onOpenAuth={() => setAuthModalState({ open: true, mode: 'login' })}
                />
              </div>
            ) : (
              <ExecutionsView
                executions={executions}
                filterWorkflowId={activeWorkflow.id}
                onClearExecutions={() =>
                  setExecutions((prev) =>
                    prev.filter((ex) => ex.workflowId !== activeWorkflow.id)
                  )
                }
                onFixExecutionError={(wfId, nid) => {
                  setActiveWorkflowId(wfId);
                  setEditorSubTab('canvas');
                  openAiErrorFixModal('fix', nid || null);
                }}
              />
            )}
          </>
        )}

        {section === 'workflows' && (
          <WorkflowsView
            workflows={workflows}
            activeWorkflowId={activeWorkflowId}
            onOpenWorkflow={(id) => {
              setActiveWorkflowId(id);
              setNodeResults({});
              setRunNotice(null);
              setSection('editor');
              setEditorSubTab('canvas');
            }}
            onCreateBlankWorkflow={handleCreateBlankWorkflow}
            onCloneTemplate={handleCloneTemplate}
            onDuplicateWorkflow={handleDuplicateWorkflow}
            onDeleteWorkflow={handleDeleteWorkflow}
            onToggleActive={(id) => {
              const target = workflows.find((w) => w.id === id);
              if (!target) return;
              if (target.active) {
                unpublishWorkflowById(id);
                return;
              }
              const issues = validateWorkflowIssues(target, workflows);
              if (issues.length > 0) {
                setActiveWorkflowId(id);
                setNodeResults({});
                setSection('editor');
                setEditorSubTab('canvas');
                openAiErrorFixModal('publish', null);
                return;
              }
              publishWorkflowById(id);
            }}
            onImportWorkflow={(wf) => {
              if (workflows.length >= userLimits.maxWorkflows) {
                setRunNotice({
                  type: 'error',
                  text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
                });
                setSection('insights');
                return;
              }
              const stamped: Workflow = {
                ...wf,
                createdByUserId: wf.createdByUserId || currentUser?.id,
                createdByName: wf.createdByName || currentUser?.name,
                createdByEmail: wf.createdByEmail || currentUser?.email,
              };
              setWorkflows((prev) => [stamped, ...prev]);
              setActiveWorkflowId(stamped.id);
              setNodeResults({});
              setSection('editor');
            }}
          />
        )}

        {section === 'templates' && (
          <TemplatesView onCloneTemplate={handleCloneTemplate} />
        )}

        {section === 'executions' && (
          <ExecutionsView
            executions={executions}
            onClearExecutions={() => setExecutions([])}
            onOpenWorkflow={(wfId) => {
              setActiveWorkflowId(wfId);
              setSection('editor');
              setEditorSubTab('canvas');
            }}
            onFixExecutionError={(wfId, nid) => {
              setActiveWorkflowId(wfId);
              setSection('editor');
              setEditorSubTab('canvas');
              openAiErrorFixModal('fix', nid || null);
            }}
          />
        )}

        {section === 'insights' && (
          <InsightsView
            workflows={workflows}
            executions={executions}
            logs={workflowLogs}
            aiUsage={aiUsage}
            isSignedIn={Boolean(authToken)}
            authToken={authToken}
            currentUser={currentUser}
            onOpenWorkflow={(id) => {
              setActiveWorkflowId(id);
              setSection('editor');
              setEditorSubTab('canvas');
            }}
            onFixWorkflowError={(wfId, nid) => {
              setActiveWorkflowId(wfId);
              setSection('editor');
              setEditorSubTab('canvas');
              openAiErrorFixModal('fix', nid || null);
            }}
            onOpenAuth={() => setAuthModalState({ open: true, mode: 'login' })}
            onPlanUpdated={(updatedUser) => setCurrentUser(updatedUser)}
          />
        )}

        {section === 'credentials' && (
          <CredentialsView
            credentials={credentials}
            onSaveCredential={(credential) => setCredentials((previous) => {
              const exists = previous.some(({ id }) => id === credential.id);
              return exists ? previous.map((entry) => entry.id === credential.id ? credential : entry) : [credential, ...previous];
            })}
            onDeleteCredential={(id) =>
              setCredentials((prev) => prev.filter((c) => c.id !== id))
            }
          />
        )}

        {section === 'super_admin' && authToken && currentUser.role === 'super_admin' && (
          <SuperAdminView
            authToken={authToken}
            currentUser={currentUser}
            onSettingsUpdated={setPlatformSettings}
          />
        )}
      </div>

      {/* 3-Pane Node Inspector Modal */}
      {inspectedNode && activeWorkflow && (
        <NodeInspectorModal
          node={inspectedNode}
          workflow={activeWorkflow}
          allWorkflows={workflows}
          credentials={credentials}
          nodeResults={nodeResults}
          isExecuting={isExecuting}
          onClose={() => setInspectorNodeId(null)}
          onUpdateNode={(updated) =>
            updateActiveWorkflow((wf) => ({
              ...wf,
              nodes: wf.nodes.map((n) => (n.id === updated.id ? updated : n)),
            }))
          }
          onRunUpToNode={async (nid, webhookOverride) => {
            await runWorkflowExecution(nid, webhookOverride);
          }}
          onFixWithAi={(nid) => openAiErrorFixModal('fix', nid)}
        />
      )}

      {/* AI Error Fixer & Pre-Publish Validation Modal */}
      {activeWorkflow && (
        <AiErrorFixModal
          isOpen={aiFixModalState.open}
          workflow={activeWorkflow}
          issues={workflowIssues}
          nodeResults={nodeResults}
          contextMode={aiFixModalState.mode}
          focusNodeId={aiFixModalState.focusNodeId}
          onClose={() => setAiFixModalState((s) => ({ ...s, open: false }))}
          onApplyFix={handleApplyAiFix}
          onForcePublish={() => publishWorkflowById(activeWorkflow.id)}
          onFocusNode={(nid) => {
            setSelectedNodeId(nid);
            setInspectorNodeId(nid);
          }}
        />
      )}

      {/* Login / Register Modal */}
      <AuthModal
        isOpen={authModalState.open}
        initialMode={authModalState.mode}
        onClose={() => setAuthModalState((s) => ({ ...s, open: false }))}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
