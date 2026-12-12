import { STARTER_WORKFLOWS } from './src/data/starterWorkflows.ts';
import { instantiateWorkflow } from './src/utils/workflowIdentity.ts';
import { loadServerEnvironment } from './serverEnvironment.ts';
import { runnerConfigured } from './serverRunner.ts';
import { executeWorkspaceCode } from './serverCodePolicy.ts';
import {runFreeTierAiWithFallback,getFreeAiPoolSnapshot,FreeAiPoolExhaustedError} from './serverFreeAiPool.ts';
import {personalFreeCredential,credentialMatchesProvider,callPersonalDirectModel,PersonalAiError} from './serverPersonalAi.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGE_OPTIONS, STATIC_TRANSLATIONS } from './src/i18n/translations.ts';
import {
  BILLING_ACCESS_DAYS,
  GATEWAYS,
  GATEWAY_NAMES,
  MAX_YEARLY_DISCOUNT,
  paymentTriggerMode,
  requiresPaymentWebhookSecret,
  standaloneNodeGateway,
} from './src/data/billing.ts';
import type {
  BillingOrder,
  BillingReceipt,
  BillingSettings,
  Gateway,
  PaymentMode,
  PaymentWorkflow,
  WorkspaceGateway,
} from './src/data/billing.ts';
import type { SupportTicket, TicketMessage } from './src/data/support.ts';
import type {
  SmsVerificationConfig,
  SupportEmailNotificationConfig,
  SupportTier,
  UsagePlanDefinition,
  WebsitePlatformSettings,
  WorkspaceLanguage,
} from './src/types/workflow.ts';
import { defaultSupportEmailConfig } from './serverSupportMailer.ts';
import {
  decryptSecret,
  encryptSecret,
  getMasterEncryptionKey,
  getSessionSigningSecret,
  isEncryptedSecret,
} from './serverCrypto.ts';
import { ensureMigrationsApplied, getMigrationStatus } from './src/db/migrations.ts';
import { safeOutboundFetch } from './serverSsrf.ts';
import {
  claimDueSchedules,
  claimExecutionJobs,
  completeExecutionJob,
  enqueueExecutionJob,
  extendJobLease,
  failExecutionJob,
  type QueuedExecutionJob,
  reclaimExpiredJobLeases,
} from './serverQueue.ts';
import {
  closePostgresPool,
  ConcurrencyConflictError,
  DatabaseUnavailableError,
  isPostgresConfigured,
  isPostgresRequired,
  repoAppendAuditLog,
  repoBootstrapSuperAdmin,
  repoCheckAndIncrementExecution,
  repoCheckDuplicatePaymentId,
  repoDispatchPendingPaymentOrders,
  repoClearLogs,
  repoCountSuperAdmins,
  repoCreateSession,
  repoCreateSupportTicket,
  repoCreateUserTx,
  repoDeleteCredentialExplicit,
  repoDeleteUserExplicit,
  repoDeleteWorkflowExplicit,
  repoFindPaymentConnection,
  repoGetActiveWebhookTargets,
  repoGetAdminAggregateStats,
  repoGetBillingOrderById,
  repoGetDecryptedCredentialById,
  repoGetPlatformState,
  repoGetSuperAdminEmails,
  repoGetSupportTicket,
  repoGetUsageCounters,
  repoGetUserByEmail,
  repoGetUserByFirebaseUid,
  repoGetUserById,
  repoGetValidSessionUserByTokenHash,
  repoGetWebhookOwners,
  repoGetWorkflowForUser,
  repoGetWorkspaceState,
  repoEnsureStarterWorkflows,
  repoListAuditLogs,
  repoListBillingOrders,
  repoListPaymentConnections,
  repoListSupportTickets,
  repoListUserSessions,
  repoListUsers,
  repoReassignLanguageUsers,
  repoReassignPlanUsers,
  repoRecordAiUsage,
  repoReserveAiRequest,
  repoRecordAiTokens,
  repoRecordExecutionWithSteps,
  repoRevokeAllUserSessions,
  repoRevokeSessionById,
  repoRevokeSessionByTokenHash,
  repoSavePlatformState,
  repoSaveWorkflowVersioned,
  repoSyncWorkspaceUpserts,
  repoUpdateSupportTicket,
  repoUpdateUserVersioned,
  repoUpsertBillingOrder,
  repoSettleVerifiedPlanOrder,
  repoUpsertCredentialVersioned,
  repoUpsertPaymentConnection,
  type RepoUser,
  UnauthorizedResourceError,
} from './serverPostgres.ts';
import { NODE_CATALOG_MAP } from './src/data/nodeCatalog.ts';
import {
  buildOtpAuthUri,
  defaultSmsVerificationConfig,
  defaultWebsiteSettings,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  maskPhoneNumber,
  normalizePhoneNumber,
  openUserSecret,
  sanitizeImageOrUrl,
  sealUserSecret,
  verifyTotpCode,
} from './serverSecurity.ts';
import { openPaymentConnection, sealPaymentConnection } from './serverWorkspacePaymentSecrets.ts';
import { GoogleGenAI } from '@google/genai';
import {
  type PlanLimits,
  resolvePlanLimits,
  USAGE_PLAN_CATALOG,
  type UsagePlanId,
} from './src/data/usagePlans.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.flowcraft-data');
const STORE_FILE = path.resolve(DATA_DIR, 'store.json');

if (!STORE_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid persistence path configuration');
}

export { ConcurrencyConflictError, DatabaseUnavailableError, UnauthorizedResourceError };

export type UserRole = 'super_admin' | 'admin' | 'member';
export type UserStatus = 'active' | 'suspended';
export type AppLocale = string;

export interface UserUsageCounters {
  dailyDateKey: string;
  dailyExecutions: number;
  dailyAiRequests: number;
  dailyAiTokens: number;
  monthKey: string;
  monthlyExecutions: number;
  monthlyAiTokens: number;
}

export interface StoredUser {
  id: string;
  firebaseUid?: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  suspendedUntil?: string;
  plan?: UsagePlanId;
  customLimits?: Partial<PlanLimits>;
  preferredLocale?: AppLocale;
  avatarUrl?: string;
  phone?: string;
  phoneVerified?: boolean;
  jobTitle?: string;
  bio?: string;
  twoFactorEnabled?: boolean;
  totpSecretEncrypted?: string;
  pendingTotpSecretEncrypted?: string;
  recoveryCodeHashes?: string[];
  passwordHash: string;
  salt: string;
  version?: number;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  suspendedUntil?: string;
  plan: UsagePlanId | null;
  customLimits?: Partial<PlanLimits>;
  preferredLocale?: AppLocale;
  avatarUrl?: string;
  phone?: string;
  phoneVerified?: boolean;
  jobTitle?: string;
  bio?: string;
  twoFactorEnabled?: boolean;
  createdAt: string;
}

export interface PlatformModuleSettings {
  registrationEnabled: boolean;
  manualRunsEnabled?: boolean;
  httpProxyEnabled?: boolean;
  insightsCsvEnabled?: boolean;
  aiWorkflowBuilderEnabled?: boolean;
  ssrfProtectionEnabled?: boolean;
  strictWebhookSecretEnabled?: boolean;
  twoFactorAuthEnabled?: boolean;
  codeNodeEnabled?: boolean;
  realtimeSchedulerEnabled: boolean;
  webhookIngestionEnabled: boolean;
  aiErrorFixerEnabled: boolean;
  autoTranslationEnabled: boolean;
  maintenanceMode: boolean;
  disabledConnectorTypes?: string[];
  enabledCategories: {
    trigger: boolean;
    ai: boolean;
    integration: boolean;
    network: boolean;
    transform: boolean;
    flow: boolean;
    utility: boolean;
  };
  websiteSettings?: WebsitePlatformSettings;
  smsVerification?: SmsVerificationConfig;
  supportEmailNotification?: SupportEmailNotificationConfig;
  defaultLanguage: AppLocale;
  customPlans?: UsagePlanDefinition[];
  removedPlanIds?: string[];
  removedLanguageCodes?: string[];
  customLanguages?: WorkspaceLanguage[];
  updatedAt: string;
}

export interface AdminAuditEntry {
  id: string;
  timestamp: string;
  actorEmail: string;
  action: string;
  target?: string;
  details: string;
}

export interface ServerWorkflowNode {
  id: string;
  type: string;
  name: string;
  position: { x: number; y: number };
  disabled?: boolean;
  parameters: Record<string, unknown>;
}

export interface ServerWorkflowEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export interface ServerWorkflow {
  id: string;
  name: string;
  description: string;
  flowType?: string;
  active: boolean;
  publishedVersion?: number;
  publishedAt?: string;
  version?: number;
  updatedAt: string;
  createdAt: string;
  createdByUserId?: string;
  createdByName?: string;
  createdByEmail?: string;
  nodes: ServerWorkflowNode[];
  edges: ServerWorkflowEdge[];
  groups?: unknown[];
}

export interface ServerCredential {
  id: string;
  name: string;
  provider?: string;
  type: 'bearer_token' | 'api_key_header' | 'basic_auth';
  headerName?: string;
  value: string;
  hasValue?: boolean;
  maskedValue?: string;
  version?: number;
  username?: string;
  createdAt: string;
}

export interface ServerLogEntry {
  id: string;
  workflowId: string;
  workflowName: string;
  executionId?: string;
  timestamp: string;
  source: 'browser' | 'server';
  level: 'info' | 'success' | 'warn' | 'error';
  nodeId?: string;
  nodeName?: string;
  message: string;
  durationMs?: number;
}

export interface ServerDataItem {
  json: Record<string, unknown>;
}

export interface ServerNodeExecutionResult {
  nodeId: string;
  nodeName: string;
  nodeType: string;
  status: 'idle' | 'running' | 'success' | 'error' | 'skipped';
  startedAt: string;
  durationMs: number;
  inputItems: ServerDataItem[];
  outputByHandle: Record<string, ServerDataItem[]>;
  error?: string;
}

export interface ServerExecutionRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  mode: 'manual' | 'webhook' | 'schedule' | 'payment' | 'single_node';
  status: 'success' | 'error';
  startedAt: string;
  durationMs: number;
  triggeredByName?: string;
  nodeResults: Record<string, ServerNodeExecutionResult>;
  executionOrder: string[];
  errorMessage?: string;
}

export interface UserWorkspaceData {
  workflows: ServerWorkflow[];
  credentials: ServerCredential[];
  executions: ServerExecutionRecord[];
  logs: ServerLogEntry[];
  lastScheduleRunAt: Record<string, number>;
  usage?: UserUsageCounters;
}

export interface StoredPaymentConnection {
  id: string;
  ownerId: string;
  name: string;
  gateway: WorkspaceGateway;
  mode: PaymentMode;
  values: Record<string, string>;
}

type EncryptedPaymentConnection = Omit<StoredPaymentConnection, 'values'> & { encryptedValues: string };

interface DevPersistedStore {
  paymentConnections: EncryptedPaymentConnection[];
  users: StoredUser[];
  workspaces: Record<string, UserWorkspaceData>;
  platformSettings: PlatformModuleSettings;
  adminAuditLogs: AdminAuditEntry[];
  translationCache: Record<string, Record<string, string>>;
  supportTickets: SupportTicket[];
  billingOrders: BillingOrder[];
  billingSettings: BillingSettings;
  devSessions: Array<{ id: string; userId: string; tokenHash: string; userAgent?: string; ipAddress?: string; expiresAt: string; revokedAt?: string; createdAt: string; lastSeenAt: string }>;
}

const defaultBillingSettings: BillingSettings = {
  siteOrigin: 'http://localhost:3000',
  workflows: Object.fromEntries(
    GATEWAYS.map((gateway, index) => [
      gateway,
      {
        enabled: false,
        mode: 'test',
        label: GATEWAY_NAMES[gateway],
        instructions: '',
        displayOrder: (index + 1) * 10,
        autoCheck: gateway === 'qpay',
      },
    ])
  ) as BillingSettings['workflows'],
};

function hydrateBillingSettings(
  saved?: Partial<BillingSettings> & Partial<Record<Gateway, Pick<PaymentWorkflow, 'enabled' | 'mode'>>>
): BillingSettings {
  const result = structuredClone(defaultBillingSettings);
  if (saved?.siteOrigin) result.siteOrigin = saved.siteOrigin;
  for (const gateway of GATEWAYS) {
    result.workflows[gateway] = {
      ...result.workflows[gateway],
      ...saved?.[gateway],
      ...saved?.workflows?.[gateway],
    };
  }
  return result;
}

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function emptyUsageCounters(): UserUsageCounters {
  return {
    dailyDateKey: todayDateKey(),
    dailyExecutions: 0,
    dailyAiRequests: 0,
    dailyAiTokens: 0,
    monthKey: currentMonthKey(),
    monthlyExecutions: 0,
    monthlyAiTokens: 0,
  };
}

function defaultPlatformSettings(): PlatformModuleSettings {
  return {
    registrationEnabled: true,
    manualRunsEnabled: true,
    httpProxyEnabled: true,
    insightsCsvEnabled: true,
    aiWorkflowBuilderEnabled: true,
    ssrfProtectionEnabled: true,
    strictWebhookSecretEnabled: false,
    twoFactorAuthEnabled: true,
    codeNodeEnabled: false,
    realtimeSchedulerEnabled: true,
    webhookIngestionEnabled: true,
    aiErrorFixerEnabled: true,
    autoTranslationEnabled: true,
    maintenanceMode: false,
    disabledConnectorTypes: [],
    enabledCategories: {
      trigger: true,
      ai: true,
      integration: true,
      network: true,
      transform: true,
      flow: true,
      utility: true,
    },
    websiteSettings: defaultWebsiteSettings(),
    smsVerification: defaultSmsVerificationConfig(),
    supportEmailNotification: defaultSupportEmailConfig(),
    defaultLanguage: 'mn',
    updatedAt: new Date().toISOString(),
  };
}

function hydratePlatformSettings(raw?: Record<string, unknown> | null): PlatformModuleSettings {
  const defSettings = defaultPlatformSettings();
  if (!raw || typeof raw !== 'object') return defSettings;
  const typed = raw as Partial<PlatformModuleSettings>;
  const migrateBrandText = (val: unknown) => (typeof val === 'string' ? val.replace(/\bAQYM\b/g, 'A2U') : val);
  const rawWebsite = (typed.websiteSettings || {}) as Partial<WebsitePlatformSettings>;
  const migratedWebsite: WebsitePlatformSettings = {
    ...defaultWebsiteSettings(),
    ...rawWebsite,
    platformName: (migrateBrandText(rawWebsite.platformName) as string) || 'A2U',
    siteTitle: (migrateBrandText(rawWebsite.siteTitle) as string) || 'A2U — Visual Workflow Automation',
    seoDescription:
      (migrateBrandText(rawWebsite.seoDescription) as string) || defaultWebsiteSettings().seoDescription,
    footerText: (migrateBrandText(rawWebsite.footerText) as string) || defaultWebsiteSettings().footerText,
    aboutSubtitle: (migrateBrandText(rawWebsite.aboutSubtitle) as string) || defaultWebsiteSettings().aboutSubtitle,
    aboutStory: (migrateBrandText(rawWebsite.aboutStory) as string) || defaultWebsiteSettings().aboutStory,
  };
  const rawSms = (typed.smsVerification || {}) as Partial<SmsVerificationConfig>;
  const migratedSms: SmsVerificationConfig = {
    ...defaultSmsVerificationConfig(),
    ...rawSms,
    senderName: (migrateBrandText(rawSms.senderName) as string) || 'A2U',
  };
  const migratedDefaultLang = typed.defaultLanguage || 'mn';
  return {
    ...defSettings,
    ...typed,
    defaultLanguage: migratedDefaultLang,
    // Fail-closed security: never enable un-isolated server-side JS execution without a configured runner
    codeNodeEnabled: runnerConfigured() && typed.codeNodeEnabled === true,
    disabledConnectorTypes: Array.isArray(typed.disabledConnectorTypes)
      ? typed.disabledConnectorTypes.filter((t): t is string => typeof t === 'string')
      : [],
    enabledCategories: {
      ...defSettings.enabledCategories,
      ...(typed.enabledCategories || {}),
    },
    websiteSettings: migratedWebsite,
    smsVerification: migratedSms,
  };
}

let devStoreCache: DevPersistedStore | null = null;
const localTestPlans = new Map<string, UsagePlanId>();

export function isPostgresActive(): boolean {
  return isPostgresConfigured() || isPostgresRequired();
}

export function isLocalPlanTesting(): boolean {
  return process.env.NODE_ENV !== 'production' && process.argv.includes('--local-plan-test');
}

function assertDevStoreAllowed(op: string): void {
  if (isPostgresActive()) {
    throw new Error(`Unsafe dev JSON fallback invoked during Postgres operation: ${op}`);
  }
}

function hydrateDevStore(parsed?: Partial<DevPersistedStore> | null): DevPersistedStore {
  if (!parsed || typeof parsed !== 'object') {
    return {
      users: [],
      workspaces: {},
      platformSettings: defaultPlatformSettings(),
      adminAuditLogs: [],
      supportTickets: [],
      billingOrders: [],
      paymentConnections: [],
      billingSettings: structuredClone(defaultBillingSettings),
      translationCache: {},
      devSessions: [],
    };
  }
  const platformSettings = hydratePlatformSettings(parsed.platformSettings as unknown as Record<string, unknown>);
  const rawUsers = Array.isArray(parsed.users) ? parsed.users : [];
  const hydratedUsers: StoredUser[] = rawUsers.map((u) => ({
    ...u,
    role: u.role || 'member',
    status: u.status || 'active',
    plan: u.role === 'super_admin' ? undefined : u.plan,
    preferredLocale: u.preferredLocale || platformSettings.defaultLanguage,
  }));
  return {
    users: hydratedUsers,
    workspaces: parsed.workspaces && typeof parsed.workspaces === 'object' ? parsed.workspaces : {},
    platformSettings,
    adminAuditLogs: Array.isArray(parsed.adminAuditLogs) ? parsed.adminAuditLogs : [],
    supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
    billingOrders: Array.isArray(parsed.billingOrders) ? parsed.billingOrders : [],
    paymentConnections: Array.isArray(parsed.paymentConnections) ? parsed.paymentConnections : [],
    billingSettings: hydrateBillingSettings(parsed.billingSettings),
    translationCache: parsed.translationCache && typeof parsed.translationCache === 'object' ? parsed.translationCache : {},
    devSessions: Array.isArray(parsed.devSessions) ? parsed.devSessions : [],
  };
}

function readDevJsonFromDisk(): Partial<DevPersistedStore> | null {
  try {
    if (!fs.existsSync(STORE_FILE)) return null;
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    return JSON.parse(raw) as Partial<DevPersistedStore>;
  } catch {
    return null;
  }
}

function ensureDevStoreLoaded(): DevPersistedStore {
  assertDevStoreAllowed('ensureDevStoreLoaded');
  if (devStoreCache) return devStoreCache;
  devStoreCache = hydrateDevStore(readDevJsonFromDisk());
  return devStoreCache;
}

function saveDevStore(): boolean {
  assertDevStoreAllowed('saveDevStore');
  const store = ensureDevStoreLoaded();
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = path.resolve(DATA_DIR, `store.${process.pid}.tmp.json`);
    if (!tmpFile.startsWith(DATA_DIR + path.sep)) return false;
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpFile, STORE_FILE);
    return true;
  } catch {
    return false;
  }
}

export async function initPersistenceStore(): Promise<void> {
  if (isPostgresRequired() && !isPostgresConfigured()) {
    throw new Error(
      'PostgreSQL database configuration (SQL_* or DATABASE_URL) is required in production. Refusing to start without persistent storage.'
    );
  }

  if (process.env.NODE_ENV === 'production') {
    // Enforce fail-closed production cryptography and session signing secrets on startup
    getMasterEncryptionKey();
    getSessionSigningSecret();
  }

  if (isPostgresConfigured()) {
    await ensureMigrationsApplied();
    const status = await getMigrationStatus();
    if (!status.ready) {
      throw new Error(`Database migrations are incomplete (current v${status.latestVersion}, expected v${status.expectedVersion}).`);
    }
    await loadServerEnvironment(true);
    console.log(`[A2U Store] PostgreSQL connected and verified at schema v${status.latestVersion}`);
    return;
  }

  ensureDevStoreLoaded();
  console.log('[A2U Store] Development fallback: local JSON persistence (.flowcraft-data/store.json)');
}

export async function flushPersistenceStore(): Promise<void> {
  await closePostgresPool();
}

export async function getStorageBackendStatus(): Promise<{
  backend: 'postgresql' | 'json-file';
  pendingWrites: number;
  version: number;
}> {
  if (isPostgresConfigured()) {
    const mig = await getMigrationStatus().catch(() => ({ latestVersion: 0 }));
    return {
      backend: 'postgresql',
      pendingWrites: 0,
      version: mig.latestVersion,
    };
  }
  return {
    backend: 'json-file',
    pendingWrites: 0,
    version: 0,
  };
}

// ---------------- Helper Conversions & Access Rules ----------------

function isSuspended(user?: Pick<StoredUser, 'status' | 'suspendedUntil'> | null): boolean {
  return (
    user?.status === 'suspended' &&
    (!user.suspendedUntil || !(Date.parse(user.suspendedUntil) <= Date.now()))
  );
}

function getLocalTestPlan(userId?: string, plans: UsagePlanDefinition[] = USAGE_PLAN_CATALOG): UsagePlanDefinition | undefined {
  if (!userId || !isLocalPlanTesting()) return undefined;
  const id = localTestPlans.get(userId);
  return id ? plans.find((plan) => plan.id === id) : undefined;
}

function mergeCatalog<T>(builtIn: T[], overrides: T[] = [], removed: string[] = [], getId: (item: T) => string): T[] {
  const items = new Map(builtIn.map((item) => [getId(item), item]));
  overrides.forEach((item) => items.set(getId(item), item));
  return [...items.values()].filter((item) => !removed.includes(getId(item)));
}

function resolvePlansFromSettings(settings: PlatformModuleSettings): UsagePlanDefinition[] {
  return mergeCatalog(USAGE_PLAN_CATALOG, settings.customPlans, settings.removedPlanIds, ({ id }) => id);
}

function resolveDefaultPlan(plans: UsagePlanDefinition[]): UsagePlanDefinition {
  return (
    plans.find(({ id, monthlyPriceUsd }) => id === 'free' && monthlyPriceUsd === 0) ??
    plans.find(({ monthlyPriceUsd }) => monthlyPriceUsd === 0) ??
    USAGE_PLAN_CATALOG[0]
  );
}

function findPaidAccessOrder(orders: BillingOrder[]): BillingOrder | undefined {
  const now = Date.now();
  return orders.find(
    (order) =>
      order.plan &&
      order.mode === 'live' &&
      order.paidAt &&
      Date.parse(order.accessStartsAt ?? '') <= now &&
      Date.parse(order.accessExpiresAt ?? '') > now
  );
}

function computeEffectivePlanAndLimits(
  user:
    | { id?: string; role?: UserRole; plan?: string | null; customLimits?: Partial<PlanLimits> }
    | undefined,
  plans: UsagePlanDefinition[],
  userOrders: BillingOrder[]
): { plan: UsagePlanId | null; planDef?: UsagePlanDefinition; limits: PlanLimits } {
  if (user?.role === 'super_admin') {
    // Admin workflow privileges remain unlimited, but shared AI has its own account budget.
    const requested=Number(process.env.A2U_ADMIN_DAILY_FREE_AI_REQUEST_LIMIT ?? 250);
    const dailyAiRequestsLimit=Number.isSafeInteger(requested)&&requested>0&&requested<=100000?requested:250;
    return { plan: null, limits: {...resolvePlanLimits(null, undefined, undefined, true),dailyAiRequestsLimit} };
  }
  const paidOrder = findPaidAccessOrder(userOrders);
  const localTest = getLocalTestPlan(user?.id, plans);
  const planDef =
    localTest ??
    paidOrder?.plan ??
    plans.find(({ id }) => id === user?.plan) ??
    resolveDefaultPlan(plans);
  return {
    plan: planDef.id,
    planDef,
    limits: resolvePlanLimits(
      planDef.id,
      paidOrder || localTest ? undefined : user?.customLimits,
      [planDef]
    ),
  };
}

