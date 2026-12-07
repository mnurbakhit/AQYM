import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';
import { LANGUAGE_OPTIONS, STATIC_TRANSLATIONS } from './src/i18n/translations.ts';
import { BILLING_ACCESS_DAYS, GATEWAYS, GATEWAY_NAMES, MAX_YEARLY_DISCOUNT, paymentTriggerMode, requiresPaymentWebhookSecret, standaloneNodeGateway } from './src/data/billing.ts';
import type { BillingOrder, BillingReceipt, BillingSettings, Gateway, PaymentMode, PaymentWorkflow } from './src/data/billing.ts';
import type { SupportTicket, TicketMessage } from './src/data/support.ts';
import type { SupportTier, UsagePlanDefinition, WorkspaceLanguage } from './src/types/workflow.ts';
import { openPaymentConnection, sealPaymentConnection } from './serverWorkspacePaymentSecrets.ts';
import { GoogleGenAI } from '@google/genai';
import {
  PlanLimits,
  resolvePlanLimits,
  USAGE_PLAN_CATALOG,
  UsagePlanId,
} from './src/data/usagePlans.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.flowcraft-data');
const STORE_FILE = path.resolve(DATA_DIR, 'store.json');

if (!STORE_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid persistence path configuration');
}

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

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
  createdAt: string;
}

export interface PlatformModuleSettings {
  registrationEnabled: boolean;
  manualRunsEnabled?: boolean;
  httpProxyEnabled?: boolean;
  insightsCsvEnabled?: boolean;
  realtimeSchedulerEnabled: boolean;
  webhookIngestionEnabled: boolean;
  aiErrorFixerEnabled: boolean;
  autoTranslationEnabled: boolean;
  maintenanceMode: boolean;
  enabledCategories: {
    trigger: boolean;
    ai: boolean;
    integration: boolean;
    network: boolean;
    transform: boolean;
    flow: boolean;
    utility: boolean;
  };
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
  gateway: Gateway;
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
    realtimeSchedulerEnabled: true,
    webhookIngestionEnabled: true,
    aiErrorFixerEnabled: true,
    autoTranslationEnabled: true,
    maintenanceMode: false,
    enabledCategories: {
      trigger: true,
      ai: true,
      integration: true,
      network: true,
      transform: true,
      flow: true,
      utility: true,
    },
    defaultLanguage: 'en',
    updatedAt: new Date().toISOString(),
  };
}

let storeCache: PersistedStore | null = null;
const localTestPlans = new Map<string, UsagePlanId>();

export function isLocalPlanTesting(): boolean {
  return process.env.NODE_ENV !== 'production' && process.argv.includes('--local-plan-test');
}

function getLocalTestPlan(userId?: string): UsagePlanDefinition | undefined {
  if (!userId || !isLocalPlanTesting()) return undefined;
  const id = localTestPlans.get(userId);
  return id ? getUsagePlans().find((plan) => plan.id === id) : undefined;
}

