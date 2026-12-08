import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Globe,
  KeyRound,
  Languages,
  LayoutDashboard,
  Loader2,
  Mail,
  PauseCircle,
  Play,
  RefreshCw,
  Save,
  ScrollText,
  Send,
  Server,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Users,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AdminDialog } from './AdminDialog';
import { BillingAdminView } from './BillingAdminView';
import { UsagePlanEditor, WorkspaceLanguageEditor } from './AdminCatalogEditors';
import { WebsiteSettingsPanel } from './WebsiteSettingsPanel';
import { NODE_CATALOG } from '../data/nodeCatalog';
import { checkoutNodeGateway } from '../data/billing';
import { formatQuota } from '../data/usagePlans';
import {
  AdminAuditEntry,
  AppLocale,
  AuthUser,
  ExecutionRecord,
  PlanLimits,
  PlatformModuleSettings,
  SmsVerificationConfig,
  SmsVerificationProvider,
  SupportEmailNotificationConfig,
  UsagePlanDefinition,
  UsagePlanId,
  WebsitePlatformSettings,
  WorkspaceLanguage,
  UserRole,
  UserStatus,
  UserUsageCounters,
  Workflow,
} from '../types/workflow';

interface AdminOverviewResponse {
  metrics: {
    totalUsers: number;
    activeUsers: number;
    totalWorkflows: number;
    publishedWorkflows: number;
    totalExecutions: number;
    totalErrors: number;
    totalCredentials: number;
  };
  users: {
    user: AuthUser;
    plan?: UsagePlanId | null;
    limits?: PlanLimits;
    usage?: UserUsageCounters;
    workflowCount: number;
    publishedCount: number;
    executionCount: number;
    errorCount: number;
    credentialCount: number;
  }[];
  workflows: {
    userId: string;
    ownerName: string;
    ownerEmail: string;
    workflow: Workflow;
  }[];
  recentExecutions: ExecutionRecord[];
  auditLogs: AdminAuditEntry[];
  platformSettings: PlatformModuleSettings;
  plans: UsagePlanDefinition[];
  languages: WorkspaceLanguage[];
  translationCacheCounts: Record<string, number>;
}

interface SuperAdminViewProps {
  authToken: string;
  currentUser: AuthUser;
  onSettingsUpdated?: (settings: PlatformModuleSettings) => void;
}

type AdminTab = 'overview' | 'users' | 'website' | 'modules' | 'workflows' | 'localization' | 'plans' | 'payments';