function toPublicUserWithPlan(
  user: StoredUser,
  plans: UsagePlanDefinition[],
  userOrders: BillingOrder[]
): PublicUser {
  const { plan } = computeEffectivePlanAndLimits(user, plans, userOrders);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role || 'member',
    status: isSuspended(user) ? 'suspended' : 'active',
    suspendedUntil: isSuspended(user) ? user.suspendedUntil : undefined,
    plan,
    ...(user.role !== 'super_admin' && user.customLimits ? { customLimits: user.customLimits } : {}),
    preferredLocale: user.preferredLocale || 'mn',
    avatarUrl: user.avatarUrl || '',
    phone: user.phone || '',
    phoneVerified: Boolean(user.phoneVerified),
    jobTitle: user.jobTitle || '',
    bio: user.bio || '',
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    createdAt: user.createdAt,
  };
}

function maskCredentialForClient(cred: ServerCredential): ServerCredential {
  const hasSecret = Boolean(cred.value || cred.hasValue);
  const masked =
    cred.maskedValue ||
    (cred.value
      ? cred.value.length >= 4
        ? `••••••••${cred.value.slice(-4)}`
        : '••••••••'
      : hasSecret
        ? '••••••••'
        : '');
  return {
    id: cred.id,
    name: cred.name,
    ...(cred.provider ? { provider: cred.provider } : {}),
    type: cred.type,
    ...(cred.headerName ? { headerName: cred.headerName } : {}),
    value: '',
    hasValue: hasSecret,
    maskedValue: masked,
    ...(cred.version !== undefined ? { version: cred.version } : {}),
    ...(cred.username ? { username: cred.username } : {}),
    createdAt: cred.createdAt,
  };
}

async function appendAudit(actorEmail: string, action: string, details: string, target?: string): Promise<void> {
  const entry: AdminAuditEntry = {
    id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorEmail,
    action,
    ...(target ? { target } : {}),
    details,
  };
  if (isPostgresActive()) {
    await repoAppendAuditLog(entry);
    return;
  }
  const store = ensureDevStoreLoaded();
  store.adminAuditLogs.unshift(entry);
  store.adminAuditLogs = store.adminAuditLogs.slice(0, 150);
  saveDevStore();
}

function devCredAad(userId: string, credId: string): string {
  return `a2u:cred:${userId}:${credId}`;
}

function encodeDevCredential(userId: string, cred: ServerCredential, prev?: ServerCredential): ServerCredential {
  const incoming = typeof cred.value === 'string' ? cred.value : '';
  const isMasked = !incoming || incoming.startsWith('••••••••');
  let rawSecret = incoming;
  if (isMasked && prev) {
    rawSecret = isEncryptedSecret(prev.value) ? decryptSecret(prev.value, devCredAad(userId, cred.id)) : prev.value;
  } else if (isEncryptedSecret(incoming)) {
    rawSecret = decryptSecret(incoming, devCredAad(userId, cred.id));
  }
  const encrypted = rawSecret ? encryptSecret(rawSecret, devCredAad(userId, cred.id)) : '';
  const last4 = rawSecret.length >= 4 ? rawSecret.slice(-4) : '';
  return {
    ...cred,
    value: encrypted,
    hasValue: Boolean(rawSecret),
    maskedValue: rawSecret ? (last4 ? `••••••••${last4}` : '••••••••') : '',
  };
}

function decodeDevCredential(userId: string, cred: ServerCredential, decryptSecrets: boolean): ServerCredential {
  const raw = isEncryptedSecret(cred.value)
    ? decryptSecret(cred.value, devCredAad(userId, cred.id))
    : cred.value;
  if (decryptSecrets) {
    return {
      ...cred,
      value: raw,
      hasValue: Boolean(raw),
      maskedValue: raw ? (raw.length >= 4 ? `••••••••${raw.slice(-4)}` : '••••••••') : '',
    };
  }
  return maskCredentialForClient({ ...cred, value: raw, hasValue: Boolean(raw) });
}

// ---------------- Platform Settings, Plans, Languages ----------------

export async function getPlatformSettings(): Promise<PlatformModuleSettings> {
  if (isPostgresActive()) {
    const state = await repoGetPlatformState();
    return hydratePlatformSettings(state.platformSettings);
  }
  return ensureDevStoreLoaded().platformSettings;
}

export async function getUsagePlans(): Promise<UsagePlanDefinition[]> {
  const settings = await getPlatformSettings();
  return resolvePlansFromSettings(settings);
}

export async function getWorkspaceLanguages(): Promise<WorkspaceLanguage[]> {
  const settings = await getPlatformSettings();
  return mergeCatalog(LANGUAGE_OPTIONS, settings.customLanguages, settings.removedLanguageCodes, ({ code }) => code);
}

export async function getSmsVerificationAdminState(): Promise<SmsVerificationConfig> {
  const settings = await getPlatformSettings();
  const base = settings.smsVerification ?? defaultSmsVerificationConfig();
  return {
    ...base,
    hasVerifyMnKey: Boolean(process.env.VERIFY_MN_API_KEY?.trim()),
    hasTwilioCredentials: Boolean(
      process.env.TWILIO_ACCOUNT_SID?.trim() &&
        process.env.TWILIO_AUTH_TOKEN?.trim() &&
        (base.twilioVerifyServiceSid?.trim() ||
          process.env.TWILIO_VERIFY_SERVICE_SID?.trim() ||
          process.env.TWILIO_FROM_PHONE?.trim())
    ),
  };
}

export async function getSupportEmailAdminState(): Promise<SupportEmailNotificationConfig> {
  const settings = await getPlatformSettings();
  const base = settings.supportEmailNotification ?? defaultSupportEmailConfig();
  return {
    ...defaultSupportEmailConfig(),
    ...base,
    hasSmtpPassword: Boolean(process.env.SUPPORT_SMTP_PASS?.trim()),
  };
}

export async function getSuperAdminEmails(): Promise<string[]> {
  if (isPostgresActive()) {
    return repoGetSuperAdminEmails();
  }
  return ensureDevStoreLoaded()
    .users.filter((u) => u.role === 'super_admin' && !isSuspended(u) && u.email)
    .map((u) => u.email.trim().toLowerCase());
}

export async function getPublicPlatformConfig() {
  const [s, superAdminCount, languages] = await Promise.all([
    getPlatformSettings(),
    isPostgresActive()
      ? repoCountSuperAdmins()
      : Promise.resolve(ensureDevStoreLoaded().users.filter((u) => u.role === 'super_admin').length),
    getWorkspaceLanguages(),
  ]);
  const sms = s.smsVerification ?? defaultSmsVerificationConfig();
  return {
    hasSuperAdmin: superAdminCount > 0,
    settings: {
      registrationEnabled: s.registrationEnabled,
      defaultLanguage: s.defaultLanguage,
      supportedLanguages: languages,
      enabledCategories: s.enabledCategories,
      disabledConnectorTypes: s.disabledConnectorTypes ?? [],
      aiErrorFixerEnabled: s.aiErrorFixerEnabled,
      aiWorkflowBuilderEnabled: s.aiWorkflowBuilderEnabled !== false,
      twoFactorAuthEnabled: s.twoFactorAuthEnabled !== false,
      codeNodeEnabled: s.codeNodeEnabled === true,
      ssrfProtectionEnabled: s.ssrfProtectionEnabled !== false,
      strictWebhookSecretEnabled: Boolean(s.strictWebhookSecretEnabled),
      manualRunsEnabled: s.manualRunsEnabled,
      httpProxyEnabled: s.httpProxyEnabled,
      insightsCsvEnabled: s.insightsCsvEnabled,
      websiteSettings: s.websiteSettings ?? defaultWebsiteSettings(),
      smsVerification: {
        enabled: sms.enabled,
        provider: sms.provider,
        requireOnRegister: sms.requireOnRegister,
        requireOnLogin: sms.requireOnLogin,
      },
    },
  };
}

// ---------------- Billing & Payment Connections ----------------

export async function getBillingSettings(): Promise<BillingSettings> {
  if (isPostgresActive()) {
    const state = await repoGetPlatformState();
    return hydrateBillingSettings(state.billingSettings);
  }
  return ensureDevStoreLoaded().billingSettings;
}

export async function updateBillingSettings(actor: PublicUser, settings: BillingSettings): Promise<boolean> {
  if (isPostgresActive()) {
    await repoSavePlatformState(
      { billingSettings: settings },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail: actor.email,
        action: 'BILLING_SETTINGS_UPDATED',
        details: 'Updated payment gateway settings',
      }
    );
    return true;
  }
  const store = ensureDevStoreLoaded();
  const previous = store.billingSettings;
  store.billingSettings = settings;
  await appendAudit(actor.email, 'BILLING_SETTINGS_UPDATED', 'Updated payment gateway settings');
  if (saveDevStore()) return true;
  store.billingSettings = previous;
  return false;
}

export async function getWorkspacePaymentConnections(ownerId: string): Promise<StoredPaymentConnection[]> {
  if (isPostgresActive()) {
    const rows = await repoListPaymentConnections(ownerId);
    return rows.map((r) => ({
      id: r.id,
      ownerId: r.ownerId,
      name: r.name,
      gateway: r.gateway as WorkspaceGateway,
      mode: r.mode as PaymentMode,
      values: openPaymentConnection(r.id, r.ownerId, r.encryptedValues),
    }));
  }
  return ensureDevStoreLoaded()
    .paymentConnections.filter((c) => c.ownerId === ownerId)
    .map(({ encryptedValues, ...rest }) => ({
      ...rest,
      values: openPaymentConnection(rest.id, rest.ownerId, encryptedValues),
    }));
}

export async function findWorkspacePaymentConnection(
  id: string,
  ownerId?: string
): Promise<StoredPaymentConnection | undefined> {
  if (isPostgresActive()) {
    const r = await repoFindPaymentConnection(id, ownerId);
    if (!r) return undefined;
    return {
      id: r.id,
      ownerId: r.ownerId,
      name: r.name,
      gateway: r.gateway as WorkspaceGateway,
      mode: r.mode as PaymentMode,
      values: openPaymentConnection(r.id, r.ownerId, r.encryptedValues),
    };
  }
  const c = ensureDevStoreLoaded().paymentConnections.find(
    (entry) => entry.id === id && (!ownerId || entry.ownerId === ownerId)
  );
  if (!c) return undefined;
  const { encryptedValues, ...rest } = c;
  return { ...rest, values: openPaymentConnection(rest.id, rest.ownerId, encryptedValues) };
}

export async function saveWorkspacePaymentConnection(connection: StoredPaymentConnection): Promise<boolean> {
  const encryptedValues = sealPaymentConnection(connection.id, connection.ownerId, connection.values);
  if (isPostgresActive()) {
    await repoUpsertPaymentConnection({
      id: connection.id,
      ownerId: connection.ownerId,
      name: connection.name,
      gateway: connection.gateway,
      mode: connection.mode,
      encryptedValues,
    });
    return true;
  }
  const store = ensureDevStoreLoaded();
  const previous = store.paymentConnections;
  const { values: _ignored, ...entry } = connection;
  store.paymentConnections = [...previous.filter(({ id }) => id !== connection.id), { ...entry, encryptedValues }];
  if (saveDevStore()) return true;
  store.paymentConnections = previous;
  return false;
}

export async function getBillingOrders(userId?: string): Promise<BillingOrder[]> {
  if (isPostgresActive()) {
    return repoListBillingOrders(userId);
  }
  return ensureDevStoreLoaded().billingOrders.filter((order) => !userId || order.userId === userId);
}

export function billingReceipt(order: BillingOrder): BillingReceipt {
  return {
    id: order.id,
    gateway: order.gateway,
    mode: order.mode,
    purpose: order.plan ? 'plan' : 'standalone',
    planName: order.plan?.name,
    description: order.description,
    period: order.plan ? order.period ?? 'monthly' : undefined,
    reference: order.reference,
    amountCents: order.amountCents,
    currency: order.currency ?? 'USD',
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    accessStartsAt: order.accessStartsAt,
    accessExpiresAt: order.accessExpiresAt,
    receiptMessage: order.paidAt ? order.receiptMessage : undefined,
  };
}

export async function getBillingReceiptForUser(userId: string, orderId: string): Promise<BillingReceipt | undefined> {
  if (isPostgresActive()) {
    const order = await repoGetBillingOrderById(orderId, userId);
    return order ? billingReceipt(order) : undefined;
  }
  const order = ensureDevStoreLoaded().billingOrders.find(
    (entry) => entry.userId === userId && entry.id === orderId
  );
  return order ? billingReceipt(order) : undefined;
}

export async function persistBillingOrder(order: BillingOrder): Promise<boolean> {
  if (isPostgresActive()) {
    await repoUpsertBillingOrder(order);
    return true;
  }
  const records = ensureDevStoreLoaded().billingOrders;
  const index = records.findIndex(({ id }) => id === order.id);
  const previous = records[index];
  if (index >= 0) records[index] = order;
  else records.push(order);
  if (saveDevStore()) return true;
  if (index >= 0) records[index] = previous;
  else records.pop();
  return false;
}

export async function settleBillingOrder(id: string, paymentId: string): Promise<BillingOrder> {
  const order = isPostgresActive()
    ? await repoGetBillingOrderById(id)
    : ensureDevStoreLoaded().billingOrders.find((entry) => entry.id === id) ?? null;

  if (!order) throw new Error('Checkout not found.');
  if (isPostgresActive() && order.plan && order.mode==='live') return repoSettleVerifiedPlanOrder(id,paymentId);
  if (order.paidAt) return order;

  const duplicate = isPostgresActive()
    ? await repoCheckDuplicatePaymentId(order.gateway, order.mode, order.connectionId, paymentId)
    : ensureDevStoreLoaded().billingOrders.some(
        (entry) =>
          entry.gateway === order.gateway &&
          entry.mode === order.mode &&
          entry.connectionId === order.connectionId &&
          entry.paymentId === paymentId
      );

  if (duplicate) {
    throw new Error('This payment already belongs to another checkout.');
  }

  const user = await getStoredUserById(order.userId);
  if (order.plan && (!user || user.role === 'super_admin')) {
    throw new Error('The purchasing account is unavailable.');
  }

  if (!order.plan || order.mode === 'test') {
    const ws = user ? await getOrCreateWorkspace(user.id, false) : null;
    const pendingPaymentWorkflowIds =
      order.plan || !user || !ws
        ? undefined
        : ws.workflows
            .filter((workflow) => workflow.active && workflow.nodes.some((node) => matchesPaymentTrigger(node, order)))
            .map((workflow) => workflow.id);
    const completed: BillingOrder = {
      ...order,
      paymentId,
      paidAt: new Date().toISOString(),
      pendingPaymentWorkflowIds,
    };
    if (!(await persistBillingOrder(completed))) {
      throw new Error('Could not save the verified payment. Try verifying the checkout again.');
    }
    return completed;
  }

  const userOrders = await getBillingOrders(order.userId);
  const start = userOrders.reduce(
    (latest, entry) =>
      entry.mode === 'live' && entry.accessExpiresAt
        ? Math.max(latest, Date.parse(entry.accessExpiresAt))
        : latest,
    Date.now()
  );
  const completed: BillingOrder = {
    ...order,
    paymentId,
    paidAt: new Date().toISOString(),
    accessStartsAt: new Date(start).toISOString(),
    accessExpiresAt: new Date(start + BILLING_ACCESS_DAYS[order.period ?? 'monthly'] * 86400000).toISOString(),
  };
  if (!(await persistBillingOrder(completed))) {
    throw new Error('Could not save the verified payment. Try verifying the checkout again.');
  }
  return completed;
}

// ---------------- Support Tickets ----------------

async function getSupportTier(user: PublicUser): Promise<SupportTier> {
  if (user.role === 'super_admin') return 'priority';
  const [stored, plans, orders] = await Promise.all([
    getStoredUserById(user.id),
    getUsagePlans(),
    getBillingOrders(user.id),
  ]);
  return computeEffectivePlanAndLimits(stored ?? user, plans, orders).planDef?.supportTier ?? 'standard';
}

function isNewSupportTicket(ticket: SupportTicket): boolean {
  return ticket.status === 'open' && !ticket.messages.some((message) => message.fromSupport);
}

export async function getNewSupportTicketCount(): Promise<number> {
  const tickets = isPostgresActive()
    ? await repoListSupportTickets()
    : ensureDevStoreLoaded().supportTickets;
  return tickets.filter(isNewSupportTicket).length;
}

export async function listSupportTickets(user: PublicUser) {
  const [supportTier, rawTickets] = await Promise.all([
    getSupportTier(user),
    isPostgresActive()
      ? repoListSupportTickets(user.role === 'super_admin' ? undefined : user.id)
      : Promise.resolve(
          ensureDevStoreLoaded().supportTickets.filter(
            (ticket) => user.role === 'super_admin' || ticket.ownerId === user.id
          )
        ),
  ]);
  return {
    supportTier,
    tickets: rawTickets
      .map((ticket) => {
        const { messages: _messages, ...summary } = ticket;
        return {
          ...summary,
          ...(user.role === 'super_admin' ? { isNew: isNewSupportTicket(ticket) } : {}),
        };
      })
      .sort(
        (a, b) =>
          Number(a.status !== 'open') - Number(b.status !== 'open') ||
          Number(b.priority === 'priority') - Number(a.priority === 'priority') ||
          b.updatedAt.localeCompare(a.updatedAt)
      ),
  };
}

export async function findSupportTicket(user: PublicUser, id: string): Promise<SupportTicket | undefined> {
  if (isPostgresActive()) {
    const ticket = await repoGetSupportTicket(id, user.role === 'super_admin' ? undefined : user.id);
    return ticket ?? undefined;
  }
  return ensureDevStoreLoaded().supportTickets.find(
    (ticket) => ticket.id === id && (user.role === 'super_admin' || ticket.ownerId === user.id)
  );
}

function supportMessage(user: PublicUser, text: string, fromSupport = false): TicketMessage {
  return { id: crypto.randomUUID(), author: user.name, fromSupport, text, createdAt: new Date().toISOString() };
}

export async function createSupportTicket(user: PublicUser, subject: unknown, body: unknown) {
  const priority = await getSupportTier(user);
  if (priority === 'none') return { error: 'Your usage plan does not include new support tickets.', status: 403 };
  const title = typeof subject === 'string' ? subject.trim() : '';
  const text = typeof body === 'string' ? body.trim() : '';
  if (!title || title.length > 120 || !text || text.length > 4000) {
    return { error: 'Enter a subject of up to 120 characters and a message of up to 4,000 characters.', status: 400 };
  }
  const message = supportMessage(user, text);
  const ticket: SupportTicket = {
    id: crypto.randomUUID(),
    ownerId: user.id,
    requester: user.name,
    subject: title,
    status: 'open',
    priority,
    createdAt: message.createdAt,
    updatedAt: message.createdAt,
    messages: [message],
  };

  if (isPostgresActive()) {
    await repoCreateSupportTicket(ticket, user.email, message, user.id);
    return { ticket };
  }

  const tickets = ensureDevStoreLoaded().supportTickets;
  tickets.push(ticket);
  if (!saveDevStore()) {
    tickets.pop();
    return { error: 'Could not save the ticket. Try again.', status: 503 };
  }
  return { ticket };
}

export async function updateSupportTicket(
  user: PublicUser,
  id: string,
  change: { message?: unknown; status?: unknown }
) {
  const ticket = await findSupportTicket(user, id);
  if (!ticket) return { error: 'Ticket not found.', status: 404 };
  const previous = { status: ticket.status, updatedAt: ticket.updatedAt, messageCount: ticket.messages.length };
  let addedMsg: TicketMessage | undefined;

  if (change.message !== undefined) {
    const text = typeof change.message === 'string' ? change.message.trim() : '';
    if (!text || text.length > 4000) return { error: 'Enter a reply of up to 4,000 characters.', status: 400 };
    if (ticket.status !== 'open') return { error: 'Reopen this ticket before replying.', status: 409 };
    addedMsg = supportMessage(user, text, user.role === 'super_admin');
    ticket.messages.push(addedMsg);
  } else if (change.status === 'open' || change.status === 'resolved') {
    ticket.status = change.status;
  } else {
    return { error: 'Choose a valid ticket update.', status: 400 };
  }
  ticket.updatedAt = new Date().toISOString();

  if (isPostgresActive()) {
    await repoUpdateSupportTicket(ticket, addedMsg ? { msg: addedMsg, senderId: user.id } : undefined);
    return { ticket };
  }

  if (!saveDevStore()) {
    ticket.status = previous.status;
    ticket.updatedAt = previous.updatedAt;
    ticket.messages.length = previous.messageCount;
    return { error: 'Could not save the ticket update. Try again.', status: 503 };
  }
  return { ticket };
}

// ---------------- Usage Counters & Workspaces ----------------

export function ensureUserUsage(ws: UserWorkspaceData): UserUsageCounters {
  const today = todayDateKey();
  const month = currentMonthKey();
  if (!ws.usage) {
    ws.usage = emptyUsageCounters();
    return ws.usage;
  }
  if (ws.usage.dailyDateKey !== today) {
    ws.usage.dailyDateKey = today;
    ws.usage.dailyExecutions = 0;
    ws.usage.dailyAiRequests = 0;
    ws.usage.dailyAiTokens = 0;
  }
  if (ws.usage.monthKey !== month) {
    ws.usage.monthKey = month;
    ws.usage.monthlyExecutions = 0;
    ws.usage.monthlyAiTokens = 0;
  }
  return ws.usage;
}

export async function getUserEffectiveLimits(user: StoredUser): Promise<{
  plan: UsagePlanId | null;
  limits: PlanLimits;
}> {
  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(user.id)]);
  const res = computeEffectivePlanAndLimits(user, plans, orders);
  return { plan: res.plan, limits: res.limits };
}

export async function ensureStarterWorkspace(userId: string): Promise<UserWorkspaceData> {
  const owner = await getStoredUserById(userId);
  if (!owner || isSuspended(owner)) throw new UnauthorizedResourceError();
  const { limits } = await getUserEffectiveLimits(owner);
  const starters = STARTER_WORKFLOWS.map(source => instantiateWorkflow(source, owner, 'wf_' + crypto.randomUUID()));
  if (isPostgresActive()) {
    await repoEnsureStarterWorkflows(userId, starters, limits.maxWorkflows);
    return getOrCreateWorkspace(userId, false);
  }
  const workspace = await getOrCreateWorkspace(userId, false);
  if (workspace.workflows.length) return workspace;
  return syncUserWorkspace(userId, { workflows: limits.maxWorkflows > 0 ? starters.slice(0, limits.maxWorkflows) : starters });
}

export async function getOrCreateWorkspace(
  userId: string,
  decryptSecrets = false
): Promise<UserWorkspaceData> {
  if (isPostgresActive()) {
    const state = await repoGetWorkspaceState(userId, decryptSecrets);
    return {
      workflows: state.workflows as ServerWorkflow[],
      credentials: state.credentials as ServerCredential[],
      executions: state.executions as unknown as ServerExecutionRecord[],
      logs: state.logs as ServerLogEntry[],
      lastScheduleRunAt: {},
      usage: state.usage,
    };
  }

  const store = ensureDevStoreLoaded();
  if (!store.workspaces[userId]) {
    store.workspaces[userId] = {
      workflows: [],
      credentials: [],
      executions: [],
      logs: [],
      lastScheduleRunAt: {},
      usage: emptyUsageCounters(),
    };
  }
  const ws = store.workspaces[userId];
  if (!ws.lastScheduleRunAt) ws.lastScheduleRunAt = {};
  if (!ws.logs) ws.logs = [];
  if (!ws.executions) ws.executions = [];
  if (!ws.credentials) ws.credentials = [];
  if (!ws.workflows) ws.workflows = [];
  ensureUserUsage(ws);
  return {
    ...ws,
    credentials: ws.credentials.map((c) => decodeDevCredential(userId, c, decryptSecrets)),
  };
}

export async function checkExecutionQuota(userId: string): Promise<{
  allowed: boolean;
  reason?: string;
  usage: UserUsageCounters;
  limits: PlanLimits;
  plan: UsagePlanId | null;
}> {
  const [user, usage, plans, orders] = await Promise.all([
    getStoredUserById(userId),
    isPostgresActive()
      ? repoGetUsageCounters(userId)
      : Promise.resolve(ensureUserUsage(ensureDevStoreLoaded().workspaces[userId] ?? {
          workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {},
        })),
    getUsagePlans(),
    getBillingOrders(userId),
  ]);

  const { plan, limits } = user
    ? computeEffectivePlanAndLimits(user, plans, orders)
    : { plan: 'free' as UsagePlanId, limits: resolvePlanLimits('free') };

  if (limits.dailyExecutionsLimit > 0 && usage.dailyExecutions >= limits.dailyExecutionsLimit) {
    return {
      allowed: false,
      reason: `Daily execution quota reached (${usage.dailyExecutions}/${limits.dailyExecutionsLimit} on ${plan?.toUpperCase() ?? 'ADMIN'} plan). Upgrade plan in Insights to continue.`,
      usage,
      limits,
      plan,
    };
  }
  return { allowed: true, usage, limits, plan };
}

