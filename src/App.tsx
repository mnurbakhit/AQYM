import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  Headphones,
  GitBranch,
  Globe,
  KeyRound,
  LayoutTemplate,
  Loader2,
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
  UserCheck,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { AiErrorFixModal } from './components/AiErrorFixModal';
import { useSupportEvents } from './utils/useSupportEvents';
import { SupportView } from './components/SupportView';
import { AiUsageSidebarCard } from './components/AiUsageSidebarCard';
import { AiWorkflowBuilderView } from './components/AiWorkflowBuilderView';
import { AqymHomePage } from './components/AqymHomePage';
import { AuthModal } from './components/AuthModal';
import type { WorkspaceGateway } from './data/billing';
import { CredentialsView } from './components/CredentialsView';
import { ExecutionsView } from './components/ExecutionsView';
import { InsightsView } from './components/InsightsView';
import { LanguageSelector } from './components/LanguageSelector';
import { NodeInspectorModal } from './components/NodeInspectorModal';
import { NodePaletteDialog } from './components/NodePaletteDialog';
import { ProfileView } from './components/ProfileView';
import { SuperAdminView } from './components/SuperAdminView';
import { TemplatesView } from './components/TemplatesView';
import { WorkflowCanvas } from './components/WorkflowCanvas';
import { WorkflowLogsDrawer } from './components/WorkflowLogsDrawer';
import { WorkflowsView } from './components/WorkflowsView';
import { FLOW_TYPE_OPTIONS, NODE_CATALOG_MAP } from './data/nodeCatalog';
import { STARTER_WORKFLOWS, WorkflowTemplate } from './data/starterWorkflows';
import { instantiateWorkflow } from './utils/workflowIdentity';
import { createWorkflowSyncTracker } from './utils/workspaceSync';
import { resolvePlanLimits } from './data/usagePlans';
import { executeWorkflow } from './engine/executor';
import { useI18n } from './i18n/I18nContext';
import { setApiSessionToken } from './utils/apiClient';
import { applySiteBrandingToDocument, isSafeBrowserAssetUrl, resolveThemeLogoUrl } from './utils/siteBranding';
import {
  AiFixResult,
  AppLocale,
  PlanLimits,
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
import { applyAiFixToWorkflow, validateWorkflowIssues } from './utils/workflowValidator';

import {
  clearEditorRunNotice,
  type MainSection,
  type RunNoticeState,
  shouldDisplayRunNotice,
} from './utils/runNotice';

type EditorSubTab = 'canvas' | 'executions';

const STORAGE_KEYS = {
  workflows: 'flowcraft_workflows_v1',
  executions: 'flowcraft_executions_v1',
  credentials: 'flowcraft_credentials_v1',
  logs: 'flowcraft_logs_v1',
  activeId: 'flowcraft_active_workflow_v1',
  theme: 'flowcraft_theme_v1',
};

const SECTION_SESSION_KEY = 'a2u_active_section_v1';
const VALID_SECTIONS: MainSection[] = [
  'editor',
  'workflows',
  'ai_builder',
  'templates',
  'executions',
  'insights',
  'credentials',
  'support',
  'profile',
  'super_admin',
];

export default function App() {
  const { setLocale, configureLanguages, translateTexts, t } = useI18n();
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    return saved ? saved === 'dark' : true;
  });

  const [section, setSection] = useState<MainSection>(() => {
    try {
      const saved = sessionStorage.getItem(SECTION_SESSION_KEY) as MainSection | null;
      return saved && VALID_SECTIONS.includes(saved) ? saved : 'editor';
    } catch {
      return 'editor';
    }
  });
  const [editorSubTab, setEditorSubTab] = useState<EditorSubTab>('canvas');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => window.matchMedia('(max-width: 900px)').matches);
  const [showPublicHome, setShowPublicHome] = useState(false);
  const [billingAuth, setBillingAuth] = useState(false);
  const [authRestoring, setAuthRestoring] = useState(true);

  // In-memory account session token hydrated via HttpOnly cookie on reload (never stored in localStorage)
  const [workspaceLimits, setWorkspaceLimits] = useState<PlanLimits>();
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const supportAdminToken = currentUser?.role === 'super_admin' ? authToken : null;
  const supportEvents = useSupportEvents(supportAdminToken || (section === 'support' ? authToken : null));
  const [supportBadge, setSupportBadge] = useState<{ token: string; count: number }>();
  const newSupportTickets = supportBadge?.token === supportAdminToken ? supportBadge.count : 0;
  useEffect(() => {
    if (!supportAdminToken) { setSupportBadge(undefined); return; }
    const controller = new AbortController();
    fetch('/api/support/inbox-count', {
      headers: { Authorization: `Bearer ${supportAdminToken}` }, signal: controller.signal,
    }).then(async (res) => {
      if (!res.ok) return;
      const data = await res.json() as { count: number };
      if (!controller.signal.aborted) setSupportBadge({ token: supportAdminToken, count: data.count });
    }).catch(() => { /* refresh with the next support event or polling interval */ });
    return () => controller.abort();
  }, [supportAdminToken, supportEvents.revision]);

  const [platformSettings, setPlatformSettings] = useState<PlatformModuleSettings | null>(null);
  const [backgroundRuntime,setBackgroundRuntime]=useState<{inlineSchedulerEnabled:boolean;inlineWorkerEnabled:boolean;externalRuntimeVerified:boolean}|null>(null);
  const backgroundLabel=backgroundRuntime && (!backgroundRuntime.inlineSchedulerEnabled||!backgroundRuntime.inlineWorkerEnabled)
    ? 'Background not verified' : 'Server runtime unverified';
  const backgroundHint=backgroundRuntime && (!backgroundRuntime.inlineSchedulerEnabled||!backgroundRuntime.inlineWorkerEnabled)
    ? 'Published workflow saved. Inline scheduler or worker is disabled; separate server runtime has not been verified. Manual testing is independent.'
    : 'Published workflow saved. A published flag is not proof that server jobs are running. Check execution history and runtime status.';
  const [codePermission, setCodePermission] = useState<{ allowed: boolean; reason: string }>({ allowed: false, reason: 'JavaScript permission has not been verified.' });
  const [authModalState, setAuthModalState] = useState<{
    open: boolean;
    mode: 'login' | 'register';
  }>({ open: false, mode: 'login' });

  const [workflows, setWorkflows] = useState<Workflow[]>(STARTER_WORKFLOWS);
  const [activeWorkflowId, setActiveWorkflowId] = useState(STARTER_WORKFLOWS[0].id);
  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [workflowLogs, setWorkflowLogs] = useState<WorkflowLogEntry[]>([]);
  const [logsOpen, setLogsOpen] = useState(false);

  // Canvas & Execution states
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [inspectorNodeId, setInspectorNodeId] = useState<string | null>(null);
  const [paymentConnectionOrigin, setPaymentConnectionOrigin] = useState<{ gateway: WorkspaceGateway; nodeId: string; workflowId: string }>();
  const [isExecuting, setIsExecuting] = useState(false);
  const [activeRunningNodeId, setActiveRunningNodeId] = useState<string | null>(null);
  const [nodeResults, setNodeResults] = useState<Record<string, NodeExecutionResult>>({});
  const [runNotice, setRunNotice] = useState<RunNoticeState | null>(null);
  const [dirty, setDirty] = useState(false);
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
  const workflowSync = useRef(createWorkflowSyncTracker());
  const syncQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const syncBlocked = useRef(false);
  const pendingWorkspaceSync = useRef(false);
  const sessionController = useRef<AbortController | null>(null);
  const manualRun = useRef<AbortController|null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const authAttemptRef = useRef(0);
  const sectionRef = useRef<MainSection>(section);
  const activeWorkflowIdRef = useRef<string>(activeWorkflowId);

  useEffect(() => {
    sectionRef.current = section;
  }, [section]);

  useEffect(() => {
    activeWorkflowIdRef.current = activeWorkflowId;
  }, [activeWorkflowId]);

  const navigateToSection = useCallback(
    (next: MainSection, options?: { keepNotice?: boolean }) => {
      const previous = sectionRef.current;
      sectionRef.current = next;
      setSection(next);
      if (next !== 'editor') {
        setInspectorNodeId(null);
        setPaletteState({ open: false });
      }
      if (!options?.keepNotice) {
        setRunNotice((prev) => {
          if (next !== 'editor') {
            return clearEditorRunNotice(prev);
          }
          if (previous !== 'editor' && prev?.section && prev.section !== 'editor') {
            return null;
          }
          return prev;
        });
      }
    },
    []
  );

  const selectWorkflow = useCallback((id: string) => {
    if (activeWorkflowIdRef.current !== id) {
      activeWorkflowIdRef.current = id;
      setActiveWorkflowId(id);
      setNodeResults({});
      setInspectorNodeId(null);
      setSelectedNodeId(null);
      setRunNotice(clearEditorRunNotice);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/platform/public', { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json() as { settings?: PlatformModuleSettings };
        if (!controller.signal.aborted && data.settings) setPlatformSettings(data.settings);
      } catch {
        // Keep current feature settings during temporary network errors.
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [currentUser?.id]);

  useEffect(() => {
    if (!platformSettings) return;
    if (platformSettings.supportedLanguages) {
      configureLanguages(platformSettings.supportedLanguages, platformSettings.defaultLanguage);
    }
    applySiteBrandingToDocument(platformSettings.websiteSettings);
  }, [platformSettings, configureLanguages]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem(STORAGE_KEYS.theme, darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    Object.entries(STORAGE_KEYS).forEach(([name, key]) => {
      if (name !== 'theme') localStorage.removeItem(key);
    });
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(SECTION_SESSION_KEY, section);
    } catch {
      // Ignore storage quota errors
    }
  }, [section]);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        const response = await fetch('/api/auth/me', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!response.ok) return;
        const data = (await response.json()) as { user?: AuthUser; token?: string };
        if (active && data.user && data.token) {
          await handleAuthenticated(data.user, data.token, { restored: true });
        }
      } catch {
        // Stay signed out if session cookie is absent or expired
      } finally {
        if (active) setAuthRestoring(false);
      }
    };
    void restoreSession();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAdminSettingsUpdated = useCallback((settings: PlatformModuleSettings) => {
    setPlatformSettings(settings);
    const token = sessionTokenRef.current;
    const signal = sessionController.current?.signal;
    if (!token) return;
    void fetch('/api/code/permission', { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store' })
      .then(async r => {
        if (!r.ok) return;
        const permission = await r.json();
        if (sessionTokenRef.current === token && !signal?.aborted) setCodePermission(permission);
      }).catch(() => {});
  }, []);

  const pushWorkspaceToServer = useCallback(
    async (
      token: string,
      payload: {
        workflows?: Workflow[];
        credentials?: Credential[];
        executions?: ExecutionRecord[];
        logs?: WorkflowLogEntry[];
      }
    ): Promise<boolean> => {
      const signal = sessionController.current?.signal;
      const tracker = workflowSync.current;
      const current = () => sessionTokenRef.current === token && !signal?.aborted && workflowSync.current === tracker;
      if (!current()) return false;
      const run = async (): Promise<boolean> => {
        if (!current() || syncBlocked.current) return false;
        const changed = tracker.prepare(payload.workflows ?? []);
        // Credentials use explicit record-level endpoints; do not rewrite encrypted records in bulk.
        if (!changed.length && !payload.executions?.length) return true;
        try {
          const res = await fetch('/api/workspace/state', {
            method: 'PUT', credentials: 'include', signal,
            headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'A2U', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ workflows: changed, executions: payload.executions, logs: payload.logs }),
          });
          const data = (await res.json().catch(() => ({}))) as { error?: string; workflows?: Workflow[] };
          if (!current()) return false;
          if (!res.ok) {
            if (res.status === 409 || res.status === 403) syncBlocked.current = true;
            setRunNotice({ type: 'error', text: (data.error || `Workspace save failed (HTTP ${res.status}).`) + (syncBlocked.current ? ' Edits remain in this tab; export them and reload before retrying.' : '') });
            return false;
          }
          const versions = tracker.acknowledge(changed, data.workflows ?? []);
          if (versions.size) setWorkflows(prev => {
            let modified = false;
            const next = prev.map(w => {
              const version = versions.get(w.id);
              if (version === undefined || version === w.version) return w;
              modified = true;
              return { ...w, version };
            });
            return modified ? next : prev;
          });
          return true;
        } catch {
          if (!current()) return false;
          // Unknown commit outcome: do not retry a stale snapshot or replace local edits.
          syncBlocked.current = true;
          setRunNotice({ type: 'error', text: 'Workspace save not confirmed. Edits remain in this tab; export them and reload before retrying.' });
          return false;
        }
      };
      const queued = syncQueue.current.then(run, run);
      syncQueue.current = queued;
      return queued;
    },
    []
  );

  // Sync local changes to authenticated user workspace (debounced)
  useEffect(() => {
    if (!authToken) return;
    if (syncBlocked.current) return;
    pendingWorkspaceSync.current = true;
    const timer = window.setTimeout(() => {
      pendingWorkspaceSync.current = false;
      pushWorkspaceToServer(authToken, {
        workflows,
        credentials,
        executions: executions.slice(0, 40),
        logs: workflowLogs.slice(0, 120),
      });
    }, 650);
    return () => {
      window.clearTimeout(timer);
      pendingWorkspaceSync.current = false;
    };
  }, [authToken, workflows, credentials, executions, workflowLogs, pushWorkspaceToServer]);

  // Poll server workspace every 6 seconds while signed in so background runs & logs stream into UI
  useEffect(() => {
    if (!authToken) return;
    const signal = sessionController.current?.signal;
    const pollServer = async () => {
      if (signal?.aborted || sessionTokenRef.current !== authToken) return;
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/api/workspace/state', {
          headers: { Authorization: `Bearer ${authToken}` },
          signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          executions?: ExecutionRecord[];
          logs?: WorkflowLogEntry[];
          limits?: PlanLimits;
          plan?: string | null;
          codePermission?: { allowed: boolean; reason: string };
          backgroundRuntime?: {inlineSchedulerEnabled:boolean;inlineWorkerEnabled:boolean;externalRuntimeVerified:boolean};
        };
        if (signal?.aborted || sessionTokenRef.current !== authToken) return;
        if (data.codePermission) setCodePermission(data.codePermission);
        setBackgroundRuntime(data.backgroundRuntime??null);
        if (data.plan !== undefined) setCurrentUser((user) => user && user.plan !== data.plan ? { ...user, plan: data.plan } : user);
        if (data.limits) setWorkspaceLimits(data.limits);
        if (Array.isArray(data.executions) && data.executions.length > 0) {
          setExecutions((prev) => {
            const seen = new Set(prev.map((e) => e.id));
            const incoming = data.executions!.filter((e) => e?.id && !seen.has(e.id));
            if (incoming.length === 0) return prev;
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

  const handleAuthenticated = async (
    user: AuthUser,
    token: string,
    options?: { restored?: boolean }
  ) => {
    const attempt = ++authAttemptRef.current;
    manualRun.current?.abort();manualRun.current=null;
    sessionController.current?.abort();
    sessionTokenRef.current = null;
    setAuthToken(null);
    setApiSessionToken(null);
    setCurrentUser(null);
    const controller = new AbortController();
    sessionController.current = controller;
    const response = await fetch('/api/workspace/state', {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Could not load your A2U workspace.');
    const data = await response.json() as {
      workflows: Workflow[];
      credentials: Credential[];
      executions: ExecutionRecord[];
      logs: WorkflowLogEntry[];
      limits: PlanLimits;
      codePermission?: { allowed: boolean; reason: string };
          backgroundRuntime?: {inlineSchedulerEnabled:boolean;inlineWorkerEnabled:boolean;externalRuntimeVerified:boolean};
    };
    if (attempt !== authAttemptRef.current || controller.signal.aborted) return;
    let userWorkflows = data.workflows ?? [];
    if (!userWorkflows.length) {
      const boot = await fetch('/api/workspace/bootstrap', {
        method: 'POST', credentials: 'include',
        headers: { Authorization: `Bearer ${token}`, 'X-Requested-With': 'A2U' },
        signal: controller.signal,
      });
      if (!boot.ok) throw new Error('Could not initialize your workspace. Please retry sign in.');
      userWorkflows = ((await boot.json()) as { workflows: Workflow[] }).workflows;
    }
    if (attempt !== authAttemptRef.current || controller.signal.aborted) return;
    workflowSync.current = createWorkflowSyncTracker(userWorkflows);
    syncQueue.current = Promise.resolve(true);
    syncBlocked.current = false;
    setWorkspaceLimits(data.limits);
    setCodePermission(data.codePermission ?? { allowed: false, reason: 'JavaScript permission has not been verified.' });
    setBackgroundRuntime(data.backgroundRuntime??null);
    pendingWorkspaceSync.current = false;
    setWorkflows(userWorkflows);
    setCredentials(data.credentials ?? []);
    setExecutions(data.executions ?? []);
    setWorkflowLogs(data.logs ?? []);
    setNodeResults({});
    setDirty(false);
    setActiveWorkflowId(userWorkflows[0]?.id ?? '');
    setInspectorNodeId(null);
    setSelectedNodeId(null);
    setIsExecuting(false);
    setActiveRunningNodeId(null);
    sessionTokenRef.current = token;
    setCurrentUser(user);
    setAuthToken(token);
    setApiSessionToken(token);
    setShowPublicHome(billingAuth || new URLSearchParams(window.location.search).has('checkout'));
    setBillingAuth(false);
    if (user.preferredLocale) setLocale(user.preferredLocale);
    if (!options?.restored) {
      setRunNotice({ type: 'success', text: `Signed in as ${user.name} · A2U workspace synced` });
    }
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

  const handleSignOut = async () => {
    if (authToken) {
      const saved = await pushWorkspaceToServer(authToken, { workflows, executions, logs: workflowLogs });
      if (sessionTokenRef.current !== authToken) return;
      if (!saved && !window.confirm('Workspace changes are not saved. Sign out without saving?')) return;
    }
    void fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'A2U', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
    }).catch(() => undefined);
    try {
      sessionStorage.removeItem(SECTION_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
    manualRun.current?.abort();manualRun.current=null;
    sessionController.current?.abort();
    sessionController.current = null;
    sessionTokenRef.current = null;
    authAttemptRef.current++;
    workflowSync.current = createWorkflowSyncTracker();
    syncQueue.current = Promise.resolve(true);
    syncBlocked.current = false;
    setWorkflows([]);
    setActiveWorkflowId('');
    setCredentials([]);
    setExecutions([]);
    setWorkflowLogs([]);
    setNodeResults({});
    setDirty(false);
    pendingWorkspaceSync.current = false;
    setIsExecuting(false);
    setActiveRunningNodeId(null);
    setInspectorNodeId(null);
    setPaymentConnectionOrigin(undefined);
    setSelectedNodeId(null);
    setLogsOpen(false);
    setAuthToken(null);
    setWorkspaceLimits(undefined);
    setCodePermission({ allowed: false, reason: 'Sign in to verify JavaScript permission.' });
    setBackgroundRuntime(null);
    setApiSessionToken(null);
    setCurrentUser(null);
    sectionRef.current = 'editor';
    activeWorkflowIdRef.current = '';
    setSection('editor');
    setShowPublicHome(false);
    setRunNotice({
      type: 'success',
      text: 'Signed out from this browser session',
    });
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
          section: 'editor',
          workflowId: activeWorkflow.id,
        });
      } catch (err) {
        setRunNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Automatic translation failed.',
          section: 'editor',
          workflowId: activeWorkflow.id,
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
          section: 'editor',
          workflowId: activeWorkflow?.id,
        });
        return;
      }
      setAiFixModalState({ open: true, mode, focusNodeId });
    },
    [platformSettings, activeWorkflow?.id]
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

  const handleSaveWorkflow = useCallback(async () => {
    if (!authToken) {
      setDirty(false);
      return;
    }
    const ok = await pushWorkspaceToServer(authToken, { workflows, credentials });
    if (ok) {
      setDirty(false);
    }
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
        pos = paletteState.atPosition ?? {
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
      workspaceLimits ?? resolvePlanLimits(currentUser?.plan, currentUser?.customLimits, undefined, currentUser?.role === 'super_admin'),
    [workspaceLimits, currentUser?.plan, currentUser?.role, currentUser?.customLimits]
  );

  const runWorkflowExecution = async (
    targetNodeId?: string,
    webhookOverride?: unknown,
    workflowOverride?: Workflow
  ) => {
    const targetWf = workflowOverride ?? activeWorkflow;
    if (!targetWf || manualRun.current || !authToken) return;
    const controller=new AbortController();
    manualRun.current=controller;
    const sessionSignal=sessionController.current?.signal;
    const signal=sessionSignal?AbortSignal.any([controller.signal,sessionSignal]):controller.signal;
    setIsExecuting(true);
    const emitEditorRunNotice = (notice: { type: 'success' | 'error'; text: string }) => {
      if (sectionRef.current === 'editor' && activeWorkflowIdRef.current === targetWf.id) {
        setRunNotice({ ...notice, section: 'editor', workflowId: targetWf.id });
      }
    };
    try {
    if (platformSettings?.manualRunsEnabled === false) {
      emitEditorRunNotice({ type: 'error', text: 'Manual workflow runs are disabled.' });
      return;
    }

    if (authToken) {
      const saved = await pushWorkspaceToServer(authToken, { workflows: workflows.map(w => w.id === targetWf.id ? targetWf : w) });
      if (!saved || signal?.aborted || sessionTokenRef.current !== authToken) return;
      try {
        const qRes = await fetch('/api/workspace/usage/execution', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
          signal,
        });
        if (signal?.aborted) return;
        if (!qRes.ok) {
          const qJson = (await qRes.json().catch(() => ({}))) as { error?: string };
          emitEditorRunNotice({
            type: 'error',
            text: qJson.error || 'Daily execution limit reached for your plan. Upgrade in Insights.',
          });
          return;
        }
      } catch {
        if (signal?.aborted) return;
        emitEditorRunNotice({ type: 'error', text: 'Could not authorize the run. Try again when A2U is reachable.' });
        return;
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
      disabledConnectorTypes: platformSettings?.disabledConnectorTypes,
      // Manual Code nodes always ask the authenticated server for current per-code permission.
      // A cached generic palette permission must not block the fixed paid invoice test.
      codeNodeEnabled: true,
      signal,
      onNodeStart: (nodeId) => {
        if (signal?.aborted) return;
        setActiveRunningNodeId(nodeId);
      },
      onNodeComplete: (res) => {
        if (signal?.aborted) return;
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

    if (sessionSignal?.aborted||sessionTokenRef.current!==authToken) return;
    const attributedRecord: ExecutionRecord = {
      ...record,
      triggeredByName: currentUser?.name || targetWf.createdByName || 'Workspace User',
    };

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
      emitEditorRunNotice({
        type: 'success',
        text: `Executed ${ranCount} ${ranCount === 1 ? 'step' : 'steps'} in ${record.durationMs} ms`,
      });
    } else {
      emitEditorRunNotice({
        type: 'error',
        text: record.errorMessage || 'Workflow execution failed',
      });
    }
    } catch(e) {
      if(sessionTokenRef.current===authToken&&!sessionSignal?.aborted)emitEditorRunNotice({type:'error',text:controller.signal.aborted?'Execution cancelled. Completed effects are not reversed.':'Execution interrupted; check history before retrying.'});
    } finally {
      if(manualRun.current===controller){
        if(controller.signal.aborted&&sessionTokenRef.current===authToken&&!sessionSignal?.aborted)emitEditorRunNotice({type:'error',text:'Execution cancelled. Completed effects are not reversed; admitted attempts may count.'});
        manualRun.current=null;setIsExecuting(false);setActiveRunningNodeId(null);
      }
    }
  };

  const retryRecordedRun=(workflowId:string,nodeId?:string)=>{
    const wf=workflows.find(w=>w.id===workflowId);
    if(!wf||manualRun.current||!authToken)return;
    if(nodeId&&!wf.nodes.some(n=>n.id===nodeId)){setRunNotice({type:'error',text:'The recorded node no longer exists in the current workflow.',section:sectionRef.current});return;}
    if(!window.confirm('Run the current saved workflow again? Earlier steps and external side effects may repeat. A new quota attempt is used.'))return;
    selectWorkflow(workflowId);navigateToSection('editor');setEditorSubTab('canvas');
    void runWorkflowExecution(nodeId,undefined,wf);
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
      if (target && !target.active && userLimits.maxPublishedWorkflows > 0 && currentPublished >= userLimits.maxPublishedWorkflows) {
        setRunNotice({
          type: 'error',
          text: `Published workflow limit reached (${currentPublished}/${userLimits.maxPublishedWorkflows}). Upgrade your plan in Insights.`,
          section: sectionRef.current,
          ...(sectionRef.current === 'editor' ? { workflowId: targetId } : {}),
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
          ? `Published v${publishedVer} · Background runtime not verified`
          : `Published v${publishedVer} · Sign in to save workflow to server`,
        section: sectionRef.current,
        ...(sectionRef.current === 'editor' ? { workflowId: targetId } : {}),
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
        section: sectionRef.current,
        ...(sectionRef.current === 'editor' ? { workflowId: targetId } : {}),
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
        section: 'editor',
        workflowId: finalWf.id,
      });
    } else if (options?.rerunAfter) {
      await runWorkflowExecution(undefined, undefined, finalWf);
    } else {
      setRunNotice({
        type: 'success',
        text: `Applied AI fix: ${fix.fixSummary}`,
        section: 'editor',
        workflowId: finalWf.id,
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
    if (userLimits.maxWorkflows > 0 && workflows.length >= userLimits.maxWorkflows) {
      setRunNotice({
        type: 'error',
        text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
        section: 'insights',
      });
      navigateToSection('insights', { keepNotice: true });
      return;
    }
    const now = new Date().toISOString();
    const newWf: Workflow = {
      id: `wf_${crypto.randomUUID()}`,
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
    selectWorkflow(newWf.id);
    setRunNotice(null);
    navigateToSection('editor');
    setEditorSubTab('canvas');
  };

  const handleCloneTemplate = (tpl: WorkflowTemplate) => {
    if (userLimits.maxWorkflows > 0 && workflows.length >= userLimits.maxWorkflows) {
      setRunNotice({
        type: 'error',
        text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
        section: 'insights',
      });
      navigateToSection('insights', { keepNotice: true });
      return;
    }
    if (!currentUser) return;
    const cloned = instantiateWorkflow(tpl.workflow, currentUser);
    setWorkflows((prev) => [cloned, ...prev]);
    selectWorkflow(cloned.id);
    setRunNotice(null);
    navigateToSection('editor');
    setEditorSubTab('canvas');
  };

  const handleDuplicateWorkflow = (wf: Workflow) => {
    if (userLimits.maxWorkflows > 0 && workflows.length >= userLimits.maxWorkflows) {
      setRunNotice({
        type: 'error',
        text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
        section: 'insights',
      });
      navigateToSection('insights', { keepNotice: true });
      return;
    }
    if (!currentUser) return;
    const dup = instantiateWorkflow(wf, currentUser, undefined, true);
    dup.name = `${wf.name} (Copy)`;
    setWorkflows((prev) => [dup, ...prev]);
  };

  const handleDeleteWorkflow = async (id: string) => {
    if (workflows.length <= 1) return;
    const tracker = workflowSync.current;
    tracker.remove(id);
    if (authToken) {
      try {
        await syncQueue.current;
        if (sessionTokenRef.current !== authToken) return;
        const res = await fetch(`/api/workspace/workflows/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          credentials: 'include',
          headers: { 'X-Requested-With': 'A2U', Authorization: `Bearer ${authToken}` },
        });
        if (sessionTokenRef.current !== authToken) return;
        if (!res.ok && res.status !== 404) {
          tracker.undoRemove(id);
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setRunNotice({ type: 'error', text: data.error || 'Could not delete workflow from database.', section: 'workflows' });
          return;
        }
      } catch {
        if (sessionTokenRef.current !== authToken) return;
        tracker.undoRemove(id);
        setRunNotice({ type: 'error', text: 'Network error while deleting workflow from server.', section: 'workflows' });
        return;
      }
    }
    const remaining = workflows.filter((w) => w.id !== id);
    setWorkflows(prev => prev.filter(w => w.id !== id));
    if (activeWorkflowId === id && remaining[0]) {
      selectWorkflow(remaining[0].id);
    }
  };

  const inspectedNode = useMemo(() => {
    if (!inspectorNodeId || !activeWorkflow) return null;
    return activeWorkflow.nodes.find((n) => n.id === inspectorNodeId) ?? null;
  }, [inspectorNodeId, activeWorkflow]);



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
    { id: 'ai_builder', label: t('nav.ai_builder'), icon: <Sparkles className="w-4 h-4" /> },
    { id: 'templates', label: t('nav.templates'), icon: <LayoutTemplate className="w-4 h-4" /> },
    {
      id: 'executions',
      label: t('nav.executions'),
      icon: <Activity className="w-4 h-4" />,
      badge: executions.length > 0 ? executions.length : undefined,
    },
    { id: 'insights', label: t('nav.insights'), icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'credentials', label: t('nav.credentials'), icon: <KeyRound className="w-4 h-4" /> },
    { id: 'support', label: currentUser?.role === 'super_admin' ? t('nav.support_inbox') : t('nav.support'), icon: <Headphones className="w-4 h-4" />, badge: newSupportTickets || undefined },
    { id: 'profile', label: t('nav.profile'), icon: <UserCheck className="w-4 h-4" /> },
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

  if (authRestoring) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#F7F8FA] dark:bg-[#090B0E] text-slate-500 dark:text-slate-400">
        <Loader2 className="w-6 h-6 animate-spin text-[#2563EB]" />
      </div>
    );
  }

  // Show AQYM public website homepage before login or when user toggles back to Website
  if (!currentUser || showPublicHome) {
    return (
      <>
        <AqymHomePage
          currentUser={currentUser}
          authToken={authToken}
          websiteSettings={platformSettings?.websiteSettings}
          disabledConnectorTypes={platformSettings?.disabledConnectorTypes}
          onBillingAuth={(mode) => { setBillingAuth(true); setAuthModalState({ open: true, mode }); }}
          onTestPlanChanged={({ plan, limits }) => {
            setCurrentUser((user) => user ? { ...user, plan: plan.id } : user);
            setWorkspaceLimits(limits);
          }}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onOpenAuth={(mode) => { setBillingAuth(false); setAuthModalState({ open: true, mode }); }}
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

  const activeSectionItem = navItems.find((item) => item.id === section);
  const workspaceBrandName = platformSettings?.websiteSettings?.platformName?.trim() || t('brand.name');
  const workspaceLogo = resolveThemeLogoUrl(platformSettings?.websiteSettings, darkMode);

  return (
    <div data-testid="workspace-shell" data-user-id={currentUser.id} className="a2u-mission-control h-dvh w-full flex flex-col overflow-hidden bg-[#F7F8FA] dark:bg-[#090B0E] text-slate-900 dark:text-slate-100">
      {/* Top Studio Command Bar */}
      <header className="h-12 shrink-0 border-b border-slate-200 dark:border-[#1B202C] bg-white dark:bg-[#101318] px-3 md:px-4 flex items-center justify-between gap-4 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#181D27] cursor-pointer"
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateToSection('editor')}
            className="flex items-center gap-2 min-w-0 cursor-pointer"
          >
            {workspaceLogo ? (
              <img
                src={workspaceLogo}
                alt={workspaceBrandName}
                referrerPolicy="no-referrer"
                className="h-6 w-auto max-w-[132px] object-contain shrink-0"
              />
            ) : (
              <>
                <svg
                  viewBox="0 0 28 28"
                  className="w-6 h-6 shrink-0"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect x="1.5" y="1.5" width="25" height="25" rx="5" fill="#2563EB" />
                  <rect x="6" y="7" width="6" height="6" rx="1.2" fill="#FFFFFF" />
                  <rect x="16" y="15" width="6" height="6" rx="1.2" fill="#FFFFFF" fillOpacity="0.9" />
                  <path
                    d="M12 10H18.5C18.7761 10 19 10.2239 19 10.5V15"
                    stroke="#FFFFFF"
                    strokeWidth="2"
                    strokeLinecap="square"
                  />
                  <path
                    d="M9 13V17.5C9 17.7761 9.22386 18 9.5 18H16"
                    stroke="#FFFFFF"
                    strokeOpacity="0.65"
                    strokeWidth="1.75"
                    strokeLinecap="square"
                  />
                </svg>
                <span className="text-sm font-bold font-display tracking-tight text-slate-950 dark:text-white whitespace-nowrap">
                  {workspaceBrandName}
                </span>
              </>
            )}
          </button>

          <span className="hidden sm:inline text-slate-300 dark:text-slate-600 font-mono text-xs">/</span>
          <span className="hidden sm:inline font-mono text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
            {activeSectionItem?.label || t('nav.editor')}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setRunNotice(clearEditorRunNotice);
              setShowPublicHome(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#181D27] transition-colors cursor-pointer whitespace-nowrap"
            title={t('nav.home')}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">{t('nav.home')}</span>
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#181D27] transition-colors cursor-pointer"
            title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          <div className="h-4 w-px bg-slate-200 dark:bg-[#222836] mx-0.5" />

          <button
            type="button"
            onClick={() => navigateToSection('profile')}
            title="Open Profile & 2FA Settings"
            className="inline-flex items-center gap-2 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-[#181D27] transition-colors cursor-pointer max-w-[160px]"
          >
            {isSafeBrowserAssetUrl(currentUser.avatarUrl) ? (
              <img
                src={isSafeBrowserAssetUrl(currentUser.avatarUrl)}
                alt={currentUser.name}
                referrerPolicy="no-referrer"
                className="w-6 h-6 rounded-md object-cover shrink-0 border border-slate-200 dark:border-[#262D3D]"
              />
            ) : (
              <span className="w-6 h-6 rounded-md bg-[#2563EB]/12 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center text-[10px] font-bold font-mono shrink-0">
                {currentUser.name.trim().slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className="hidden sm:inline truncate text-xs font-medium text-slate-800 dark:text-slate-200">
              {currentUser.name}
            </span>
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            data-testid="workspace-signout"
            aria-label={t('auth.signout')}
            title={t('auth.signout')}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-red-600 dark:text-slate-400 dark:hover:bg-[#181D27] dark:hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">{t('auth.signout')}</span>
          </button>
        </div>
      </header>

      {/* Tier 2: Slim Left Studio Rail + Main Content Pane */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside
          className={`${
            sidebarCollapsed ? 'w-14' : 'w-[232px]'
          } a2u-studio-rail shrink-0 bg-white dark:bg-[#0D1016] border-r border-slate-200 dark:border-[#1B202C] flex flex-col justify-between transition-[width] duration-150`}
        >
          <div>
            {authToken && (
              <AiUsageSidebarCard
                key={authToken}
                authToken={authToken}
                collapsed={sidebarCollapsed}
                onOpenInsights={() => navigateToSection('insights')}
                onOpenCredentials={() => navigateToSection('credentials')}
              />
            )}

            {/* Nav Links */}
            <nav aria-label="Workspace navigation" className="p-2 space-y-1">
              {!sidebarCollapsed && <div className="px-3 py-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">Workspace</div>}
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => { setPaymentConnectionOrigin(undefined); navigateToSection(item.id); }}
                    title={sidebarCollapsed ? item.label : undefined}
                    aria-label={item.id === 'support' && item.badge ? `${item.label}, ${item.badge} new tickets` : item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#2563EB]/10 text-[#2563EB] dark:bg-[#3B82F6]/15 dark:text-[#60A5FA]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#161A22]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="shrink-0">{item.icon}</span>
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {item.badge !== undefined && (!sidebarCollapsed || item.id === 'support') && (
                      <span className={`text-[10px] font-mono tabular-nums ${item.id === 'support' ? 'rounded-md bg-blue-100 px-1.5 font-semibold text-blue-800 dark:bg-blue-950/70 dark:text-blue-300' : 'text-slate-400 dark:text-slate-500'}`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="border-t border-slate-200 dark:border-[#1B202C] p-2">
            {!sidebarCollapsed ? (
              <LanguageSelector
                hasActiveWorkflow={Boolean(activeWorkflow)}
                onSelectLanguage={saveWorkspaceLanguage}
                onTranslateActiveWorkflow={handleTranslateActiveWorkflow}
              />
            ) : (
              <div className="py-1 text-center font-mono text-[10px] text-slate-400 dark:text-slate-500">
                A2U
              </div>
            )}
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {section === 'editor' && activeWorkflow && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111c30]" data-testid="mission-context">
              <span className="inline-flex items-center gap-2 text-xs font-semibold"><Activity className="w-4 h-4 text-blue-600 dark:text-blue-400" /> Mission Control</span>
              <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-300">
                <span>{activeWorkflow.nodes.length} nodes</span>
                <span>{activeWorkflow.edges.length} connections</span>
                <span role="status">{isExecuting ? 'Running' : dirty ? 'Unsaved changes' : 'Idle'}</span>
              </div>
            </div>
            {/* Editor Contextual Header */}
            <header className="a2u-studio-toolbar min-h-13 py-2 flex-wrap px-3 md:px-5 border-b border-slate-200 dark:border-[#1B202C] bg-white/95 dark:bg-[#101318] flex items-center justify-between gap-3 shrink-0">
              {/* Left: Workflow Name + Publish State + Flow Type */}
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <input
                  type="text"
                  data-testid="workflow-name"
                  aria-label="Workflow name"
                  value={activeWorkflow.name}
                  onChange={(e) =>
                    updateActiveWorkflow((wf) => ({ ...wf, name: e.target.value }))
                  }
                  className="text-sm font-semibold font-display text-slate-900 dark:text-slate-100 bg-transparent border-b border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-[#2563EB] focus:outline-none py-0.5 min-w-0 w-full max-w-xs truncate"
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
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-amber-600 dark:text-amber-400 hover:underline'
                    }`}
                    title={currentUser ? backgroundHint : 'Sign in to save workflow to the server'}
                  >
                    <Server className="w-3 h-3" />
                    <span>{currentUser ? backgroundLabel : 'Sign in to save workflow'}</span>
                  </button>
                )}

                <PipelineFlowDropdown
                  value={activeWorkflow.flowType || 'standard'}
                  onChange={(nextType) =>
                    updateActiveWorkflow((wf) => ({
                      ...wf,
                      flowType: nextType,
                    }))
                  }
                />
              </div>

              {/* Center: Canvas / Executions Sub-tabs */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] rounded-lg shrink-0">
                <button
                  aria-pressed={editorSubTab === 'canvas'}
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
                  aria-pressed={editorSubTab === 'executions'}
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
              <div className="flex items-center flex-wrap gap-2 min-w-0">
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
                        ? 'border-[#2563EB]/50 bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                        : 'border-slate-200 dark:border-[#222836] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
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
                  data-testid="workflow-save"
                  aria-label={dirty ? t('editor.save') : t('editor.saved')}
                  onClick={handleSaveWorkflow}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#222836] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {dirty ? (
                    <Save className="w-3.5 h-3.5 text-[#2563EB]" />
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
                      : 'border-slate-200 dark:border-[#222836] text-slate-700 dark:text-slate-200 hover:border-emerald-500/40 hover:text-emerald-600 dark:hover:text-emerald-400'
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
                  data-testid="workflow-test"
                  onClick={() => runWorkflowExecution()}
                  disabled={isExecuting || activeWorkflow.nodes.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-55 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isExecuting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {isExecuting ? t('editor.running') : t('editor.test_workflow')}
                </button>
                {isExecuting&&<button data-testid="workflow-cancel" type="button" onClick={()=>manualRun.current?.abort()} className="rounded-lg border border-red-400 px-3 py-1.5 text-xs text-red-600">Cancel run</button>}
              </div>
            </header>

            {/* Editor Viewport */}
            {editorSubTab === 'canvas' ? (
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <div className="relative flex-1 flex min-h-0 overflow-hidden">
                  <WorkflowCanvas
                    key={(currentUser?.id??'guest')+':'+activeWorkflow.id}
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
                    onOpenPaletteFromPort={(sourceNodeId, sourceHandle, position) =>
                      setPaletteState({
                        open: true,
                        connectFrom: { nodeId: sourceNodeId, handleId: sourceHandle },
                        atPosition: position,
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

                  <NodePaletteDialog
                    key={currentUser?.id??'guest'}
                    isOpen={paletteState.open}
                    onClose={() => setPaletteState({ open: false })}
                    onSelectNode={handleAddNode}
                    enabledCategories={platformSettings?.enabledCategories}
                    disabledConnectorTypes={platformSettings?.disabledConnectorTypes}
                    codeNodeEnabled={codePermission.allowed && platformSettings?.codeNodeEnabled !== false}
                    contextHint={
                      paletteState.connectFrom
                        ? paletteState.atPosition ? 'Places and connects the node at the drop location' : 'Connects automatically from selected output'
                        : paletteState.insertOnEdge
                        ? 'Inserts between connected nodes'
                        : paletteState.atPosition
                        ? 'Places node at selected canvas location'
                        : undefined
                    }
                  />

                  {/* Execution Toast Feedback */}
                  {runNotice && shouldDisplayRunNotice(runNotice, 'editor', activeWorkflow.id) && (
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
            queueToken={authToken}
                filterWorkflowId={activeWorkflow.id}
                onRetry={retryRecordedRun}
                retryDisabled={isExecuting}
                onClearExecutions={() =>
                  setExecutions((prev) =>
                    prev.filter((ex) => ex.workflowId !== activeWorkflow.id)
                  )
                }
                onFixExecutionError={(wfId, nid) => {
                  selectWorkflow(wfId);
                  navigateToSection('editor');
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
              selectWorkflow(id);
              setRunNotice(null);
              navigateToSection('editor');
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
                selectWorkflow(id);
                navigateToSection('editor');
                setEditorSubTab('canvas');
                openAiErrorFixModal('publish', null);
                return;
              }
              publishWorkflowById(id);
            }}
            onImportWorkflow={(wf) => {
              if (userLimits.maxWorkflows > 0 && workflows.length >= userLimits.maxWorkflows) {
                setRunNotice({
                  type: 'error',
                  text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
                  section: 'insights',
                });
                navigateToSection('insights', { keepNotice: true });
                return;
              }
              if (!currentUser) return;
              const stamped = instantiateWorkflow(wf, currentUser);
              setWorkflows((prev) => [stamped, ...prev]);
              selectWorkflow(stamped.id);
              navigateToSection('editor');
            }}
          />
        )}

        {section === 'ai_builder' && (
          <AiWorkflowBuilderView
            authToken={authToken}
            credentials={credentials}
            disabledConnectorTypes={platformSettings?.disabledConnectorTypes}
            builderEnabled={platformSettings?.aiWorkflowBuilderEnabled !== false}
            workflowsCount={workflows.length}
            maxWorkflows={userLimits.maxWorkflows}
            onUpgradePlan={() => navigateToSection('insights')}
            onOpenCredentials={() => navigateToSection('credentials')}
            onOpenGeneratedWorkflow={(wf) => {
              if (userLimits.maxWorkflows > 0 && workflows.length >= userLimits.maxWorkflows) {
                setRunNotice({
                  type: 'error',
                  text: `Workflow limit reached (${workflows.length}/${userLimits.maxWorkflows}). Upgrade your plan in Insights.`,
                  section: 'insights',
                });
                navigateToSection('insights', { keepNotice: true });
                return;
              }
              if (!currentUser) return;
              const stamped = instantiateWorkflow(wf, currentUser);
              setWorkflows((prev) => [stamped, ...prev]);
              selectWorkflow(stamped.id);
              setRunNotice({
                type: 'success',
                text: `Created "${stamped.name}" with AI. Review parameters and click Test Workflow.`,
                section: 'editor',
                workflowId: stamped.id,
              });
              navigateToSection('editor', { keepNotice: true });
              setEditorSubTab('canvas');
            }}
          />
        )}

        {section === 'templates' && (
          <TemplatesView onCloneTemplate={handleCloneTemplate} />
        )}

        {section === 'executions' && (
          <ExecutionsView
            executions={executions}
            queueToken={authToken}
            onRetry={retryRecordedRun}
            retryDisabled={isExecuting}
            onClearExecutions={() => setExecutions([])}
            onOpenWorkflow={(wfId) => {
              selectWorkflow(wfId);
              navigateToSection('editor');
              setEditorSubTab('canvas');
            }}
            onFixExecutionError={(wfId, nid) => {
              selectWorkflow(wfId);
              navigateToSection('editor');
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
            isSignedIn={Boolean(authToken)}
            authToken={authToken}
            currentUser={currentUser}
            onOpenWorkflow={(id) => {
              selectWorkflow(id);
              navigateToSection('editor');
              setEditorSubTab('canvas');
            }}
            onFixWorkflowError={(wfId, nid) => {
              selectWorkflow(wfId);
              navigateToSection('editor');
              setEditorSubTab('canvas');
              openAiErrorFixModal('fix', nid || null);
            }}
            onOpenAuth={() => setAuthModalState({ open: true, mode: 'login' })}
            canExportCsv={platformSettings?.insightsCsvEnabled !== false}
            onOpenSupport={() => navigateToSection('support')}
          />
        )}

        {section === 'credentials' && (
          <CredentialsView
            credentials={credentials}
            authToken={authToken}
            canManagePayments={currentUser.role === 'super_admin'}
            selectedPaymentGateway={paymentConnectionOrigin?.gateway}
            onBackToPaymentNode={paymentConnectionOrigin && (() => {
              selectWorkflow(paymentConnectionOrigin.workflowId);
              setInspectorNodeId(paymentConnectionOrigin.nodeId);
              setPaymentConnectionOrigin(undefined);
              navigateToSection('editor');
            })}
            onSaveCredential={async (credential) => {
              if (authToken) {
                try {
                  const res = await fetch(`/api/workspace/credentials/${encodeURIComponent(credential.id)}`, {
                    method: 'PUT',
                    credentials: 'include',
                    headers: {
                      'Content-Type': 'application/json',
                      'X-Requested-With': 'A2U',
                      Authorization: `Bearer ${authToken}`,
                    },
                    body: JSON.stringify(credential),
                  });
                  const data = (await res.json().catch(() => ({}))) as { credential?: Credential; error?: string };
                  if (sessionTokenRef.current !== authToken) return;
                  if (!res.ok) {
                    setRunNotice({ type: 'error', text: data.error || 'Could not save encrypted credential.', section: 'credentials' });
                    return;
                  }
                  const savedCred = data.credential ?? { ...credential, value: '' };
                        setCredentials((previous) => {
                    const exists = previous.some(({ id }) => id === savedCred.id);
                    return exists ? previous.map((entry) => entry.id === savedCred.id ? savedCred : entry) : [savedCred, ...previous];
                  });
                  return;
                } catch {
                  if (sessionTokenRef.current !== authToken) return;
                  setRunNotice({ type: 'error', text: 'Network error while saving encrypted credential.', section: 'credentials' });
                  return;
                }
              }
              setCredentials((previous) => {
                const exists = previous.some(({ id }) => id === credential.id);
                return exists ? previous.map((entry) => entry.id === credential.id ? credential : entry) : [credential, ...previous];
              });
            }}
            onDeleteCredential={async (id) => {
              if (authToken) {
                try {
                  const res = await fetch(`/api/workspace/credentials/${encodeURIComponent(id)}`, {
                    method: 'DELETE',
                    credentials: 'include',
                    headers: { 'X-Requested-With': 'A2U', Authorization: `Bearer ${authToken}` },
                  });
                  if (sessionTokenRef.current !== authToken) return;
                  if (!res.ok && res.status !== 404) {
                    const data = (await res.json().catch(() => ({}))) as { error?: string };
                    setRunNotice({ type: 'error', text: data.error || 'Could not delete credential.', section: 'credentials' });
                    return;
                  }
                } catch {
                  if (sessionTokenRef.current !== authToken) return;
                  setRunNotice({ type: 'error', text: 'Network error while deleting credential.', section: 'credentials' });
                  return;
                }
              }
                setCredentials((prev) => prev.filter((c) => c.id !== id));
            }}
          />
        )}

        {section === 'support' && authToken && <SupportView key={authToken} authToken={authToken} isSuperAdmin={currentUser.role === 'super_admin'} {...supportEvents} />}

        {section === 'profile' && authToken && (
          <ProfileView
            authToken={authToken}
            currentUser={currentUser}
            twoFactorModuleEnabled={platformSettings?.twoFactorAuthEnabled !== false}
            smsEnabled={platformSettings?.smsVerification?.enabled}
            smsProvider={platformSettings?.smsVerification?.provider}
            onUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
          />
        )}

        {section === 'super_admin' && authToken && currentUser.role === 'super_admin' && (
          <SuperAdminView
            authToken={authToken}
            currentUser={currentUser}
            onSettingsUpdated={handleAdminSettingsUpdated}
          />
        )}

        {section !== 'editor' && runNotice && shouldDisplayRunNotice(runNotice, section, activeWorkflowId) && (
          <div
            className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg border text-xs font-medium flex items-center gap-3 shadow-md ${
              runNotice.type === 'success'
                ? 'bg-white dark:bg-[#141821] border-emerald-500/40 text-emerald-700 dark:text-emerald-400'
                : 'bg-white dark:bg-[#141821] border-red-500/40 text-red-600 dark:text-red-400'
            }`}
          >
            <span className="tabular-nums">{runNotice.text}</span>
            <button
              onClick={() => setRunNotice(null)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
        </div>
      </div>

      {/* 3-Pane Node Inspector Modal */}
      {inspectedNode && activeWorkflow && (
        <NodeInspectorModal
          node={inspectedNode}
          workflow={activeWorkflow}
          allWorkflows={workflows}
          credentials={credentials}
          paymentConnectionToken={authToken}
          onOpenPaymentConnections={(gateway) => {
            setPaymentConnectionOrigin({ gateway, nodeId: inspectedNode.id, workflowId: activeWorkflow.id });
            setInspectorNodeId(null);
            navigateToSection('credentials');
          }}
          nodeResults={nodeResults}
          isExecuting={isExecuting}
          manualRunsEnabled={platformSettings?.manualRunsEnabled !== false}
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

const PipelineFlowDropdown: React.FC<{
  value: WorkflowFlowType;
  onChange: (value: WorkflowFlowType) => void;
}> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeOption = FLOW_TYPE_OPTIONS.find((o) => o.id === value) || FLOW_TYPE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative hidden lg:block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Workflow flow type"
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
          open
            ? 'border-[#2563EB] bg-[#2563EB]/8 text-slate-900 dark:text-white'
            : 'border-slate-200 dark:border-[#222836] bg-slate-100/90 dark:bg-[#0D1016] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-[#343E54]'
        }`}
      >
        <GitBranch className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
        <span>{activeOption.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Pipeline architecture style"
          className="absolute left-0 top-full mt-2 w-72 rounded-xl border border-slate-200 dark:border-[#222836] bg-white dark:bg-[#101318] shadow-2xl p-1.5 z-50 space-y-0.5"
        >
          <div className="px-2.5 py-1.5 text-[10px] font-semibold font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Pipeline Flow Style
          </div>
          {FLOW_TYPE_OPTIONS.map((opt) => {
            const selected = opt.id === activeOption.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg flex items-start justify-between gap-2.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA]'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#181D27]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold leading-snug">{opt.label}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                    {opt.description}
                  </div>
                </div>
                {selected && <Check className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