function ensureStoreLoaded(): PersistedStore {
  if (storeCache) return storeCache;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      const rawUsers = Array.isArray(parsed.users) ? parsed.users : [];
      const hydratedUsers: StoredUser[] = rawUsers.map((u, idx) => ({
        ...u,
        role: u.role || (idx === 0 ? 'super_admin' : 'member'),
        status: u.status || 'active',
        plan: (u.role || (idx === 0 ? 'super_admin' : 'member')) === 'super_admin' ? undefined : u.plan,
        preferredLocale: u.preferredLocale || 'en',
      }));
      const defSettings = defaultPlatformSettings();
      storeCache = {
        users: hydratedUsers,
        workspaces:
          parsed.workspaces && typeof parsed.workspaces === 'object'
            ? parsed.workspaces
            : {},
        platformSettings: {
          ...defSettings,
          ...(parsed.platformSettings || {}),
          enabledCategories: {
            ...defSettings.enabledCategories,
            ...(parsed.platformSettings?.enabledCategories || {}),
          },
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
      return storeCache;
    }
  } catch {
    // Fall back to fresh store
  }
  storeCache = {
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
    preferredLocale: user.preferredLocale || 'en',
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
  preferredLocale: AppLocale = 'en'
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

  const { hash, salt } = hashPassword(password);
  const assignedRole: UserRole = !hasSuperAdmin ? 'super_admin' : 'member';
  const newUser: StoredUser = {
    id: `usr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    name: cleanName.slice(0, 80),
    email: cleanEmail,
    role: assignedRole,
    status: 'active',
    preferredLocale,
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

export function getPublicPlatformConfig() {
  const store = ensureStoreLoaded();
  return {
    hasSuperAdmin: store.users.some((u) => u.role === 'super_admin'),
    settings: {
      registrationEnabled: store.platformSettings.registrationEnabled,
      defaultLanguage: store.platformSettings.defaultLanguage,
      supportedLanguages: getWorkspaceLanguages(),
      enabledCategories: store.platformSettings.enabledCategories,
      aiErrorFixerEnabled: store.platformSettings.aiErrorFixerEnabled,
      manualRunsEnabled: store.platformSettings.manualRunsEnabled,
      httpProxyEnabled: store.platformSettings.httpProxyEnabled,
      insightsCsvEnabled: store.platformSettings.insightsCsvEnabled,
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
  const next: PlatformModuleSettings = {
    ...current,
    ...(typeof patch.registrationEnabled === 'boolean'
      ? { registrationEnabled: patch.registrationEnabled }
      : {}),
    ...Object.fromEntries((['manualRunsEnabled', 'httpProxyEnabled', 'insightsCsvEnabled'] as const)
      .filter((key) => typeof patch[key] === 'boolean').map((key) => [key, patch[key]])),
    ...(typeof patch.realtimeSchedulerEnabled === 'boolean'
      ? { realtimeSchedulerEnabled: patch.realtimeSchedulerEnabled }
      : {}),
    ...(typeof patch.webhookIngestionEnabled === 'boolean'
      ? { webhookIngestionEnabled: patch.webhookIngestionEnabled }
      : {}),
    ...(typeof patch.aiErrorFixerEnabled === 'boolean'
      ? { aiErrorFixerEnabled: patch.aiErrorFixerEnabled }
      : {}),
    ...(typeof patch.autoTranslationEnabled === 'boolean'
      ? { autoTranslationEnabled: patch.autoTranslationEnabled }
      : {}),
    ...(typeof patch.maintenanceMode === 'boolean'
      ? { maintenanceMode: patch.maintenanceMode }
      : {}),
    ...(patch.defaultLanguage && getWorkspaceLanguages().some(({ code }) => code === patch.defaultLanguage)
      ? { defaultLanguage: patch.defaultLanguage }
      : {}),
    enabledCategories: {
      ...current.enabledCategories,
      ...(patch.enabledCategories && typeof patch.enabledCategories === 'object'
        ? patch.enabledCategories
        : {}),
    },
    updatedAt: new Date().toISOString(),
  };
  store.platformSettings = next;
  recordAudit(actorEmail, 'SETTINGS_UPDATED', 'Updated platform module & governance settings');
  saveStore();
  return next;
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
    platformSettings: store.platformSettings,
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
  if (isBlockedHostname(parsedUrl.hostname)) {
    throw new Error('Private or loopback addresses are blocked.');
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
      throw new Error('Usage-plan checkout is available on the AQYM website. Use a merchant Payment node for your workflow.');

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
      const ai = getAiClient();
      if (!ai) throw new Error('Gemini API key is not configured.');
      const model =
        params.model === 'gemini-3.1-flash-lite' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
      const outputField = String(params.outputField || 'aiResponse');
      const itemsToProcess = inputItems.length > 0 ? inputItems : [{ json: {} }];
      const outItems: ServerDataItem[] = [];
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
    dispatchVerifiedPayments(getAiClient);
    runSchedulerTickNow(getAiClient).catch(() => {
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
      if (!hookNode || ((webhookSecret || requiresPaymentWebhookSecret(wf.nodes)) &&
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