export async function recordExecutionUsage(userId: string, count = 1): Promise<UserUsageCounters> {
  if (isPostgresActive()) {
    const quota = await checkExecutionQuota(userId);
    const res = await repoCheckAndIncrementExecution(userId, quota.limits.dailyExecutionsLimit, count);
    return res.usage;
  }
  const ws = ensureDevStoreLoaded().workspaces[userId] ?? {
    workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {}, usage: emptyUsageCounters(),
  };
  ensureDevStoreLoaded().workspaces[userId] = ws;
  const usage = ensureUserUsage(ws);
  usage.dailyExecutions += count;
  usage.monthlyExecutions += count;
  saveDevStore();
  return usage;
}

export async function checkAndConsumeExecutionQuota(userId: string, count = 1): Promise<{
  allowed: boolean;
  reason?: string;
  usage: UserUsageCounters;
  limits: PlanLimits;
  plan: UsagePlanId | null;
}> {
  const quota = await checkExecutionQuota(userId);
  if (!quota.allowed) return quota;

  if (isPostgresActive()) {
    const res = await repoCheckAndIncrementExecution(userId, quota.limits.dailyExecutionsLimit, count);
    if (!res.allowed) {
      return {
        allowed: false,
        reason: `Daily execution quota reached (${res.usage.dailyExecutions}/${quota.limits.dailyExecutionsLimit} on ${quota.plan?.toUpperCase() ?? 'FREE'} plan). Upgrade plan in Insights to continue.`,
        usage: res.usage,
        limits: quota.limits,
        plan: quota.plan,
      };
    }
    return { allowed: true, usage: res.usage, limits: quota.limits, plan: quota.plan };
  }

  const updated = await recordExecutionUsage(userId, count);
  return { allowed: true, usage: updated, limits: quota.limits, plan: quota.plan };
}

export async function checkAiQuota(userId: string): Promise<{
  allowed: boolean;
  reason?: string;
  usage: UserUsageCounters;
  limits: PlanLimits;
  plan: UsagePlanId | null;
}> {
  const [user, usage, plans, orders] = await Promise.all([
    getStoredUserById(userId),
    isPostgresActive()
      ? repoGetUsageCounters(userId)
      : Promise.resolve(ensureUserUsage(ensureDevStoreLoaded().workspaces[userId] ?? {
          workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {},
        })),
    getUsagePlans(),
    getBillingOrders(userId),
  ]);

  const { plan, limits } = user
    ? computeEffectivePlanAndLimits(user, plans, orders)
    : { plan: 'free' as UsagePlanId, limits: resolvePlanLimits('free') };

  if (limits.dailyAiRequestsLimit > 0 && usage.dailyAiRequests >= limits.dailyAiRequestsLimit) {
    return {
      allowed: false,
      reason: `Daily AI request limit reached (${usage.dailyAiRequests}/${limits.dailyAiRequestsLimit} on ${plan?.toUpperCase() ?? 'ADMIN'} plan).`,
      usage,
      limits,
      plan,
    };
  }
  if (limits.monthlyAiTokensLimit > 0 && usage.monthlyAiTokens >= limits.monthlyAiTokensLimit) {
    return {
      allowed: false,
      reason: `Monthly AI token budget reached (${usage.monthlyAiTokens.toLocaleString()}/${limits.monthlyAiTokensLimit.toLocaleString()} tokens).`,
      usage,
      limits,
      plan,
    };
  }
  return { allowed: true, usage, limits, plan };
}

export async function recordServerAiUsage(userId: string, totalTokens: number): Promise<UserUsageCounters> {
  if (isPostgresActive()) {
    return repoRecordAiUsage(userId, totalTokens);
  }
  const store = ensureDevStoreLoaded();
  if (!store.workspaces[userId]) {
    store.workspaces[userId] = {
      workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {}, usage: emptyUsageCounters(),
    };
  }
  const usage = ensureUserUsage(store.workspaces[userId]);
  const safeTokens = Math.max(0, Math.round(Number(totalTokens) || 0));
  usage.dailyAiRequests += 1;
  usage.dailyAiTokens += safeTokens;
  usage.monthlyAiTokens += safeTokens;
  saveDevStore();
  return usage;
}

export class AccountAiQuotaError extends Error {
  status=429;
  constructor(message='Your account AI quota has been reached.'){super(message);this.name='AccountAiQuotaError';}
}

/** Charge one logical shared AI request to the authenticated actor or workflow owner.
 * Failed provider attempts count once; fallback/retry inside the operation does
 * not reserve again. Never retry the operation if accounting fails.
 */
export async function runAccountAiRequest<T>(userId:string,operation:()=>Promise<T>,tokens:(result:T)=>number):Promise<T>{
  if(!userId)throw new Error('AI account required');
  const user=await getStoredUserById(userId);
  if(!user||isSuspended(user))throw new Error('Active AI account required');
  const quota=await checkAiQuota(userId);
  if(!quota.allowed)throw new AccountAiQuotaError(quota.reason);
  if(isPostgresActive()){
    if(!(await repoReserveAiRequest(userId,quota.limits)))throw new AccountAiQuotaError();
    const result=await operation();
    await repoRecordAiTokens(userId,tokens(result));
    return result;
  }
  // Development file backend: synchronous mutation before awaiting the provider.
  const store=ensureDevStoreLoaded();
  const ws=store.workspaces[userId]??={workflows:[],credentials:[],executions:[],logs:[],lastScheduleRunAt:{},usage:emptyUsageCounters()};
  const usage=ensureUserUsage(ws);
  if((quota.limits.dailyAiRequestsLimit>0&&usage.dailyAiRequests>=quota.limits.dailyAiRequestsLimit)||
     (quota.limits.monthlyAiTokensLimit>0&&usage.monthlyAiTokens>=quota.limits.monthlyAiTokensLimit))throw new AccountAiQuotaError();
  usage.dailyAiRequests++;saveDevStore();
  const result=await operation();
  const fresh=ensureUserUsage(ws);
  const count=Math.max(0,Math.round(Number(tokens(result))||0));
  fresh.dailyAiTokens+=count;fresh.monthlyAiTokens+=count;saveDevStore();
  return result;
}

export type PersonalAiRequest={provider?:string;model?:string;credentialId?:string;prompt:string;systemInstruction?:string;jsonMode?:boolean};
/** All dedicated AI nodes/builders use this boundary. User ID comes only from server authentication or job ownership. */
export async function runPersonalAiRequest(userId:string,req:PersonalAiRequest){
 const provider=req.provider||'free_auto';
 const ws=await getOrCreateWorkspace(userId,true);
 const credential=req.credentialId?ws.credentials.find(c=>c.id===req.credentialId):undefined;
 if(req.credentialId && (!credential||!credentialMatchesProvider(provider,credential)))throw new PersonalAiError(403);
 const auto=provider==='free_auto'||provider==='openrouter'||(provider==='gemini'&&!credential);
 if(auto){
   const owned=credential?[credential]:ws.credentials;
   if(!personalFreeCredential(owned))throw new PersonalAiError(401);
   const quota=await checkAiQuota(userId);
   // Reject known exhausted/missing account routes before reserving another attempt.
   if(!quota.allowed)throw new AccountAiQuotaError(quota.reason);
   const initial=getFreeAiPoolSnapshot(userId,true,owned);
   if(initial.allExhausted)throw new FreeAiPoolExhaustedError('Your personal free AI route is cooling down or has reached its local cap.',initial);
   const result=await runAccountAiRequest(userId,()=>runFreeTierAiWithFallback({userId,prompt:req.prompt,systemInstruction:req.systemInstruction,responseMimeType:req.jsonMode?'application/json':'text/plain',planQuotaAllowed:true,userCredentials:owned}),r=>r.usage.totalTokens);
   return result;
 }
 if(!credential)throw new PersonalAiError(401);
 const model=req.model||'';
 const out=await runAccountAiRequest(userId,()=>callPersonalDirectModel(provider,credential,model,req.prompt,req.systemInstruction,req.jsonMode),r=>r.usage.totalTokens);
 return {...out,provider,model,modelLabel:model,switchedFrom:[] as string[],poolStatus:undefined};
}

