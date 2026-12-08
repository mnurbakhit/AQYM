import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';
import { LANGUAGE_OPTIONS, STATIC_TRANSLATIONS } from './src/i18n/translations.ts';
import { BILLING_ACCESS_DAYS, GATEWAYS, GATEWAY_NAMES, MAX_YEARLY_DISCOUNT, paymentTriggerMode, requiresPaymentWebhookSecret, standaloneNodeGateway } from './src/data/billing.ts';
import type { BillingOrder, BillingReceipt, BillingSettings, Gateway, PaymentMode, PaymentWorkflow, WorkspaceGateway } from './src/data/billing.ts';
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
import { getMasterEncryptionKey } from './serverCrypto.ts';
import {
  closePostgresPool,
  getPostgresStoreVersion,
  initPostgresAndLoad,
  isPostgresConfigured,
  loadStoreFromPostgres,
  saveStoreToPostgres,
  type PostgresStoreSnapshot,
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

const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() ||
  process.env.A2U_SESSION_SECRET?.trim() ||
  crypto.createHmac('sha256', getMasterEncryptionKey()).update('a2u:session-secret:v1').digest('hex');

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

interface PersistedStore {
  paymentConnections: EncryptedPaymentConnection[];
  users: StoredUser[];
  workspaces: Record<string, UserWorkspaceData>;
  platformSettings: PlatformModuleSettings;
  adminAuditLogs: AdminAuditEntry[];
  translationCache: Record<string, Record<string, string>>;
  supportTickets: SupportTicket[];
  billingOrders: BillingOrder[];
  billingSettings: BillingSettings;
}

const defaultBillingSettings: BillingSettings = {
  siteOrigin: 'http://localhost:3000',
  workflows: Object.fromEntries(GATEWAYS.map((gateway, index) => [gateway, {
    enabled: false, mode: 'test', label: GATEWAY_NAMES[gateway], instructions: '',
    displayOrder: (index + 1) * 10, autoCheck: gateway === 'qpay',
  }])) as BillingSettings['workflows'],
};

function hydrateBillingSettings(saved?: Partial<BillingSettings> & Partial<Record<Gateway, Pick<PaymentWorkflow, 'enabled' | 'mode'>>>) {
  const result = structuredClone(defaultBillingSettings);
  if (saved?.siteOrigin) result.siteOrigin = saved.siteOrigin;
  for (const gateway of GATEWAYS) {
    result.workflows[gateway] = { ...result.workflows[gateway], ...saved?.[gateway], ...saved?.workflows?.[gateway] };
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
    codeNodeEnabled: true,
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

let storeCache: PersistedStore | null = null;
let knownPostgresVersion = 0;
let pendingPgWrites = 0;
let pgWriteChain: Promise<void> = Promise.resolve();
const localTestPlans = new Map<string, UsagePlanId>();

export function isLocalPlanTesting(): boolean {
  return process.env.NODE_ENV !== 'production' && process.argv.includes('--local-plan-test');
}

function getLocalTestPlan(userId?: string): UsagePlanDefinition | undefined {
  if (!userId || !isLocalPlanTesting()) return undefined;
  const id = localTestPlans.get(userId);
  return id ? getUsagePlans().find((plan) => plan.id === id) : undefined;
}

function hydratePersistedStore(parsed?: Partial<PersistedStore> | null): PersistedStore {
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
    };
  }
  const migrateBrandText = (val: unknown) =>
    typeof val === 'string' ? val.replace(/\bAQYM\b/g, 'A2U') : val;
  const defSettings = defaultPlatformSettings();
  const rawWebsite = (parsed.platformSettings?.websiteSettings || {}) as Partial<WebsitePlatformSettings>;
  const migratedWebsite: WebsitePlatformSettings = {
    ...defaultWebsiteSettings(),
    ...rawWebsite,
    platformName: (migrateBrandText(rawWebsite.platformName) as string) || 'A2U',
    siteTitle: (migrateBrandText(rawWebsite.siteTitle) as string) || 'A2U — Visual Workflow Automation',
    seoDescription: (migrateBrandText(rawWebsite.seoDescription) as string) || defaultWebsiteSettings().seoDescription,
    footerText: (migrateBrandText(rawWebsite.footerText) as string) || defaultWebsiteSettings().footerText,
    aboutSubtitle: (migrateBrandText(rawWebsite.aboutSubtitle) as string) || defaultWebsiteSettings().aboutSubtitle,
    aboutStory: (migrateBrandText(rawWebsite.aboutStory) as string) || defaultWebsiteSettings().aboutStory,
  };
  const rawSms = (parsed.platformSettings?.smsVerification || {}) as Partial<SmsVerificationConfig>;
  const migratedSms: SmsVerificationConfig = {
    ...defaultSmsVerificationConfig(),
    ...rawSms,
    senderName: (migrateBrandText(rawSms.senderName) as string) || 'A2U',
  };
  const migratedDefaultLang = parsed.platformSettings?.defaultLanguage || 'mn';
  const migratedCustomLanguages = Array.isArray(parsed.platformSettings?.customLanguages)
    ? parsed.platformSettings!.customLanguages.map((lang) => {
        if (!lang.translations) return lang;
        const nextTranslations: Record<string, string> = {};
        for (const [k, v] of Object.entries(lang.translations)) {
          nextTranslations[k] = typeof v === 'string' ? v.replace(/\bAQYM\b/g, 'A2U') : v;
        }
        return { ...lang, translations: nextTranslations };
      })
    : undefined;
  const rawUsers = Array.isArray(parsed.users) ? parsed.users : [];
  const hydratedUsers: StoredUser[] = rawUsers.map((u, idx) => ({
    ...u,
    role: u.role || (idx === 0 ? 'super_admin' : 'member'),
    status: u.status || 'active',
    plan: (u.role || (idx === 0 ? 'super_admin' : 'member')) === 'super_admin' ? undefined : u.plan,
    preferredLocale: u.preferredLocale || migratedDefaultLang,
  }));
  return {
    users: hydratedUsers,
    workspaces:
      parsed.workspaces && typeof parsed.workspaces === 'object'
        ? parsed.workspaces
        : {},
    platformSettings: {
      ...defSettings,
      ...(parsed.platformSettings || {}),
      defaultLanguage: migratedDefaultLang,
      ...(migratedCustomLanguages ? { customLanguages: migratedCustomLanguages } : {}),
      disabledConnectorTypes: Array.isArray(parsed.platformSettings?.disabledConnectorTypes)
        ? parsed.platformSettings!.disabledConnectorTypes.filter((t): t is string => typeof t === 'string')
        : [],
      enabledCategories: {
        ...defSettings.enabledCategories,
        ...(parsed.platformSettings?.enabledCategories || {}),
      },
      websiteSettings: migratedWebsite,
      smsVerification: migratedSms,
    },
    adminAuditLogs: Array.isArray(parsed.adminAuditLogs) ? parsed.adminAuditLogs : [],
    supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
    billingOrders: Array.isArray(parsed.billingOrders) ? parsed.billingOrders : [],
    paymentConnections: Array.isArray(parsed.paymentConnections) ? parsed.paymentConnections : [],
    billingSettings: hydrateBillingSettings(parsed.billingSettings),
    translationCache:
      parsed.translationCache && typeof parsed.translationCache === 'object'
        ? parsed.translationCache
        : {},
  };
}

function readJsonStoreFromDisk(): Partial<PersistedStore> | null {
  try {
    if (!fs.existsSync(STORE_FILE)) return null;
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    return JSON.parse(raw) as Partial<PersistedStore>;
  } catch {
    return null;
  }
}

function toPostgresSnapshot(store: PersistedStore): PostgresStoreSnapshot {
  return structuredClone(store) as unknown as PostgresStoreSnapshot;
}

export async function initPersistenceStore(): Promise<void> {
  if (!isPostgresConfigured()) {
    ensureStoreLoaded();
    console.log('[A2U Store] Using local JSON file persistence (.flowcraft-data/store.json)');
    return;
  }
  const loaded = await initPostgresAndLoad();
  if (loaded.empty) {
    const diskData = readJsonStoreFromDisk();
    storeCache = hydratePersistedStore(diskData);
    knownPostgresVersion = await saveStoreToPostgres(toPostgresSnapshot(storeCache));
    console.log(
      `[A2U Store] PostgreSQL initialized${diskData ? ' (migrated existing store.json)' : ''} · users: ${storeCache.users.length}`
    );
    return;
  }
  storeCache = hydratePersistedStore(loaded.snapshot as Partial<PersistedStore>);
  knownPostgresVersion = loaded.version;
  console.log(
    `[A2U Store] PostgreSQL connected (v${knownPostgresVersion}) · users: ${storeCache.users.length}`
  );
}

export async function syncStoreFromPostgresIfUpdated(): Promise<void> {
  if (!isPostgresConfigured() || pendingPgWrites > 0) return;
  try {
    const remoteVer = await getPostgresStoreVersion();
    if (remoteVer > knownPostgresVersion && pendingPgWrites === 0) {
      const loaded = await loadStoreFromPostgres();
      if (pendingPgWrites === 0) {
        storeCache = hydratePersistedStore(loaded.snapshot as Partial<PersistedStore>);
        knownPostgresVersion = loaded.version;
      }
    }
  } catch (err) {
    console.error('[A2U Postgres] Version sync warning:', err instanceof Error ? err.message : err);
  }
}

export async function flushPersistenceStore(): Promise<void> {
  await pgWriteChain.catch(() => undefined);
  await closePostgresPool();
}

export function getStorageBackendStatus(): {
  backend: 'postgresql' | 'json-file';
  pendingWrites: number;
  version: number;
} {
  return {
    backend: isPostgresConfigured() ? 'postgresql' : 'json-file',
    pendingWrites: pendingPgWrites,
    version: knownPostgresVersion,
  };
}

function ensureStoreLoaded(): PersistedStore {
  if (storeCache) return storeCache;
  storeCache = hydratePersistedStore(readJsonStoreFromDisk());
  return storeCache;
}

function isSuspended(user?: StoredUser): boolean {
  return user?.status === 'suspended' && (!user.suspendedUntil || !(Date.parse(user.suspendedUntil) <= Date.now()));
}

function toPublicUser(user: StoredUser): PublicUser {
  const { plan } = getUserEffectiveLimits(user);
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

function recordAudit(actorEmail: string, action: string, details: string, target?: string): void {
  const store = ensureStoreLoaded();
  store.adminAuditLogs.unshift({
    id: `aud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorEmail,
    action,
    ...(target ? { target } : {}),
    details,
  });
  store.adminAuditLogs = store.adminAuditLogs.slice(0, 150);
}

function saveStore(): boolean {
  const store = ensureStoreLoaded();
  if (isPostgresConfigured()) {
    const snapshot = toPostgresSnapshot(store);
    pendingPgWrites++;
    pgWriteChain = pgWriteChain
      .then(async () => {
        const newVer = await saveStoreToPostgres(snapshot);
        knownPostgresVersion = newVer;
      })
      .catch((err) => {
        console.error('[A2U Postgres] Failed to persist store transaction:', err instanceof Error ? err.message : err);
      })
      .finally(() => {
        pendingPgWrites = Math.max(0, pendingPgWrites - 1);
      });
    return true;
  }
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

function getPaidAccess(user?: StoredUser) {
  if (!user) return undefined;
  const now = Date.now();
  return getBillingOrders(user.id).find((order) => order.plan && order.mode === 'live' && order.paidAt &&
    Date.parse(order.accessStartsAt ?? '') <= now && Date.parse(order.accessExpiresAt ?? '') > now);
}

export function getBillingSettings(): BillingSettings {
  return ensureStoreLoaded().billingSettings;
}

export function updateBillingSettings(actor: PublicUser, settings: BillingSettings): boolean {
  const store = ensureStoreLoaded();
  const previous = store.billingSettings;
  const previousAudit = [...store.adminAuditLogs];
  store.billingSettings = settings;
  recordAudit(actor.email, 'BILLING_SETTINGS_UPDATED', 'Updated payment gateway settings');
  if (saveStore()) return true;
  store.billingSettings = previous;
  store.adminAuditLogs = previousAudit;
  return false;
}

function readPaymentConnection({ encryptedValues, ...connection }: EncryptedPaymentConnection): StoredPaymentConnection {
  return { ...connection, values: openPaymentConnection(connection.id, connection.ownerId, encryptedValues) };
}

export function getWorkspacePaymentConnections(ownerId: string): StoredPaymentConnection[] {
  return ensureStoreLoaded().paymentConnections.filter((connection) => connection.ownerId === ownerId).map(readPaymentConnection);
}

export function findWorkspacePaymentConnection(id: string, ownerId?: string): StoredPaymentConnection | undefined {
  const connection = ensureStoreLoaded().paymentConnections.find((entry) => entry.id === id && (!ownerId || entry.ownerId === ownerId));
  return connection && readPaymentConnection(connection);
}

export function saveWorkspacePaymentConnection(connection: StoredPaymentConnection): boolean {
  const store = ensureStoreLoaded();
  const previous = store.paymentConnections;
  const { values, ...entry } = connection;
  const encryptedValues = sealPaymentConnection(connection.id, connection.ownerId, values);
  store.paymentConnections = [...previous.filter(({ id }) => id !== connection.id), { ...entry, encryptedValues }];
  if (saveStore()) return true;
  store.paymentConnections = previous;
  return false;
}

export function getBillingOrders(userId?: string): BillingOrder[] {
  return ensureStoreLoaded().billingOrders.filter((order) => !userId || order.userId === userId);
}

export function billingReceipt(order: BillingOrder): BillingReceipt {
  return { id: order.id, gateway: order.gateway, mode: order.mode,
    purpose: order.plan ? 'plan' : 'standalone', planName: order.plan?.name, description: order.description,
    period: order.plan ? order.period ?? 'monthly' : undefined, reference: order.reference, amountCents: order.amountCents, currency: order.currency ?? 'USD',
    createdAt: order.createdAt, paidAt: order.paidAt, accessStartsAt: order.accessStartsAt, accessExpiresAt: order.accessExpiresAt,
    receiptMessage: order.paidAt ? order.receiptMessage : undefined };
}

export function getBillingReceiptForUser(userId: string, orderId: string): BillingReceipt | undefined {
  const order = ensureStoreLoaded().billingOrders.find((entry) => entry.userId === userId && entry.id === orderId);
  return order && billingReceipt(order);
}

export function persistBillingOrder(order: BillingOrder): boolean {
  const records = ensureStoreLoaded().billingOrders;
  const index = records.findIndex(({ id }) => id === order.id);
  const previous = records[index];
  if (index >= 0) records[index] = order;
  else records.push(order);
  if (saveStore()) return true;
  if (index >= 0) records[index] = previous;
  else records.pop();
  return false;
}

export function settleBillingOrder(id: string, paymentId: string): BillingOrder {
  const store = ensureStoreLoaded();
  const order = store.billingOrders.find((entry) => entry.id === id);
  if (!order) throw new Error('Checkout not found.');
  if (order.paidAt) return order;
  if (store.billingOrders.some((entry) => entry.gateway === order.gateway && entry.mode === order.mode && entry.connectionId === order.connectionId && entry.paymentId === paymentId)) {
    throw new Error('This payment already belongs to another checkout.');
  }
  const user = store.users.find(({ id }) => id === order.userId);
  if (order.plan && (!user || user.role === 'super_admin')) throw new Error('The purchasing account is unavailable.');
  if (!order.plan || order.mode === 'test') {
    const pendingPaymentWorkflowIds = order.plan || !user ? undefined
      : getOrCreateWorkspace(user.id).workflows
        .filter((workflow) => workflow.active && workflow.nodes.some((node) => matchesPaymentTrigger(node, order)))
        .map((workflow) => workflow.id);
    const completed = { ...order, paymentId, paidAt: new Date().toISOString(), pendingPaymentWorkflowIds };
    if (!persistBillingOrder(completed)) throw new Error('Could not save the verified payment. Try verifying the checkout again.');
    return completed;
  }
  const start = getBillingOrders(order.userId).reduce((latest, entry) =>
    entry.mode === 'live' && entry.accessExpiresAt ? Math.max(latest, Date.parse(entry.accessExpiresAt)) : latest, Date.now());
  const completed = { ...order, paymentId, paidAt: new Date().toISOString(),
    accessStartsAt: new Date(start).toISOString(), accessExpiresAt: new Date(start + BILLING_ACCESS_DAYS[order.period ?? 'monthly'] * 86400000).toISOString() };
  if (!persistBillingOrder(completed)) throw new Error('Could not save the verified payment. Try verifying the checkout again.');
  return completed;
}

function getSupportTier(user: PublicUser): SupportTier {
  if (user.role === 'super_admin') return 'priority';
  const stored = ensureStoreLoaded().users.find(({ id }) => id === user.id);
  return getAccountPlan(stored).supportTier ?? 'standard';
}

function isNewSupportTicket(ticket: SupportTicket): boolean {
  return ticket.status === 'open' && !ticket.messages.some((message) => message.fromSupport);
}

export function getNewSupportTicketCount(): number {
  return ensureStoreLoaded().supportTickets.filter(isNewSupportTicket).length;
}

export function listSupportTickets(user: PublicUser) {
  const tickets = ensureStoreLoaded().supportTickets.filter((ticket) => user.role === 'super_admin' || ticket.ownerId === user.id);
  return {
    supportTier: getSupportTier(user),
    tickets: tickets.map((ticket) => {
      const { messages, ...summary } = ticket;
      return { ...summary, ...(user.role === 'super_admin' ? { isNew: isNewSupportTicket(ticket) } : {}) };
    }).sort((a, b) =>
      Number(a.status !== 'open') - Number(b.status !== 'open') ||
      Number(b.priority === 'priority') - Number(a.priority === 'priority') ||
      b.updatedAt.localeCompare(a.updatedAt)),
  };
}

export function findSupportTicket(user: PublicUser, id: string): SupportTicket | undefined {
  return ensureStoreLoaded().supportTickets.find((ticket) =>
    ticket.id === id && (user.role === 'super_admin' || ticket.ownerId === user.id));
}

function supportMessage(user: PublicUser, text: string, fromSupport = false): TicketMessage {
  return { id: crypto.randomUUID(), author: user.name, fromSupport, text, createdAt: new Date().toISOString() };
}

export function createSupportTicket(user: PublicUser, subject: unknown, body: unknown) {
  const priority = getSupportTier(user);
  if (priority === 'none') return { error: 'Your usage plan does not include new support tickets.', status: 403 };
  const title = typeof subject === 'string' ? subject.trim() : '';
  const text = typeof body === 'string' ? body.trim() : '';
  if (!title || title.length > 120 || !text || text.length > 4000) {
    return { error: 'Enter a subject of up to 120 characters and a message of up to 4,000 characters.', status: 400 };
  }
  const message = supportMessage(user, text);
  const ticket: SupportTicket = {
    id: crypto.randomUUID(), ownerId: user.id, requester: user.name, subject: title, status: 'open', priority,
    createdAt: message.createdAt, updatedAt: message.createdAt, messages: [message],
  };
  const tickets = ensureStoreLoaded().supportTickets;
  tickets.push(ticket);
  if (!saveStore()) {
    tickets.pop();
    return { error: 'Could not save the ticket. Try again.', status: 503 };
  }
  return { ticket };
}

export function updateSupportTicket(user: PublicUser, id: string, change: { message?: unknown; status?: unknown }) {
  const ticket = findSupportTicket(user, id);
  if (!ticket) return { error: 'Ticket not found.', status: 404 };
  const previous = { status: ticket.status, updatedAt: ticket.updatedAt, messageCount: ticket.messages.length };
  if (change.message !== undefined) {
    const text = typeof change.message === 'string' ? change.message.trim() : '';
    if (!text || text.length > 4000) return { error: 'Enter a reply of up to 4,000 characters.', status: 400 };
    if (ticket.status !== 'open') return { error: 'Reopen this ticket before replying.', status: 409 };
    ticket.messages.push(supportMessage(user, text, user.role === 'super_admin'));
  } else if (change.status === 'open' || change.status === 'resolved') {
    ticket.status = change.status;
  } else {
    return { error: 'Choose a valid ticket update.', status: 400 };
  }
  ticket.updatedAt = new Date().toISOString();
  if (!saveStore()) {
    ticket.status = previous.status;
    ticket.updatedAt = previous.updatedAt;
    ticket.messages.length = previous.messageCount;
    return { error: 'Could not save the ticket update. Try again.', status: 503 };
  }
  return { ticket };
}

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

export function getUserEffectiveLimits(user: StoredUser): {
  plan: UsagePlanId | null;
  limits: PlanLimits;
} {
  if (user.role === 'super_admin') return { plan: null, limits: resolvePlanLimits(null, undefined, undefined, true) };
  const definition = getAccountPlan(user);
  return { plan: definition.id, limits: resolvePlanLimits(definition.id, getPaidAccess(user) || getLocalTestPlan(user.id) ? undefined : user.customLimits, [definition]) };
}

export function getOrCreateWorkspace(userId: string): UserWorkspaceData {
  const store = ensureStoreLoaded();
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
  return ws;
}

export function checkExecutionQuota(userId: string): {
  allowed: boolean;
  reason?: string;
  usage: UserUsageCounters;
  limits: PlanLimits;
  plan: UsagePlanId | null;
} {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  const ws = getOrCreateWorkspace(userId);
  const usage = ensureUserUsage(ws);
  const { plan, limits } = user
    ? getUserEffectiveLimits(user)
    : { plan: 'free' as UsagePlanId, limits: resolvePlanLimits('free') };

  if (limits.dailyExecutionsLimit > 0 && usage.dailyExecutions >= limits.dailyExecutionsLimit) {
    return {
      allowed: false,
      reason: `Daily execution quota reached (${usage.dailyExecutions}/${limits.dailyExecutionsLimit} on ${plan?.toUpperCase() ?? 'FREE'} plan). Upgrade plan in Insights to continue.`,
      usage,
      limits,
      plan,
    };
  }
  return { allowed: true, usage, limits, plan };
}

export function recordExecutionUsage(userId: string, count = 1): UserUsageCounters {
  const ws = getOrCreateWorkspace(userId);
  const usage = ensureUserUsage(ws);
  usage.dailyExecutions += count;
  usage.monthlyExecutions += count;
  saveStore();
  return usage;
}

export function checkAiQuota(userId: string): {
  allowed: boolean;
  reason?: string;
  usage: UserUsageCounters;
  limits: PlanLimits;
  plan: UsagePlanId | null;
} {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  const ws = getOrCreateWorkspace(userId);
  const usage = ensureUserUsage(ws);
  const { plan, limits } = user
    ? getUserEffectiveLimits(user)
    : { plan: 'free' as UsagePlanId, limits: resolvePlanLimits('free') };

  if (limits.dailyAiRequestsLimit > 0 && usage.dailyAiRequests >= limits.dailyAiRequestsLimit) {
    return {
      allowed: false,
      reason: `Daily AI request limit reached (${usage.dailyAiRequests}/${limits.dailyAiRequestsLimit} on ${plan?.toUpperCase() ?? 'FREE'} plan).`,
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

export function recordServerAiUsage(userId: string, totalTokens: number): UserUsageCounters {
  const ws = getOrCreateWorkspace(userId);
  const usage = ensureUserUsage(ws);
  const safeTokens = Math.max(0, Math.round(Number(totalTokens) || 0));
  usage.dailyAiRequests += 1;
  usage.dailyAiTokens += safeTokens;
  usage.monthlyAiTokens += safeTokens;
  saveStore();
  return usage;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const computed = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (computed.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(computed, storedBuf);
}

export function createSessionToken(user: PublicUser): string {
  const payload = {
    sub: user.id,
    email: user.email,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): PublicUser | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    const store = ensureStoreLoaded();
    const user = store.users.find((u) => u.id === parsed.sub);
    if (!user || isSuspended(user)) return null;
    return toPublicUser(user);
  } catch {
    return null;
  }
}

export function registerUser(
  name: string,
  email: string,
  password: string,
  preferredLocale: AppLocale = 'mn',
  phone?: string,
  phoneVerified = false
): { user: PublicUser; token: string } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const hasSuperAdmin = store.users.some((u) => u.role === 'super_admin');
  if (store.users.length > 0 && !store.platformSettings.registrationEnabled) {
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

  if (store.users.some((u) => u.email === cleanEmail)) {
    return { error: 'An account with this email already exists.', status: 409 };
  }

  const normalizedPhone = phone ? normalizePhoneNumber(phone) : '';
  const { hash, salt } = hashPassword(password);
  const assignedRole: UserRole = !hasSuperAdmin ? 'super_admin' : 'member';
  const newUser: StoredUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    name: cleanName.slice(0, 80),
    email: cleanEmail,
    role: assignedRole,
    status: 'active',
    preferredLocale,
    ...(normalizedPhone ? { phone: normalizedPhone, phoneVerified: Boolean(phoneVerified) } : {}),
    passwordHash: hash,
    salt,
    createdAt: new Date().toISOString(),
  };

  store.users.push(newUser);
  getOrCreateWorkspace(newUser.id);
  recordAudit(
    cleanEmail,
    assignedRole === 'super_admin' ? 'SUPER_ADMIN_BOOTSTRAP' : 'USER_REGISTERED',
    assignedRole === 'super_admin'
      ? 'Initial workspace owner registered as Super Admin'
      : 'New member account created',
    cleanEmail
  );
  saveStore();

  const publicUser = toPublicUser(newUser);
  return { user: publicUser, token: createSessionToken(publicUser) };
}

export function loginUser(
  email: string,
  password: string
): { user: PublicUser; token: string } | { error: string; status: number } {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    return { error: 'Email and password are required.', status: 400 };
  }
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.email === cleanEmail);
  if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
    return { error: 'Invalid email or password.', status: 401 };
  }
  if (isSuspended(user)) {
    return { error: 'This account has been suspended by the Super Admin.', status: 403 };
  }
  const publicUser = toPublicUser(user);
  return { user: publicUser, token: createSessionToken(publicUser) };
}

export function authenticateUserStep1(
  email: string,
  password: string
):
  | { user: PublicUser; token: string }
  | {
      requiresVerification: true;
      userId: string;
      methods: ('totp' | 'phone')[];
      phone?: string;
      maskedPhone?: string;
      provider?: 'verify_mn' | 'twilio';
    }
  | { error: string; status: number } {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    return { error: 'Email and password are required.', status: 400 };
  }
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.email === cleanEmail);
  if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
    return { error: 'Invalid email or password.', status: 401 };
  }
  if (isSuspended(user)) {
    return { error: 'This account has been suspended by the Super Admin.', status: 403 };
  }

  const methods: ('totp' | 'phone')[] = [];
  if (user.twoFactorEnabled && user.totpSecretEncrypted && store.platformSettings.twoFactorAuthEnabled !== false) {
    methods.push('totp');
  }
  const smsCfg = store.platformSettings.smsVerification;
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

  const publicUser = toPublicUser(user);
  return { user: publicUser, token: createSessionToken(publicUser) };
}

export function completeChallengeLogin(userId: string): { user: PublicUser; token: string } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User account not found.', status: 404 };
  if (isSuspended(user)) return { error: 'This account has been suspended by the Super Admin.', status: 403 };
  const publicUser = toPublicUser(user);
  return { user: publicUser, token: createSessionToken(publicUser) };
}

export function getStoredUserById(userId: string): StoredUser | undefined {
  return ensureStoreLoaded().users.find((u) => u.id === userId);
}

export function updateUserProfile(
  userId: string,
  patch: { name?: unknown; jobTitle?: unknown; bio?: unknown; avatarUrl?: unknown; phone?: unknown }
): { user: PublicUser } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User not found.', status: 404 };

  if (patch.name !== undefined) {
    const clean = typeof patch.name === 'string' ? patch.name.trim() : '';
    if (clean.length < 2 || clean.length > 80) {
      return { error: 'Display name must be between 2 and 80 characters.', status: 400 };
    }
    user.name = clean;
  }
  if (patch.jobTitle !== undefined) {
    user.jobTitle = typeof patch.jobTitle === 'string' ? patch.jobTitle.trim().slice(0, 80) : '';
  }
  if (patch.bio !== undefined) {
    user.bio = typeof patch.bio === 'string' ? patch.bio.trim().slice(0, 320) : '';
  }
  if (patch.avatarUrl !== undefined) {
    const safeAvatar = sanitizeImageOrUrl(patch.avatarUrl, 550_000);
    if (safeAvatar === undefined) {
      return { error: 'Avatar must be a PNG/JPG/WEBP image or valid HTTP(S) URL under 400 KB.', status: 400 };
    }
    user.avatarUrl = safeAvatar;
  }
  if (patch.phone !== undefined) {
    const raw = typeof patch.phone === 'string' ? patch.phone.trim() : '';
    if (!raw) {
      user.phone = '';
      user.phoneVerified = false;
    } else {
      const normalized = normalizePhoneNumber(raw);
      if (!normalized) {
        return { error: 'Enter a valid phone number (e.g. +97699112233 or 99112233).', status: 400 };
      }
      if (normalized !== user.phone) {
        user.phone = normalized;
        user.phoneVerified = false;
      }
    }
  }

  recordAudit(user.email, 'PROFILE_UPDATED', 'Updated profile details', user.email);
  saveStore();
  return { user: toPublicUser(user) };
}

export function markPhoneVerifiedForUser(userId: string, verifiedPhone: string): PublicUser | null {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return null;
  user.phone = verifiedPhone;
  user.phoneVerified = true;
  recordAudit(user.email, 'PHONE_VERIFIED', `Verified phone ${maskPhoneNumber(verifiedPhone)}`, user.email);
  saveStore();
  return toPublicUser(user);
}

export function updateUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): { ok: true } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User not found.', status: 404 };
  if (!currentPassword || !verifyPassword(currentPassword, user.salt, user.passwordHash)) {
    return { error: 'Current password is incorrect.', status: 401 };
  }
  if (!newPassword || newPassword.length < 6 || newPassword.length > 128) {
    return { error: 'New password must be 6 to 128 characters.', status: 400 };
  }
  const { hash, salt } = hashPassword(newPassword);
  user.passwordHash = hash;
  user.salt = salt;
  recordAudit(user.email, 'PASSWORD_CHANGED', 'Updated account password', user.email);
  saveStore();
  return { ok: true };
}

export function beginTwoFactorSetup(
  userId: string
): { secret: string; otpauthUri: string; issuer: string } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  if (store.platformSettings.twoFactorAuthEnabled === false) {
    return { error: 'Two-factor authentication is currently disabled by Super Admin.', status: 403 };
  }
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User not found.', status: 404 };
  const issuer = store.platformSettings.websiteSettings?.platformName || 'A2U';
  const secret = generateTotpSecret();
  user.pendingTotpSecretEncrypted = sealUserSecret(secret);
  saveStore();
  return {
    secret,
    issuer,
    otpauthUri: buildOtpAuthUri(user.email, issuer, secret),
  };
}

export function confirmTwoFactorSetup(
  userId: string,
  code: string
): { user: PublicUser; recoveryCodes: string[] } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User not found.', status: 404 };
  if (!user.pendingTotpSecretEncrypted) {
    return { error: 'No pending authenticator setup found. Generate a new setup key first.', status: 400 };
  }
  const secret = openUserSecret(user.pendingTotpSecretEncrypted);
  if (!secret || !verifyTotpCode(secret, code)) {
    return { error: 'Invalid 6-digit code from your authenticator app.', status: 400 };
  }
  const recoveryCodes = generateRecoveryCodes(6);
  user.totpSecretEncrypted = user.pendingTotpSecretEncrypted;
  delete user.pendingTotpSecretEncrypted;
  user.twoFactorEnabled = true;
  user.recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
  recordAudit(user.email, '2FA_ENABLED', 'Enabled TOTP two-factor authenticator', user.email);
  saveStore();
  return { user: toPublicUser(user), recoveryCodes };
}

export function disableTwoFactor(
  userId: string,
  verification: { password?: string; code?: string }
): { user: PublicUser } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User not found.', status: 404 };
  const validPassword = verification.password ? verifyPassword(verification.password, user.salt, user.passwordHash) : false;
  const validCode = verification.code ? verifyUserTotpOrRecovery(userId, verification.code) : false;
  if (!validPassword && !validCode) {
    return { error: 'Enter your current password or a valid 6-digit authenticator code.', status: 401 };
  }
  user.twoFactorEnabled = false;
  delete user.totpSecretEncrypted;
  delete user.pendingTotpSecretEncrypted;
  delete user.recoveryCodeHashes;
  recordAudit(user.email, '2FA_DISABLED', 'Disabled TOTP two-factor authenticator', user.email);
  saveStore();
  return { user: toPublicUser(user) };
}

export function verifyUserTotpOrRecovery(userId: string, rawCode: string): boolean {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user || !user.twoFactorEnabled || !user.totpSecretEncrypted) return false;
  const secret = openUserSecret(user.totpSecretEncrypted);
  if (secret && verifyTotpCode(secret, rawCode)) return true;

  const hashes = user.recoveryCodeHashes || [];
  const candidateHash = hashRecoveryCode(rawCode);
  const idx = hashes.findIndex((h) => h === candidateHash);
  if (idx !== -1) {
    user.recoveryCodeHashes = hashes.filter((_, i) => i !== idx);
    recordAudit(user.email, '2FA_RECOVERY_USED', 'Used one-time recovery code to sign in', user.email);
    saveStore();
    return true;
  }
  return false;
}

export function getSmsVerificationAdminState(): SmsVerificationConfig {
  const base = ensureStoreLoaded().platformSettings.smsVerification ?? defaultSmsVerificationConfig();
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

export function getSupportEmailAdminState(): SupportEmailNotificationConfig {
  const base =
    ensureStoreLoaded().platformSettings.supportEmailNotification ?? defaultSupportEmailConfig();
  return {
    ...defaultSupportEmailConfig(),
    ...base,
    hasSmtpPassword: Boolean(process.env.SUPPORT_SMTP_PASS?.trim()),
  };
}

export function getSuperAdminEmails(): string[] {
  const store = ensureStoreLoaded();
  return store.users
    .filter((u) => u.role === 'super_admin' && u.status !== 'suspended' && u.email)
    .map((u) => u.email.trim().toLowerCase());
}

export function getPublicPlatformConfig() {
  const store = ensureStoreLoaded();
  const s = store.platformSettings;
  const sms = s.smsVerification ?? defaultSmsVerificationConfig();
  return {
    hasSuperAdmin: store.users.some((u) => u.role === 'super_admin'),
    settings: {
      registrationEnabled: s.registrationEnabled,
      defaultLanguage: s.defaultLanguage,
      supportedLanguages: getWorkspaceLanguages(),
      enabledCategories: s.enabledCategories,
      disabledConnectorTypes: s.disabledConnectorTypes ?? [],
      aiErrorFixerEnabled: s.aiErrorFixerEnabled,
      aiWorkflowBuilderEnabled: s.aiWorkflowBuilderEnabled !== false,
      twoFactorAuthEnabled: s.twoFactorAuthEnabled !== false,
      codeNodeEnabled: s.codeNodeEnabled !== false,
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

export function claimSuperAdminAccess(
  userId: string,
  passcode?: string
): { user: PublicUser; token: string } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const user = store.users.find((u) => u.id === userId);
  if (!user) return { error: 'User not found.', status: 404 };

  const hasSuperAdmin = store.users.some((u) => u.role === 'super_admin');
  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();

  if (envPasscode) {
    const provided = Buffer.from(String(passcode || ''));
    const expected = Buffer.from(envPasscode);
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return { error: 'Invalid Super Admin passcode.', status: 403 };
    }
  } else if (hasSuperAdmin && user.role !== 'super_admin') {
    return { error: 'A Super Admin has already been claimed for this workspace.', status: 403 };
  }

  user.role = 'super_admin';
  delete user.plan;
  delete user.customLimits;
  recordAudit(user.email, 'SUPER_ADMIN_CLAIMED', 'User elevated to Super Admin', user.email);
  saveStore();
  const publicUser = toPublicUser(user);
  return { user: publicUser, token: createSessionToken(publicUser) };
}

export function getPlatformSettings(): PlatformModuleSettings {
  return ensureStoreLoaded().platformSettings;
}

function mergeCatalog<T>(builtIn: T[], overrides: T[] = [], removed: string[] = [], getId: (item: T) => string): T[] {
  const items = new Map(builtIn.map((item) => [getId(item), item]));
  overrides.forEach((item) => items.set(getId(item), item));
  return [...items.values()].filter((item) => !removed.includes(getId(item)));
}

export function getUsagePlans(): UsagePlanDefinition[] {
  const settings = getPlatformSettings();
  return mergeCatalog(USAGE_PLAN_CATALOG, settings.customPlans, settings.removedPlanIds, ({ id }) => id);
}

function getDefaultPlan(): UsagePlanDefinition {
  const plans = getUsagePlans();
  return plans.find(({ id, monthlyPriceUsd }) => id === 'free' && monthlyPriceUsd === 0) ??
    plans.find(({ monthlyPriceUsd }) => monthlyPriceUsd === 0) ?? USAGE_PLAN_CATALOG[0];
}

function getAccountPlan(user?: StoredUser): UsagePlanDefinition {
  return getLocalTestPlan(user?.id) ?? getPaidAccess(user)?.plan ?? getUsagePlans().find(({ id }) => id === user?.plan) ?? getDefaultPlan();
}

export function setLocalTestPlan(userId: string, planId: unknown) {
  if (!isLocalPlanTesting()) return { error: 'Local plan testing is unavailable.', status: 404 };
  const user = ensureStoreLoaded().users.find(({ id }) => id === userId);
  if (!user || user.role === 'super_admin') return { error: 'Sign in with a Member account to test plan limits.', status: 403 };
  if (planId === null) localTestPlans.delete(userId);
  else {
    const plan = getUsagePlans().find(({ id }) => id === planId);
    if (!plan) return { error: 'Choose an available usage plan.', status: 400 };
    localTestPlans.set(userId, plan.id);
  }
  return { plan: getAccountPlan(user), limits: getUserEffectiveLimits(user).limits, testing: planId !== null };
}

export function chooseFreePlan(userId: string, planId: unknown) {
  const user = ensureStoreLoaded().users.find(({ id }) => id === userId);
  const plan = getUsagePlans().find(({ id, monthlyPriceUsd }) => id === planId && monthlyPriceUsd === 0);
  if (!user || user.role === 'super_admin') return { error: 'This account does not need a usage plan.', status: 403 };
  if (!plan) return { error: 'Select a free usage plan.', status: 400 };
  const previous = user.plan;
  const previousLimits = user.customLimits;
  user.plan = plan.id;
  delete user.customLimits;
  if (!saveStore()) {
    user.plan = previous;
    user.customLimits = previousLimits;
    return { error: 'Could not save the free plan.', status: 503 };
  }
  return { plan: plan.name, startsAfter: getPaidAccess(user)?.accessExpiresAt };
}

export function savePreferredLocale(userId: string, locale: unknown): boolean {
  const user = ensureStoreLoaded().users.find(({ id }) => id === userId);
  if (!user || !getWorkspaceLanguages().some(({ code }) => code === locale)) return false;
  user.preferredLocale = String(locale);
  saveStore();
  return true;
}

export function getWorkspaceLanguages(): WorkspaceLanguage[] {
  const settings = getPlatformSettings();
  return mergeCatalog(LANGUAGE_OPTIONS, settings.customLanguages, settings.removedLanguageCodes, ({ code }) => code);
}

export function saveUsagePlan(actorEmail: string, input: Partial<UsagePlanDefinition>) {
  const { id, name, audience, description, monthlyPriceUsd, priceMnt, yearlyEnabled, yearlyDiscountPercent, limits, supportTier = 'standard' } = input;
  if (!['none', 'standard', 'priority'].includes(supportTier)) return { error: 'Choose a valid support tier.' };
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(id)) {
    return { error: 'Choose a plan ID using 2–32 lowercase letters, digits or hyphens.' };
  }
  if (typeof name !== 'string' || !name.trim() || name.length > 80 ||
      typeof audience !== 'string' || audience.length > 120 ||
      typeof description !== 'string' || description.length > 500 ||
      typeof monthlyPriceUsd !== 'number' || !Number.isFinite(monthlyPriceUsd) ||
      monthlyPriceUsd < 0 || monthlyPriceUsd > 1000000 || Math.round(monthlyPriceUsd * 100) / 100 !== monthlyPriceUsd) {
    return { error: 'Enter a valid name, audience, description and monthly price.' };
  }
  if ((yearlyEnabled !== undefined && typeof yearlyEnabled !== 'boolean') ||
      (yearlyDiscountPercent !== undefined && (!Number.isInteger(yearlyDiscountPercent) || yearlyDiscountPercent < 0 || yearlyDiscountPercent > MAX_YEARLY_DISCOUNT))) {
    return { error: `Enter a yearly discount between 0 and ${MAX_YEARLY_DISCOUNT}%.` };
  }
  if (priceMnt !== undefined && (!Number.isSafeInteger(priceMnt) || priceMnt < 10 || priceMnt > 1000000000 || monthlyPriceUsd === 0)) {
    return { error: 'Set a whole MNT price of at least ₮10 on a paid plan, or leave it blank.' };
  }
  if (!limits || !(['maxWorkflows', 'maxPublishedWorkflows', 'dailyExecutionsLimit',
      'dailyAiRequestsLimit', 'monthlyAiTokensLimit', 'minScheduleIntervalSeconds'] as const)
      .every((key) => Number.isSafeInteger(limits[key]) && limits[key] >= (key === 'minScheduleIntervalSeconds' ? 10 : 1)) ||
      limits.maxPublishedWorkflows > limits.maxWorkflows) {
    return { error: 'Enter positive whole limits, at least 10 seconds between runs, and no more published than total workflows.' };
  }
  const plan = { id, name: name.trim(), audience: audience.trim(), description: description.trim(), monthlyPriceUsd, priceMnt, yearlyEnabled, yearlyDiscountPercent, supportTier, limits: resolvePlanLimits('free', limits) };
  const settings = getPlatformSettings();
  settings.customPlans = [...(settings.customPlans ?? []).filter((entry) => entry.id !== id), plan];
  settings.removedPlanIds = settings.removedPlanIds?.filter((removed) => removed !== id);
  settings.updatedAt = new Date().toISOString();
  recordAudit(actorEmail, 'USAGE_PLAN_SAVED', `Saved usage plan ${plan.name}`, id);
  saveStore();
  return { plan, settings };
}

export function removeUsagePlan(actorEmail: string, id: string, replacementId: unknown) {
  const remaining = getUsagePlans().filter((plan) => plan.id !== id);
  if (!getUsagePlans().some((plan) => plan.id === id)) return { error: 'Plan not found.', status: 404 };
  if (remaining.length === 0) return { error: 'Keep at least one usage plan.', status: 409 };
  const store = ensureStoreLoaded();
  const assigned = store.users.filter((user) => user.role !== 'super_admin' && (user.plan ?? getDefaultPlan().id) === id);
  const replacement = remaining.find((plan) => plan.id === replacementId);
  if (assigned.length && !replacement) return { error: 'Choose a replacement plan for assigned users.', status: 409 };
  if (replacement) assigned.forEach((user) => { user.plan = replacement.id; });
  const settings = store.platformSettings;
  settings.customPlans = settings.customPlans?.filter((plan) => plan.id !== id);
  settings.removedPlanIds = [...(settings.removedPlanIds ?? []), id];
  settings.updatedAt = new Date().toISOString();
  recordAudit(actorEmail, 'USAGE_PLAN_REMOVED', `Removed ${id}; reassigned ${assigned.length} user(s)`, id);
  saveStore();
  return { settings };
}

export const WORKSPACE_LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/;

export function saveWorkspaceLanguage(actorEmail: string, input: Partial<WorkspaceLanguage>) {
  const { code, englishName, nativeName, translations } = input;
  if (typeof code !== 'string' || !WORKSPACE_LANGUAGE_CODE.test(code)) {
    return { error: 'Choose a language code such as ja or pt-br.' };
  }
  if (typeof englishName !== 'string' || !englishName.trim() || englishName.length > 80 ||
      typeof nativeName !== 'string' || !nativeName.trim() || nativeName.length > 80) {
    return { error: 'Enter the English and native names of the language.' };
  }
  if (translations && (typeof translations !== 'object' || Array.isArray(translations) ||
      Object.entries(translations).some(([key, value]) => !Object.hasOwn(STATIC_TRANSLATIONS.en, key) ||
        typeof value !== 'string' || !value.trim() || value.length > 1200))) {
    return { error: 'Use existing interface translation keys and non-empty text values of up to 1,200 characters.' };
  }
  const language = { code, englishName: englishName.trim(), nativeName: nativeName.trim(), short: code.toUpperCase(), translations };
  const settings = getPlatformSettings();
  settings.customLanguages = [...(settings.customLanguages ?? []).filter((entry) => entry.code !== code), language];
  settings.removedLanguageCodes = settings.removedLanguageCodes?.filter((removed) => removed !== code);
  settings.updatedAt = new Date().toISOString();
  recordAudit(actorEmail, 'LANGUAGE_SAVED', `Saved language ${language.englishName}`, code);
  saveStore();
  return { language, settings };
}

export function removeWorkspaceLanguage(actorEmail: string, code: string) {
  const languages = getWorkspaceLanguages();
  if (!languages.some((language) => language.code === code)) return { error: 'Language not found.', status: 404 };
  const remaining = languages.filter((language) => language.code !== code);
  if (remaining.length === 0) return { error: 'Keep at least one workspace language.', status: 409 };
  const store = ensureStoreLoaded();
  const settings = store.platformSettings;
  settings.customLanguages = settings.customLanguages?.filter((language) => language.code !== code);
  settings.removedLanguageCodes = [...(settings.removedLanguageCodes ?? []), code];
  if (settings.defaultLanguage === code) settings.defaultLanguage = remaining[0].code;
  store.users.forEach((user) => {
    if (user.preferredLocale === code) user.preferredLocale = settings.defaultLanguage;
  });
  settings.updatedAt = new Date().toISOString();
  recordAudit(actorEmail, 'LANGUAGE_REMOVED', `Removed language ${code}`, code);
  saveStore();
  return { settings };
}

export function updatePlatformSettings(
  actorEmail: string,
  patch: Partial<PlatformModuleSettings>
): PlatformModuleSettings {
  const store = ensureStoreLoaded();
  const current = store.platformSettings;

  let nextDisabledConnectors = current.disabledConnectorTypes ?? [];
  if (Array.isArray(patch.disabledConnectorTypes)) {
    nextDisabledConnectors = [...new Set(
      patch.disabledConnectorTypes
        .filter((t): t is string => typeof t === 'string' && Boolean(NODE_CATALOG_MAP[t as keyof typeof NODE_CATALOG_MAP]))
    )];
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
      showLanguageSwitcher: typeof w.showLanguageSwitcher === 'boolean' ? w.showLanguageSwitcher : nextWebsite.showLanguageSwitcher,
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
        typeof se.recipientEmails === 'string'
          ? se.recipientEmails.trim().slice(0, 500)
          : nextSupportEmail.recipientEmails,
      notifyOnNewTicket:
        typeof se.notifyOnNewTicket === 'boolean'
          ? se.notifyOnNewTicket
          : nextSupportEmail.notifyOnNewTicket,
      notifyOnCustomerReply:
        typeof se.notifyOnCustomerReply === 'boolean'
          ? se.notifyOnCustomerReply
          : nextSupportEmail.notifyOnCustomerReply,
      smtpHost:
        typeof se.smtpHost === 'string'
          ? se.smtpHost.trim().slice(0, 180)
          : nextSupportEmail.smtpHost,
      smtpPort:
        Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535
          ? Math.round(rawPort)
          : nextSupportEmail.smtpPort || 587,
      smtpSecure: typeof se.smtpSecure === 'boolean' ? se.smtpSecure : nextSupportEmail.smtpSecure,
      smtpUser:
        typeof se.smtpUser === 'string'
          ? se.smtpUser.trim().slice(0, 180)
          : nextSupportEmail.smtpUser,
      fromEmail:
        typeof se.fromEmail === 'string'
          ? se.fromEmail.trim().slice(0, 180)
          : nextSupportEmail.fromEmail,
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
    ...(patch.defaultLanguage && getWorkspaceLanguages().some(({ code }) => code === patch.defaultLanguage)
      ? { defaultLanguage: patch.defaultLanguage }
      : {}),
    disabledConnectorTypes: nextDisabledConnectors,
    websiteSettings: nextWebsite,
    smsVerification: nextSms,
    supportEmailNotification: nextSupportEmail,
    enabledCategories: {
      ...current.enabledCategories,
      ...(patch.enabledCategories && typeof patch.enabledCategories === 'object'
        ? patch.enabledCategories
        : {}),
    },
    updatedAt: new Date().toISOString(),
  };
  store.platformSettings = next;
  recordAudit(actorEmail, 'SETTINGS_UPDATED', 'Updated platform module, branding, or security settings');
  saveStore();
  return {
    ...next,
    smsVerification: getSmsVerificationAdminState(),
    supportEmailNotification: getSupportEmailAdminState(),
  };
}

export function getInsightsSummary(requestingUser: PublicUser) {
  const store = ensureStoreLoaded();
  const me = store.users.find((u) => u.id === requestingUser.id);
  const meWs = getOrCreateWorkspace(requestingUser.id);
  const myUsage = ensureUserUsage(meWs);
  const myEffective = me
    ? getUserEffectiveLimits(me)
    : { plan: 'free' as UsagePlanId, limits: resolvePlanLimits('free') };

  const isSuperAdmin = requestingUser.role === 'super_admin';
  const visibleUsers = isSuperAdmin ? store.users : store.users.filter(({ id }) => id === requestingUser.id);
  const creators = visibleUsers.map((u) => {
    const ws = getOrCreateWorkspace(u.id);
    const usage = ensureUserUsage(ws);
    const { plan, limits } = getUserEffectiveLimits(u);
    const lastExec = ws.executions[0]?.startedAt;
    const lastWf = ws.workflows.reduce<string | undefined>((latest, wf) => {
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
      workflowCount: ws.workflows.length,
      publishedCount: ws.workflows.filter((w) => w.active).length,
      totalExecutions: ws.executions.length,
      errorCount: ws.executions.filter((e) => e.status === 'error').length,
      lastActiveAt,
      createdAt: u.createdAt,
    };
  });

  return {
    currentUser: me ? toPublicUser(me) : requestingUser,
    currentPlan: myEffective.plan,
    limits: myEffective.limits,
    usage: myUsage,
    plans: isSuperAdmin ? getUsagePlans() : [getAccountPlan(me)],
    creators,
  };
}

export function changeUserPlan(
  actor: PublicUser,
  targetUserId: string,
  plan: UsagePlanId,
  customLimits?: Partial<PlanLimits>
): { user: PublicUser; limits: PlanLimits } | { error: string; status: number } {
  if (actor.role !== 'super_admin') return { error: 'Only Super Admin can change usage plans.', status: 403 };
  const store = ensureStoreLoaded();
  if (!getUsagePlans().some((entry) => entry.id === plan)) {
    return { error: 'Invalid usage plan tier.', status: 400 };
  }
  const target = store.users.find((u) => u.id === targetUserId);
  if (!target) return { error: 'User not found.', status: 404 };

  if (target.role === 'super_admin') return { error: 'Super Admins have unlimited access without a usage plan.', status: 409 };
  target.plan = plan;
  if (customLimits && typeof customLimits === 'object') target.customLimits = customLimits;

  const effective = getUserEffectiveLimits(target);
  recordAudit(
    actor.email,
    'PLAN_UPDATED',
    `Assigned ${plan.toUpperCase()} usage limits plan to ${target.name}`,
    target.email
  );
  saveStore();
  return { user: toPublicUser(target), limits: effective.limits };
}

export function getAdminOverview() {
  const store = ensureStoreLoaded();
  const usersSummary = store.users.map((u) => {
    const ws = getOrCreateWorkspace(u.id);
    const usage = ensureUserUsage(ws);
    const { plan, limits } = getUserEffectiveLimits(u);
    return {
      user: toPublicUser(u),
      plan,
      limits,
      usage,
      workflowCount: ws.workflows.length,
      publishedCount: ws.workflows.filter((w) => w.active).length,
      executionCount: ws.executions.length,
      errorCount: ws.executions.filter((e) => e.status === 'error').length,
      credentialCount: ws.credentials.length,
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

  for (const u of store.users) {
    const ws = store.workspaces[u.id];
    if (!ws) continue;
    for (const wf of ws.workflows) {
      globalWorkflows.push({
        userId: u.id,
        ownerName: u.name,
        ownerEmail: u.email,
        workflow: wf,
      });
    }
    for (const ex of ws.executions) {
      globalExecutions.push(ex);
      if (ex.status === 'error') totalErrors++;
    }
  }

  globalExecutions.sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  );

  const translationCacheCounts: Record<string, number> = {};
  for (const [loc, dict] of Object.entries(store.translationCache || {})) {
    translationCacheCounts[loc] = Object.keys(dict || {}).length;
  }

  return {
    metrics: {
      totalUsers: store.users.length,
      activeUsers: store.users.filter((u) => !isSuspended(u)).length,
      totalWorkflows: globalWorkflows.length,
      publishedWorkflows: globalWorkflows.filter((g) => g.workflow.active).length,
      totalExecutions: globalExecutions.length,
      totalErrors,
      totalCredentials: usersSummary.reduce((s, u) => s + u.credentialCount, 0),
    },
    users: usersSummary,
    workflows: globalWorkflows,
    recentExecutions: globalExecutions.slice(0, 40),
    auditLogs: store.adminAuditLogs.slice(0, 60),
    platformSettings: {
      ...store.platformSettings,
      websiteSettings: store.platformSettings.websiteSettings ?? defaultWebsiteSettings(),
      smsVerification: getSmsVerificationAdminState(),
      supportEmailNotification: getSupportEmailAdminState(),
    },
    plans: getUsagePlans(),
    languages: getWorkspaceLanguages(),
    translationCacheCounts,
  };
}

export function adminUpdateUser(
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
): { user: PublicUser } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const target = store.users.find((u) => u.id === targetUserId);
  if (!target) return { error: 'User not found.', status: 404 };

  if (target.id === actor.id) {
    if (patch.role && patch.role !== 'super_admin') {
      return { error: 'You cannot demote your own Super Admin account.', status: 400 };
    }
    if (patch.status === 'suspended') {
      return { error: 'You cannot suspend your own account.', status: 400 };
    }
  }

  if (patch.banHours != null && (patch.status !== 'suspended' || typeof patch.banHours !== 'number' ||
      !Number.isSafeInteger(patch.banHours) || patch.banHours < 1 || patch.banHours > 8760)) {
    return { error: 'Choose 1–8760 hours or a permanent ban.', status: 400 };
  }
  const previous = { ...target };
  const previousAudit = [...store.adminAuditLogs];
  if ((patch.role ?? target.role) === 'super_admin' && (patch.plan !== undefined || patch.customLimits !== undefined)) {
    return { error: 'Super Admins have unlimited access without a usage plan.', status: 409 };
  }
  if (patch.role && ['super_admin', 'admin', 'member'].includes(patch.role)) {
    target.role = patch.role;
    if (target.role === 'super_admin') {
      delete target.plan;
      delete target.customLimits;
    }
  }
  if (patch.status && ['active', 'suspended'].includes(patch.status)) {
    target.status = patch.status;
    target.suspendedUntil = patch.status === 'suspended' && typeof patch.banHours === 'number'
      ? new Date(Date.now() + patch.banHours * 3600000).toISOString() : undefined;
  }
  if (patch.plan && getUsagePlans().some((entry) => entry.id === patch.plan)) {
    target.plan = patch.plan;
  }
  if (patch.customLimits && typeof patch.customLimits === 'object') {
    target.customLimits = patch.customLimits;
  }
  if (typeof patch.name === 'string' && patch.name.trim().length >= 2) {
    target.name = patch.name.trim().slice(0, 80);
  }

  recordAudit(
    actor.email,
    'USER_UPDATED',
    `Updated role=${target.role}, status=${target.status}${target.suspendedUntil ? ` until ${target.suspendedUntil}` : ''}, plan=${getUserEffectiveLimits(target).plan ?? 'unlimited'}`,
    target.email
  );
  if (!saveStore()) {
    store.users[store.users.indexOf(target)] = previous;
    store.adminAuditLogs = previousAudit;
    return { error: 'Could not save user access settings.', status: 503 };
  }
  return { user: toPublicUser(target) };
}

export function adminDeleteUser(
  actor: PublicUser,
  targetUserId: string
): { deleted: boolean } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  if (targetUserId === actor.id) {
    return { error: 'You cannot delete your own active Super Admin account.', status: 400 };
  }
  const idx = store.users.findIndex((u) => u.id === targetUserId);
  if (idx === -1) return { error: 'User not found.', status: 404 };
  const removed = store.users[idx];
  const workspace = store.workspaces[targetUserId];
  const previousConnections = store.paymentConnections;
  const previousAudit = [...store.adminAuditLogs];
  store.users.splice(idx, 1);
  delete store.workspaces[targetUserId];
  store.paymentConnections = previousConnections.filter((entry) => entry.ownerId !== targetUserId);
  recordAudit(actor.email, 'USER_DELETED', 'Removed user account and workspace', removed.email);
  if (!saveStore()) {
    store.users.splice(idx, 0, removed);
    if (workspace) store.workspaces[targetUserId] = workspace;
    store.paymentConnections = previousConnections;
    store.adminAuditLogs = previousAudit;
    return { error: 'Could not delete the user account.', status: 503 };
  }
  return { deleted: true };
}

export function adminToggleUserWorkflow(
  actor: PublicUser,
  targetUserId: string,
  workflowId: string,
  active: boolean
): { workflow: ServerWorkflow } | { error: string; status: number } {
  const store = ensureStoreLoaded();
  const ws = store.workspaces[targetUserId];
  if (!ws) return { error: 'Workspace not found.', status: 404 };
  const wf = ws.workflows.find((w) => w.id === workflowId);
  if (!wf) return { error: 'Workflow not found.', status: 404 };
  wf.active = active;
  wf.updatedAt = new Date().toISOString();
  recordAudit(
    actor.email,
    active ? 'WORKFLOW_PUBLISHED_BY_ADMIN' : 'WORKFLOW_PAUSED_BY_ADMIN',
    `${active ? 'Published' : 'Paused'} "${wf.name}"`,
    wf.id
  );
  saveStore();
  return { workflow: wf };
}

export function getCachedTranslations(locale: string): Record<string, string> {
  const store = ensureStoreLoaded();
  return store.translationCache[locale] || {};
}

export function saveCachedTranslations(locale: string, pairs: Record<string, string>): void {
  const store = ensureStoreLoaded();
  if (!store.translationCache[locale]) {
    store.translationCache[locale] = {};
  }
  Object.assign(store.translationCache[locale], pairs);
  saveStore();
}

export function clearTranslationCache(actorEmail: string, locale?: string): void {
  const store = ensureStoreLoaded();
  if (locale) {
    delete store.translationCache[locale];
  } else {
    store.translationCache = {};
  }
  recordAudit(
    actorEmail,
    'TRANSLATION_CACHE_CLEARED',
    locale ? `Cleared translation cache for ${locale}` : 'Cleared all translation caches'
  );
  saveStore();
}

export function getWebhookOwners(hookId: string): string[] {
  const store = ensureStoreLoaded();
  return store.users.filter(({ id }) => store.workspaces[id]?.workflows.some((workflow) =>
    workflow.nodes.some((node) => node.type === 'webhook' && node.parameters?.hookId === hookId)))
    .map(({ id }) => id);
}

export function syncUserWorkspace(
  userId: string,
  payload: {
    workflows?: ServerWorkflow[];
    credentials?: ServerCredential[];
    executions?: ServerExecutionRecord[];
    logs?: ServerLogEntry[];
  }
): UserWorkspaceData {
  const store = ensureStoreLoaded();
  const owner = store.users.find((u) => u.id === userId);
  const ws = getOrCreateWorkspace(userId);
  const { limits } = owner
    ? getUserEffectiveLimits(owner)
    : { limits: resolvePlanLimits('free') };

  if (Array.isArray(payload.workflows)) {
    const previous = new Map(ws.workflows.map((workflow) => [workflow.id, workflow]));
    const incomingIds = new Set(payload.workflows.map(({ id }) => id));
    let availableSlots = Math.max(0, limits.maxWorkflows - ws.workflows.filter(({ id }) => incomingIds.has(id)).length);
    let publishedSeen = payload.workflows.filter((workflow) => workflow.active && previous.get(workflow.id)?.active).length;
    ws.workflows = payload.workflows.filter(({ id }) => {
      if (limits.maxWorkflows === 0 || previous.has(id)) return true;
      if (availableSlots <= 0) return false;
      availableSlots--;
      return true;
    }).map((wf) => {
      const alreadyPublished = Boolean(previous.get(wf.id)?.active);
      const nextActive = Boolean(wf.active) && (limits.maxPublishedWorkflows === 0 || alreadyPublished || publishedSeen < limits.maxPublishedWorkflows);
      if (nextActive && !alreadyPublished) publishedSeen++;
      return {
        ...wf,
        active: nextActive,
        createdByUserId: wf.createdByUserId || owner?.id || userId,
        createdByName: wf.createdByName || owner?.name || 'Workspace Owner',
        createdByEmail: wf.createdByEmail || owner?.email,
      };
    });
  }
  if (Array.isArray(payload.credentials)) {
    ws.credentials = payload.credentials.slice(0, 100);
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
  saveStore();
  return ws;
}

export function clearUserLogs(userId: string, workflowId?: string): ServerLogEntry[] {
  const ws = getOrCreateWorkspace(userId);
  ws.logs = workflowId ? ws.logs.filter((l) => l.workflowId !== workflowId) : [];
  saveStore();
  return ws.logs;
}

// ============================================================================
// SERVER-SIDE BACKGROUND WORKFLOW ENGINE
// ============================================================================

export function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 0
    ) {
      return true;
    }
  }
  return false;
}

async function serverSafeFetch(args: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ status: number; statusText: string; data: unknown }> {
  const parsedUrl = new URL(args.url.trim());
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  if (ensureStoreLoaded().platformSettings.ssrfProtectionEnabled !== false && isBlockedHostname(parsedUrl.hostname)) {
    throw new Error('Private or loopback addresses are blocked by SSRF Protection.');
  }
  const safeMethod = String(args.method || 'GET').toUpperCase();
  const outboundHeaders: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'User-Agent': 'Flowcraft-Realtime-Worker/1.0',
    ...(args.headers || {}),
  };
  const init: RequestInit = {
    method: safeMethod,
    headers: outboundHeaders,
    signal: AbortSignal.timeout(12000),
  };
  if (safeMethod !== 'GET' && safeMethod !== 'HEAD' && args.body !== undefined && args.body !== null && args.body !== '') {
    init.body = typeof args.body === 'string' ? args.body : JSON.stringify(args.body);
    if (!outboundHeaders['Content-Type']) outboundHeaders['Content-Type'] = 'application/json';
  }
  const res = await fetch(parsedUrl.toString(), init);
  const raw = await res.text();
  let data: unknown = raw;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  if (res.status >= 400) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
  }
  return { status: res.status, statusText: res.statusText, data };
}

function getPathVal(obj: unknown, expr: string): unknown {
  const parts = expr.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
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
  return !node.disabled && paymentTriggerMode(node.type) === order.mode &&
    (!gateway || gateway === order.gateway) && (!connectionId || connectionId === order.connectionId);
}

async function executeServerNode(
  userId: string,
  node: ServerWorkflowNode,
  inputItems: ServerDataItem[],
  credentials: ServerCredential[],
  byName: Record<string, ServerDataItem[]>,
  getAiClient: () => GoogleGenAI | null,
  webhookPayload?: unknown
): Promise<Record<string, ServerDataItem[]>> {
  const params = node.parameters || {};
  if (node.disabled) return { main: inputItems };
  const settings = ensureStoreLoaded().platformSettings;
  if ((settings.disabledConnectorTypes ?? []).includes(node.type)) {
    throw new Error(`Connector "${node.name}" (${node.type}) is disabled by Super Admin.`);
  }
  if (node.type === 'code' && settings.codeNodeEnabled === false) {
    throw new Error('Code (JavaScript) sandbox execution is disabled by Super Admin.');
  }

  const gateway = standaloneNodeGateway(node.type);
  if (gateway || node.type === 'verify_payment') {
    if (isSuspended(ensureStoreLoaded().users.find(({ id }) => id === userId))) throw new Error('Account access is suspended.');
    const { startStandaloneCheckout, verifyBillingCheckout } = await import('./serverBilling.ts');
    const main: ServerDataItem[] = [];
    for (const [index, item] of inputItems.entries()) {
      const read = (field: string) => String(resolveExpr(params[field], item, index, byName) ?? '').trim();
      if (gateway) {
        const checkout = await startStandaloneCheckout({ id: userId }, {
          gateway, connectionId: params.connectionId, amount: read('amount'), description: read('description'), reference: read('reference'),
        });
        main.push({ ...item, json: { ...item.json, checkout } });
      } else {
        const receipt = await verifyBillingCheckout({ id: userId }, read('orderId'), true);
        main.push({ ...item, json: { ...item.json, payment: { ...receipt, status: receipt.paidAt ? 'paid' : 'pending' } } });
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

    case 'payment_status':
      return {
        main: inputItems.map((item, index) => {
          const orderId = String(resolveExpr(String(params.orderId || ''), item, index, byName) ?? '').trim();
          if (!orderId) throw new Error('Enter a checkout order ID.');
          const receipt = getBillingReceiptForUser(userId, orderId);
          if (!receipt) throw new Error('Checkout not found on this account.');
          return { ...item, json: { ...item.json, payment: { ...receipt, status: receipt.paidAt ? 'paid' : 'pending' } } };
        }),
      };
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
          json:
            typeof e === 'object' && e !== null
              ? (e as Record<string, unknown>)
              : { body: e },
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
                typeof entry === 'object' && entry !== null
                  ? (entry as Record<string, unknown>)
                  : { value: entry },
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
      const jsCode = String(params.jsCode || 'return items;');
      const sandbox = {
        items: JSON.parse(JSON.stringify(inputItems)),
        $input: {
          all: () => JSON.parse(JSON.stringify(inputItems)),
          first: () => JSON.parse(JSON.stringify(inputItems[0] || { json: {} })),
        },
        $json: JSON.parse(JSON.stringify(inputItems[0]?.json || {})),
        Date,
        Math,
        JSON,
      };
      const script = new vm.Script(`(function() {\n${jsCode}\n})()`);
      const result = script.runInNewContext(sandbox, { timeout: 1000 });
      if (Array.isArray(result)) {
        return {
          main: result.map((r) =>
            r && typeof r === 'object' && 'json' in r
              ? { json: (r as ServerDataItem).json }
              : { json: (typeof r === 'object' && r !== null ? r : { value: r }) as Record<string, unknown> }
          ),
        };
      }
      if (result && typeof result === 'object') {
        return { main: [{ json: result as Record<string, unknown> }] };
      }
      return { main: inputItems };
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

    case 'ai_text': {
      const provider = String(params.provider || 'gemini');
      const outputField = String(params.outputField || 'aiResponse');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: ServerDataItem[] = [];

      if (provider === 'gemini') {
        const ai = getAiClient();
        if (!ai) throw new Error('Gemini API key is not configured.');
        const model =
          params.model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
        for (let i = 0; i < itemsToProcess.length; i++) {
          const quota = checkAiQuota(userId);
          if (!quota.allowed) throw new Error(quota.reason);
          const item = itemsToProcess[i];
          const prompt = String(resolveExpr(String(params.prompt || ''), item, i, byName));
          const systemPrompt = String(resolveExpr(String(params.systemPrompt || ''), item, i, byName));
          let responseText = '';
          let lastErr: unknown;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const response = await ai.models.generateContent({
                model,
                contents: prompt,
                ...(systemPrompt ? { config: { systemInstruction: systemPrompt } } : {}),
              });
              responseText = (response.text ?? '').trim();
              recordServerAiUsage(userId, response.usageMetadata?.totalTokenCount ?? 0);
              lastErr = null;
              break;
            } catch (err) {
              lastErr = err;
              const msg = err instanceof Error ? err.message : String(err || '');
              const retryable =
                /429|500|502|503|504|fetch failed|ECONNRESET|ETIMEDOUT|<!doctype/i.test(msg) &&
                !/prepayment credits|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg);
              if (!retryable || attempt === 2) break;
              await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
            }
          }
          if (lastErr) {
            const raw = lastErr instanceof Error ? lastErr.message : String(lastErr);
            if (/^\s*<!doctype|^\s*<html/i.test(raw)) {
              throw new Error('AI upstream gateway returned HTML instead of JSON.');
            }
            throw lastErr instanceof Error ? lastErr : new Error(raw);
          }
          outItems.push({
            json: {
              ...item.json,
              [outputField]: responseText,
            },
          });
        }
        return { main: outItems };
      }

      const cred = findCred();
      if (!cred) throw new Error(`Select a saved ${provider.toUpperCase()} credential in this node.`);
      const model = String(params.model || 'gpt-4o-mini');

      for (let i = 0; i < itemsToProcess.length; i++) {
        const item = itemsToProcess[i];
        const prompt = String(resolveExpr(String(params.prompt || ''), item, i, byName));
        const systemPrompt = String(resolveExpr(String(params.systemPrompt || ''), item, i, byName));

        if (provider === 'anthropic') {
          const res = await serverSafeFetch({
            url: 'https://api.anthropic.com/v1/messages',
            method: 'POST',
            headers: {
              'x-api-key': cred.value,
              'anthropic-version': '2023-06-01',
              'Content-Type': 'application/json',
            },
            body: {
              model,
              max_tokens: 1024,
              ...(systemPrompt ? { system: systemPrompt } : {}),
              messages: [{ role: 'user', content: prompt }],
            },
          });
          const blocks = (res.data as { content?: { text?: string }[] })?.content || [];
          const text = blocks.map((b) => b.text || '').join('\n').trim();
          outItems.push({ json: { ...item.json, [outputField]: text } });
        } else {
          const endpointMap: Record<string, string> = {
            openai: 'https://api.openai.com/v1/chat/completions',
            deepseek: 'https://api.deepseek.com/chat/completions',
            xai: 'https://api.x.ai/v1/chat/completions',
            openrouter: 'https://openrouter.ai/api/v1/chat/completions',
            groq: 'https://api.groq.com/openai/v1/chat/completions',
            mistral: 'https://api.mistral.ai/v1/chat/completions',
            perplexity: 'https://api.perplexity.ai/chat/completions',
          };
          const messages: { role: string; content: string }[] = [];
          if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
          messages.push({ role: 'user', content: prompt });
          const res = await serverSafeFetch({
            url: endpointMap[provider] || endpointMap.openai,
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cred.value}`,
              'Content-Type': 'application/json',
            },
            body: { model, messages },
          });
          const text =
            (res.data as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message
              ?.content?.trim() || '';
          outItems.push({ json: { ...item.json, [outputField]: text } });
        }
      }
      return { main: outItems };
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
        const list = ((upd.data as { result?: Record<string, unknown>[] })?.result || []);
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
            themeColor: String(params.themeColor || 'EA4B2B').replace('#', ''),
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
      if (cred.type === 'basic_auth') headers['Authorization'] = `Basic ${Buffer.from(`${cred.username || ''}:${cred.value}`).toString('base64')}`;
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
                description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: descriptionText || summary }] }] },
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
      if (cred.type === 'basic_auth') headers['Authorization'] = `Basic ${Buffer.from(`${cred.username || ''}:${cred.value}`).toString('base64')}`;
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
            body: { ticket: { subject, priority: String(params.priority || 'normal'), comment: { body: bodyText || subject } } },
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
  mode: 'schedule' | 'webhook' | 'payment';
  getAiClient: () => GoogleGenAI | null;
  webhookPayload?: unknown;
  startTriggerId?: string;
}): Promise<ServerExecutionRecord> {
  const { userId, workflow, mode, getAiClient, webhookPayload, startTriggerId } = args;
  recordExecutionUsage(userId);
  const ws = getOrCreateWorkspace(userId);
  const startedMs = Date.now();
  const startedAt = new Date().toISOString();
  const execId = `bg_exec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const executable = workflow.nodes.filter((n) => n.type !== 'sticky_note');
  const nodeMap = new Map(executable.map((n) => [n.id, n]));
  const triggers = executable.filter((n) => TRIGGER_TYPES.has(n.type));
  const startNodes = startTriggerId ? triggers.filter((node) => node.id === startTriggerId)
    : triggers.length > 0 ? triggers.filter((node) => !paymentTriggerMode(node.type)) : executable.slice(0, 1);

  const nodeResults: Record<string, ServerNodeExecutionResult> = {};
  const byName: Record<string, ServerDataItem[]> = {};
  const executionOrder: string[] = [];
  const visited = new Set<string>();
  const queue = startNodes.map((n) => n.id);
  let overallError: string | undefined;

  const pushLog = (entry: Omit<ServerLogEntry, 'id' | 'workflowId' | 'workflowName' | 'executionId' | 'source'>) => {
    ws.logs.unshift({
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
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    const node = nodeMap.get(currentId);
    if (!node || (paymentTriggerMode(node.type) && node.id !== startTriggerId) ||
        (startTriggerId && node.id !== startTriggerId && TRIGGER_TYPES.has(node.type))) continue;

    const incomingEdges = workflow.edges.filter((e) => e.target === currentId);
    const pendingUpstream = incomingEdges.some(
      (e) => !visited.has(e.source) && queue.includes(e.source)
    );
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
        TRIGGER_TYPES.has(node.type) ? webhookPayload : undefined
      );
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

  const store = ensureStoreLoaded();
  const owner = store.users.find((u) => u.id === userId);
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

  ws.executions.unshift(record);
  ws.executions = ws.executions.slice(0, 60);
  ws.logs = ws.logs.slice(0, 200);
  saveStore();
  return record;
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
  getAiClient: () => GoogleGenAI | null
): Promise<number> {
  const store = ensureStoreLoaded();
  if (store.platformSettings.maintenanceMode || !store.platformSettings.realtimeSchedulerEnabled) {
    return 0;
  }
  const now = Date.now();
  let started = 0;

  for (const [userId, ws] of Object.entries(store.workspaces)) {
    const owner = store.users.find((u) => u.id === userId);
    if (isSuspended(owner)) continue;
    const quota = checkExecutionQuota(userId);
    if (!quota.allowed) continue;

    for (const wf of ws.workflows) {
      if (quota.limits.dailyExecutionsLimit > 0 && quota.usage.dailyExecutions >= quota.limits.dailyExecutionsLimit) break;
      if (!wf.active) continue;
      const scheduleNode = wf.nodes.find((n) => n.type === 'schedule' && !n.disabled);
      if (!scheduleNode) continue;

      const intervalMs = Math.max(
        quota.limits.minScheduleIntervalSeconds * 1000,
        getScheduleIntervalMs(scheduleNode)
      );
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
        getAiClient, startTriggerId: scheduleNode.id,
      })
        .catch(() => {
          // Errors are recorded in logs & executions
        })
        .finally(() => {
          runningScheduleKeys.delete(lockKey);
        });
    }
  }
  return started;
}

export function dispatchVerifiedPayments(getAiClient: () => GoogleGenAI | null): number {
  const store = ensureStoreLoaded();
  if (store.platformSettings.maintenanceMode) return 0;
  let dispatched = 0;
  for (const order of store.billingOrders) {
    if (!order.paidAt || !order.pendingPaymentWorkflowIds?.length) continue;
    const owner = store.users.find((user) => user.id === order.userId && !isSuspended(user));
    const workspace = owner && store.workspaces[owner.id];
    const jobs = (workspace?.workflows ?? []).flatMap((workflow) => {
      if (!workflow.active || !order.pendingPaymentWorkflowIds?.includes(workflow.id)) return [];
      const trigger = workflow.nodes.find((node) => matchesPaymentTrigger(node, order));
      return trigger ? [{ workflow, trigger }] : [];
    });
    // Claim before running external actions so webhook retries and server restarts cannot replay them.
    if (!persistBillingOrder({ ...order, pendingPaymentWorkflowIds: [] })) continue;
    for (const { workflow, trigger } of jobs) {
      dispatched++;
      void runPublishedWorkflowOnServer({
        userId: order.userId, workflow, mode: 'payment', getAiClient, startTriggerId: trigger.id,
        webhookPayload: { ...billingReceipt(order), status: 'paid' },
      }).catch(() => { /* workflow errors are recorded in executions */ });
    }
  }
  return dispatched;
}

export function startRealtimeBackgroundScheduler(getAiClient: () => GoogleGenAI | null): void {
  setInterval(() => {
    void (async () => {
      await syncStoreFromPostgresIfUpdated();
      dispatchVerifiedPayments(getAiClient);
      await runSchedulerTickNow(getAiClient);
    })().catch(() => {
      // Ignore tick failures
    });
  }, 5000);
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
  webhookSecret = ''
): Promise<number> {
  const store = ensureStoreLoaded();
  if (store.platformSettings.maintenanceMode || !store.platformSettings.webhookIngestionEnabled) {
    return 0;
  }
  let triggered = 0;
  for (const [userId, ws] of Object.entries(store.workspaces)) {
    const owner = store.users.find((u) => u.id === userId);
    if (isSuspended(owner)) continue;
    const quota = checkExecutionQuota(userId);
    if (!quota.allowed) continue;
    for (const wf of ws.workflows) {
      if (quota.limits.dailyExecutionsLimit > 0 && quota.usage.dailyExecutions >= quota.limits.dailyExecutionsLimit) break;
      if (!wf.active) continue;
      const hookNode = wf.nodes.find(
        (n) => n.type === 'webhook' && !n.disabled && String(n.parameters?.hookId || '') === hookId
      );
      if (!hookNode || ((webhookSecret || store.platformSettings.strictWebhookSecretEnabled || requiresPaymentWebhookSecret(wf.nodes)) &&
          !validPaymentWebhookSecret(hookNode, webhookSecret))) continue;
      triggered++;
      runPublishedWebhooksExec(userId, wf, hookNode.id, payload, getAiClient);
    }
  }
  return triggered;
}

function runPublishedWebhooksExec(
  userId: string,
  wf: ServerWorkflow,
  startTriggerId: string,
  payload: unknown,
  getAiClient: () => GoogleGenAI | null
): void {
  runPublishedWorkflowOnServer({
    userId,
    workflow: wf,
    mode: 'webhook',
    getAiClient, startTriggerId,
    webhookPayload: payload,
  }).catch(() => {
    // Recorded in executions/logs
  });
}