export const SuperAdminView: React.FC<SuperAdminViewProps> = ({
  authToken,
  currentUser,
  onSettingsUpdated,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState('');
  const [codeGrants, setCodeGrants] = useState<{memberExecutionConfigured:boolean;grants:{userId:string;expiresAt:string}[]}>({memberExecutionConfigured:false,grants:[]});
  const [grantBusy,setGrantBusy]=useState(false);
  const [grantHours,setGrantHours]=useState(24);
  useEffect(()=>{
    const controller=new AbortController();
    if(tab==='users') void fetch('/api/admin/code-grants',{headers:{Authorization:`Bearer ${authToken}`},signal:controller.signal})
      .then(async r=>{if(r.ok&&!controller.signal.aborted)setCodeGrants(await r.json());}).catch(()=>{});
    return ()=>controller.abort();
  },[tab,authToken]);
  const changeGrant=async(userId:string,hours:number|null)=>{
    setGrantBusy(true);setError(null);
    try{
      const r=await fetch('/api/admin/code-grants/'+encodeURIComponent(userId),{method:'PUT',headers:{Authorization:`Bearer ${authToken}`,'Content-Type':'application/json','X-Requested-With':'A2U'},body:JSON.stringify({hours})});
      const body=await r.json();
      if(!r.ok)throw Error(body.error||'Grant update failed');
      setCodeGrants(body);setNotice(hours===null?'JavaScript grant revoked.':'Time-limited trusted JavaScript grant issued.');
    }catch(e){setError(e instanceof Error?e.message:'Grant update failed');}finally{setGrantBusy(false);}
  };
  const [connectorSearch, setConnectorSearch] = useState('');
  const [banTarget, setBanTarget] = useState<{ id: string; name: string }>();
  const [banType, setBanType] = useState<'timed' | 'permanent'>('timed');
  const [banHours, setBanHours] = useState(24);
  const [auditSearch, setAuditSearch] = useState('');
  const [smsDraft, setSmsDraft] = useState<SmsVerificationConfig & {
    verifyMnApiKey?: string;
    twilioAccountSid?: string;
    twilioAuthToken?: string;
    twilioFromPhone?: string;
  }>({
    enabled: false,
    provider: 'verify_mn',
    requireOnRegister: true,
    requireOnLogin: false,
    senderName: 'A2U',
    verifyMnBaseUrl: 'https://api.verify.mn/v1/otp/send',
    twilioVerifyServiceSid: '',
    verifyMnApiKey: '',
    twilioAccountSid: '',
    twilioAuthToken: '',
    twilioFromPhone: '',
  });
  const [supportEmailDraft, setSupportEmailDraft] = useState<
    SupportEmailNotificationConfig & { smtpPass?: string }
  >({
    enabled: false,
    recipientEmails: '',
    notifyOnNewTicket: true,
    notifyOnCustomerReply: true,
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: '',
    smtpPass: '',
    fromEmail: '',
    fromName: 'A2U Support Inbox',
    hasSmtpPassword: false,
  });

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as AdminOverviewResponse & { error?: string };
      if (!res.ok) {
        setError(json.error || 'Failed to load Super Admin telemetry.');
        return;
      }
      setData(json);
      if (json.platformSettings?.smsVerification) {
        const sv = json.platformSettings.smsVerification;
        setSmsDraft((prev) => ({
          ...prev,
          enabled: Boolean(sv.enabled),
          provider: sv.provider || 'verify_mn',
          requireOnRegister: sv.requireOnRegister !== false,
          requireOnLogin: Boolean(sv.requireOnLogin),
          senderName: sv.senderName || 'A2U',
          verifyMnBaseUrl: sv.verifyMnBaseUrl || 'https://api.verify.mn/v1/otp/send',
          twilioVerifyServiceSid: sv.twilioVerifyServiceSid || '',
          hasVerifyMnKey: sv.hasVerifyMnKey,
          hasTwilioCredentials: sv.hasTwilioCredentials,
        }));
      }
      if (json.platformSettings?.supportEmailNotification) {
        const se = json.platformSettings.supportEmailNotification;
        setSupportEmailDraft((prev) => ({
          ...prev,
          enabled: Boolean(se.enabled),
          recipientEmails: se.recipientEmails || '',
          notifyOnNewTicket: se.notifyOnNewTicket !== false,
          notifyOnCustomerReply: se.notifyOnCustomerReply !== false,
          smtpHost: se.smtpHost || '',
          smtpPort: Number(se.smtpPort) || 587,
          smtpSecure: Boolean(se.smtpSecure),
          smtpUser: se.smtpUser || '',
          fromEmail: se.fromEmail || '',
          fromName: se.fromName || 'A2U Support Inbox',
          hasSmtpPassword: Boolean(se.hasSmtpPassword),
          lastTestedAt: se.lastTestedAt,
          lastDeliveryStatus: se.lastDeliveryStatus,
          lastDeliveryError: se.lastDeliveryError,
        }));
      }
      if (json.platformSettings && onSettingsUpdated) {
        onSettingsUpdated({ ...json.platformSettings, supportedLanguages: json.languages });
      }
    } catch {
      setError('Network error reaching Super Admin API.');
    } finally {
      setLoading(false);
    }
  }, [authToken, onSettingsUpdated]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleUpdateSetting = async (patch: Partial<PlatformModuleSettings>) => {
    setBusyAction('settings');
    setNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as {
        settings?: PlatformModuleSettings;
        error?: string;
      };
      if (!res.ok || !json.settings) {
        setError(json.error || 'Failed to save settings.');
      } else {
        setData((prev) => (prev ? { ...prev, platformSettings: json.settings! } : prev));
        if (onSettingsUpdated) onSettingsUpdated({ ...json.settings, supportedLanguages: data?.languages });
        setNotice('Platform configuration saved.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSmsSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('sms');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/sms-verification', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(smsDraft),
      });
      const json = (await res.json()) as {
        settings?: PlatformModuleSettings;
        smsVerification?: SmsVerificationConfig;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || 'Failed to save SMS verification settings.');
        return;
      }
      setSmsDraft((prev) => ({
        ...prev,
        ...(json.smsVerification || {}),
        verifyMnApiKey: '',
        twilioAccountSid: '',
        twilioAuthToken: '',
        twilioFromPhone: '',
      }));
      if (json.settings) {
        setData((prev) => (prev ? { ...prev, platformSettings: json.settings! } : prev));
        if (onSettingsUpdated) onSettingsUpdated({ ...json.settings, supportedLanguages: data?.languages });
      }
      setNotice('SMS verification provider settings updated.');
    } catch {
      setError('Failed to save SMS verification settings.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSupportEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('support-email');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/support-email', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(supportEmailDraft),
      });
      const json = (await res.json()) as {
        settings?: PlatformModuleSettings;
        supportEmailNotification?: SupportEmailNotificationConfig;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || 'Failed to save Support Inbox email settings.');
        return;
      }
      setSupportEmailDraft((prev) => ({
        ...prev,
        ...(json.supportEmailNotification || {}),
        smtpPass: '',
      }));
      if (json.settings) {
        setData((prev) => (prev ? { ...prev, platformSettings: json.settings! } : prev));
        if (onSettingsUpdated) onSettingsUpdated({ ...json.settings, supportedLanguages: data?.languages });
      }
      setNotice('Support Inbox email forwarding settings saved.');
    } catch {
      setError('Failed to save Support Inbox email settings.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestSupportEmail = async () => {
    setBusyAction('support-email-test');
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/support-email/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          recipientEmails: supportEmailDraft.recipientEmails,
        }),
      });
      const json = (await res.json()) as {
        message?: string;
        error?: string;
        supportEmailNotification?: SupportEmailNotificationConfig;
      };
      if (json.supportEmailNotification) {
        setSupportEmailDraft((prev) => ({
          ...prev,
          ...json.supportEmailNotification,
          smtpPass: '',
        }));
      }
      if (!res.ok) {
        setError(json.error || 'Failed to send test email.');
        return;
      }
      setNotice(json.message || 'Test Support Inbox email sent.');
    } catch {
      setError('Failed to send test email.');
    } finally {
      setBusyAction(null);
    }
  };

  const saveCatalogEntry = async (
    resource: 'usage-plans' | 'languages',
    entry: UsagePlanDefinition | Omit<WorkspaceLanguage, 'short'>
  ) => {
    setBusyAction(resource);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/${resource}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(entry),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Unable to save this catalog entry.');
      await loadOverview();
      setNotice(resource === 'usage-plans' ? 'Usage plan saved.' : 'Workspace language saved.');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save this catalog entry.');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const removeCatalogEntry = async (resource: 'usage-plans' | 'languages', id: string, replacementId?: string) => {
    setBusyAction(resource);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/${resource}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: replacementId ? JSON.stringify({ replacementId }) : undefined,
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Unable to remove this entry.');
      await loadOverview();
      setNotice(resource === 'usage-plans' ? 'Usage plan removed.' : 'Workspace language removed.');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to remove this entry.');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const translateLanguage = async (code: string): Promise<WorkspaceLanguage | undefined> => {
    setError(null);
    try {
      const response = await fetch('/api/admin/languages/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ code }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to generate language translations.');
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to generate language translations.');
    }
  };

  const handleUpdateUser = async (
    userId: string,
    patch: { role?: UserRole; status?: UserStatus; plan?: UsagePlanId; banHours?: number }
  ) => {
    setBusyAction(`user_${userId}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(patch),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Failed to update user.');
        return false;
      }
      await loadOverview();
      setNotice('User account updated.');
      return true;
    } catch {
      setError('Failed to update user.');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteUser = async (userId: string) => {
    setBusyAction(`del_${userId}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'Failed to remove user.');
      } else {
        setNotice('User removed from A2U.');
        await loadOverview();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleGlobalWorkflow = async (
    userId: string,
    workflowId: string,
    nextActive: boolean
  ) => {
    setBusyAction(`wf_${workflowId}`);
    try {
      const res = await fetch(
        `/api/admin/workflows/${encodeURIComponent(userId)}/${encodeURIComponent(workflowId)}/toggle`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ active: nextActive }),
        }
      );
      if (res.ok) {
        setNotice(nextActive ? 'Workflow published globally.' : 'Workflow paused by Super Admin.');
        await loadOverview();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerSchedulerTick = async () => {
    setBusyAction('tick');
    setNotice(null);
    try {
      const res = await fetch('/api/admin/scheduler/tick', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const json = (await res.json()) as { triggered?: number };
      setNotice(`Scheduler sweep complete · ${json.triggered ?? 0} due workflow(s) triggered.`);
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearTranslations = async (locale?: AppLocale) => {
    setBusyAction('clear_i18n');
    try {
      const qs = locale ? `?locale=${encodeURIComponent(locale)}` : '';
      await fetch(`/api/admin/translations${qs}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      setNotice(
        locale ? `Cleared translation cache for ${locale.toUpperCase()}.` : 'Cleared all cached AI translations.'
      );
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-500 dark:text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#EA4B2B] mr-2" />
        Loading Super Admin Control Center...
      </div>
    );
  }

  const tabs: { id: AdminTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: t('admin.tabs.overview'), icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
    { id: 'users', label: t('admin.tabs.users'), icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'website', label: 'Website & SEO', icon: <Globe className="w-3.5 h-3.5" /> },
    { id: 'modules', label: t('admin.tabs.modules'), icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'workflows', label: t('admin.tabs.workflows'), icon: <WorkflowIcon className="w-3.5 h-3.5" /> },
    { id: 'plans', label: 'Usage Plans', icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'payments', label: 'Payments', icon: <KeyRound className="w-3.5 h-3.5" /> },
    { id: 'localization', label: t('admin.tabs.localization'), icon: <Languages className="w-3.5 h-3.5" /> },
  ];

  const settings = data?.platformSettings;
  const plans = data?.plans ?? [];
  const languages = data?.languages ?? [];
  const users = data?.users.filter(({ user }) => `${user.name} ${user.email} ${user.role} ${user.status}`.toLowerCase().includes(userSearch.trim().toLowerCase())) ?? [];
  const auditEvents = data?.auditLogs.filter((event) => `${event.action} ${event.actorEmail} ${event.target ?? ''} ${event.details}`.toLowerCase().includes(auditSearch.trim().toLowerCase())) ?? [];

  return (
    <div className="flex-1 overflow-y-auto p-6 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#EA4B2B] mb-1">
              <ShieldCheck className="w-4 h-4" />
              <span>A2U Governance · {currentUser.email}</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {t('admin.title')}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {t('admin.subtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleTriggerSchedulerTick}
              disabled={busyAction === 'tick'}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-[#EA4B2B] cursor-pointer"
            >
              {busyAction === 'tick' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EA4B2B]" />
              ) : (
                <Play className="w-3.5 h-3.5 text-emerald-500" />
              )}
              <span>Run Scheduler Now</span>
            </button>
            <button
              onClick={loadOverview}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] text-slate-700 dark:text-slate-200 hover:border-slate-300 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {(error || notice) && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
              error
                ? 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            <span>{error || notice}</span>
            <button
              onClick={() => {
                setError(null);
                setNotice(null);
              }}
              className="text-[11px] underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Segmented Sub-Navigation */}
        <nav aria-label="Super Admin sections" className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#11151E] border border-slate-200 dark:border-[#262D3D] rounded-xl overflow-x-auto">
          {tabs.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        {/* Tab 1: Overview */}
        {tab === 'overview' && data && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Users</span>
                  <Users className="w-3.5 h-3.5 text-[#EA4B2B]" />
                </div>
                <div className="text-xl font-bold mt-1.5 tabular-nums">{data.metrics.totalUsers}</div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {data.metrics.activeUsers} active
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Workflows</span>
                  <WorkflowIcon className="w-3.5 h-3.5 text-sky-500" />
                </div>
                <div className="text-xl font-bold mt-1.5 tabular-nums">{data.metrics.totalWorkflows}</div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">Workspace total</div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Live</span>
                  <Server className="w-3.5 h-3.5 text-emerald-500" />
                </div>
                <div className="text-xl font-bold mt-1.5 tabular-nums">
                  {data.metrics.publishedWorkflows}
                </div>
                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                  Published flows
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Executions</span>
                  <Activity className="w-3.5 h-3.5 text-violet-500" />
                </div>
                <div className="text-xl font-bold mt-1.5 tabular-nums">
                  {data.metrics.totalExecutions}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">All runs</div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Errors</span>
                  <AlertTriangle className="w-3.5 h-3.5 text-red-500" />
                </div>
                <div className="text-xl font-bold mt-1.5 tabular-nums">{data.metrics.totalErrors}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Failed runs</div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821]">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Credentials</span>
                  <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                </div>
                <div className="text-xl font-bold mt-1.5 tabular-nums">
                  {data.metrics.totalCredentials}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">Saved keys</div>
              </div>
            </div>

            {/* Recent Global Executions */}
            <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
                <h2 className="text-sm font-semibold">Recent System-Wide Executions</h2>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {data.recentExecutions.length} recent
                </span>
              </div>
              {data.recentExecutions.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No executions recorded across users yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-[#11151E] text-slate-500 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Workflow</th>
                        <th className="py-2.5 px-4 font-medium">Mode</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">JavaScript</th>
                        <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                        <th className="py-2.5 px-4 font-medium text-right">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#202636]">
                      {data.recentExecutions.slice(0, 15).map((ex) => (
                        <tr key={ex.id} className="hover:bg-slate-50 dark:hover:bg-[#191F2C]">
                          <td className="py-2.5 px-4 font-medium">{ex.workflowName}</td>
                          <td className="py-2.5 px-4 text-slate-500">{ex.mode}</td>
                          <td className="py-2.5 px-4">
                            <span
                              className={
                                ex.status === 'success'
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : 'text-red-500 font-medium'
                              }
                            >
                              {ex.status === 'success' ? 'Success' : 'Error'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                            {ex.durationMs} ms
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                            {new Date(ex.startedAt).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'payments' && <BillingAdminView token={authToken} />}

        {banTarget && (
          <AdminDialog title={`Ban ${banTarget.name}`} onClose={() => setBanTarget(undefined)} busy={busyAction === `user_${banTarget.id}`}>
            <form className="space-y-4" onSubmit={async (event) => {
              event.preventDefault();
              if (await handleUpdateUser(banTarget.id, { status: 'suspended', banHours: banType === 'timed' ? banHours : undefined })) setBanTarget(undefined);
            }}>
              <label className="block text-sm">Ban duration
                <select value={banType} onChange={(event) => setBanType(event.target.value as typeof banType)} className="block w-full rounded-lg border p-2 dark:bg-[#0D1017]">
                  <option value="timed">Timed</option><option value="permanent">Permanent</option>
                </select>
              </label>
              {banType === 'timed' && <label className="block text-sm">Hours
                <input type="number" min={1} max={8760} required value={Number.isFinite(banHours) ? banHours : ''} onChange={(event) => setBanHours(event.target.valueAsNumber)} className="block w-full rounded-lg border p-2 dark:bg-[#0D1017]" />
              </label>}
              {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
              <button disabled={Boolean(busyAction)} className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Confirm ban</button>
            </form>
          </AdminDialog>
        )}
        {tab === 'plans' && settings && <UsagePlanEditor plans={plans} error={error} busy={busyAction === 'usage-plans'} onSave={(plan) => saveCatalogEntry('usage-plans', plan)} onRemove={(id, replacement) => removeCatalogEntry('usage-plans', id, replacement)} />}

        {/* Tab 2: Users & Roles */}
        {tab === 'users' && data && (
          <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
              <h2 className="text-sm font-semibold">User Directory & Role Access Control</h2>
              <input type="search" aria-label="Search accounts" placeholder="Search accounts" value={userSearch} onChange={(event) => setUserSearch(event.target.value)} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]" />
              <span className="text-[11px] text-slate-500 tabular-nums">
                {users.length} of {data.users.length} accounts
              </span>
            </div>
            <div className="p-4 border-b text-xs space-y-2">
              <p className="font-semibold">Trusted JavaScript access (not public execution)</p>
              <p>{codeGrants.memberExecutionConfigured?'Operator has enabled isolated trusted staging. Grants expire automatically.':'Member grants disabled by server configuration. Do not enable on shared cgroup-v1 hosts.'}</p>
              <label>Grant duration (hours) <input aria-label="Grant duration" type="number" min={1} max={168} value={grantHours} onChange={e=>setGrantHours(Number(e.target.value))} className="w-20 border rounded px-2 bg-transparent"/></label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-[#11151E] text-slate-500 text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">User</th>
                    <th className="py-2.5 px-4 font-medium">Role</th>
                    <th className="py-2.5 px-4 font-medium">Usage Plan</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">Workflows</th>
                    <th className="py-2.5 px-4 font-medium text-right">Daily Quotas</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#202636]">
                  {users.map((entry) => {
                    const isSelf = entry.user.id === currentUser.id;
                    const activePlan = entry.plan || entry.user.plan || 'free';
                    return (
                      <tr key={entry.user.id} className="hover:bg-slate-50 dark:hover:bg-[#191F2C]">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {entry.user.name} {isSelf && '(You)'}
                          </div>
                          <div data-no-translate className="text-[11px] text-slate-500">
                            {entry.user.email}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <select
                            disabled={isSelf || busyAction === `user_${entry.user.id}`}
                            value={entry.user.role}
                            onChange={(e) =>
                              handleUpdateUser(entry.user.id, {
                                role: e.target.value as UserRole,
                              })
                            }
                            className="px-2.5 py-1 rounded-md text-xs bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] disabled:opacity-60 cursor-pointer"
                          >
                            <option value="super_admin">Super Admin</option>
                            <option value="admin">Admin</option>
                            <option value="member">Member</option>
                          </select>
                        </td>
                        <td className="py-3 px-4">
                          {entry.user.role === 'super_admin' ? <span className="text-xs font-medium">Unlimited</span> : <select
                            disabled={busyAction === `user_${entry.user.id}`}
                            value={activePlan}
                            onChange={(e) =>
                              handleUpdateUser(entry.user.id, {
                                plan: e.target.value as UsagePlanId,
                              })
                            }
                            className="px-2.5 py-1 rounded-md text-xs bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D] disabled:opacity-60 cursor-pointer"
                          >
                            {plans.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>}
                        </td>
                        <td className="py-3 px-4">
                          <button
                            disabled={isSelf || busyAction === `user_${entry.user.id}`}
                            onClick={() => {
                              if (entry.user.status === 'suspended') {
                                void handleUpdateUser(entry.user.id, { status: 'active' });
                                return;
                              }
                              setError(null);
                              setBanType('timed');
                              setBanHours(24);
                              setBanTarget({ id: entry.user.id, name: entry.user.name });
                            }}
                            className={`text-xs font-medium cursor-pointer disabled:opacity-50 ${
                              entry.user.status === 'active'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-500'
                            }`}
                          >
                            {entry.user.status === 'active' ? 'Ban user' : 'Unban user'}
                          </button>
                          {entry.user.status === 'suspended' && <p className="text-[11px] text-slate-500">{entry.user.suspendedUntil
                            ? `Until ${new Date(entry.user.suspendedUntil).toLocaleString()}` : 'Permanent ban'}</p>}
                        </td>
                        <td className="py-3 px-4">
                          {entry.user.role==='super_admin'?'Admin policy':codeGrants.grants.some(g=>g.userId===entry.user.id)?
                            <><span>{new Date(codeGrants.grants.find(g=>g.userId===entry.user.id)!.expiresAt).toLocaleString()}</span><button className="block text-red-500 underline" disabled={grantBusy} onClick={()=>void changeGrant(entry.user.id,null)}>Revoke JavaScript</button></>:
                            <button className="underline disabled:opacity-50" disabled={grantBusy||!codeGrants.memberExecutionConfigured||entry.user.status!=='active'||!Number.isInteger(grantHours)||grantHours<1||grantHours>168} onClick={()=>{if(window.confirm('Grant trusted JavaScript execution to this account?'))void changeGrant(entry.user.id,grantHours)}}>Grant JavaScript</button>}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          {entry.workflowCount}/{entry.limits ? formatQuota(entry.limits.maxWorkflows) : '—'} ({entry.publishedCount} live)
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {entry.usage?.dailyExecutions ?? 0}/{entry.limits ? formatQuota(entry.limits.dailyExecutionsLimit) : '—'} runs ·{' '}
                          {entry.usage?.dailyAiRequests ?? 0}/{entry.limits ? formatQuota(entry.limits.dailyAiRequestsLimit) : '—'} AI
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            disabled={isSelf || busyAction === `del_${entry.user.id}`}
                            onClick={() => handleDeleteUser(entry.user.id)}
                            title={isSelf ? 'Cannot delete your own Super Admin account' : 'Delete user'}
                            className="p-1.5 rounded text-slate-400 hover:text-red-500 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'website' && settings && (
          <WebsiteSettingsPanel
            settings={settings.websiteSettings as WebsitePlatformSettings}
            busy={busyAction === 'settings'}
            onSave={async (websiteSettings) => {
              await handleUpdateSetting({ websiteSettings });
            }}
          />
        )}

        {/* Tab 3: Core Runtime, Security Modules, SMS Verification & Workflow Connectors */}
        {tab === 'modules' && settings && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="space-y-6">
              <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Server className="w-4 h-4 text-[#EA4B2B]" />
                  <span>Core Runtime & Security Modules</span>
                </div>

                {[
                  {
                    key: 'registrationEnabled' as const,
                    title: 'Public User Registration',
                    desc: 'Allow new members to create accounts on the public homepage.',
                  },
                  {
                    key: 'aiWorkflowBuilderEnabled' as const,
                    title: 'Create Workflow with AI Studio',
                    desc: 'Enable natural-language AI workflow generation from user or shared LLM providers.',
                  },
                  {
                    key: 'twoFactorAuthEnabled' as const,
                    title: 'Two-Factor Authenticator (TOTP)',
                    desc: 'Allow workspace members to enable 6-digit authenticator app 2FA & backup codes.',
                  },
                  {
                    key: 'ssrfProtectionEnabled' as const,
                    title: 'SSRF Network Firewall',
                    desc: 'Block outbound HTTP requests targeting localhost, loopback, or private LAN IP ranges.',
                  },
                  {
                    key: 'strictWebhookSecretEnabled' as const,
                    title: 'Strict Webhook Signature Enforcement',
                    desc: 'Require a valid X-A2U-Webhook-Secret header on every incoming webhook execution.',
                  },
                  {
                    key: 'codeNodeEnabled' as const,
                    title: 'JavaScript Code Sandbox Module',
                    desc: 'Enable the trusted-staging JavaScript sandbox. Super Admin or server-allowlisted trusted users only; public execution is not supported.',
                  },
                  {
                    key: 'manualRunsEnabled' as const,
                    title: 'Manual Workflow Runs',
                    desc: 'Allow interactive workflow and individual node runs from signed-in workspaces.',
                  },
                  {
                    key: 'httpProxyEnabled' as const,
                    title: 'Workspace HTTP Proxy',
                    desc: 'Allow browser-based connector and HTTP Request calls through the A2U API.',
                  },
                  {
                    key: 'insightsCsvEnabled' as const,
                    title: 'Insights CSV Export',
                    desc: 'Show the CSV export action for users who can view Insights.',
                  },
                  {
                    key: 'realtimeSchedulerEnabled' as const,
                    title: 'Background Scheduler',
                    desc: 'Execute published Schedule triggers automatically on the server.',
                  },
                  {
                    key: 'webhookIngestionEnabled' as const,
                    title: 'Webhook Trigger Ingestion',
                    desc: 'Allow live HTTP webhooks to execute published workflows on the server.',
                  },
                  {
                    key: 'aiErrorFixerEnabled' as const,
                    title: 'AI Workflow Error Fixer',
                    desc: 'Enable free Gemini AI root-cause diagnosis, Q&A, and auto-patching.',
                  },
                  {
                    key: 'autoTranslationEnabled' as const,
                    title: 'AI Automatic Translation Engine',
                    desc: 'Enable Gemini translation for workspace content and language catalog drafts.',
                  },
                  {
                    key: 'maintenanceMode' as const,
                    title: 'Global Maintenance Mode',
                    desc: 'Temporarily pause background schedulers and webhook runners across all users.',
                  },
                ].map((item) => {
                  const enabled =
                    item.key === 'maintenanceMode' || item.key === 'strictWebhookSecretEnabled'
                      ? Boolean(settings[item.key])
                      : settings[item.key] !== false;
                  return (
                    <label
                      key={item.key}
                      className="flex items-start justify-between gap-4 py-2.5 border-b last:border-b-0 border-slate-100 dark:border-[#202636] cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.desc}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enabled}
                        disabled={busyAction === 'settings'}
                        onChange={(e) => handleUpdateSetting({ [item.key]: e.target.checked })}
                        className="mt-1 w-4 h-4 accent-[#EA4B2B] cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>

              {/* SMS Verification Module (Verify.mn & Twilio) */}
              <form
                onSubmit={handleSaveSmsSettings}
                className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-[#202636] pb-3">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Smartphone className="w-4 h-4 text-sky-500" />
                    <span>SMS Auth Verification (Verify.mn / Twilio)</span>
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction === 'sms'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction === 'sms' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Save SMS Config</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50 dark:bg-[#0D1017] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smsDraft.enabled}
                      onChange={(e) => setSmsDraft((p) => ({ ...p, enabled: e.target.checked }))}
                      className="w-4 h-4 accent-[#EA4B2B]"
                    />
                    <span className="font-medium">Enable SMS Auth</span>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50 dark:bg-[#0D1017] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smsDraft.requireOnRegister}
                      onChange={(e) => setSmsDraft((p) => ({ ...p, requireOnRegister: e.target.checked }))}
                      className="w-4 h-4 accent-[#EA4B2B]"
                    />
                    <span className="font-medium">Verify on Register</span>
                  </label>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50 dark:bg-[#0D1017] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smsDraft.requireOnLogin}
                      onChange={(e) => setSmsDraft((p) => ({ ...p, requireOnLogin: e.target.checked }))}
                      className="w-4 h-4 accent-[#EA4B2B]"
                    />
                    <span className="font-medium">Verify on Login</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Active SMS Provider
                    </label>
                    <select
                      value={smsDraft.provider}
                      onChange={(e) =>
                        setSmsDraft((p) => ({ ...p, provider: e.target.value as SmsVerificationProvider }))
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                    >
                      <option value="verify_mn">Verify.mn OTP API (Mongolia)</option>
                      <option value="twilio">Twilio SMS / Verify API (Global)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      SMS Brand / Sender Name
                    </label>
                    <input
                      type="text"
                      maxLength={32}
                      value={smsDraft.senderName || ''}
                      onChange={(e) => setSmsDraft((p) => ({ ...p, senderName: e.target.value }))}
                      placeholder="A2U"
                      className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                    />
                  </div>
                </div>

                {smsDraft.provider === 'verify_mn' ? (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">Verify.mn Gateway Credentials</span>
                      <span className={smsDraft.hasVerifyMnKey ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-amber-600 dark:text-amber-400'}>
                        {smsDraft.hasVerifyMnKey ? 'API Key configured' : 'API Key required'}
                      </span>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Verify.mn Endpoint URL (HTTPS)</label>
                      <input
                        type="url"
                        value={smsDraft.verifyMnBaseUrl || ''}
                        onChange={(e) => setSmsDraft((p) => ({ ...p, verifyMnBaseUrl: e.target.value }))}
                        placeholder="https://api.verify.mn/v1/otp/send"
                        className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
                        Verify.mn API Key (leave blank to keep existing key)
                      </label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={smsDraft.verifyMnApiKey || ''}
                        onChange={(e) => setSmsDraft((p) => ({ ...p, verifyMnApiKey: e.target.value }))}
                        placeholder={smsDraft.hasVerifyMnKey ? '•••••••••••• (saved in .env)' : 'Enter Verify.mn API key'}
                        className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">Twilio SMS / Verify Credentials</span>
                      <span className={smsDraft.hasTwilioCredentials ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-amber-600 dark:text-amber-400'}>
                        {smsDraft.hasTwilioCredentials ? 'Configured' : 'SID & Token required'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Account SID</label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={smsDraft.twilioAccountSid || ''}
                          onChange={(e) => setSmsDraft((p) => ({ ...p, twilioAccountSid: e.target.value }))}
                          placeholder={smsDraft.hasTwilioCredentials ? 'AC•••••••• (saved)' : 'ACxxxxxxxxxxxxxxxx'}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Auth Token</label>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={smsDraft.twilioAuthToken || ''}
                          onChange={(e) => setSmsDraft((p) => ({ ...p, twilioAuthToken: e.target.value }))}
                          placeholder={smsDraft.hasTwilioCredentials ? '•••••••• (saved)' : 'Auth token'}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Verify Service SID (recommended)</label>
                        <input
                          type="text"
                          value={smsDraft.twilioVerifyServiceSid || ''}
                          onChange={(e) => setSmsDraft((p) => ({ ...p, twilioVerifyServiceSid: e.target.value }))}
                          placeholder="VAxxxxxxxxxxxxxxxx"
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">From Phone (if no Verify SID)</label>
                        <input
                          type="text"
                          value={smsDraft.twilioFromPhone || ''}
                          onChange={(e) => setSmsDraft((p) => ({ ...p, twilioFromPhone: e.target.value }))}
                          placeholder="+15005550006"
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </form>

              {/* Support Inbox Email Forwarding to Super Admin */}
              <form
                onSubmit={handleSaveSupportEmail}
                className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Mail className="w-4 h-4 text-[#EA4B2B]" />
                    <span>Support Inbox Email Forwarding (Super Admin)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestSupportEmail}
                      disabled={busyAction === 'support-email-test' || busyAction === 'support-email'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-[#262D3D] text-slate-700 dark:text-slate-200 hover:border-[#EA4B2B] hover:text-[#EA4B2B] disabled:opacity-50 cursor-pointer"
                    >
                      {busyAction === 'support-email-test' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      Send Test Email
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction === 'support-email'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#EA4B2B] hover:bg-[#D43F21] disabled:opacity-50 cursor-pointer"
                    >
                      {busyAction === 'support-email' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      Save Email
                    </button>
                  </div>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Automatically forward new Support Inbox tickets and customer replies directly to Super Admin email address(es) via SMTP.
                </p>

                <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Enable Support Inbox Email Forwarding
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(supportEmailDraft.enabled)}
                    onChange={(e) =>
                      setSupportEmailDraft((p) => ({ ...p, enabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#EA4B2B]"
                  />
                </label>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Super Admin Recipient Email(s) (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={supportEmailDraft.recipientEmails}
                      onChange={(e) =>
                        setSupportEmailDraft((p) => ({ ...p, recipientEmails: e.target.value }))
                      }
                      placeholder="admin@a2u.mn, support@a2u.mn (defaults to Super Admin account email)"
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                    />
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={supportEmailDraft.notifyOnNewTicket !== false}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({
                            ...p,
                            notifyOnNewTicket: e.target.checked,
                          }))
                        }
                        className="accent-[#EA4B2B]"
                      />
                      <span>Notify on new ticket</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={supportEmailDraft.notifyOnCustomerReply !== false}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({
                            ...p,
                            notifyOnCustomerReply: e.target.checked,
                          }))
                        }
                        className="accent-[#EA4B2B]"
                      />
                      <span>Notify on customer reply</span>
                    </label>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-[#242B3A] bg-slate-50/70 dark:bg-[#0D1017] space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">SMTP Server Configuration</span>
                    <span
                      className={
                        supportEmailDraft.hasSmtpPassword
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {supportEmailDraft.hasSmtpPassword ? 'SMTP Password saved' : 'Password required'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500 mb-1">SMTP Host</label>
                      <input
                        type="text"
                        value={supportEmailDraft.smtpHost}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({ ...p, smtpHost: e.target.value }))
                        }
                        placeholder="smtp.gmail.com or mail.gorgas.mn"
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">SMTP Port</label>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={supportEmailDraft.smtpPort}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({
                            ...p,
                            smtpPort: Number(e.target.value) || 587,
                          }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">SMTP Username</label>
                      <input
                        type="text"
                        value={supportEmailDraft.smtpUser}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({ ...p, smtpUser: e.target.value }))
                        }
                        placeholder="noreply@a2u.mn"
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">SMTP Password</label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={supportEmailDraft.smtpPass || ''}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({ ...p, smtpPass: e.target.value }))
                        }
                        placeholder={
                          supportEmailDraft.hasSmtpPassword
                            ? '•••••••• (saved on server)'
                            : 'App password or SMTP password'
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">From Email</label>
                      <input
                        type="email"
                        value={supportEmailDraft.fromEmail}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({ ...p, fromEmail: e.target.value }))
                        }
                        placeholder="support@a2u.mn"
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500 mb-1">From Sender Name</label>
                      <input
                        type="text"
                        value={supportEmailDraft.fromName}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({ ...p, fromName: e.target.value }))
                        }
                        placeholder="A2U Support Inbox"
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#141821] border border-slate-200 dark:border-[#262D3D]"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs pt-5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(supportEmailDraft.smtpSecure)}
                        onChange={(e) =>
                          setSupportEmailDraft((p) => ({ ...p, smtpSecure: e.target.checked }))
                        }
                        className="accent-[#EA4B2B]"
                      />
                      <span>Use SSL/TLS (465)</span>
                    </label>
                  </div>
                  {supportEmailDraft.lastDeliveryError && (
                    <p className="text-[11px] text-red-600 dark:text-red-400">
                      Last delivery error: {supportEmailDraft.lastDeliveryError}
                    </p>
                  )}
                </div>
              </form>
            </div>

            <div className="space-y-6">
              <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Database className="w-4 h-4 text-emerald-500" />
                  <span>Workflow Connector Categories</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Toggle which node categories appear in the Node Palette and AI Workflow Builder.
                </p>

                {(
                  [
                    ['trigger', 'Triggers (Manual, Webhook, Schedule, Payment)'],
                    ['ai', 'AI Models (Gemini, OpenAI, Claude, DeepSeek, Grok, Groq)'],
                    ['integration', 'Workflow Connectors (Telegram, WhatsApp, Teams, Jira, QPay...)'],
                    ['network', 'HTTP Request & Webhooks'],
                    ['transform', 'Data Transforms (Code JS, Edit Fields, Aggregate)'],
                    ['flow', 'Flow Control (IF, Switch, Loop, Parallel Fork, Error Guard)'],
                    ['utility', 'Canvas Documentation (Sticky Notes)'],
                  ] as const
                ).map(([catKey, label]) => (
                  <label
                    key={catKey}
                    className="flex items-center justify-between gap-3 py-2 border-b last:border-b-0 border-slate-100 dark:border-[#202636] cursor-pointer"
                  >
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      {label}
                    </span>
                    <input
                      type="checkbox"
                      checked={settings.enabledCategories[catKey]}
                      disabled={busyAction === 'settings'}
                      onChange={(e) =>
                        handleUpdateSetting({
                          enabledCategories: {
                            ...settings.enabledCategories,
                            [catKey]: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 accent-[#EA4B2B] cursor-pointer"
                    />
                  </label>
                ))}
              </div>

              {/* Granular Individual Workflow Connectors */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <WorkflowIcon className="w-4 h-4 text-[#EA4B2B]" />
                    <span>Workflow Connectors Access Control</span>
                  </div>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {(settings.disabledConnectorTypes ?? []).length} disabled
                  </span>
                </div>

                <input
                  type="search"
                  placeholder="Search connectors (Telegram, QPay, OpenAI, Jira...)"
                  value={connectorSearch}
                  onChange={(e) => setConnectorSearch(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                />

                <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-[#202636] border border-slate-100 dark:border-[#202636] rounded-lg">
                  {NODE_CATALOG.filter(
                    (n) =>
                      n.type !== 'payment_checkout' &&
                      !checkoutNodeGateway(n.type) &&
                      (`${n.name} ${n.subtitle} ${n.category}`
                        .toLowerCase()
                        .includes(connectorSearch.trim().toLowerCase()))
                  ).map((node) => {
                    const disabledSet = new Set(settings.disabledConnectorTypes ?? []);
                    const isEnabled = !disabledSet.has(node.type);
                    return (
                      <label
                        key={node.type}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-[#191F2C] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {node.name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {node.category.toUpperCase()} · {node.subtitle}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={isEnabled}
                          disabled={busyAction === 'settings'}
                          onChange={(e) => {
                            const nextSet = new Set(settings.disabledConnectorTypes ?? []);
                            if (e.target.checked) nextSet.delete(node.type);
                            else nextSet.add(node.type);
                            handleUpdateSetting({ disabledConnectorTypes: [...nextSet] });
                          }}
                          className="w-4 h-4 accent-[#EA4B2B] cursor-pointer shrink-0"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Global Workflows */}
        {tab === 'workflows' && data && (
          <div className="rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
              <h2 className="text-sm font-semibold">Global Workflows Across All Accounts</h2>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {data.workflows.length} workflows
              </span>
            </div>
            {data.workflows.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No synced workflows across user workspaces yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-[#11151E] text-slate-500 text-[11px]">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Workflow</th>
                      <th className="py-2.5 px-4 font-medium">Owner</th>
                      <th className="py-2.5 px-4 font-medium">Type</th>
                      <th className="py-2.5 px-4 font-medium text-right">Nodes</th>
                      <th className="py-2.5 px-4 font-medium text-right">State</th>
                      <th className="py-2.5 px-4 font-medium text-right">Admin Control</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#202636]">
                    {data.workflows.map((row) => (
                      <tr
                        key={`${row.userId}_${row.workflow.id}`}
                        className="hover:bg-slate-50 dark:hover:bg-[#191F2C]"
                      >
                        <td className="py-2.5 px-4 font-semibold">{row.workflow.name}</td>
                        <td data-no-translate className="py-2.5 px-4 text-slate-500">
                          {row.ownerEmail}
                        </td>
                        <td className="py-2.5 px-4 text-slate-500">
                          {row.workflow.flowType || 'standard'}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {row.workflow.nodes.length}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <span
                            className={
                              row.workflow.active
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-slate-500'
                            }
                          >
                            {row.workflow.active ? 'Live' : 'Draft'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            disabled={busyAction === `wf_${row.workflow.id}`}
                            onClick={() =>
                              handleToggleGlobalWorkflow(
                                row.userId,
                                row.workflow.id,
                                !row.workflow.active
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-[#283042] text-[11px] font-medium hover:border-[#EA4B2B] cursor-pointer"
                          >
                            {row.workflow.active ? (
                              <>
                                <PauseCircle className="w-3 h-3 text-amber-500" />
                                Pause
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                                Publish
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Languages, Translation Cache & Audit Logs */}
        {tab === 'localization' && data && settings && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-12"><WorkspaceLanguageEditor languages={languages} busy={busyAction === 'languages'} onSave={(language) => saveCatalogEntry('languages', language)} onRemove={(code) => removeCatalogEntry('languages', code)} onTranslate={translateLanguage} /></div>
            <div className="lg:col-span-5 p-5 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Globe className="w-4 h-4 text-[#EA4B2B]" />
                  <span>Supported Languages & AI Cache</span>
                </div>
                <button
                  onClick={() => handleClearTranslations()}
                  className="text-[11px] text-red-500 hover:underline cursor-pointer"
                >
                  Clear All Cache
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Default Workspace Language
                </label>
                <select
                  value={settings.defaultLanguage}
                  onChange={(e) =>
                    handleUpdateSetting({ defaultLanguage: e.target.value as AppLocale })
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#262D3D]"
                >
                  {languages.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.nativeName} ({opt.englishName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2 pt-2">
                {languages.map((opt) => {
                  const cached = data.translationCacheCounts[opt.code] || 0;
                  return (
                    <div
                      key={opt.code}
                      className="flex items-center justify-between py-2 border-b last:border-b-0 border-slate-100 dark:border-[#202636] text-xs"
                    >
                      <div>
                        <span className="font-semibold">{opt.nativeName}</span>
                        <span className="text-slate-400 ml-1.5">({opt.englishName})</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-[11px] text-slate-500">
                          <Sparkles className="w-3 h-3 inline text-violet-500 mr-1" />
                          {cached} cached
                        </span>
                        {cached > 0 && (
                          <button
                            onClick={() => handleClearTranslations(opt.code)}
                            className="text-[11px] text-slate-400 hover:text-red-500 cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-[#262D3D] bg-white dark:bg-[#141821] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#242B3A] flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <ScrollText className="w-4 h-4 text-[#EA4B2B]" />
                  <span>Super Admin Audit Trail</span>
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {auditEvents.length} events
                </span>
              </div>
              <div className="px-5 py-2"><input type="search" aria-label="Search audit trail" placeholder="Search audit trail" value={auditSearch} onChange={(event) => setAuditSearch(event.target.value)} className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-[#262D3D] dark:bg-[#0D1017]" /></div>
              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-[#202636] text-xs">
                {auditEvents.length === 0 ? (
                  <div className="p-8 text-center text-slate-500">No matching audit events.</div>
                ) : (
                  auditEvents.map((log) => (
                    <div key={log.id} className="px-5 py-3 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          data-no-translate
                          className="font-mono text-[11px] font-semibold text-[#EA4B2B]"
                        >
                          {log.action}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {new Date(log.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-slate-700 dark:text-slate-200">{log.details}</div>
                      <div className="text-[11px] text-slate-400">
                        Actor: {log.actorEmail}
                        {log.target ? ` · Target: ${log.target}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