// ---------------- Auth, Persistent Sessions, & Explicit Admin Bootstrap ----------------

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  if (!salt || !storedHash) return false;
  try {
    const computed = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(storedHash, 'hex');
    if (computed.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(computed, storedBuf);
  } catch {
    return false;
  }
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createSessionToken(
  user: PublicUser,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<string> {
  const sid = `ses_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const payload = {
    sid,
    sub: user.id,
    email: user.email,
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSigningSecret()).update(encoded).digest('base64url');
  const token = `${encoded}.${sig}`;
  const tokenHash = hashSessionToken(token);

  if (isPostgresActive()) {
    await repoCreateSession({
      id: sid,
      userId: user.id,
      tokenHash,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
      expiresAt: new Date(exp),
    });
  } else {
    const store = ensureDevStoreLoaded();
    store.devSessions.unshift({
      id: sid,
      userId: user.id,
      tokenHash,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
      expiresAt: new Date(exp).toISOString(),
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    });
    store.devSessions = store.devSessions.slice(0, 200);
    saveDevStore();
  }
  return token;
}

export async function verifySessionToken(token: string): Promise<PublicUser | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  let expectedSig: string;
  try {
    expectedSig = crypto.createHmac('sha256', getSessionSigningSecret()).update(encoded).digest('base64url');
  } catch {
    return null;
  }
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      sid?: string;
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;

    const tokenHash = hashSessionToken(token);

    if (isPostgresActive()) {
      const session = await repoGetValidSessionUserByTokenHash(tokenHash);
      if (!session || isSuspended(session.user)) return null;
      const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(session.user.id)]);
      return toPublicUserWithPlan(session.user, plans, orders);
    }

    const store = ensureDevStoreLoaded();
    const ses = store.devSessions.find((s) => s.tokenHash === tokenHash);
    if (!ses || ses.revokedAt || Date.parse(ses.expiresAt) <= Date.now()) return null;
    const user = store.users.find((u) => u.id === parsed.sub);
    if (!user || isSuspended(user)) return null;
    const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(user.id)]);
    return toPublicUserWithPlan(user, plans, orders);
  } catch {
    return null;
  }
}

export async function revokeSessionToken(token: string): Promise<void> {
  if (!token) return;
  const tokenHash = hashSessionToken(token);
  if (isPostgresActive()) {
    await repoRevokeSessionByTokenHash(tokenHash);
    return;
  }
  const store = ensureDevStoreLoaded();
  const ses = store.devSessions.find((s) => s.tokenHash === tokenHash);
  if (ses) {
    ses.revokedAt = new Date().toISOString();
    saveDevStore();
  }
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  if (isPostgresActive()) {
    await repoRevokeAllUserSessions(userId);
    return;
  }
  const store = ensureDevStoreLoaded();
  const nowIso = new Date().toISOString();
  for (const s of store.devSessions) {
    if (s.userId === userId && !s.revokedAt) s.revokedAt = nowIso;
  }
  saveDevStore();
}

export async function listUserSessions(userId: string) {
  if (isPostgresActive()) {
    return repoListUserSessions(userId);
  }
  return ensureDevStoreLoaded()
    .devSessions.filter((s) => s.userId === userId)
    .map(({ tokenHash: _th, ...rest }) => rest);
}

export async function revokeSessionById(userId: string, sessionId: string): Promise<boolean> {
  if (isPostgresActive()) {
    return repoRevokeSessionById(userId, sessionId);
  }
  const store = ensureDevStoreLoaded();
  const ses = store.devSessions.find((s) => s.id === sessionId && s.userId === userId && !s.revokedAt);
  if (!ses) return false;
  ses.revokedAt = new Date().toISOString();
  saveDevStore();
  return true;
}

export async function getStoredUserById(userId: string): Promise<StoredUser | undefined> {
  if (isPostgresActive()) {
    const u = await repoGetUserById(userId);
    return u ?? undefined;
  }
  return ensureDevStoreLoaded().users.find((u) => u.id === userId);
}

export async function registerUser(
  name: string,
  email: string,
  password: string,
  preferredLocale: AppLocale = 'mn',
  phone?: string,
  phoneVerified = false,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
  const settings = await getPlatformSettings();
  if (!settings.registrationEnabled) {
    return {
      error: 'New account registration is currently disabled by the Super Admin.',
      status: 403,
    };
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  if (!cleanName || cleanName.length < 2) {
    return { error: 'Please enter your name (at least 2 characters).', status: 400 };
  }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { error: 'Please enter a valid email address.', status: 400 };
  }
  if (!password || password.length < 6) {
    return { error: 'Password must be at least 6 characters long.', status: 400 };
  }

  const existing = isPostgresActive()
    ? await repoGetUserByEmail(cleanEmail)
    : ensureDevStoreLoaded().users.find((u) => u.email === cleanEmail) ?? null;

  if (existing) {
    return { error: 'An account with this email already exists.', status: 409 };
  }

  const normalizedPhone = phone ? normalizePhoneNumber(phone) : '';
  const { hash, salt } = hashPassword(password);
  const newUser: RepoUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    name: cleanName.slice(0, 80),
    email: cleanEmail,
    // Security rule: public registration ALWAYS assigns 'member', never 'super_admin'
    role: 'member',
    status: 'active',
    preferredLocale,
    ...(normalizedPhone ? { phone: normalizedPhone, phoneVerified: Boolean(phoneVerified) } : {}),
    passwordHash: hash,
    salt,
    version: 1,
    createdAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    try {
      await repoCreateUserTx(newUser, {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail: cleanEmail,
        action: 'USER_REGISTERED',
        target: cleanEmail,
        details: 'New member account created',
      });
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === '23505') {
        return { error: 'An account with this email already exists.', status: 409 };
      }
      throw err;
    }
  } else {
    const store = ensureDevStoreLoaded();
    store.users.push(newUser);
    store.workspaces[newUser.id] = {
      workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {}, usage: emptyUsageCounters(),
    };
    await appendAudit(cleanEmail, 'USER_REGISTERED', 'New member account created', cleanEmail);
    saveDevStore();
  }

  const plans = await getUsagePlans();
  const publicUser = toPublicUserWithPlan(newUser, plans, []);
  const token = await createSessionToken(publicUser, meta);
  return { user: publicUser, token };
}

export async function authenticateWithFirebaseToken(
  decoded: { uid: string; email?: string; name?: string; picture?: string },
  preferredLocale: AppLocale = 'mn',
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
  const cleanEmail = (decoded.email || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { error: 'Google account did not return an email address.', status: 400 };
  }

  let existing: StoredUser | null = null;
  if (isPostgresActive()) {
    existing = (await repoGetUserByFirebaseUid(decoded.uid)) ?? (await repoGetUserByEmail(cleanEmail));
  } else {
    const store = ensureDevStoreLoaded();
    existing =
      store.users.find((u) => u.firebaseUid === decoded.uid) ??
      store.users.find((u) => u.email === cleanEmail) ??
      null;
  }

  if (existing) {
    if (isSuspended(existing)) {
      return { error: 'This account has been suspended by the Super Admin.', status: 403 };
    }
    const currentSettings = await getPlatformSettings();
    if (existing.firebaseUid !== decoded.uid || existing.twoFactorEnabled || (currentSettings.smsVerification?.enabled && currentSettings.smsVerification?.requireOnLogin)) {
      return { error: 'Use native sign-in or verified account recovery; automatic identity linking is disabled.', status: 403 };
    }
    const needsUid = false;
    const needsAvatar = Boolean(decoded.picture && !existing.avatarUrl);
    if (needsUid || needsAvatar) {
      if (isPostgresActive()) {
        const refreshed = await repoUpdateUserVersioned(existing.id, {
          ...(needsUid ? { firebaseUid: decoded.uid } : {}),
          ...(needsAvatar ? { avatarUrl: decoded.picture } : {}),
        });
        if (!refreshed) {
          return { error: 'Account no longer exists.', status: 404 };
        }
        existing = refreshed;
      } else {
        if (needsUid) existing.firebaseUid = decoded.uid;
        if (needsAvatar) existing.avatarUrl = decoded.picture;
        saveDevStore();
      }
    }
    const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(existing.id)]);
    const publicUser = toPublicUserWithPlan(existing, plans, orders);
    const token = await createSessionToken(publicUser, meta);
    return { user: publicUser, token };
  }

  const settings = await getPlatformSettings();
  if (settings.smsVerification?.enabled && settings.smsVerification?.requireOnRegister) return {error:'Complete native registration with required verification first.',status:403};
  if (!settings.registrationEnabled) {
    return { error: 'New account registration is currently disabled by the Super Admin.', status: 403 };
  }

  const cleanName = (decoded.name || cleanEmail.split('@')[0] || 'A2U User').trim().slice(0, 80);
  const { hash, salt } = hashPassword(crypto.randomBytes(32).toString('hex'));
  const newUser: RepoUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    firebaseUid: decoded.uid,
    name: cleanName,
    email: cleanEmail,
    // Always 'member' on public Firebase OAuth sign-up
    role: 'member',
    status: 'active',
    preferredLocale,
    ...(decoded.picture ? { avatarUrl: decoded.picture } : {}),
    passwordHash: hash,
    salt,
    version: 1,
    createdAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    await repoCreateUserTx(newUser, {
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorEmail: cleanEmail,
      action: 'USER_REGISTERED_OAUTH',
      target: cleanEmail,
      details: 'New member account created via Google Sign-In',
    });
  } else {
    const store = ensureDevStoreLoaded();
    store.users.push(newUser);
    store.workspaces[newUser.id] = {
      workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {}, usage: emptyUsageCounters(),
    };
    await appendAudit(cleanEmail, 'USER_REGISTERED_OAUTH', 'New member account created via Google Sign-In', cleanEmail);
    saveDevStore();
  }

  const plans = await getUsagePlans();
  const publicUser = toPublicUserWithPlan(newUser, plans, []);
  const token = await createSessionToken(publicUser, meta);
  return { user: publicUser, token };
}

export async function loginUser(
  email: string,
  password: string,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    return { error: 'Email and password are required.', status: 400 };
  }
  const user = isPostgresActive()
    ? await repoGetUserByEmail(cleanEmail)
    : ensureDevStoreLoaded().users.find((u) => u.email === cleanEmail) ?? null;

  if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
    return { error: 'Invalid email or password.', status: 401 };
  }
  if (isSuspended(user)) {
    return { error: 'This account has been suspended by the Super Admin.', status: 403 };
  }
  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(user.id)]);
  const publicUser = toPublicUserWithPlan(user, plans, orders);
  const token = await createSessionToken(publicUser, meta);
  return { user: publicUser, token };
}

export async function authenticateUserStep1(
  email: string,
  password: string,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<
  | { user: PublicUser; token: string }
  | {
      requiresVerification: true;
      userId: string;
      methods: ('totp' | 'phone')[];
      phone?: string;
      maskedPhone?: string;
      provider?: 'verify_mn' | 'twilio';
    }
  | { error: string; status: number }
> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    return { error: 'Email and password are required.', status: 400 };
  }
  const [user, settings] = await Promise.all([
    isPostgresActive()
      ? repoGetUserByEmail(cleanEmail)
      : Promise.resolve(ensureDevStoreLoaded().users.find((u) => u.email === cleanEmail) ?? null),
    getPlatformSettings(),
  ]);

  if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
    return { error: 'Invalid email or password.', status: 401 };
  }
  if (isSuspended(user)) {
    return { error: 'This account has been suspended by the Super Admin.', status: 403 };
  }

  const methods: ('totp' | 'phone')[] = [];
  if (user.twoFactorEnabled && user.totpSecretEncrypted && settings.twoFactorAuthEnabled !== false) {
    methods.push('totp');
  }
  const smsCfg = settings.smsVerification;
  if (smsCfg?.enabled && smsCfg.requireOnLogin && user.phone) {
    methods.push('phone');
  }

  if (methods.length > 0) {
    return {
      requiresVerification: true,
      userId: user.id,
      methods,
      phone: user.phone,
      maskedPhone: user.phone ? maskPhoneNumber(user.phone) : undefined,
      provider: smsCfg?.provider,
    };
  }

  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(user.id)]);
  const publicUser = toPublicUserWithPlan(user, plans, orders);
  const token = await createSessionToken(publicUser, meta);
  return { user: publicUser, token };
}

export async function completeChallengeLogin(
  userId: string,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User account not found.', status: 404 };
  if (isSuspended(user)) return { error: 'This account has been suspended by the Super Admin.', status: 403 };
  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(user.id)]);
  const publicUser = toPublicUserWithPlan(user, plans, orders);
  const token = await createSessionToken(publicUser, meta);
  return { user: publicUser, token };
}

export async function updateUserProfile(
  userId: string,
  patch: { name?: unknown; jobTitle?: unknown; bio?: unknown; avatarUrl?: unknown; phone?: unknown }
): Promise<{ user: PublicUser } | { error: string; status: number }> {
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User not found.', status: 404 };

  const updates: Partial<RepoUser> = {};
  if (patch.name !== undefined) {
    const clean = typeof patch.name === 'string' ? patch.name.trim() : '';
    if (clean.length < 2 || clean.length > 80) {
      return { error: 'Display name must be between 2 and 80 characters.', status: 400 };
    }
    updates.name = clean;
  }
  if (patch.jobTitle !== undefined) {
    updates.jobTitle = typeof patch.jobTitle === 'string' ? patch.jobTitle.trim().slice(0, 80) : '';
  }
  if (patch.bio !== undefined) {
    updates.bio = typeof patch.bio === 'string' ? patch.bio.trim().slice(0, 320) : '';
  }
  if (patch.avatarUrl !== undefined) {
    const safeAvatar = sanitizeImageOrUrl(patch.avatarUrl, 550_000);
    if (safeAvatar === undefined) {
      return { error: 'Avatar must be a PNG/JPG/WEBP image or valid HTTP(S) URL under 400 KB.', status: 400 };
    }
    updates.avatarUrl = safeAvatar;
  }
  if (patch.phone !== undefined) {
    const raw = typeof patch.phone === 'string' ? patch.phone.trim() : '';
    if (!raw) {
      updates.phone = '';
      updates.phoneVerified = false;
    } else {
      const normalized = normalizePhoneNumber(raw);
      if (!normalized) {
        return { error: 'Enter a valid phone number (e.g. +97699112233 or 99112233).', status: 400 };
      }
      if (normalized !== user.phone) {
        updates.phone = normalized;
        updates.phoneVerified = false;
      }
    }
  }

  let updated: StoredUser;
  if (isPostgresActive()) {
    const row = await repoUpdateUserVersioned(userId, updates, user.version);
    if (!row) return { error: 'User not found.', status: 404 };
    updated = row;
    await appendAudit(updated.email, 'PROFILE_UPDATED', 'Updated profile details', updated.email);
  } else {
    Object.assign(user, updates);
    await appendAudit(user.email, 'PROFILE_UPDATED', 'Updated profile details', user.email);
    saveDevStore();
    updated = user;
  }

  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(userId)]);
  return { user: toPublicUserWithPlan(updated, plans, orders) };
}

export async function markPhoneVerifiedForUser(userId: string, verifiedPhone: string): Promise<PublicUser | null> {
  const user = await getStoredUserById(userId);
  if (!user) return null;

  let updated: StoredUser;
  if (isPostgresActive()) {
    const row = await repoUpdateUserVersioned(userId, { phone: verifiedPhone, phoneVerified: true }, user.version);
    if (!row) return null;
    updated = row;
    await appendAudit(updated.email, 'PHONE_VERIFIED', `Verified phone ${maskPhoneNumber(verifiedPhone)}`, updated.email);
  } else {
    user.phone = verifiedPhone;
    user.phoneVerified = true;
    await appendAudit(user.email, 'PHONE_VERIFIED', `Verified phone ${maskPhoneNumber(verifiedPhone)}`, user.email);
    saveDevStore();
    updated = user;
  }

  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(userId)]);
  return toPublicUserWithPlan(updated, plans, orders);
}

export async function updateUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { error: string; status: number }> {
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User not found.', status: 404 };
  if (!currentPassword || !verifyPassword(currentPassword, user.salt, user.passwordHash)) {
    return { error: 'Current password is incorrect.', status: 401 };
  }
  if (!newPassword || newPassword.length < 6 || newPassword.length > 128) {
    return { error: 'New password must be 6 to 128 characters.', status: 400 };
  }
  const { hash, salt } = hashPassword(newPassword);

  if (isPostgresActive()) {
    await repoUpdateUserVersioned(userId, { passwordHash: hash, salt }, user.version);
    await revokeAllUserSessions(userId);
    await appendAudit(user.email, 'PASSWORD_CHANGED', 'Updated account password', user.email);
    return { ok: true };
  }

  user.passwordHash = hash;
  user.salt = salt;
  await revokeAllUserSessions(userId);
  await appendAudit(user.email, 'PASSWORD_CHANGED', 'Updated account password', user.email);
  saveDevStore();
  return { ok: true };
}

export async function beginTwoFactorSetup(
  userId: string
): Promise<{ secret: string; otpauthUri: string; issuer: string } | { error: string; status: number }> {
  const settings = await getPlatformSettings();
  if (settings.twoFactorAuthEnabled === false) {
    return { error: 'Two-factor authentication is currently disabled by Super Admin.', status: 403 };
  }
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User not found.', status: 404 };
  const issuer = settings.websiteSettings?.platformName || 'A2U';
  const secret = generateTotpSecret();
  const pending = sealUserSecret(secret);

  if (isPostgresActive()) {
    await repoUpdateUserVersioned(userId, { pendingTotpSecretEncrypted: pending }, user.version);
  } else {
    user.pendingTotpSecretEncrypted = pending;
    saveDevStore();
  }
  return {
    secret,
    issuer,
    otpauthUri: buildOtpAuthUri(user.email, issuer, secret),
  };
}

export async function confirmTwoFactorSetup(
  userId: string,
  code: string
): Promise<{ user: PublicUser; recoveryCodes: string[] } | { error: string; status: number }> {
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User not found.', status: 404 };
  if (!user.pendingTotpSecretEncrypted) {
    return { error: 'No pending authenticator setup found. Generate a new setup key first.', status: 400 };
  }
  const secret = openUserSecret(user.pendingTotpSecretEncrypted);
  if (!secret || !verifyTotpCode(secret, code)) {
    return { error: 'Invalid 6-digit code from your authenticator app.', status: 400 };
  }
  const recoveryCodes = generateRecoveryCodes(6);
  const hashes = recoveryCodes.map(hashRecoveryCode);

  let updated: StoredUser;
  if (isPostgresActive()) {
    const row = await repoUpdateUserVersioned(
      userId,
      {
        totpSecretEncrypted: user.pendingTotpSecretEncrypted,
        pendingTotpSecretEncrypted: undefined,
        twoFactorEnabled: true,
        recoveryCodeHashes: hashes,
      },
      user.version
    );
    if (!row) return { error: 'User not found.', status: 404 };
    updated = row;
    await appendAudit(user.email, '2FA_ENABLED', 'Enabled TOTP two-factor authenticator', user.email);
  } else {
    user.totpSecretEncrypted = user.pendingTotpSecretEncrypted;
    delete user.pendingTotpSecretEncrypted;
    user.twoFactorEnabled = true;
    user.recoveryCodeHashes = hashes;
    await appendAudit(user.email, '2FA_ENABLED', 'Enabled TOTP two-factor authenticator', user.email);
    saveDevStore();
    updated = user;
  }

  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(userId)]);
  return { user: toPublicUserWithPlan(updated, plans, orders), recoveryCodes };
}

export async function disableTwoFactor(
  userId: string,
  verification: { password?: string; code?: string }
): Promise<{ user: PublicUser } | { error: string; status: number }> {
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User not found.', status: 404 };
  const validPassword = verification.password ? verifyPassword(verification.password, user.salt, user.passwordHash) : false;
  const validCode = verification.code ? await verifyUserTotpOrRecovery(userId, verification.code) : false;
  if (!validPassword && !validCode) {
    return { error: 'Enter your current password or a valid 6-digit authenticator code.', status: 401 };
  }

  let updated: StoredUser;
  if (isPostgresActive()) {
    const row = await repoUpdateUserVersioned(
      userId,
      {
        twoFactorEnabled: false,
        totpSecretEncrypted: undefined,
        pendingTotpSecretEncrypted: undefined,
        recoveryCodeHashes: [],
      }
    );
    if (!row) return { error: 'User not found.', status: 404 };
    updated = row;
    await appendAudit(user.email, '2FA_DISABLED', 'Disabled TOTP two-factor authenticator', user.email);
  } else {
    user.twoFactorEnabled = false;
    delete user.totpSecretEncrypted;
    delete user.pendingTotpSecretEncrypted;
    delete user.recoveryCodeHashes;
    await appendAudit(user.email, '2FA_DISABLED', 'Disabled TOTP two-factor authenticator', user.email);
    saveDevStore();
    updated = user;
  }

  const [plans, orders] = await Promise.all([getUsagePlans(), getBillingOrders(userId)]);
  return { user: toPublicUserWithPlan(updated, plans, orders) };
}

export async function verifyUserTotpOrRecovery(userId: string, rawCode: string): Promise<boolean> {
  const user = await getStoredUserById(userId);
  if (!user || !user.twoFactorEnabled || !user.totpSecretEncrypted) return false;
  const secret = openUserSecret(user.totpSecretEncrypted);
  if (secret && verifyTotpCode(secret, rawCode)) return true;

  const hashes = user.recoveryCodeHashes || [];
  const candidateHash = hashRecoveryCode(rawCode);
  const idx = hashes.findIndex((h) => h === candidateHash);
  if (idx !== -1) {
    const remaining = hashes.filter((_, i) => i !== idx);
    if (isPostgresActive()) {
      await repoUpdateUserVersioned(userId, { recoveryCodeHashes: remaining }, user.version);
    } else {
      user.recoveryCodeHashes = remaining;
      saveDevStore();
    }
    await appendAudit(user.email, '2FA_RECOVERY_USED', 'Used one-time recovery code to sign in', user.email);
    return true;
  }
  return false;
}

export async function claimSuperAdminAccess(
  userId: string,
  passcode?: string,
  meta?: { userAgent?: string; ipAddress?: string }
): Promise<{ user: PublicUser; token: string } | { error: string; status: number }> {
  const user = await getStoredUserById(userId);
  if (!user) return { error: 'User not found.', status: 404 };

  const bootstrapToken = (process.env.ADMIN_BOOTSTRAP_TOKEN || process.env.ADMIN_PASSCODE || '').trim();
  if (process.env.NODE_ENV === 'production' && !bootstrapToken) {
    return {
      error: 'Super Admin bootstrap requires ADMIN_BOOTSTRAP_TOKEN to be configured on the server.',
      status: 403,
    };
  }

  if (bootstrapToken) {
    const provided = Buffer.from(String(passcode || ''));
    const expected = Buffer.from(bootstrapToken);
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return { error: 'Invalid Super Admin bootstrap token.', status: 403 };
    }
  } else {
    const superAdminCount = isPostgresActive()
      ? await repoCountSuperAdmins()
      : ensureDevStoreLoaded().users.filter((u) => u.role === 'super_admin').length;
    if (superAdminCount > 0 && user.role !== 'super_admin') {
      return { error: 'A Super Admin has already been claimed for this workspace.', status: 403 };
    }
  }

  let promoted: StoredUser;
  if (isPostgresActive()) {
    const res = await repoBootstrapSuperAdmin(userId, {
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorEmail: user.email,
      action: 'SUPER_ADMIN_CLAIMED',
      target: user.email,
      details: 'User elevated to Super Admin',
    });
    if (!res.ok) {
      return {
        error: res.reason === 'not_found' ? 'User not found.' : 'A Super Admin already exists for this platform.',
        status: res.reason === 'not_found' ? 404 : 403,
      };
    }
    promoted = res.user;
  } else {
    const store = ensureDevStoreLoaded();
    if (store.users.some((u) => u.role === 'super_admin' && u.id !== userId)) {
      return { error: 'A Super Admin has already been claimed for this workspace.', status: 403 };
    }
    user.role = 'super_admin';
    delete user.plan;
    delete user.customLimits;
    await appendAudit(user.email, 'SUPER_ADMIN_CLAIMED', 'User elevated to Super Admin', user.email);
    saveDevStore();
    promoted = user;
  }

  const publicUser = toPublicUserWithPlan(promoted, [], []);
  const token = await createSessionToken(publicUser, meta);
  return { user: publicUser, token };
}

// ---------------- Plans, Languages & Platform Settings Mutations ----------------

export async function setLocalTestPlan(userId: string, planId: unknown) {
  if (!isLocalPlanTesting()) return { error: 'Local plan testing is unavailable.', status: 404 };
  const user = await getStoredUserById(userId);
  if (!user || user.role === 'super_admin') {
    return { error: 'Sign in with a Member account to test plan limits.', status: 403 };
  }
  const plans = await getUsagePlans();
  if (planId === null) localTestPlans.delete(userId);
  else {
    const plan = plans.find(({ id }) => id === planId);
    if (!plan) return { error: 'Choose an available usage plan.', status: 400 };
    localTestPlans.set(userId, plan.id);
  }
  const orders = await getBillingOrders(userId);
  const eff = computeEffectivePlanAndLimits(user, plans, orders);
  return { plan: eff.planDef, limits: eff.limits, testing: planId !== null };
}

export async function chooseFreePlan(userId: string, planId: unknown) {
  const [user, plans, orders] = await Promise.all([
    getStoredUserById(userId),
    getUsagePlans(),
    getBillingOrders(userId),
  ]);
  const plan = plans.find(({ id, monthlyPriceUsd }) => id === planId && monthlyPriceUsd === 0);
  if (!user || user.role === 'super_admin') {
    return { error: 'This account does not need a usage plan.', status: 403 };
  }
  if (!plan) return { error: 'Select a free usage plan.', status: 400 };

  if (isPostgresActive()) {
    await repoUpdateUserVersioned(userId, { plan: plan.id, customLimits: undefined }, user.version);
  } else {
    const previous = user.plan;
    const previousLimits = user.customLimits;
    user.plan = plan.id;
    delete user.customLimits;
    if (!saveDevStore()) {
      user.plan = previous;
      user.customLimits = previousLimits;
      return { error: 'Could not save the free plan.', status: 503 };
    }
  }
  return { plan: plan.name, startsAfter: findPaidAccessOrder(orders)?.accessExpiresAt };
}

export async function savePreferredLocale(userId: string, locale: unknown): Promise<boolean> {
  const [user, languages] = await Promise.all([getStoredUserById(userId), getWorkspaceLanguages()]);
  if (!user || !languages.some(({ code }) => code === locale)) return false;

  if (isPostgresActive()) {
    await repoUpdateUserVersioned(userId, { preferredLocale: String(locale) }, user.version);
    return true;
  }
  user.preferredLocale = String(locale);
  saveDevStore();
  return true;
}

export async function saveUsagePlan(actorEmail: string, input: Partial<UsagePlanDefinition>) {
  const { id, name, audience, description, monthlyPriceUsd, priceMnt, yearlyEnabled, yearlyDiscountPercent, limits, supportTier = 'standard' } = input;
  if (!['none', 'standard', 'priority'].includes(supportTier)) return { error: 'Choose a valid support tier.' };
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(id)) {
    return { error: 'Choose a plan ID using 2–32 lowercase letters, digits or hyphens.' };
  }
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80 ||
    typeof audience !== 'string' ||
    audience.length > 120 ||
    typeof description !== 'string' ||
    description.length > 500 ||
    typeof monthlyPriceUsd !== 'number' ||
    !Number.isFinite(monthlyPriceUsd) ||
    monthlyPriceUsd < 0 ||
    monthlyPriceUsd > 1000000 ||
    Math.round(monthlyPriceUsd * 100) / 100 !== monthlyPriceUsd
  ) {
    return { error: 'Enter a valid name, audience, description and monthly price.' };
  }
  if (
    (yearlyEnabled !== undefined && typeof yearlyEnabled !== 'boolean') ||
    (yearlyDiscountPercent !== undefined &&
      (!Number.isInteger(yearlyDiscountPercent) || yearlyDiscountPercent < 0 || yearlyDiscountPercent > MAX_YEARLY_DISCOUNT))
  ) {
    return { error: `Enter a yearly discount between 0 and ${MAX_YEARLY_DISCOUNT}%.` };
  }
  if (priceMnt !== undefined && (!Number.isSafeInteger(priceMnt) || priceMnt < 10 || priceMnt > 1000000000 || monthlyPriceUsd === 0)) {
    return { error: 'Set a whole MNT price of at least ₮10 on a paid plan, or leave it blank.' };
  }
  if (
    !limits ||
    !(['maxWorkflows', 'maxPublishedWorkflows', 'dailyExecutionsLimit', 'dailyAiRequestsLimit', 'monthlyAiTokensLimit', 'minScheduleIntervalSeconds'] as const).every(
      (key) => Number.isSafeInteger(limits[key]) && limits[key] >= (key === 'minScheduleIntervalSeconds' ? 10 : 1)
    ) ||
    (limits.dailyJavaScriptExecutionsLimit !== undefined && (!Number.isSafeInteger(limits.dailyJavaScriptExecutionsLimit) || limits.dailyJavaScriptExecutionsLimit < 0 || limits.dailyJavaScriptExecutionsLimit > 100000)) ||
    limits.maxPublishedWorkflows > limits.maxWorkflows
  ) {
    return {
      error: 'Enter positive whole limits, at least 10 seconds between runs, and no more published than total workflows.',
    };
  }

  const plan: UsagePlanDefinition = {
    id,
    name: name.trim(),
    audience: audience.trim(),
    description: description.trim(),
    monthlyPriceUsd,
    priceMnt,
    yearlyEnabled,
    yearlyDiscountPercent,
    supportTier,
    limits: { ...resolvePlanLimits('free', limits), dailyJavaScriptExecutionsLimit: Math.min(limits.dailyJavaScriptExecutionsLimit || limits.dailyExecutionsLimit, 100000) },
  };

  const settings = await getPlatformSettings();
  const nextSettings: PlatformModuleSettings = {
    ...settings,
    customPlans: [...(settings.customPlans ?? []).filter((entry) => entry.id !== id), plan],
    removedPlanIds: settings.removedPlanIds?.filter((removed) => removed !== id),
    updatedAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    await repoSavePlatformState(
      { platformSettings: nextSettings as unknown as Record<string, unknown> },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'USAGE_PLAN_SAVED',
        target: id,
        details: `Saved usage plan ${plan.name}`,
      }
    );
  } else {
    const store = ensureDevStoreLoaded();
    store.platformSettings = nextSettings;
    await appendAudit(actorEmail, 'USAGE_PLAN_SAVED', `Saved usage plan ${plan.name}`, id);
    saveDevStore();
  }
  return { plan, settings: nextSettings };
}

export async function removeUsagePlan(actorEmail: string, id: string, replacementId: unknown) {
  const plans = await getUsagePlans();
  const remaining = plans.filter((plan) => plan.id !== id);
  if (!plans.some((plan) => plan.id === id)) return { error: 'Plan not found.', status: 404 };
  if (remaining.length === 0) return { error: 'Keep at least one usage plan.', status: 409 };

  const defaultPlanId = resolveDefaultPlan(plans).id;
  const users = isPostgresActive() ? await repoListUsers() : ensureDevStoreLoaded().users;
  const assigned = users.filter((user) => user.role !== 'super_admin' && (user.plan ?? defaultPlanId) === id);
  const replacement = remaining.find((plan) => plan.id === replacementId);
  if (assigned.length && !replacement) {
    return { error: 'Choose a replacement plan for assigned users.', status: 409 };
  }

  const settings = await getPlatformSettings();
  const nextSettings: PlatformModuleSettings = {
    ...settings,
    customPlans: settings.customPlans?.filter((plan) => plan.id !== id),
    removedPlanIds: [...(settings.removedPlanIds ?? []), id],
    updatedAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    if (replacement && assigned.length > 0) {
      await repoReassignPlanUsers(id, replacement.id, defaultPlanId);
    }
    await repoSavePlatformState(
      { platformSettings: nextSettings as unknown as Record<string, unknown> },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'USAGE_PLAN_REMOVED',
        target: id,
        details: `Removed ${id}; reassigned ${assigned.length} user(s)`,
      }
    );
  } else {
    if (replacement) assigned.forEach((user) => { user.plan = replacement.id; });
    const store = ensureDevStoreLoaded();
    store.platformSettings = nextSettings;
    await appendAudit(actorEmail, 'USAGE_PLAN_REMOVED', `Removed ${id}; reassigned ${assigned.length} user(s)`, id);
    saveDevStore();
  }
  return { settings: nextSettings };
}

export const WORKSPACE_LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/;

export async function saveWorkspaceLanguage(actorEmail: string, input: Partial<WorkspaceLanguage>) {
  const { code, englishName, nativeName, translations } = input;
  if (typeof code !== 'string' || !WORKSPACE_LANGUAGE_CODE.test(code)) {
    return { error: 'Choose a language code such as ja or pt-br.' };
  }
  if (
    typeof englishName !== 'string' ||
    !englishName.trim() ||
    englishName.length > 80 ||
    typeof nativeName !== 'string' ||
    !nativeName.trim() ||
    nativeName.length > 80
  ) {
    return { error: 'Enter the English and native names of the language.' };
  }
  if (
    translations &&
    (typeof translations !== 'object' ||
      Array.isArray(translations) ||
      Object.entries(translations).some(
        ([key, value]) =>
          !Object.hasOwn(STATIC_TRANSLATIONS.en, key) ||
          typeof value !== 'string' ||
          !value.trim() ||
          value.length > 1200
      ))
  ) {
    return { error: 'Use existing interface translation keys and non-empty text values of up to 1,200 characters.' };
  }

  const language: WorkspaceLanguage = {
    code,
    englishName: englishName.trim(),
    nativeName: nativeName.trim(),
    short: code.toUpperCase(),
    translations,
  };
  const settings = await getPlatformSettings();
  const nextSettings: PlatformModuleSettings = {
    ...settings,
    customLanguages: [...(settings.customLanguages ?? []).filter((entry) => entry.code !== code), language],
    removedLanguageCodes: settings.removedLanguageCodes?.filter((removed) => removed !== code),
    updatedAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    await repoSavePlatformState(
      { platformSettings: nextSettings as unknown as Record<string, unknown> },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'LANGUAGE_SAVED',
        target: code,
        details: `Saved language ${language.englishName}`,
      }
    );
  } else {
    const store = ensureDevStoreLoaded();
    store.platformSettings = nextSettings;
    await appendAudit(actorEmail, 'LANGUAGE_SAVED', `Saved language ${language.englishName}`, code);
    saveDevStore();
  }
  return { language, settings: nextSettings };
}

export async function removeWorkspaceLanguage(actorEmail: string, code: string) {
  const languages = await getWorkspaceLanguages();
  if (!languages.some((language) => language.code === code)) return { error: 'Language not found.', status: 404 };
  const remaining = languages.filter((language) => language.code !== code);
  if (remaining.length === 0) return { error: 'Keep at least one workspace language.', status: 409 };

  const settings = await getPlatformSettings();
  const nextDefaultLang = settings.defaultLanguage === code ? remaining[0].code : settings.defaultLanguage;
  const nextSettings: PlatformModuleSettings = {
    ...settings,
    customLanguages: settings.customLanguages?.filter((language) => language.code !== code),
    removedLanguageCodes: [...(settings.removedLanguageCodes ?? []), code],
    defaultLanguage: nextDefaultLang,
    updatedAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    await repoReassignLanguageUsers(code, nextDefaultLang);
    await repoSavePlatformState(
      { platformSettings: nextSettings as unknown as Record<string, unknown> },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'LANGUAGE_REMOVED',
        target: code,
        details: `Removed language ${code}`,
      }
    );
  } else {
    const store = ensureDevStoreLoaded();
    store.platformSettings = nextSettings;
    store.users.forEach((user) => {
      if (user.preferredLocale === code) user.preferredLocale = nextDefaultLang;
    });
    await appendAudit(actorEmail, 'LANGUAGE_REMOVED', `Removed language ${code}`, code);
    saveDevStore();
  }
  return { settings: nextSettings };
}

export async function updatePlatformSettings(
  actorEmail: string,
  patch: Partial<PlatformModuleSettings>
): Promise<PlatformModuleSettings> {
  const [current, languages] = await Promise.all([getPlatformSettings(), getWorkspaceLanguages()]);

  let nextDisabledConnectors = current.disabledConnectorTypes ?? [];
  if (Array.isArray(patch.disabledConnectorTypes)) {
    nextDisabledConnectors = [
      ...new Set(
        patch.disabledConnectorTypes.filter(
          (t): t is string => typeof t === 'string' && Boolean(NODE_CATALOG_MAP[t as keyof typeof NODE_CATALOG_MAP])
        )
      ),
    ];
  }

  let nextWebsite = current.websiteSettings ?? defaultWebsiteSettings();
  if (patch.websiteSettings && typeof patch.websiteSettings === 'object') {
    const w = patch.websiteSettings;
    const cleanText = (val: unknown, fallback: string, maxLen: number) =>
      typeof val === 'string' ? val.trim().slice(0, maxLen) : fallback;
    const cleanImg = (val: unknown, fallback: string) => {
      if (val === undefined) return fallback;
      const sanitized = sanitizeImageOrUrl(val);
      return sanitized !== undefined ? sanitized : fallback;
    };
    const nextHighlights = Array.isArray(w.aboutHighlights)
      ? w.aboutHighlights
          .slice(0, 6)
          .map((item) => ({
            title: cleanText((item as { title?: unknown })?.title, '', 90),
            description: cleanText((item as { description?: unknown })?.description, '', 320),
          }))
          .filter((item) => item.title || item.description)
      : nextWebsite.aboutHighlights;
    nextWebsite = {
      ...nextWebsite,
      platformName: cleanText(w.platformName, nextWebsite.platformName, 60) || 'A2U',
      siteTitle: cleanText(w.siteTitle, nextWebsite.siteTitle, 120) || 'A2U — Visual Workflow Automation',
      logoUrl: cleanImg(w.logoUrl, nextWebsite.logoUrl),
      logoLightUrl: cleanImg(w.logoLightUrl, nextWebsite.logoLightUrl ?? ''),
      logoDarkUrl: cleanImg(w.logoDarkUrl, nextWebsite.logoDarkUrl ?? ''),
      faviconUrl: cleanImg(w.faviconUrl, nextWebsite.faviconUrl),
      heroImageUrl: cleanImg(w.heroImageUrl, nextWebsite.heroImageUrl),
      pipelineImageUrl: cleanImg(w.pipelineImageUrl, nextWebsite.pipelineImageUrl),
      seoDescription: cleanText(w.seoDescription, nextWebsite.seoDescription, 320),
      seoKeywords: cleanText(w.seoKeywords, nextWebsite.seoKeywords, 240),
      ogImageUrl: cleanImg(w.ogImageUrl, nextWebsite.ogImageUrl),
      contactEmail: cleanText(w.contactEmail, nextWebsite.contactEmail, 160),
      contactPhone: cleanText(w.contactPhone, nextWebsite.contactPhone, 60),
      contactAddress: cleanText(w.contactAddress, nextWebsite.contactAddress, 200),
      footerText: cleanText(w.footerText, nextWebsite.footerText, 160),
      companyMission: cleanText(w.companyMission, nextWebsite.companyMission, 280),
      aboutHeadline: cleanText(w.aboutHeadline, nextWebsite.aboutHeadline, 180),
      aboutSubtitle: cleanText(w.aboutSubtitle, nextWebsite.aboutSubtitle, 320),
      aboutStory: cleanText(w.aboutStory, nextWebsite.aboutStory, 3000),
      aboutFoundedYear: cleanText(w.aboutFoundedYear, nextWebsite.aboutFoundedYear, 20),
      aboutHeadquarters: cleanText(w.aboutHeadquarters, nextWebsite.aboutHeadquarters, 120),
      aboutTeamNote: cleanText(w.aboutTeamNote, nextWebsite.aboutTeamNote, 360),
      aboutImageUrl: cleanImg(w.aboutImageUrl, nextWebsite.aboutImageUrl),
      aboutHighlights: nextHighlights,
      showLogo: typeof w.showLogo === 'boolean' ? w.showLogo : nextWebsite.showLogo,
      showFavicon: typeof w.showFavicon === 'boolean' ? w.showFavicon : nextWebsite.showFavicon,
      showHeroImage: typeof w.showHeroImage === 'boolean' ? w.showHeroImage : nextWebsite.showHeroImage,
      showPipelineImage: typeof w.showPipelineImage === 'boolean' ? w.showPipelineImage : nextWebsite.showPipelineImage,
      showSeoMeta: typeof w.showSeoMeta === 'boolean' ? w.showSeoMeta : nextWebsite.showSeoMeta,
      showContactInfo: typeof w.showContactInfo === 'boolean' ? w.showContactInfo : nextWebsite.showContactInfo,
      showCompanyMission: typeof w.showCompanyMission === 'boolean' ? w.showCompanyMission : nextWebsite.showCompanyMission,
      showAboutPage: typeof w.showAboutPage === 'boolean' ? w.showAboutPage : nextWebsite.showAboutPage,
      showAboutImage: typeof w.showAboutImage === 'boolean' ? w.showAboutImage : nextWebsite.showAboutImage,
      showMetrics: typeof w.showMetrics === 'boolean' ? w.showMetrics : nextWebsite.showMetrics,
      showCapabilities: typeof w.showCapabilities === 'boolean' ? w.showCapabilities : nextWebsite.showCapabilities,
      showIntegrations: typeof w.showIntegrations === 'boolean' ? w.showIntegrations : nextWebsite.showIntegrations,
      showPlans: typeof w.showPlans === 'boolean' ? w.showPlans : nextWebsite.showPlans,
      showLanguageSwitcher:
        typeof w.showLanguageSwitcher === 'boolean' ? w.showLanguageSwitcher : nextWebsite.showLanguageSwitcher,
    };
  }

  let nextSms = current.smsVerification ?? defaultSmsVerificationConfig();
  if (patch.smsVerification && typeof patch.smsVerification === 'object') {
    const s = patch.smsVerification;
    nextSms = {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : nextSms.enabled,
      provider: s.provider === 'twilio' || s.provider === 'verify_mn' ? s.provider : nextSms.provider,
      requireOnRegister: typeof s.requireOnRegister === 'boolean' ? s.requireOnRegister : nextSms.requireOnRegister,
      requireOnLogin: typeof s.requireOnLogin === 'boolean' ? s.requireOnLogin : nextSms.requireOnLogin,
      senderName: typeof s.senderName === 'string' ? s.senderName.trim().slice(0, 32) : nextSms.senderName,
      verifyMnBaseUrl:
        typeof s.verifyMnBaseUrl === 'string' && s.verifyMnBaseUrl.trim()
          ? s.verifyMnBaseUrl.trim().slice(0, 240)
          : nextSms.verifyMnBaseUrl,
      twilioVerifyServiceSid:
        typeof s.twilioVerifyServiceSid === 'string'
          ? s.twilioVerifyServiceSid.trim().slice(0, 64)
          : nextSms.twilioVerifyServiceSid,
    };
  }

  let nextSupportEmail = current.supportEmailNotification ?? defaultSupportEmailConfig();
  if (patch.supportEmailNotification && typeof patch.supportEmailNotification === 'object') {
    const se = patch.supportEmailNotification;
    const rawPort = Number(se.smtpPort);
    nextSupportEmail = {
      enabled: typeof se.enabled === 'boolean' ? se.enabled : nextSupportEmail.enabled,
      recipientEmails:
        typeof se.recipientEmails === 'string' ? se.recipientEmails.trim().slice(0, 500) : nextSupportEmail.recipientEmails,
      notifyOnNewTicket:
        typeof se.notifyOnNewTicket === 'boolean' ? se.notifyOnNewTicket : nextSupportEmail.notifyOnNewTicket,
      notifyOnCustomerReply:
        typeof se.notifyOnCustomerReply === 'boolean'
          ? se.notifyOnCustomerReply
          : nextSupportEmail.notifyOnCustomerReply,
      smtpHost: typeof se.smtpHost === 'string' ? se.smtpHost.trim().slice(0, 180) : nextSupportEmail.smtpHost,
      smtpPort:
        Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535
          ? Math.round(rawPort)
          : nextSupportEmail.smtpPort || 587,
      smtpSecure: typeof se.smtpSecure === 'boolean' ? se.smtpSecure : nextSupportEmail.smtpSecure,
      smtpUser: typeof se.smtpUser === 'string' ? se.smtpUser.trim().slice(0, 180) : nextSupportEmail.smtpUser,
      fromEmail: typeof se.fromEmail === 'string' ? se.fromEmail.trim().slice(0, 180) : nextSupportEmail.fromEmail,
      fromName:
        typeof se.fromName === 'string' && se.fromName.trim()
          ? se.fromName.trim().slice(0, 80)
          : nextSupportEmail.fromName || 'A2U Support Inbox',
    };
  }

  const booleanKeys = [
    'registrationEnabled',
    'manualRunsEnabled',
    'httpProxyEnabled',
    'insightsCsvEnabled',
    'aiWorkflowBuilderEnabled',
    'ssrfProtectionEnabled',
    'strictWebhookSecretEnabled',
    'twoFactorAuthEnabled',
    'codeNodeEnabled',
    'realtimeSchedulerEnabled',
    'webhookIngestionEnabled',
    'aiErrorFixerEnabled',
    'autoTranslationEnabled',
    'maintenanceMode',
  ] as const;

  const next: PlatformModuleSettings = {
    ...current,
    ...Object.fromEntries(booleanKeys.filter((k) => typeof patch[k] === 'boolean').map((k) => [k, patch[k]])),
    codeNodeEnabled:
      runnerConfigured() &&
      (typeof patch.codeNodeEnabled === 'boolean' ? patch.codeNodeEnabled : current.codeNodeEnabled === true),
    ...(patch.defaultLanguage && languages.some(({ code }) => code === patch.defaultLanguage)
      ? { defaultLanguage: patch.defaultLanguage }
      : {}),
    disabledConnectorTypes: nextDisabledConnectors,
    websiteSettings: nextWebsite,
    smsVerification: nextSms,
    supportEmailNotification: nextSupportEmail,
    enabledCategories: {
      ...current.enabledCategories,
      ...(patch.enabledCategories && typeof patch.enabledCategories === 'object' ? patch.enabledCategories : {}),
    },
    updatedAt: new Date().toISOString(),
  };

  if (isPostgresActive()) {
    await repoSavePlatformState(
      { platformSettings: next as unknown as Record<string, unknown> },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'SETTINGS_UPDATED',
        details: 'Updated platform module, branding, or security settings',
      }
    );
  } else {
    const store = ensureDevStoreLoaded();
    store.platformSettings = next;
    await appendAudit(actorEmail, 'SETTINGS_UPDATED', 'Updated platform module, branding, or security settings');
    saveDevStore();
  }

  return {
    ...next,
    smsVerification: await getSmsVerificationAdminState(),
    supportEmailNotification: await getSupportEmailAdminState(),
  };
}

// ---------------- Insights & Admin Overview ----------------

export async function getInsightsSummary(requestingUser: PublicUser) {
  const [storedMe, plans, meOrders, meWs] = await Promise.all([
    getStoredUserById(requestingUser.id),
    getUsagePlans(),
    getBillingOrders(requestingUser.id),
    getOrCreateWorkspace(requestingUser.id, false),
  ]);
  const myUsage = ensureUserUsage(meWs);
  const myEffective = storedMe
    ? computeEffectivePlanAndLimits(storedMe, plans, meOrders)
    : { plan: 'free' as UsagePlanId, planDef: resolveDefaultPlan(plans), limits: resolvePlanLimits('free') };

  const isSuperAdmin = requestingUser.role === 'super_admin';
  const visibleUsers = isSuperAdmin
    ? isPostgresActive()
      ? await repoListUsers()
      : ensureDevStoreLoaded().users
    : storedMe
      ? [storedMe]
      : [];

  let pgStats: Awaited<ReturnType<typeof repoGetAdminAggregateStats>> | null = null;
  let allOrdersByUser = new Map<string, BillingOrder[]>();
  if (isSuperAdmin && isPostgresActive()) {
    const [stats, allOrders] = await Promise.all([repoGetAdminAggregateStats(), getBillingOrders()]);
    pgStats = stats;
    for (const o of allOrders) {
      const arr = allOrdersByUser.get(o.userId) ?? [];
      arr.push(o);
      allOrdersByUser.set(o.userId, arr);
    }
  } else if (isSuperAdmin) {
    for (const o of ensureDevStoreLoaded().billingOrders) {
      const arr = allOrdersByUser.get(o.userId) ?? [];
      arr.push(o);
      allOrdersByUser.set(o.userId, arr);
    }
  }

  const creators = await Promise.all(
    visibleUsers.map(async (u) => {
      const uOrders = u.id === requestingUser.id ? meOrders : allOrdersByUser.get(u.id) ?? [];
      const { plan, limits } = computeEffectivePlanAndLimits(u, plans, uOrders);
      let workflows: ServerWorkflow[] = [];
      let executions: ServerExecutionRecord[] = [];
      let usage = emptyUsageCounters();

      if (u.id === requestingUser.id) {
        workflows = meWs.workflows;
        executions = meWs.executions;
        usage = myUsage;
      } else if (pgStats) {
        workflows = (pgStats.workflowsByUser.get(u.id) ?? []) as ServerWorkflow[];
        executions = (pgStats.executionsByUser.get(u.id) ?? []) as unknown as ServerExecutionRecord[];
        usage = pgStats.usageByUser.get(u.id) ?? emptyUsageCounters();
      } else {
        const ws = await getOrCreateWorkspace(u.id, false);
        workflows = ws.workflows;
        executions = ws.executions;
        usage = ensureUserUsage(ws);
      }

      const lastExec = executions[0]?.startedAt;
      const lastWf = workflows.reduce<string | undefined>((latest, wf) => {
        if (!latest || wf.updatedAt > latest) return wf.updatedAt;
        return latest;
      }, undefined);
      const lastActiveAt =
        lastExec && lastWf ? (lastExec > lastWf ? lastExec : lastWf) : lastExec || lastWf;

      return {
        userId: u.id,
        name: u.name,
        email: u.email,
        role: u.role || 'member',
        status: isSuspended(u) ? 'suspended' : 'active',
        plan,
        limits,
        usage,
        workflowCount: workflows.length,
        publishedCount: workflows.filter((w) => w.active).length,
        totalExecutions: executions.length,
        errorCount: executions.filter((e) => e.status === 'error').length,
        lastActiveAt,
        createdAt: u.createdAt,
      };
    })
  );

  return {
    currentUser: storedMe ? toPublicUserWithPlan(storedMe, plans, meOrders) : requestingUser,
    currentPlan: myEffective.plan,
    limits: myEffective.limits,
    usage: myUsage,
    plans: isSuperAdmin ? plans : [myEffective.planDef ?? resolveDefaultPlan(plans)],
    creators,
  };
}

export async function changeUserPlan(
  actor: PublicUser,
  targetUserId: string,
  plan: UsagePlanId,
  customLimits?: Partial<PlanLimits>
): Promise<{ user: PublicUser; limits: PlanLimits } | { error: string; status: number }> {
  if (actor.role !== 'super_admin') return { error: 'Only Super Admin can change usage plans.', status: 403 };
  const plans = await getUsagePlans();
  if (!plans.some((entry) => entry.id === plan)) {
    return { error: 'Invalid usage plan tier.', status: 400 };
  }
  const target = await getStoredUserById(targetUserId);
  if (!target) return { error: 'User not found.', status: 404 };
  if (target.role === 'super_admin') {
    return { error: 'Super Admins have unlimited access without a usage plan.', status: 409 };
  }

  let updated: StoredUser;
  if (isPostgresActive()) {
    const row = await repoUpdateUserVersioned(
      targetUserId,
      {
        plan,
        ...(customLimits && typeof customLimits === 'object' ? { customLimits } : {}),
      },
      target.version
    );
    if (!row) return { error: 'User not found.', status: 404 };
    updated = row;
    await appendAudit(
      actor.email,
      'PLAN_UPDATED',
      `Assigned ${plan.toUpperCase()} usage limits plan to ${target.name}`,
      target.email
    );
  } else {
    target.plan = plan;
    if (customLimits && typeof customLimits === 'object') target.customLimits = customLimits;
    await appendAudit(
      actor.email,
      'PLAN_UPDATED',
      `Assigned ${plan.toUpperCase()} usage limits plan to ${target.name}`,
      target.email
    );
    saveDevStore();
    updated = target;
  }

  const orders = await getBillingOrders(targetUserId);
  const effective = computeEffectivePlanAndLimits(updated, plans, orders);
  return { user: toPublicUserWithPlan(updated, plans, orders), limits: effective.limits };
}

export async function getAdminOverview() {
  const [settings, plans, languages, allOrders, smsState, supportEmailState] = await Promise.all([
    getPlatformSettings(),
    getUsagePlans(),
    getWorkspaceLanguages(),
    getBillingOrders(),
    getSmsVerificationAdminState(),
    getSupportEmailAdminState(),
  ]);

  const ordersByUser = new Map<string, BillingOrder[]>();
  for (const o of allOrders) {
    const arr = ordersByUser.get(o.userId) ?? [];
    arr.push(o);
    ordersByUser.set(o.userId, arr);
  }

  let users: StoredUser[] = [];
  let auditLogs: AdminAuditEntry[] = [];
  let translationCache: Record<string, Record<string, string>> = {};
  let workflowsByUser = new Map<string, ServerWorkflow[]>();
  let executionsByUser = new Map<string, ServerExecutionRecord[]>();
  let credentialCountsByUser = new Map<string, number>();
  let usageByUser = new Map<string, UserUsageCounters>();

  if (isPostgresActive()) {
    const [pgUsers, pgAudit, pgPlatform, pgStats] = await Promise.all([
      repoListUsers(),
      repoListAuditLogs(60),
      repoGetPlatformState(),
      repoGetAdminAggregateStats(),
    ]);
    users = pgUsers;
    auditLogs = pgAudit;
    translationCache = pgPlatform.translationCache;
    workflowsByUser = pgStats.workflowsByUser as Map<string, ServerWorkflow[]>;
    executionsByUser = pgStats.executionsByUser as unknown as Map<string, ServerExecutionRecord[]>;
    credentialCountsByUser = pgStats.credentialCountsByUser;
    usageByUser = pgStats.usageByUser;
  } else {
    const store = ensureDevStoreLoaded();
    users = store.users;
    auditLogs = store.adminAuditLogs.slice(0, 60);
    translationCache = store.translationCache || {};
    for (const u of users) {
      const ws = store.workspaces[u.id];
      if (!ws) continue;
      workflowsByUser.set(u.id, ws.workflows || []);
      executionsByUser.set(u.id, ws.executions || []);
      credentialCountsByUser.set(u.id, (ws.credentials || []).length);
      usageByUser.set(u.id, ensureUserUsage(ws));
    }
  }

  const usersSummary = users.map((u) => {
    const uOrders = ordersByUser.get(u.id) ?? [];
    const { plan, limits } = computeEffectivePlanAndLimits(u, plans, uOrders);
    const wfs = workflowsByUser.get(u.id) ?? [];
    const exs = executionsByUser.get(u.id) ?? [];
    const credCnt = credentialCountsByUser.get(u.id) ?? 0;
    const usage = usageByUser.get(u.id) ?? emptyUsageCounters();
    return {
      user: toPublicUserWithPlan(u, plans, uOrders),
      plan,
      limits,
      usage,
      workflowCount: wfs.length,
      publishedCount: wfs.filter((w) => w.active).length,
      executionCount: exs.length,
      errorCount: exs.filter((e) => e.status === 'error').length,
      credentialCount: credCnt,
    };
  });

  const globalWorkflows: {
    userId: string;
    ownerName: string;
    ownerEmail: string;
    workflow: ServerWorkflow;
  }[] = [];
  const globalExecutions: ServerExecutionRecord[] = [];
  let totalErrors = 0;

  for (const u of users) {
    for (const wf of workflowsByUser.get(u.id) ?? []) {
      globalWorkflows.push({
        userId: u.id,
        ownerName: u.name,
        ownerEmail: u.email,
        workflow: wf,
      });
    }
    for (const ex of executionsByUser.get(u.id) ?? []) {
      globalExecutions.push(ex);
      if (ex.status === 'error') totalErrors++;
    }
  }

  globalExecutions.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

  const translationCacheCounts: Record<string, number> = {};
  for (const [loc, dict] of Object.entries(translationCache)) {
    translationCacheCounts[loc] = Object.keys(dict || {}).length;
  }

  return {
    metrics: {
      totalUsers: users.length,
      activeUsers: users.filter((u) => !isSuspended(u)).length,
      totalWorkflows: globalWorkflows.length,
      publishedWorkflows: globalWorkflows.filter((g) => g.workflow.active).length,
      totalExecutions: globalExecutions.length,
      totalErrors,
      totalCredentials: usersSummary.reduce((s, u) => s + u.credentialCount, 0),
    },
    users: usersSummary,
    workflows: globalWorkflows,
    recentExecutions: globalExecutions.slice(0, 40),
    auditLogs,
    platformSettings: {
      ...settings,
      websiteSettings: settings.websiteSettings ?? defaultWebsiteSettings(),
      smsVerification: smsState,
      supportEmailNotification: supportEmailState,
    },
    plans,
    languages,
    translationCacheCounts,
  };
}

export async function adminUpdateUser(
  actor: PublicUser,
  targetUserId: string,
  patch: {
    role?: UserRole;
    status?: UserStatus;
    banHours?: unknown;
    name?: string;
    plan?: UsagePlanId;
    customLimits?: Partial<PlanLimits>;
  }
): Promise<{ user: PublicUser } | { error: string; status: number }> {
  const target = await getStoredUserById(targetUserId);
  if (!target) return { error: 'User not found.', status: 404 };

  if (target.id === actor.id) {
    if (patch.role && patch.role !== 'super_admin') {
      return { error: 'You cannot demote your own Super Admin account.', status: 400 };
    }
    if (patch.status === 'suspended') {
      return { error: 'You cannot suspend your own account.', status: 400 };
    }
  }

  if (
    patch.banHours != null &&
    (patch.status !== 'suspended' ||
      typeof patch.banHours !== 'number' ||
      !Number.isSafeInteger(patch.banHours) ||
      patch.banHours < 1 ||
      patch.banHours > 8760)
  ) {
    return { error: 'Choose 1–8760 hours or a permanent ban.', status: 400 };
  }

  if ((patch.role ?? target.role) === 'super_admin' && (patch.plan !== undefined || patch.customLimits !== undefined)) {
    return { error: 'Super Admins have unlimited access without a usage plan.', status: 409 };
  }

  const plans = await getUsagePlans();
  const updates: Partial<RepoUser> = {};
  if (patch.role && ['super_admin', 'admin', 'member'].includes(patch.role)) {
    updates.role = patch.role;
    if (patch.role === 'super_admin') {
      updates.plan = undefined;
      updates.customLimits = undefined;
    }
  }
  if (patch.status && ['active', 'suspended'].includes(patch.status)) {
    updates.status = patch.status;
    updates.suspendedUntil =
      patch.status === 'suspended' && typeof patch.banHours === 'number'
        ? new Date(Date.now() + patch.banHours * 3600000).toISOString()
        : undefined;
  }
  if (patch.plan && plans.some((entry) => entry.id === patch.plan)) {
    updates.plan = patch.plan;
  }
  if (patch.customLimits && typeof patch.customLimits === 'object') {
    updates.customLimits = patch.customLimits;
  }
  if (typeof patch.name === 'string' && patch.name.trim().length >= 2) {
    updates.name = patch.name.trim().slice(0, 80);
  }

  let updated: StoredUser;
  if (isPostgresActive()) {
    const row = await repoUpdateUserVersioned(targetUserId, updates, target.version);
    if (!row) return { error: 'User not found.', status: 404 };
    updated = row;
    if (updates.status === 'suspended' || (updates.role && updates.role !== target.role)) {
      await revokeAllUserSessions(targetUserId);
    }
  } else {
    const store = ensureDevStoreLoaded();
    const previous = { ...target };
    Object.assign(target, updates);
    if (updates.role === 'super_admin') {
      delete target.plan;
      delete target.customLimits;
    }
    if (!saveDevStore()) {
      store.users[store.users.indexOf(target)] = previous;
      return { error: 'Could not save user access settings.', status: 503 };
    }
    if (updates.status === 'suspended' || (updates.role && updates.role !== previous.role)) {
      await revokeAllUserSessions(targetUserId);
    }
    updated = target;
  }

  const orders = await getBillingOrders(targetUserId);
  const eff = computeEffectivePlanAndLimits(updated, plans, orders);
  await appendAudit(
    actor.email,
    'USER_UPDATED',
    `Updated role=${updated.role}, status=${updated.status}${updated.suspendedUntil ? ` until ${updated.suspendedUntil}` : ''}, plan=${eff.plan ?? 'unlimited'}`,
    updated.email
  );
  return { user: toPublicUserWithPlan(updated, plans, orders) };
}

export async function adminDeleteUser(
  actor: PublicUser,
  targetUserId: string
): Promise<{ deleted: boolean } | { error: string; status: number }> {
  if (targetUserId === actor.id) {
    return { error: 'You cannot delete your own active Super Admin account.', status: 400 };
  }
  if (isPostgresActive()) {
    const deleted = await repoDeleteUserExplicit(targetUserId, {
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorEmail: actor.email,
      action: 'USER_DELETED',
      target: targetUserId,
      details: 'Deleted user account by Super Admin',
    });
    if (!deleted) return { error: 'User not found.', status: 404 };
    return { deleted: true };
  }
  const store = ensureDevStoreLoaded();
  const idx = store.users.findIndex((u) => u.id === targetUserId);
  if (idx === -1) return { error: 'User not found.', status: 404 };
  const removed = store.users[idx];
  const workspace = store.workspaces[targetUserId];
  const previousConnections = store.paymentConnections;
  store.users.splice(idx, 1);
  delete store.workspaces[targetUserId];
  store.paymentConnections = previousConnections.filter((entry) => entry.ownerId !== targetUserId);
  if (!saveDevStore()) {
    store.users.splice(idx, 0, removed);
    if (workspace) store.workspaces[targetUserId] = workspace;
    store.paymentConnections = previousConnections;
    return { error: 'Could not delete the user account.', status: 503 };
  }
  await appendAudit(actor.email, 'USER_DELETED', 'Removed user account and workspace', removed.email);
  return { deleted: true };
}

export async function adminToggleUserWorkflow(
  actor: PublicUser,
  targetUserId: string,
  workflowId: string,
  active: boolean
): Promise<{ workflow: ServerWorkflow } | { error: string; status: number }> {
  if (isPostgresActive()) {
    const wf = await repoGetWorkflowForUser(targetUserId, workflowId);
    if (!wf) return { error: 'Workflow not found.', status: 404 };
    const saved = await repoSaveWorkflowVersioned(
      targetUserId,
      { ...wf, active, updatedAt: new Date().toISOString() },
      wf.version
    );
    await appendAudit(
      actor.email,
      active ? 'WORKFLOW_PUBLISHED_BY_ADMIN' : 'WORKFLOW_PAUSED_BY_ADMIN',
      `${active ? 'Published' : 'Paused'} "${wf.name}"`,
      wf.id
    );
    return { workflow: saved as ServerWorkflow };
  }
  const store = ensureDevStoreLoaded();
  const ws = store.workspaces[targetUserId];
  if (!ws) return { error: 'Workspace not found.', status: 404 };
  const wf = ws.workflows.find((w) => w.id === workflowId);
  if (!wf) return { error: 'Workflow not found.', status: 404 };
  wf.active = active;
  wf.updatedAt = new Date().toISOString();
  await appendAudit(
    actor.email,
    active ? 'WORKFLOW_PUBLISHED_BY_ADMIN' : 'WORKFLOW_PAUSED_BY_ADMIN',
    `${active ? 'Published' : 'Paused'} "${wf.name}"`,
    wf.id
  );
  saveDevStore();
  return { workflow: wf };
}

// ---------------- Translation Cache ----------------

export async function getCachedTranslations(locale: string): Promise<Record<string, string>> {
  if (isPostgresActive()) {
    const state = await repoGetPlatformState();
    return state.translationCache[locale] || {};
  }
  return ensureDevStoreLoaded().translationCache[locale] || {};
}

export async function saveCachedTranslations(locale: string, pairs: Record<string, string>): Promise<void> {
  if (isPostgresActive()) {
    const state = await repoGetPlatformState();
    const nextCache = { ...state.translationCache };
    nextCache[locale] = { ...(nextCache[locale] || {}), ...pairs };
    await repoSavePlatformState({ translationCache: nextCache });
    return;
  }
  const store = ensureDevStoreLoaded();
  if (!store.translationCache[locale]) {
    store.translationCache[locale] = {};
  }
  Object.assign(store.translationCache[locale], pairs);
  saveDevStore();
}

export async function clearTranslationCache(actorEmail: string, locale?: string): Promise<void> {
  if (isPostgresActive()) {
    const state = await repoGetPlatformState();
    const nextCache = { ...state.translationCache };
    if (locale) delete nextCache[locale];
    else {
      for (const k of Object.keys(nextCache)) delete nextCache[k];
    }
    await repoSavePlatformState(
      { translationCache: nextCache },
      {
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        timestamp: new Date().toISOString(),
        actorEmail,
        action: 'TRANSLATION_CACHE_CLEARED',
        details: locale ? `Cleared translation cache for ${locale}` : 'Cleared all translation caches',
      }
    );
    return;
  }
  const store = ensureDevStoreLoaded();
  if (locale) delete store.translationCache[locale];
  else store.translationCache = {};
  await appendAudit(
    actorEmail,
    'TRANSLATION_CACHE_CLEARED',
    locale ? `Cleared translation cache for ${locale}` : 'Cleared all translation caches'
  );
  saveDevStore();
}

// ---------------- Webhooks & Workspace Record CRUD ----------------

export async function getWebhookOwners(hookId: string): Promise<string[]> {
  if (isPostgresActive()) {
    return repoGetWebhookOwners(hookId);
  }
  const store = ensureDevStoreLoaded();
  return store.users
    .filter(({ id }) =>
      store.workspaces[id]?.workflows.some((workflow) =>
        workflow.nodes.some((node) => node.type === 'webhook' && node.parameters?.hookId === hookId)
      )
    )
    .map(({ id }) => id);
}

export async function saveSingleWorkflow(
  userId: string,
  workflow: ServerWorkflow,
  expectedVersion?: number
): Promise<ServerWorkflow> {
  const [owner, plans, orders] = await Promise.all([
    getStoredUserById(userId),
    getUsagePlans(),
    getBillingOrders(userId),
  ]);
  const { limits } = owner
    ? computeEffectivePlanAndLimits(owner, plans, orders)
    : { limits: resolvePlanLimits('free') };

  if (isPostgresActive()) {
    const ws = await repoGetWorkspaceState(userId, false);
    const exists = ws.workflows.some((w) => w.id === workflow.id);
    if (!exists && limits.maxWorkflows > 0 && ws.workflows.length >= limits.maxWorkflows) {
      throw new Error(`Workflow limit reached (${limits.maxWorkflows} workflows on current plan).`);
    }
    const publishedCount = ws.workflows.filter((w) => w.active && w.id !== workflow.id).length;
    if (workflow.active && limits.maxPublishedWorkflows > 0 && publishedCount >= limits.maxPublishedWorkflows) {
      throw new Error(`Published workflow limit reached (${limits.maxPublishedWorkflows} on current plan).`);
    }
    const enriched: ServerWorkflow = {
      ...workflow,
      createdByUserId: userId,
      createdByName: owner?.name || 'Workspace Owner',
      createdByEmail: owner?.email,
    };
    return (await repoSaveWorkflowVersioned(userId, enriched, expectedVersion)) as ServerWorkflow;
  }

  const store = ensureDevStoreLoaded();
  const ws = await getOrCreateWorkspace(userId, false);
  const idx = store.workspaces[userId].workflows.findIndex((w) => w.id === workflow.id);
  const curVer = idx >= 0 ? store.workspaces[userId].workflows[idx].version ?? 1 : 0;
  if (idx >= 0 && expectedVersion !== undefined && curVer !== expectedVersion) {
    throw new ConcurrencyConflictError();
  }
  const saved: ServerWorkflow = {
    ...workflow,
    version: idx >= 0 ? curVer + 1 : 1,
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) store.workspaces[userId].workflows[idx] = saved;
  else store.workspaces[userId].workflows.unshift(saved);
  saveDevStore();
  void ws;
  return saved;
}

export async function deleteSingleWorkflow(userId: string, workflowId: string): Promise<boolean> {
  if (isPostgresActive()) {
    return repoDeleteWorkflowExplicit(userId, workflowId);
  }
  const store = ensureDevStoreLoaded();
  const ws = store.workspaces[userId];
  if (!ws) return false;
  const before = ws.workflows.length;
  ws.workflows = ws.workflows.filter((w) => w.id !== workflowId);
  if (ws.workflows.length === before) return false;
  saveDevStore();
  return true;
}

export async function saveSingleCredential(
  userId: string,
  cred: ServerCredential,
  expectedVersion?: number
): Promise<ServerCredential> {
  if (isPostgresActive()) {
    return (await repoUpsertCredentialVersioned(userId, cred, expectedVersion)) as ServerCredential;
  }
  const store = ensureDevStoreLoaded();
  if (!store.workspaces[userId]) {
    store.workspaces[userId] = {
      workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {}, usage: emptyUsageCounters(),
    };
  }
  const list = store.workspaces[userId].credentials;
  const idx = list.findIndex((c) => c.id === cred.id);
  const prev = idx >= 0 ? list[idx] : undefined;
  const curVer = prev?.version ?? 1;
  if (prev && expectedVersion !== undefined && curVer !== expectedVersion) {
    throw new ConcurrencyConflictError();
  }
  const encoded = { ...encodeDevCredential(userId, cred, prev), version: prev ? curVer + 1 : 1 };
  if (idx >= 0) list[idx] = encoded;
  else list.unshift(encoded);
  saveDevStore();
  return decodeDevCredential(userId, encoded, false);
}

export async function deleteSingleCredential(userId: string, credentialId: string): Promise<boolean> {
  if (isPostgresActive()) {
    return repoDeleteCredentialExplicit(userId, credentialId);
  }
  const store = ensureDevStoreLoaded();
  const ws = store.workspaces[userId];
  if (!ws) return false;
  const before = ws.credentials.length;
  ws.credentials = ws.credentials.filter((c) => c.id !== credentialId);
  if (ws.credentials.length === before) return false;
  saveDevStore();
  return true;
}

export async function getDecryptedCredentialForUser(
  userId: string,
  credentialId: string
): Promise<ServerCredential | null> {
  if (isPostgresActive()) {
    return (await repoGetDecryptedCredentialById(userId, credentialId)) as ServerCredential | null;
  }
  const ws = ensureDevStoreLoaded().workspaces[userId];
  const found = ws?.credentials.find((c) => c.id === credentialId);
  return found ? decodeDevCredential(userId, found, true) : null;
}

export async function syncUserWorkspace(
  userId: string,
  payload: {
    workflows?: ServerWorkflow[];
    credentials?: ServerCredential[];
    executions?: ServerExecutionRecord[];
    logs?: ServerLogEntry[];
  }
): Promise<UserWorkspaceData> {
  const [owner, plans, orders] = await Promise.all([
    getStoredUserById(userId),
    getUsagePlans(),
    getBillingOrders(userId),
  ]);
  const { limits } = owner
    ? computeEffectivePlanAndLimits(owner, plans, orders)
    : { limits: resolvePlanLimits('free') };

  if (isPostgresActive()) {
    const normalizedWorkflows = Array.isArray(payload.workflows)
      ? payload.workflows.map((wf) => ({
          ...wf,
          createdByUserId: userId,
          createdByName: owner?.name || 'Workspace Owner',
          createdByEmail: owner?.email,
        }))
      : undefined;
    const synced = await repoSyncWorkspaceUpserts(
      userId,
      {
        workflows: normalizedWorkflows,
        credentials: payload.credentials,
        executions: payload.executions,
        logs: payload.logs,
      },
      limits
    );
    return {
      workflows: synced.workflows as ServerWorkflow[],
      credentials: synced.credentials as ServerCredential[],
      executions: synced.executions as unknown as ServerExecutionRecord[],
      logs: synced.logs as ServerLogEntry[],
      lastScheduleRunAt: {},
      usage: synced.usage,
    };
  }

  // Non-destructive upsert in dev fallback too (explicit deletes use DELETE routes)
  const store = ensureDevStoreLoaded();
  if (!store.workspaces[userId]) {
    store.workspaces[userId] = {
      workflows: [], credentials: [], executions: [], logs: [], lastScheduleRunAt: {}, usage: emptyUsageCounters(),
    };
  }
  const ws = store.workspaces[userId];
  if (Array.isArray(payload.workflows)) {
    const map = new Map(ws.workflows.map((w) => [w.id, w]));
    for (const wf of payload.workflows) {
      if (!wf?.id) continue;
      const existing = map.get(wf.id);
      if (existing && wf.version !== undefined && (existing.version ?? 1) !== wf.version) {
        throw new ConcurrencyConflictError();
      }
      map.set(wf.id, {
        ...wf,
        version: existing ? (existing.version ?? 1) + 1 : 1,
        createdByUserId: userId,
        createdByName: owner?.name || 'Workspace Owner',
        createdByEmail: owner?.email,
      });
    }
    ws.workflows = [...map.values()];
  }
  if (Array.isArray(payload.credentials)) {
    const map = new Map(ws.credentials.map((c) => [c.id, c]));
    for (const cred of payload.credentials.slice(0, 100)) {
      if (!cred?.id) continue;
      const existing = map.get(cred.id);
      if (existing && cred.version !== undefined && (existing.version ?? 1) !== cred.version) {
        throw new ConcurrencyConflictError();
      }
      map.set(cred.id, {
        ...encodeDevCredential(userId, cred, existing),
        version: existing ? (existing.version ?? 1) + 1 : 1,
      });
    }
    ws.credentials = [...map.values()];
  }
  if (Array.isArray(payload.executions)) {
    const merged = [...payload.executions, ...ws.executions];
    const seen = new Set<string>();
    ws.executions = merged
      .filter((e) => {
        if (!e?.id || seen.has(e.id)) return false;
        seen.add(e.id);
        return true;
      })
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .slice(0, 60);
  }
  if (Array.isArray(payload.logs)) {
    const merged = [...payload.logs, ...ws.logs];
    const seen = new Set<string>();
    ws.logs = merged
      .filter((l) => {
        if (!l?.id || seen.has(l.id)) return false;
        seen.add(l.id);
        return true;
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 200);
  }
  saveDevStore();
  return getOrCreateWorkspace(userId, false);
}

export async function clearUserLogs(userId: string, workflowId?: string): Promise<ServerLogEntry[]> {
  if (isPostgresActive()) {
    return (await repoClearLogs(userId, workflowId)) as ServerLogEntry[];
  }
  const store = ensureDevStoreLoaded();
  const ws = store.workspaces[userId];
  if (!ws) return [];
  ws.logs = workflowId ? ws.logs.filter((l) => l.workflowId !== workflowId) : [];
  saveDevStore();
  return ws.logs;
}

// ============================================================================
// SERVER-SIDE BACKGROUND WORKFLOW ENGINE (HARDENED)
// ============================================================================

async function serverSafeFetch(args: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ status: number; statusText: string; data: unknown; headers: Record<string, string> }> {
  const settings = await getPlatformSettings();
  const ssrfEnabled = settings.ssrfProtectionEnabled !== false;
  const res = await safeOutboundFetch(
    args.url,
    {
      method: args.method || 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'A2U-Realtime-Worker/2.0',
        ...(args.headers || {}),
      },
      body: args.body,
      timeoutMs: 12000,
    },
    ssrfEnabled
  );

  let data: unknown = res.rawText;
  try {
    data = JSON.parse(res.rawText);
  } catch {
    data = res.rawText;
  }
  if (res.status >= 400) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
  }
  return { status: res.status, statusText: res.statusText, data, headers: res.headers };
}

function getPathVal(obj: unknown, expr: string): unknown {
  const parts = expr.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (['__proto__','prototype','constructor'].includes(part) || !Object.prototype.hasOwnProperty.call(cur,part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function resolveExpr(
  tpl: unknown,
  item: ServerDataItem,
  idx: number,
  byName: Record<string, ServerDataItem[]>
): unknown {
  if (typeof tpl !== 'string' || !tpl.includes('{{')) return tpl;
  const evalSingle = (raw: string): unknown => {
    const clean = raw.trim();
    if (clean === '$json') return item.json;
    if (clean.startsWith('$json.')) return getPathVal(item.json, clean.slice(6));
    if (clean.startsWith('$input.item.json.')) return getPathVal(item.json, clean.slice(17));
    const nodeMatch = clean.match(/^\$\(['"](.+?)['"]\)\.item\.json\.(.+)$/);
    if (nodeMatch) {
      const target = byName[nodeMatch[1]];
      return getPathVal(target?.[idx]?.json ?? target?.[0]?.json, nodeMatch[2]);
    }
    return undefined;
  };
  const exact = tpl.match(/^\{\{([\s\S]+?)\}\}$/);
  if (exact) return evalSingle(exact[1]);
  return tpl.replace(/\{\{([\s\S]+?)\}\}/g, (_m, inner) => {
    const v = evalSingle(inner);
    if (v === undefined || v === null) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

function evalCondition(left: unknown, op: string, right: unknown): boolean {
  const ls = left === undefined || left === null ? '' : String(left);
  const rs = right === undefined || right === null ? '' : String(right);
  switch (op) {
    case 'equals':
      return ls === rs;
    case 'not_equals':
      return ls !== rs;
    case 'contains':
      return ls.toLowerCase().includes(rs.toLowerCase());
    case 'not_contains':
      return !ls.toLowerCase().includes(rs.toLowerCase());
    case 'gt':
      return Number(left) > Number(right);
    case 'gte':
      return Number(left) >= Number(right);
    case 'lt':
      return Number(left) < Number(right);
    case 'lte':
      return Number(left) <= Number(right);
    case 'is_empty':
      return ls.trim() === '';
    case 'not_empty':
      return ls.trim() !== '';
    default:
      return false;
  }
}

const TRIGGER_TYPES = new Set(['manual_trigger', 'webhook', 'schedule', 'payment_received', 'test_payment_received']);

function matchesPaymentTrigger(node: ServerWorkflowNode, order: BillingOrder): boolean {
  const { gateway, connectionId } = node.parameters ?? {};
  return (
    !node.disabled &&
    paymentTriggerMode(node.type) === order.mode &&
    (!gateway || gateway === order.gateway) &&
    (!connectionId || connectionId === order.connectionId)
  );
}

async function executeServerNode(
  userId: string,
  node: ServerWorkflowNode,
  inputItems: ServerDataItem[],
  credentials: ServerCredential[],
  byName: Record<string, ServerDataItem[]>,
  getAiClient: () => GoogleGenAI | null,
  webhookPayload?: unknown,
  signal?: AbortSignal,
  scheduled = false
): Promise<Record<string, ServerDataItem[]>> {
  const params = node.parameters || {};
  if (node.disabled) return { main: inputItems };
  const settings = await getPlatformSettings();
  if ((settings.disabledConnectorTypes ?? []).includes(node.type)) {
    throw new Error(`Connector "${node.name}" (${node.type}) is disabled by Super Admin.`);
  }

  const gateway = standaloneNodeGateway(node.type);
  if (gateway || node.type === 'verify_payment') {
    const owner = await getStoredUserById(userId);
    if (isSuspended(owner)) throw new Error('Account access is suspended.');
    const { startStandaloneCheckout, verifyBillingCheckout } = await import('./serverBilling.ts');
    const main: ServerDataItem[] = [];
    for (const [index, item] of inputItems.entries()) {
      const read = (field: string) => String(resolveExpr(params[field], item, index, byName) ?? '').trim();
      if (gateway) {
        const checkout = await startStandaloneCheckout(
          { id: userId },
          {
            gateway,
            connectionId: params.connectionId,
            amount: read('amount'),
            description: read('description'),
            reference: read('reference'),
          }
        );
        main.push({ ...item, json: { ...item.json, checkout } });
      } else {
        const receipt = await verifyBillingCheckout({ id: userId }, read('orderId'), true);
        main.push({
          ...item,
          json: { ...item.json, payment: { ...receipt, status: receipt.paidAt ? 'paid' : 'pending' } },
        });
      }
    }
    return { main };
  }

  const findCred = () => credentials.find((c) => c.id === String(params.credentialId || ''));

  switch (node.type) {
    case 'stripe_checkout':
    case 'paypal_checkout':
    case 'qpay_checkout':
    case 'hipay_checkout':
    case 'payment_checkout':
      throw new Error('Usage-plan checkout is available on the A2U website. Use a merchant Payment node for your workflow.');

    case 'payment_received':
    case 'test_payment_received':
      return { main: [{ json: { payment: webhookPayload } }] };

    case 'payment_status': {
      const main: ServerDataItem[] = [];
      for (const [index, item] of inputItems.entries()) {
        const orderId = String(resolveExpr(String(params.orderId || ''), item, index, byName) ?? '').trim();
        if (!orderId) throw new Error('Enter a checkout order ID.');
        const receipt = await getBillingReceiptForUser(userId, orderId);
        if (!receipt) throw new Error('Checkout not found on this account.');
        main.push({
          ...item,
          json: { ...item.json, payment: { ...receipt, status: receipt.paidAt ? 'paid' : 'pending' } },
        });
      }
      return { main };
    }

    case 'schedule':
      return {
        main: [
          {
            json: {
              triggeredAt: new Date().toISOString(),
              runtime: 'server-realtime',
              interval: `${String(params.intervalValue || 15)} ${String(params.intervalUnit || 'minutes')}`,
            },
          },
        ],
      };

    case 'manual_trigger':
      return {
        main: [{ json: { triggeredAt: new Date().toISOString(), runtime: 'server-realtime' } }],
      };

    case 'webhook': {
      const payload = webhookPayload !== undefined ? webhookPayload : {};
      const arr = Array.isArray(payload) ? payload : [payload];
      return {
        main: arr.map((e) => ({
          json: typeof e === 'object' && e !== null ? (e as Record<string, unknown>) : { body: e },
        })),
      };
    }

    case 'http_request': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const url = String(resolveExpr(String(params.url || ''), item, i, byName));
        const res = await serverSafeFetch({
          url,
          method: String(params.method || 'GET'),
        });
        if (params.wrapArrayAsItems !== false && Array.isArray(res.data)) {
          for (const entry of res.data) {
            outItems.push({
              json:
                typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : { value: entry },
            });
          }
        } else {
          outItems.push({
            json:
              typeof res.data === 'object' && res.data !== null
                ? (res.data as Record<string, unknown>)
                : { data: res.data },
          });
        }
      }
      return { main: outItems };
    }

    case 'code': {
      const owner = await getStoredUserById(userId);
      if (!owner) throw new UnauthorizedResourceError();
      const output = await executeWorkspaceCode(owner, settings, String(params.jsCode || 'return items;'), inputItems, signal, false, scheduled);
      return { main: output.map(r =>
        r && typeof r === 'object' && 'json' in r && r.json && typeof r.json === 'object' && !Array.isArray(r.json)
          ? { json: r.json as Record<string,unknown> }
          : { json: { value: r } }) };
    }

    case 'set_fields': {
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const assignments = Array.isArray(params.assignments)
        ? (params.assignments as { name: string; type: string; value: string }[])
        : [];
      const keepOnlySet = Boolean(params.keepOnlySet);
      return {
        main: itemsToProcess.map((item, idx) => {
          const nextJson: Record<string, unknown> = keepOnlySet ? {} : { ...item.json };
          for (const a of assignments) {
            if (!a.name) continue;
            const resolved = resolveExpr(a.value, item, idx, byName);
            nextJson[a.name] = a.type === 'number' ? Number(resolved) : resolved;
          }
          return { json: nextJson };
        }),
      };
    }

    case 'if': {
      const trueItems: ServerDataItem[] = [];
      const falseItems: ServerDataItem[] = [];
      inputItems.forEach((item, idx) => {
        const left = resolveExpr(String(params.leftValue || ''), item, idx, byName);
        const right = resolveExpr(String(params.rightValue || ''), item, idx, byName);
        if (evalCondition(left, String(params.operator || 'equals'), right)) {
          trueItems.push(item);
        } else {
          falseItems.push(item);
        }
      });
      return { true: trueItems, false: falseItems };
    }

    case 'filter': {
      return {
        main: inputItems.filter((item, idx) => {
          const left = resolveExpr(String(params.leftValue || ''), item, idx, byName);
          const right = resolveExpr(String(params.rightValue || ''), item, idx, byName);
          return evalCondition(left, String(params.operator || 'not_empty'), right);
        }),
      };
    }

    case 'ai_text':
    case 'ai_classifier':
    case 'ai_extractor': {
      const provider=String(params.provider||'gemini');
      const model=String(params.model||'gemini-4-hydrogen');
      const credentialId=String(params.credentialId||'')||undefined;
      const items=inputItems.length?inputItems:[{json:{}}];
      const out:Record<string,ServerDataItem[]>={main:[],cat_0:[],cat_1:[],other:[]};
      for(const [i,item] of items.entries()){
        signal?.throwIfAborted();
        const expr=(value:unknown)=>String(resolveExpr(String(value||''),item,i,byName));
        let prompt=expr(params.prompt),systemInstruction=expr(params.systemPrompt),jsonMode=params.outputFormat==='json';
        const cat0=String(params.category0||'billing'),cat1=String(params.category1||'technical');
        if(node.type==='ai_classifier'){
          prompt='Classify input into '+JSON.stringify([cat0,cat1,'other'])+'. Definitions: '+String(params.category0Desc||'')+'; '+String(params.category1Desc||'')+'. Return JSON category, confidence, reason. Input: '+expr(params.inputText||'{{ $json }}');systemInstruction='Return a valid JSON object.';jsonMode=true;
        }else if(node.type==='ai_extractor'){
          prompt='Extract fields according to this schema: '+String(params.schemaDescription||'Extract key entities as JSON')+'\nInput: '+expr(params.inputText||'{{ $json }}');systemInstruction='Return a valid JSON object.';jsonMode=true;
        }
        const result=await runPersonalAiRequest(userId,{provider,model,credentialId,prompt,systemInstruction,jsonMode});
        let parsed:unknown;
        if(jsonMode){try{parsed=JSON.parse(result.text.replace(/^```json\s*|\s*```$/g,''));}catch{}}
        if(node.type==='ai_classifier'){
          const classification=parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed as Record<string,unknown>:{category:'other',reason:result.text};
          const cat=String(classification.category||'other').toLowerCase();
          out[cat===cat0.toLowerCase()?'cat_0':cat===cat1.toLowerCase()?'cat_1':'other'].push({json:{...item.json,classification}});
        }else if(node.type==='ai_extractor'){out.main.push({json:{...item.json,extracted:parsed??{rawExtracted:result.text}}});}
        else{out.main.push({json:{...item.json,[String(params.outputField||'aiResponse')]:jsonMode?parsed??result.text:result.text,_aiMeta:{provider:result.provider,model:result.model}}});}
      }
      return node.type==='ai_classifier'?{cat_0:out.cat_0,cat_1:out.cat_1,other:out.other}:{main:out.main};
    }

    case 'telegram': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Telegram Bot Token credential.');
      const token = cred.value.trim();
      const targetMode = String(
        params.targetMode || (String(params.chatId || '').trim() ? 'specific_chat' : 'bot_dm_latest')
      );
      let chatIds: string[] = [];
      if (targetMode === 'bot_dm_latest' || targetMode === 'bot_dm_all') {
        const upd = await serverSafeFetch({
          url: `https://api.telegram.org/bot${token}/getUpdates`,
          method: 'GET',
        });
        const list = (upd.data as { result?: Record<string, unknown>[] })?.result || [];
        const seen = new Set<string>();
        for (let i = list.length - 1; i >= 0; i--) {
          const msg = (list[i] as { message?: { chat?: { id?: number | string; type?: string } } }).message;
          if (msg?.chat?.type === 'private' && msg.chat.id !== undefined) {
            const cid = String(msg.chat.id);
            if (!seen.has(cid)) {
              seen.add(cid);
              chatIds.push(cid);
            }
          }
        }
        if (chatIds.length === 0) throw new Error('No Bot DM users found in getUpdates.');
        if (targetMode === 'bot_dm_latest') chatIds = [chatIds[0]];
      } else {
        const cid = String(params.chatId || '').trim();
        if (!cid) throw new Error('Telegram Chat ID is required.');
        chatIds = [cid];
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const text = String(resolveExpr(String(params.text || ''), itemsToProcess[i], i, byName));
        for (const cid of chatIds) {
          const res = await serverSafeFetch({
            url: `https://api.telegram.org/bot${token}/sendMessage`,
            method: 'POST',
            body: { chat_id: cid, text },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: out };
    }

    case 'whatsapp': {
      const cred = findCred();
      if (!cred) throw new Error('Select a WhatsApp Cloud API credential.');
      const phoneNumberId = String(params.phoneNumberId || '').trim();
      if (!phoneNumberId) throw new Error('WhatsApp Phone Number ID is required.');
      const action = String(params.action || 'send_text');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const to = String(resolveExpr(String(params.toPhone || ''), item, i, byName)).trim();
        const payload =
          action === 'send_template'
            ? {
                messaging_product: 'whatsapp',
                to,
                type: 'template',
                template: {
                  name: String(resolveExpr(String(params.templateName || 'hello_world'), item, i, byName)),
                  language: { code: String(params.languageCode || 'en_US') },
                },
              }
            : {
                messaging_product: 'whatsapp',
                to,
                type: 'text',
                text: { body: String(resolveExpr(String(params.bodyText || ''), item, i, byName)) },
              };
        const res = await serverSafeFetch({
          url: `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
          method: 'POST',
          headers: { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' },
          body: payload,
        });
        out.push({ json: { ...item.json, whatsappResponse: res.data } });
      }
      return { main: out };
    }

    case 'microsoft_teams': {
      const webhookUrl = String(params.webhookUrl || '').trim();
      if (!webhookUrl) throw new Error('Microsoft Teams Webhook URL is required.');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const title = String(resolveExpr(String(params.title || 'A2U Notification'), item, i, byName));
        const text = String(resolveExpr(String(params.message || ''), item, i, byName));
        await serverSafeFetch({
          url: webhookUrl,
          method: 'POST',
          body: {
            '@type': 'MessageCard',
            '@context': 'http://schema.org/extensions',
            themeColor: String(params.themeColor || '2563EB').replace('#', ''),
            summary: title,
            title,
            text,
          },
        });
        out.push({ json: { ...item.json, teamsSent: true, title, message: text } });
      }
      return { main: out };
    }

    case 'resend': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Resend API Key credential.');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const from = String(resolveExpr(String(params.fromEmail || ''), item, i, byName)).trim();
        const to = String(resolveExpr(String(params.toEmail || ''), item, i, byName)).trim();
        const subject = String(resolveExpr(String(params.subject || ''), item, i, byName));
        const html = String(resolveExpr(String(params.htmlBody || ''), item, i, byName));
        const res = await serverSafeFetch({
          url: 'https://api.resend.com/emails',
          method: 'POST',
          headers: { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' },
          body: { from, to: [to], subject, html },
        });
        out.push({ json: { ...item.json, resendResult: res.data } });
      }
      return { main: out };
    }

    case 'twilio': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Twilio credential.');
      const accountSid = String(params.accountSid || cred.username || '').trim();
      if (!accountSid) throw new Error('Twilio Account SID is required.');
      const authHeader = `Basic ${Buffer.from(`${cred.username || accountSid}:${cred.value}`).toString('base64')}`;
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const from = String(resolveExpr(String(params.fromPhone || ''), item, i, byName)).trim();
        const to = String(resolveExpr(String(params.toPhone || ''), item, i, byName)).trim();
        const body = String(resolveExpr(String(params.body || ''), item, i, byName));
        const res = await serverSafeFetch({
          url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ From: from, To: to, Body: body }).toString(),
        });
        out.push({ json: res.data as Record<string, unknown> });
      }
      return { main: out };
    }

    case 'gitlab': {
      const cred = findCred();
      const baseUrl = String(params.baseUrl || 'https://gitlab.com').replace(/\/+$/, '');
      const action = String(params.action || 'get_project');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cred) {
        if (cred.type === 'api_key_header') headers[cred.headerName || 'PRIVATE-TOKEN'] = cred.value;
        else headers['Authorization'] = `Bearer ${cred.value}`;
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const projectPath = String(resolveExpr(String(params.projectPath || ''), item, i, byName)).trim();
        const encoded = encodeURIComponent(projectPath);
        if (action === 'create_issue') {
          if (!cred) throw new Error('GitLab Access Token credential is required.');
          const res = await serverSafeFetch({
            url: `${baseUrl}/api/v4/projects/${encoded}/issues`,
            method: 'POST',
            headers,
            body: {
              title: String(resolveExpr(String(params.title || ''), item, i, byName)),
              description: String(resolveExpr(String(params.description || ''), item, i, byName)),
            },
          });
          out.push({ json: res.data as Record<string, unknown> });
        } else {
          const suffix = action === 'list_issues' ? '/issues?per_page=10' : action === 'list_mrs' ? '/merge_requests?per_page=10' : '';
          const res = await serverSafeFetch({
            url: `${baseUrl}/api/v4/projects/${encoded}${suffix}`,
            method: 'GET',
            headers,
          });
          const list = Array.isArray(res.data) ? res.data : [res.data];
          list.forEach((e) => out.push({ json: e as Record<string, unknown> }));
        }
      }
      return { main: out };
    }

    case 'jira': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Jira Cloud credential.');
      const domain = String(params.domain || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').trim();
      const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
      if (cred.type === 'basic_auth')
        headers['Authorization'] = `Basic ${Buffer.from(`${cred.username || ''}:${cred.value}`).toString('base64')}`;
      else headers['Authorization'] = `Bearer ${cred.value}`;
      if (params.action === 'create_issue') {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const out: ServerDataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const summary = String(resolveExpr(String(params.summary || 'Workflow Task'), item, i, byName));
          const descriptionText = String(resolveExpr(String(params.description || ''), item, i, byName));
          const res = await serverSafeFetch({
            url: `https://${domain}/rest/api/3/issue`,
            method: 'POST',
            headers,
            body: {
              fields: {
                project: { key: String(params.projectKey || 'OPS').trim() },
                summary,
                issuetype: { name: String(params.issueType || 'Task').trim() },
                description: {
                  type: 'doc',
                  version: 1,
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: descriptionText || summary }] }],
                },
              },
            },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
        return { main: out };
      }
      const res = await serverSafeFetch({
        url: `https://${domain}/rest/api/3/search/jql?jql=${encodeURIComponent(String(params.jql || 'ORDER BY updated DESC'))}&maxResults=15`,
        method: 'GET',
        headers,
      });
      const issues = (res.data as { issues?: unknown[] })?.issues || [res.data];
      return { main: issues.map((iss) => ({ json: iss as Record<string, unknown> })) };
    }

    case 'asana': {
      const cred = findCred();
      if (!cred) throw new Error('Select an Asana credential.');
      const projectId = String(params.projectId || '').trim();
      const headers = { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' };
      if (params.action === 'create_task') {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const out: ServerDataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const res = await serverSafeFetch({
            url: 'https://app.asana.com/api/1.0/tasks',
            method: 'POST',
            headers,
            body: {
              data: {
                projects: [projectId],
                name: String(resolveExpr(String(params.name || 'New Task'), item, i, byName)),
                notes: String(resolveExpr(String(params.notes || ''), item, i, byName)),
              },
            },
          });
          out.push({ json: ((res.data as { data?: unknown })?.data || res.data) as Record<string, unknown> });
        }
        return { main: out };
      }
      const res = await serverSafeFetch({
        url: `https://app.asana.com/api/1.0/projects/${encodeURIComponent(projectId)}/tasks?limit=20`,
        method: 'GET',
        headers,
      });
      const list = (res.data as { data?: unknown[] })?.data || [res.data];
      return { main: list.map((t) => ({ json: t as Record<string, unknown> })) };
    }

    case 'trello': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Trello credential.');
      const apiKey = String(cred.username || '').trim();
      const token = String(cred.value || '').trim();
      const listId = String(params.listId || '').trim();
      const authQuery = `key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(token)}`;
      if (params.action === 'create_card') {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const out: ServerDataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const res = await serverSafeFetch({
            url: `https://api.trello.com/1/cards?${authQuery}`,
            method: 'POST',
            body: {
              idList: listId,
              name: String(resolveExpr(String(params.name || 'New Card'), item, i, byName)),
              desc: String(resolveExpr(String(params.desc || ''), item, i, byName)),
            },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
        return { main: out };
      }
      const res = await serverSafeFetch({
        url: `https://api.trello.com/1/lists/${encodeURIComponent(listId)}/cards?${authQuery}`,
        method: 'GET',
      });
      const cards = Array.isArray(res.data) ? res.data : [res.data];
      return { main: cards.map((c) => ({ json: c as Record<string, unknown> })) };
    }

    case 'zendesk': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Zendesk credential.');
      const subdomain = String(params.subdomain || '').trim();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cred.type === 'basic_auth')
        headers['Authorization'] = `Basic ${Buffer.from(`${cred.username || ''}:${cred.value}`).toString('base64')}`;
      else headers['Authorization'] = `Bearer ${cred.value}`;
      if (params.action === 'create_ticket') {
        const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
        const out: ServerDataItem[] = [];
        for (let i = 0; i < itemsToProcess.length; i++) {
          const item = itemsToProcess[i];
          const subject = String(resolveExpr(String(params.subject || 'Support Request'), item, i, byName));
          const bodyText = String(resolveExpr(String(params.comment || ''), item, i, byName));
          const res = await serverSafeFetch({
            url: `https://${encodeURIComponent(subdomain)}.zendesk.com/api/v2/tickets.json`,
            method: 'POST',
            headers,
            body: {
              ticket: { subject, priority: String(params.priority || 'normal'), comment: { body: bodyText || subject } },
            },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
        return { main: out };
      }
      const res = await serverSafeFetch({
        url: `https://${encodeURIComponent(subdomain)}.zendesk.com/api/v2/tickets.json?per_page=15`,
        method: 'GET',
        headers,
      });
      const tickets = (res.data as { tickets?: unknown[] })?.tickets || [res.data];
      return { main: tickets.map((t) => ({ json: t as Record<string, unknown> })) };
    }

    case 'bluesky': {
      const cred = findCred();
      const action = String(params.action || 'create_post');
      const rawPds = String(params.pdsUrl || 'https://bsky.social').trim() || 'https://bsky.social';
      let pdsUrl: string;
      const parsedPds = new URL(rawPds);
      if (parsedPds.protocol !== 'https:' && parsedPds.protocol !== 'http:') {
        throw new Error('Bluesky PDS URL must use http:// or https://.');
      }
      pdsUrl = parsedPds.origin + parsedPds.pathname.replace(/\/+$/, '');

      let accessJwt: string | undefined;
      let did: string | undefined;
      let handle: string | undefined;

      if (cred) {
        if (cred.type === 'bearer_token') {
          accessJwt = cred.value;
          handle = String(cred.username || params.handle || '').trim();
          did = String(params.handle || cred.username || '').trim();
          if (action === 'create_post' && !did.startsWith('did:')) {
            const sess = await serverSafeFetch({
              url: `${pdsUrl}/xrpc/com.atproto.server.getSession`,
              method: 'GET',
              headers: { Authorization: `Bearer ${accessJwt}` },
            });
            did = (sess.data as { did?: string })?.did || did;
          }
        } else {
          const identifier = String(cred.username || params.handle || '').trim();
          if (!identifier) throw new Error('Bluesky handle is required.');
          const sess = await serverSafeFetch({
            url: `${pdsUrl}/xrpc/com.atproto.server.createSession`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: { identifier, password: cred.value },
          });
          const sData = sess.data as { accessJwt?: string; did?: string; handle?: string };
          accessJwt = sData?.accessJwt;
          did = sData?.did;
          handle = sData?.handle || identifier;
        }
      } else if (action === 'create_post') {
        throw new Error('Select a Bluesky credential.');
      }

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      if (action === 'get_profile' || action === 'get_author_feed') {
        const base = !accessJwt && pdsUrl === 'https://bsky.social' ? 'https://public.api.bsky.app' : pdsUrl;
        const headers: Record<string, string> = accessJwt ? { Authorization: `Bearer ${accessJwt}` } : {};
        const limit = Math.max(1, Math.min(100, Number(params.limit || 10)));
        for (let i = 0; i < itemsToProcess.length; i++) {
          const actor = String(resolveExpr(String(params.handle || handle || did || ''), itemsToProcess[i], i, byName)).trim();
          const url =
            action === 'get_profile'
              ? `${base}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`
              : `${base}/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=${limit}`;
          const res = await serverSafeFetch({ url, method: 'GET', headers });
          if (action === 'get_author_feed') {
            const feed = (res.data as { feed?: unknown[] })?.feed || [res.data];
            feed.forEach((entry) => out.push({ json: entry as Record<string, unknown> }));
          } else {
            out.push({ json: res.data as Record<string, unknown> });
          }
        }
        return { main: out };
      }

      const langs = String(params.langs || 'en')
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean);
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpr(String(params.text || ''), item, i, byName)).trim();
        if (!text) throw new Error('Bluesky Post Text cannot be empty.');
        const repo = String(did || resolveExpr(String(params.handle || cred?.username || ''), item, i, byName)).trim();
        const linkUrl = String(resolveExpr(String(params.linkUrl || ''), item, i, byName)).trim();
        const record: Record<string, unknown> = {
          $type: 'app.bsky.feed.post',
          text,
          createdAt: new Date().toISOString(),
          ...(langs.length > 0 ? { langs } : {}),
        };
        if (linkUrl) {
          const parsedLink = new URL(linkUrl);
          if (parsedLink.protocol !== 'https:' && parsedLink.protocol !== 'http:') {
            throw new Error('Bluesky Link Card URL must use http:// or https://.');
          }
          record.embed = {
            $type: 'app.bsky.embed.external',
            external: { uri: parsedLink.toString(), title: parsedLink.hostname, description: text.slice(0, 140) },
          };
        }
        if (!accessJwt) {
          throw new Error('Bluesky access token is required to publish a post.');
        }
        const res = await serverSafeFetch({
          url: `${pdsUrl}/xrpc/com.atproto.repo.createRecord`,
          method: 'POST',
          headers: { Authorization: `Bearer ${accessJwt}`, 'Content-Type': 'application/json' },
          body: { repo, collection: 'app.bsky.feed.post', record },
        });
        out.push({ json: { ...(res.data as Record<string, unknown>), text, repo } });
      }
      return { main: out };
    }

    case 'youtube': {
      const cred = findCred();
      if (!cred) throw new Error('Select a YouTube Data API v3 credential.');
      const action = String(params.action || 'list_channel');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (cred.type === 'api_key_header') headers[cred.headerName || 'X-Goog-Api-Key'] = cred.value;
      else headers['Authorization'] = `Bearer ${cred.value}`;

      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      if (action === 'list_channel') {
        const channelId = String(resolveExpr(String(params.channelId || ''), itemsToProcess[0], 0, byName)).trim();
        const res = await serverSafeFetch({
          url: `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&${channelId ? `id=${encodeURIComponent(channelId)}` : 'mine=true'}`,
          method: 'GET',
          headers,
        });
        const list = (res.data as { items?: unknown[] })?.items || [res.data];
        return { main: list.map((e) => ({ json: e as Record<string, unknown> })) };
      }
      if (action === 'list_videos') {
        const channelId = String(resolveExpr(String(params.channelId || ''), itemsToProcess[0], 0, byName)).trim();
        const query = String(resolveExpr(String(params.query || ''), itemsToProcess[0], 0, byName)).trim();
        const maxResults = Math.max(1, Math.min(50, Number(params.maxResults || 10)));
        const qp = new URLSearchParams({ part: 'snippet', type: 'video', order: 'date', maxResults: String(maxResults) });
        if (channelId) qp.set('channelId', channelId);
        if (query) qp.set('q', query);
        const res = await serverSafeFetch({
          url: `https://www.googleapis.com/youtube/v3/search?${qp.toString()}`,
          method: 'GET',
          headers,
        });
        const list = (res.data as { items?: unknown[] })?.items || [res.data];
        return { main: list.map((e) => ({ json: e as Record<string, unknown> })) };
      }

      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const videoId = String(resolveExpr(String(params.videoId || ''), item, i, byName)).trim();
        if (!videoId) throw new Error('YouTube Video ID is required.');
        if (action === 'post_comment') {
          const commentText = String(resolveExpr(String(params.commentText || ''), item, i, byName)).trim();
          const res = await serverSafeFetch({
            url: 'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet',
            method: 'POST',
            headers,
            body: { snippet: { videoId, topLevelComment: { snippet: { textOriginal: commentText } } } },
          });
          out.push({ json: res.data as Record<string, unknown> });
        } else {
          const title = String(resolveExpr(String(params.title || ''), item, i, byName)).trim();
          const description = String(resolveExpr(String(params.description || ''), item, i, byName));
          const res = await serverSafeFetch({
            url: 'https://www.googleapis.com/youtube/v3/videos?part=snippet,status',
            method: 'PUT',
            headers,
            body: { id: videoId, snippet: { title, description, categoryId: '22' }, status: { privacyStatus: String(params.privacyStatus || 'public') } },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: out };
    }

    case 'instagram': {
      const cred = findCred();
      if (!cred) throw new Error('Select an Instagram Graph API credential.');
      const action = String(params.action || 'list_media');
      const igUserId = String(resolveExpr(String(params.igUserId || ''), inputItems[0] || { json: {} }, 0, byName)).trim();
      if (!igUserId) throw new Error('Instagram Graph User ID is required.');
      const headers = { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' };
      const base = `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}`;

      if (action === 'get_account') {
        const res = await serverSafeFetch({
          url: `${base}?fields=id,username,name,profile_picture_url,followers_count,follows_count,media_count`,
          method: 'GET',
          headers,
        });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }
      if (action === 'list_media') {
        const limit = Math.max(1, Math.min(50, Number(params.limit || 10)));
        const res = await serverSafeFetch({
          url: `${base}/media?fields=id,caption,media_type,media_url,permalink,timestamp&limit=${limit}`,
          method: 'GET',
          headers,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((m) => ({ json: m as Record<string, unknown> })) };
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      const mediaType = String(params.mediaType || 'IMAGE');
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const mediaUrl = String(resolveExpr(String(params.mediaUrl || ''), item, i, byName)).trim();
        const caption = String(resolveExpr(String(params.caption || ''), item, i, byName));
        if (!mediaUrl) throw new Error('Instagram Public Media URL is required.');
        const containerRes = await serverSafeFetch({
          url: `${base}/media`,
          method: 'POST',
          headers,
          body: {
            ...(mediaType === 'REELS' ? { media_type: 'REELS', video_url: mediaUrl } : { image_url: mediaUrl }),
            ...(caption ? { caption } : {}),
          },
        });
        const creationId = (containerRes.data as { id?: string })?.id;
        if (!creationId) throw new Error('Instagram container creation failed.');
        const publishRes = await serverSafeFetch({
          url: `${base}/media_publish`,
          method: 'POST',
          headers,
          body: { creation_id: creationId },
        });
        out.push({ json: { ...(publishRes.data as Record<string, unknown>), creationId, mediaType } });
      }
      return { main: out };
    }

    case 'facebook': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Facebook Page Access Token credential.');
      const action = String(params.action || 'create_post');
      const pageId = String(resolveExpr(String(params.pageId || ''), inputItems[0] || { json: {} }, 0, byName)).trim();
      if (!pageId) throw new Error('Facebook Page ID is required.');
      const headers = { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' };
      const base = `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}`;

      if (action === 'list_posts') {
        const limit = Math.max(1, Math.min(50, Number(params.limit || 10)));
        const res = await serverSafeFetch({
          url: `${base}/posts?fields=id,message,created_time,permalink_url&limit=${limit}`,
          method: 'GET',
          headers,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((p) => ({ json: p as Record<string, unknown> })) };
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const message = String(resolveExpr(String(params.message || ''), item, i, byName)).trim();
        if (action === 'post_photo') {
          const imageUrl = String(resolveExpr(String(params.imageUrl || ''), item, i, byName)).trim();
          const res = await serverSafeFetch({
            url: `${base}/photos`,
            method: 'POST',
            headers,
            body: { url: imageUrl, ...(message ? { caption: message } : {}) },
          });
          out.push({ json: res.data as Record<string, unknown> });
        } else {
          const linkUrl = String(resolveExpr(String(params.linkUrl || ''), item, i, byName)).trim();
          const res = await serverSafeFetch({
            url: `${base}/feed`,
            method: 'POST',
            headers,
            body: { ...(message ? { message } : {}), ...(linkUrl ? { link: linkUrl } : {}) },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: out };
    }

    case 'threads': {
      const cred = findCred();
      if (!cred) throw new Error('Select a Meta Threads OAuth credential.');
      const action = String(params.action || 'create_post');
      const userId = String(resolveExpr(String(params.threadsUserId || 'me'), inputItems[0] || { json: {} }, 0, byName)).trim() || 'me';
      const headers = { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' };
      const base = `https://graph.threads.net/v1.0/${encodeURIComponent(userId)}`;

      if (action === 'get_profile') {
        const res = await serverSafeFetch({
          url: `${base}?fields=id,username,name,threads_profile_picture_url,threads_biography`,
          method: 'GET',
          headers,
        });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }
      if (action === 'list_posts') {
        const limit = Math.max(1, Math.min(50, Number(params.limit || 10)));
        const res = await serverSafeFetch({
          url: `${base}/threads?fields=id,media_type,text,permalink,timestamp,username&limit=${limit}`,
          method: 'GET',
          headers,
        });
        const list = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: list.map((t) => ({ json: t as Record<string, unknown> })) };
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      const mediaType = String(params.mediaType || 'TEXT');
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpr(String(params.text || ''), item, i, byName)).trim();
        const imageUrl = String(resolveExpr(String(params.imageUrl || ''), item, i, byName)).trim();
        const containerRes = await serverSafeFetch({
          url: `${base}/threads`,
          method: 'POST',
          headers,
          body: {
            media_type: mediaType,
            ...(text ? { text } : {}),
            ...(mediaType === 'IMAGE' && imageUrl ? { image_url: imageUrl } : {}),
          },
        });
        const creationId = (containerRes.data as { id?: string })?.id;
        if (!creationId) throw new Error('Threads container creation failed.');
        const publishRes = await serverSafeFetch({
          url: `${base}/threads_publish`,
          method: 'POST',
          headers,
          body: { creation_id: creationId },
        });
        out.push({ json: { ...(publishRes.data as Record<string, unknown>), creationId, text } });
      }
      return { main: out };
    }

    case 'tiktok': {
      const cred = findCred();
      if (!cred) throw new Error('Select a TikTok OAuth 2.0 credential.');
      const action = String(params.action || 'get_user_info');
      const headers = { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json; charset=UTF-8' };
      const base = 'https://open.tiktokapis.com/v2';

      if (action === 'get_user_info') {
        const res = await serverSafeFetch({
          url: `${base}/user/info/?fields=open_id,union_id,avatar_url,display_name`,
          method: 'GET',
          headers,
        });
        const user = (res.data as { data?: { user?: unknown } })?.data?.user || res.data;
        return { main: [{ json: user as Record<string, unknown> }] };
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        if (action === 'get_publish_status') {
          const publishId = String(resolveExpr(String(params.publishId || ''), item, i, byName)).trim();
          const res = await serverSafeFetch({
            url: `${base}/post/publish/status/fetch/`,
            method: 'POST',
            headers,
            body: { publish_id: publishId },
          });
          out.push({ json: res.data as Record<string, unknown> });
        } else {
          const videoUrl = String(resolveExpr(String(params.videoUrl || ''), item, i, byName)).trim();
          const title = String(resolveExpr(String(params.title || ''), item, i, byName)).trim();
          const res = await serverSafeFetch({
            url: `${base}/post/publish/video/init/`,
            method: 'POST',
            headers,
            body: {
              post_info: {
                title,
                privacy_level: String(params.privacyLevel || 'SELF_ONLY'),
                disable_duet: false,
                disable_comment: false,
                disable_stitch: false,
              },
              source_info: { source: 'PULL_FROM_URL', video_url: videoUrl },
            },
          });
          out.push({ json: res.data as Record<string, unknown> });
        }
      }
      return { main: out };
    }

    case 'linkedin': {
      const cred = findCred();
      if (!cred) throw new Error('Select a LinkedIn OAuth 2.0 credential.');
      const action = String(params.action || 'create_post');
      const headers = {
        Authorization: `Bearer ${cred.value}`,
        'Content-Type': 'application/json',
        'LinkedIn-Version': '202411',
        'X-Restli-Protocol-Version': '2.0.0',
      };
      if (action === 'get_profile') {
        const res = await serverSafeFetch({ url: 'https://api.linkedin.com/v2/userinfo', method: 'GET', headers });
        return { main: [{ json: res.data as Record<string, unknown> }] };
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const authorUrn = String(resolveExpr(String(params.authorUrn || ''), item, i, byName)).trim();
        const text = String(resolveExpr(String(params.text || ''), item, i, byName)).trim();
        const linkUrl = String(resolveExpr(String(params.linkUrl || ''), item, i, byName)).trim();
        const articleTitle = String(resolveExpr(String(params.articleTitle || ''), item, i, byName)).trim();
        if (!authorUrn || !authorUrn.startsWith('urn:li:') || authorUrn.endsWith(':')) {
          throw new Error('LinkedIn Author URN is required.');
        }
        const body: Record<string, unknown> = {
          author: authorUrn,
          commentary: text,
          visibility: String(params.visibility || 'PUBLIC'),
          distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        };
        if (linkUrl) {
          body.content = { article: { source: linkUrl, title: articleTitle || text.slice(0, 80) } };
        }
        const res = await serverSafeFetch({ url: 'https://api.linkedin.com/rest/posts', method: 'POST', headers, body });
        const restliId = res.headers?.['x-restli-id'] || res.headers?.['X-RestLi-Id'] || null;
        const baseObj = typeof res.data === 'object' && res.data !== null ? (res.data as Record<string, unknown>) : {};
        out.push({ json: { ...baseObj, postId: restliId, created: true, authorUrn, text } });
      }
      return { main: out };
    }

    case 'x_twitter': {
      const cred = findCred();
      if (!cred) throw new Error('Select an X API v2 credential.');
      const action = String(params.action || 'create_post');
      const headers = { Authorization: `Bearer ${cred.value}`, 'Content-Type': 'application/json' };
      const base = 'https://api.x.com/2';
      if (action === 'get_me') {
        const res = await serverSafeFetch({
          url: `${base}/users/me?user.fields=id,name,username,public_metrics`,
          method: 'GET',
          headers,
        });
        const user = (res.data as { data?: unknown })?.data || res.data;
        return { main: [{ json: user as Record<string, unknown> }] };
      }
      if (action === 'search_recent') {
        const query = String(resolveExpr(String(params.query || ''), inputItems[0] || { json: {} }, 0, byName)).trim();
        const maxResults = Math.max(10, Math.min(100, Number(params.maxResults || 10)));
        const res = await serverSafeFetch({
          url: `${base}/tweets/search/recent?query=${encodeURIComponent(query)}&max_results=${maxResults}&tweet.fields=created_at,author_id,public_metrics`,
          method: 'GET',
          headers,
        });
        const tweets = (res.data as { data?: unknown[] })?.data || [res.data];
        return { main: tweets.map((t) => ({ json: t as Record<string, unknown> })) };
      }
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const out: ServerDataItem[] = [];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const text = String(resolveExpr(String(params.text || ''), item, i, byName)).trim();
        const replyToTweetId = String(resolveExpr(String(params.replyToTweetId || ''), item, i, byName)).trim();
        const res = await serverSafeFetch({
          url: `${base}/tweets`,
          method: 'POST',
          headers,
          body: { text, ...(replyToTweetId ? { reply: { in_reply_to_tweet_id: replyToTweetId } } : {}) },
        });
        const created = (res.data as { data?: unknown })?.data || res.data;
        out.push({ json: created as Record<string, unknown> });
      }
      return { main: out };
    }

    case 'discord':
    case 'slack_webhook': {
      const webhookUrl = String(params.webhookUrl || '').trim();
      if (!webhookUrl) throw new Error('Webhook URL is required.');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      for (let i = 0; i < itemsToProcess.length; i++) {
        const text = String(
          resolveExpr(String(params.content || params.message || ''), itemsToProcess[i], i, byName)
        );
        await serverSafeFetch({
          url: webhookUrl,
          method: 'POST',
          body: node.type === 'discord' ? { content: text } : { text },
        });
      }
      return { main: itemsToProcess };
    }

    default:
      return { main: inputItems };
  }
}

export async function runPublishedWorkflowOnServer(args: {
  userId: string;
  workflow: ServerWorkflow;
  mode: 'schedule' | 'webhook' | 'payment' | 'manual' | 'single_node';
  getAiClient: () => GoogleGenAI | null;
  webhookPayload?: unknown;
  startTriggerId?: string;
  signal?: AbortSignal;
}): Promise<ServerExecutionRecord> {
  const { userId, workflow, mode, getAiClient, webhookPayload, startTriggerId, signal } = args;
  signal?.throwIfAborted();
  const quotaConsume = await checkAndConsumeExecutionQuota(userId, 1);
  if (!quotaConsume.allowed) {
    throw new Error(quotaConsume.reason || 'Daily execution quota reached.');
  }

  const [ws, owner] = await Promise.all([
    getOrCreateWorkspace(userId, true),
    getStoredUserById(userId),
  ]);

  const startedMs = Date.now();
  const startedAt = new Date().toISOString();
  const execId = `bg_exec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const executable = workflow.nodes.filter((n) => n.type !== 'sticky_note');
  const nodeMap = new Map(executable.map((n) => [n.id, n]));
  const triggers = executable.filter((n) => TRIGGER_TYPES.has(n.type));
  const startNodes = startTriggerId
    ? triggers.filter((node) => node.id === startTriggerId)
    : triggers.length > 0
      ? triggers.filter((node) => !paymentTriggerMode(node.type))
      : executable.slice(0, 1);

  const nodeResults: Record<string, ServerNodeExecutionResult> = {};
  const byName: Record<string, ServerDataItem[]> = {};
  const executionOrder: string[] = [];
  const visited = new Set<string>();
  const queue = startNodes.map((n) => n.id);
  const generatedLogs: ServerLogEntry[] = [];
  let overallError: string | undefined;

  const pushLog = (entry: Omit<ServerLogEntry, 'id' | 'workflowId' | 'workflowName' | 'executionId' | 'source'>) => {
    generatedLogs.push({
      id: `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      workflowId: workflow.id,
      workflowName: workflow.name,
      executionId: execId,
      source: 'server',
      ...entry,
    });
  };

  pushLog({
    timestamp: startedAt,
    level: 'info',
    message: `Always-on ${mode} trigger started "${workflow.name}"`,
  });

  while (queue.length > 0) {
    signal?.throwIfAborted();
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    const node = nodeMap.get(currentId);
    if (
      !node ||
      (paymentTriggerMode(node.type) && node.id !== startTriggerId) ||
      (startTriggerId && node.id !== startTriggerId && TRIGGER_TYPES.has(node.type))
    ) {
      continue;
    }

    const incomingEdges = workflow.edges.filter((e) => e.target === currentId);
    const pendingUpstream = incomingEdges.some((e) => !visited.has(e.source) && queue.includes(e.source));
    if (pendingUpstream) {
      queue.push(currentId);
      continue;
    }

    visited.add(currentId);
    executionOrder.push(currentId);

    const combinedInputs: ServerDataItem[] = [];
    for (const edge of incomingEdges) {
      const up = nodeResults[edge.source];
      if (!up || up.status === 'error' || up.status === 'skipped') continue;
      combinedInputs.push(...(up.outputByHandle[edge.sourceHandle] ?? []));
    }

    if (!TRIGGER_TYPES.has(node.type) && incomingEdges.length > 0 && combinedInputs.length === 0) {
      nodeResults[node.id] = {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        status: 'skipped',
        startedAt: new Date().toISOString(),
        durationMs: 0,
        inputItems: [],
        outputByHandle: {},
      };
      continue;
    }

    const nStart = Date.now();
    const nStartedAt = new Date().toISOString();
    try {
      const outputByHandle = await executeServerNode(
        userId,
        node,
        combinedInputs,
        ws.credentials,
        byName,
        getAiClient,
        TRIGGER_TYPES.has(node.type) ? webhookPayload : undefined,
        signal,
        mode === 'schedule'
      );
      signal?.throwIfAborted();
      const nDur = Date.now() - nStart;
      nodeResults[node.id] = {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        status: 'success',
        startedAt: nStartedAt,
        durationMs: nDur,
        inputItems: combinedInputs,
        outputByHandle,
      };
      byName[node.name] = Object.values(outputByHandle).flat();

      const outCount = byName[node.name].length;
      pushLog({
        timestamp: new Date().toISOString(),
        level: 'success',
        nodeId: node.id,
        nodeName: node.name,
        durationMs: nDur,
        message: `${node.name} produced ${outCount} ${outCount === 1 ? 'item' : 'items'}`,
      });

      for (const edge of workflow.edges.filter((e) => e.source === node.id)) {
        if (!visited.has(edge.target) && !queue.includes(edge.target)) {
          queue.push(edge.target);
        }
      }
    } catch (err) {
      const nDur = Date.now() - nStart;
      const msg = err instanceof Error ? err.message : 'Node execution failed';
      overallError = `${node.name}: ${msg}`;
      nodeResults[node.id] = {
        nodeId: node.id,
        nodeName: node.name,
        nodeType: node.type,
        status: 'error',
        startedAt: nStartedAt,
        durationMs: nDur,
        inputItems: combinedInputs,
        outputByHandle: {},
        error: msg,
      };
      pushLog({
        timestamp: new Date().toISOString(),
        level: 'error',
        nodeId: node.id,
        nodeName: node.name,
        durationMs: nDur,
        message: `${node.name} failed: ${msg}`,
      });
      break;
    }
  }

  signal?.throwIfAborted();
  const record: ServerExecutionRecord = {
    id: execId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    mode,
    status: overallError ? 'error' : 'success',
    startedAt,
    durationMs: Date.now() - startedMs,
    triggeredByName: workflow.createdByName || owner?.name || 'Server',
    nodeResults,
    executionOrder,
    errorMessage: overallError,
  };

  if (isPostgresActive()) {
    await repoRecordExecutionWithSteps(userId, record, generatedLogs);
  } else {
    const store = ensureDevStoreLoaded();
    const devWs = store.workspaces[userId];
    if (devWs) {
      devWs.executions.unshift(record);
      devWs.executions = devWs.executions.slice(0, 60);
      devWs.logs = [...generatedLogs, ...devWs.logs].slice(0, 200);
      saveDevStore();
    }
  }
  return record;
}

export async function processQueuedExecutionJob(
  job: QueuedExecutionJob,
  workerId: string,
  getAiClient: () => GoogleGenAI | null,
  timeoutMs = 60_000
): Promise<{ status: 'completed' | 'queued' | 'failed'; executionId?: string }> {
  const controller = new AbortController();
  const abort = () => controller.abort(new Error('Execution lease lost or deadline exceeded'));
  const deadline = setTimeout(abort, timeoutMs);
  const leaseTicker = setInterval(() => {
    void extendJobLease(job.id, workerId, job.fencingToken, 90)
      .then(ok => { if (!ok) abort(); }).catch(abort);
  }, 20_000);
  leaseTicker.unref();
  try {
    if (!await extendJobLease(job.id, workerId, job.fencingToken, 90)) return { status: 'failed' };
    const workflow = (await repoGetWorkflowForUser(job.workspaceUserId, job.workflowId)) as ServerWorkflow | null;
    const owner = await getStoredUserById(job.workspaceUserId);
    if (!workflow || !workflow.active || !owner || owner.status !== 'active') throw new Error('Workflow unavailable');
    if (job.mode === 'schedule') {
      const settings = await getPlatformSettings();
      if (settings.maintenanceMode || !settings.realtimeSchedulerEnabled) throw new Error('Scheduled execution disabled.');
      if (!job.triggerNodeId || !workflow.nodes.some(n => n.id === job.triggerNodeId && n.type === 'schedule' && !n.disabled)) throw new Error('Scheduled trigger unavailable.');
    }
    if (process.env.A2U_BACKGROUND_TRUSTED_ONLY === 'true' && owner.role !== 'super_admin') throw new Error('Background execution is restricted to Super Admin in trusted staging.');
    controller.signal.throwIfAborted();
    // Do not race a detached execution promise against a timeout. Cancellation is
    // cooperative at node boundaries; an in-flight external action may still finish.
    const record = await runPublishedWorkflowOnServer({
      userId: job.workspaceUserId, workflow, mode: job.mode, getAiClient,
      startTriggerId: job.triggerNodeId, webhookPayload: job.payload, signal: controller.signal,
    });
    controller.signal.throwIfAborted();
    if (record.status === 'error') {
      await failExecutionJob(job.id, workerId, job.fencingToken, record.id);
      return { status: 'failed', executionId: record.id };
    }
    const completed = await completeExecutionJob(job.id, record.id, workerId, job.fencingToken);
    return { status: completed ? 'completed' : 'failed', executionId: record.id };
  } catch {
    await failExecutionJob(job.id, workerId, job.fencingToken);
    return { status: 'failed' };
  } finally {
    clearInterval(leaseTicker);
    clearTimeout(deadline);
  }
}

export async function processExecutionQueueBatch(
  workerId: string,
  getAiClient: () => GoogleGenAI | null,
  options?: { limit?: number; maxPerWorkspace?: number; timeoutMs?: number }
): Promise<number> {
  if (!isPostgresActive()) return 0;
  await loadServerEnvironment();
  await reclaimExpiredJobLeases();
  if ((await getPlatformSettings()).maintenanceMode) return 0;
  const jobs = await claimExecutionJobs(
    workerId,
    1, // claim only the job about to execute; no idle leased batch
    options?.maxPerWorkspace ?? 2,
    90
  );
  let processed = 0;
  for (const job of jobs) {
    await processQueuedExecutionJob(job, workerId, getAiClient, options?.timeoutMs ?? 60_000);
    processed++;
  }
  return processed;
}

export async function dispatchVerifiedPayments(getAiClient: () => GoogleGenAI | null): Promise<number> {
  const settings = await getPlatformSettings();
  if (settings.maintenanceMode) return 0;
  let dispatched = 0;

  if (isPostgresActive()) {
    return repoDispatchPendingPaymentOrders(process.env.A2U_ENABLE_LIVE_PAYMENT_AUTOMATION==='true',async(order,workflowIds,client)=>{
      let count=0;
      const owner=await getStoredUserById(order.userId);
      if (!owner || isSuspended(owner)) return 0;
      const ws=await getOrCreateWorkspace(owner.id,false);
      for (const wf of ws.workflows) {
        if (!wf.active || !workflowIds.includes(wf.id)) continue;
        const trigger=wf.nodes.find(n=>matchesPaymentTrigger(n,order));
        if (!trigger) continue;
        const result=await enqueueExecutionJob({
          workspaceUserId:order.userId,workflowId:wf.id,triggerNodeId:trigger.id,mode:'payment',
          idempotencyKey:`pay:${order.id}:${wf.id}`,payload:{...billingReceipt(order),status:'paid'},maxAttempts:1
        },client);
        if (result.enqueued) count++;
      }
      return count;
    });
  }

  // Dev JSON fallback
  const store = ensureDevStoreLoaded();
  for (const order of store.billingOrders) {
    if (!order.paidAt || !order.pendingPaymentWorkflowIds?.length) continue;
    if (order.mode === 'live' && process.env.A2U_ENABLE_LIVE_PAYMENT_AUTOMATION !== 'true') {
      continue;
    }
    const owner = store.users.find((u) => u.id === order.userId && !isSuspended(u));
    const ws = owner && store.workspaces[owner.id];
    const jobs = (ws?.workflows ?? []).flatMap((workflow) => {
      if (!workflow.active || !order.pendingPaymentWorkflowIds?.includes(workflow.id)) return [];
      const trigger = workflow.nodes.find((node) => matchesPaymentTrigger(node, order));
      return trigger ? [{ workflow, trigger }] : [];
    });
    if (!(await persistBillingOrder({ ...order, pendingPaymentWorkflowIds: [] }))) continue;
    for (const { workflow, trigger } of jobs) {
      dispatched++;
      void runPublishedWorkflowOnServer({
        userId: order.userId,
        workflow,
        mode: 'payment',
        getAiClient,
        startTriggerId: trigger.id,
        webhookPayload: { ...billingReceipt(order), status: 'paid' },
      }).catch(() => undefined);
    }
  }
  return dispatched;
}

function getScheduleIntervalMs(node: ServerWorkflowNode): number {
  const val = Math.max(1, Number(node.parameters?.intervalValue || 15));
  const unit = String(node.parameters?.intervalUnit || 'minutes');
  if (unit === 'seconds') return Math.max(10000, val * 1000);
  if (unit === 'minutes') return val * 60 * 1000;
  if (unit === 'hours') return val * 60 * 60 * 1000;
  if (unit === 'days') return val * 24 * 60 * 60 * 1000;
  return 15 * 60 * 1000;
}

const runningScheduleKeys = new Set<string>();

export async function runSchedulerTickNow(
  getAiClient: () => GoogleGenAI | null,
  workerId = `sched_${process.pid}`
): Promise<number> {
  const settings = await getPlatformSettings();
  if (settings.maintenanceMode || !settings.realtimeSchedulerEnabled) {
    return 0;
  }

  if (isPostgresActive()) {
    await loadServerEnvironment();
    const enqueuedCount = (await claimDueSchedules(workerId, 25, async userId => {
      const quota = await checkExecutionQuota(userId);
      return {allowed:quota.allowed,minIntervalMs:Math.max(10000,quota.limits.minScheduleIntervalSeconds*1000)};
    })).length;

    await dispatchVerifiedPayments(getAiClient);

    if (process.env.A2U_DISABLE_INLINE_WORKER !== 'true') {
      await processExecutionQueueBatch(workerId, getAiClient, { limit: 5, maxPerWorkspace: 2 });
    }
    return enqueuedCount;
  }

  // Dev JSON fallback
  const store = ensureDevStoreLoaded();
  const now = Date.now();
  let started = 0;

  for (const [userId, ws] of Object.entries(store.workspaces)) {
    const owner = store.users.find((u) => u.id === userId);
    if (isSuspended(owner)) continue;
    const quota = await checkExecutionQuota(userId);
    if (!quota.allowed) continue;

    for (const wf of ws.workflows) {
      if (quota.limits.dailyExecutionsLimit > 0 && quota.usage.dailyExecutions >= quota.limits.dailyExecutionsLimit) break;
      if (!wf.active) continue;
      const scheduleNode = wf.nodes.find((n) => n.type === 'schedule' && !n.disabled);
      if (!scheduleNode) continue;

      const intervalMs = Math.max(quota.limits.minScheduleIntervalSeconds * 1000, getScheduleIntervalMs(scheduleNode));
      const lastRun = ws.lastScheduleRunAt[wf.id] || 0;
      if (now - lastRun < intervalMs) continue;

      const lockKey = `${userId}:${wf.id}`;
      if (runningScheduleKeys.has(lockKey)) continue;
      runningScheduleKeys.add(lockKey);
      ws.lastScheduleRunAt[wf.id] = now;
      started++;

      runPublishedWorkflowOnServer({
        userId,
        workflow: wf,
        mode: 'schedule',
        getAiClient,
        startTriggerId: scheduleNode.id,
      })
        .catch(() => undefined)
        .finally(() => {
          runningScheduleKeys.delete(lockKey);
        });
    }
  }
  return started;
}

function isTransientSchedulerDbError(err: unknown): boolean {
  const obj = err as { message?: string; code?: string } | null;
  const msg = String(obj?.message || '');
  const code = String(obj?.code || '');
  return (
    /Connection terminated unexpectedly|ECONNRESET|EPIPE|ETIMEDOUT|socket hang up/i.test(msg) ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT'
  );
}

export function startRealtimeBackgroundScheduler(getAiClient: () => GoogleGenAI | null): void {
  const inlineWorkerId = `app_${process.pid}_${crypto.randomBytes(2).toString('hex')}`;
  let tickRunning = false;
  let consecutiveFailures = 0;

  const runWithRetry = async () => {
    try {
      await runSchedulerTickNow(getAiClient, inlineWorkerId);
      consecutiveFailures = 0;
    } catch (err) {
      if (isTransientSchedulerDbError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await runSchedulerTickNow(getAiClient, inlineWorkerId);
        consecutiveFailures = 0;
        return;
      }
      throw err;
    }
  };

  setInterval(() => {
    if (tickRunning) return;
    tickRunning = true;
    void runWithRetry()
      .catch((err) => {
        consecutiveFailures++;
        if (isTransientSchedulerDbError(err) && consecutiveFailures < 2) {
          console.warn('[A2U Scheduler] Transient database connection reset; will retry next tick.');
          return;
        }
        console.error('[A2U Scheduler] Tick failed; inspect runtime health.');
      })
      .finally(() => { tickRunning = false; });
  }, 5000).unref();
}

function validPaymentWebhookSecret(node: ServerWorkflowNode, presented: string): boolean {
  const expected = node.parameters?.paymentWebhookSecret;
  if (typeof expected !== 'string' || expected.length < 24 || presented.length > 256) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(presented);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function triggerPublishedWebhooksOnServer(
  hookId: string,
  payload: unknown,
  getAiClient: () => GoogleGenAI | null,
  webhookSecret = '',
  webhookEventId?: string
): Promise<number> {
  const settings = await getPlatformSettings();
  if (settings.maintenanceMode || !settings.webhookIngestionEnabled) {
    return 0;
  }

  let triggered = 0;

  if (isPostgresActive()) {
    const targets = await repoGetActiveWebhookTargets(hookId);
    for (const { userId, workflow } of targets) {
      const owner = await getStoredUserById(userId);
      if (isSuspended(owner)) continue;
      const quota = await checkExecutionQuota(userId);
      if (!quota.allowed) continue;

      const hookNode = workflow.nodes.find(
        (n) => n.type === 'webhook' && !n.disabled && String(n.parameters?.hookId || '') === hookId
      );
      if (!hookNode) continue;

      if (
        (webhookSecret || settings.strictWebhookSecretEnabled || requiresPaymentWebhookSecret(workflow.nodes as never)) &&
        !validPaymentWebhookSecret(hookNode as ServerWorkflowNode, webhookSecret)
      ) {
        continue;
      }

      const res = await enqueueExecutionJob({
        workspaceUserId: userId,
        workflowId: workflow.id,
        triggerNodeId: hookNode.id,
        mode: 'webhook',
        ...(webhookEventId ? { idempotencyKey: `wh:${webhookEventId}:${workflow.id}` } : {}),
        payload,
      });
      if (res.enqueued) triggered++;
    }

    if (triggered > 0 && process.env.A2U_DISABLE_INLINE_WORKER !== 'true') {
      void processExecutionQueueBatch(`wh_${process.pid}`, getAiClient, { limit: 5, maxPerWorkspace: 2 }).catch(
        () => undefined
      );
    }
    return triggered;
  }

  // Dev JSON fallback
  const store = ensureDevStoreLoaded();
  for (const [userId, ws] of Object.entries(store.workspaces)) {
    const owner = store.users.find((u) => u.id === userId);
    if (isSuspended(owner)) continue;
    const quota = await checkExecutionQuota(userId);
    if (!quota.allowed) continue;
    for (const wf of ws.workflows) {
      if (quota.limits.dailyExecutionsLimit > 0 && quota.usage.dailyExecutions >= quota.limits.dailyExecutionsLimit) break;
      if (!wf.active) continue;
      const hookNode = wf.nodes.find(
        (n) => n.type === 'webhook' && !n.disabled && String(n.parameters?.hookId || '') === hookId
      );
      if (
        !hookNode ||
        ((webhookSecret || settings.strictWebhookSecretEnabled || requiresPaymentWebhookSecret(wf.nodes as never)) &&
          !validPaymentWebhookSecret(hookNode, webhookSecret))
      ) {
        continue;
      }
      triggered++;
      void runPublishedWorkflowOnServer({
        userId,
        workflow: wf,
        mode: 'webhook',
        getAiClient,
        startTriggerId: hookNode.id,
        webhookPayload: payload,
      }).catch(() => undefined);
    }
  }
  return triggered;
}
