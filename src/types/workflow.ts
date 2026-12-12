import type { GatewayCheckoutNode, StandalonePaymentNode } from '../data/billing.ts';

export type NodeCategory =
  | 'trigger'
  | 'ai'
  | 'integration'
  | 'network'
  | 'transform'
  | 'flow'
  | 'utility';

export type NodeTypeId =
  | 'manual_trigger'
  | 'webhook'
  | 'schedule'
  | 'ai_text'
  | 'ai_classifier'
  | 'ai_extractor'
  | 'github'
  | 'slack'
  | 'discord'
  | 'notion'
  | 'airtable'
  | 'stripe'
  | 'payment_checkout'
  | GatewayCheckoutNode
  | 'payment_status'
  | StandalonePaymentNode
  | 'verify_payment'
  | 'payment_received'
  | 'test_payment_received'
  | 'hubspot'
  | 'linear'
  | 'telegram'
  | 'whatsapp'
  | 'microsoft_teams'
  | 'sendgrid'
  | 'resend'
  | 'twilio'
  | 'gitlab'
  | 'jira'
  | 'asana'
  | 'trello'
  | 'zendesk'
  | 'google_sheets'
  | 'shopify'
  | 'bluesky'
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'threads'
  | 'tiktok'
  | 'linkedin'
  | 'x_twitter'
  | 'http_request'
  | 'slack_webhook'
  | 'set_fields'
  | 'code'
  | 'split_out'
  | 'aggregate'
  | 'if'
  | 'switch'
  | 'filter'
  | 'merge'
  | 'wait'
  | 'loop_batches'
  | 'parallel_fork'
  | 'error_branch'
  | 'sub_workflow'
  | 'sticky_note';

export type WorkflowFlowType =
  | 'standard'
  | 'webhook_event'
  | 'scheduled_batch'
  | 'ai_agent'
  | 'sub_workflow';

export interface WorkflowGroup {
  id: string;
  title: string;
  color: 'slate' | 'indigo' | 'emerald' | 'amber' | 'coral';
  position: { x: number; y: number };
  size: { width: number; height: number };
}

export interface PortDefinition {
  id: string;
  label?: string;
}

export interface NodeCatalogItem {
  type: NodeTypeId;
  name: string;
  subtitle: string;
  description: string;
  category: NodeCategory;
  isTrigger: boolean;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  defaultParams: Record<string, unknown>;
}

export interface WorkflowNode {
  id: string;
  type: NodeTypeId;
  name: string;
  position: { x: number; y: number };
  disabled?: boolean;
  parameters: Record<string, unknown>;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  flowType?: WorkflowFlowType;
  active: boolean;
  publishedVersion?: number;
  publishedAt?: string;
  version?: number;
  updatedAt: string;
  createdAt: string;
  createdByUserId?: string;
  createdByName?: string;
  createdByEmail?: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  groups?: WorkflowGroup[];
}

export type FreeAiModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export interface AiModelUsageBucket {
  requests: number;
  tokens: number;
}

export interface AiUsageStats {
  dateKey: string;
  totalRequests: number;
  totalTokens: number;
  dailyLimitRequests: number;
  byModel: Record<FreeAiModelId, AiModelUsageBucket>;
}

export interface WorkflowIssue {
  id: string;
  severity: 'error' | 'warning';
  source: 'runtime' | 'validation';
  nodeId?: string;
  nodeName?: string;
  message: string;
}

export interface AiNodeFixPatch {
  nodeId: string;
  newName?: string;
  disabled?: boolean;
  parametersPatch: Record<string, unknown>;
}

export interface AiFixResult {
  answer?: string;
  diagnosis: string;
  fixSummary: string;
  canAutoFix: boolean;
  nodeFixes: AiNodeFixPatch[];
  addTriggerType?: string;
  connectEdge?: {
    sourceId?: string;
    sourceHandle?: string;
    targetId?: string;
    targetHandle?: string;
  } | null;
}

export interface DataItem {
  json: Record<string, unknown>;
}

export type NodeRunStatus = 'idle' | 'running' | 'success' | 'error' | 'skipped';

export interface NodeExecutionResult {
  nodeId: string;
  nodeName: string;
  nodeType: NodeTypeId;
  status: NodeRunStatus;
  startedAt: string;
  durationMs: number;
  inputItems: DataItem[];
  outputByHandle: Record<string, DataItem[]>;
  error?: string;
}

export interface ExecutionRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  mode: 'manual' | 'webhook' | 'schedule' | 'payment' | 'single_node';
  status: 'success' | 'error';
  startedAt: string;
  durationMs: number;
  triggeredByName?: string;
  nodeResults: Record<string, NodeExecutionResult>;
  executionOrder: string[];
  errorMessage?: string;
}

export interface Credential {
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

export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'gt'
  | 'lt'
  | 'gte'
  | 'lte'
  | 'is_empty'
  | 'not_empty'
  | 'regex';

export interface SetFieldAssignment {
  id: string;
  name: string;
  type: 'string' | 'number' | 'boolean' | 'json';
  value: string;
}

export interface KeyValuePair {
  id: string;
  key: string;
  value: string;
}

export type UserRole = 'super_admin' | 'admin' | 'member';
export type UserStatus = 'active' | 'suspended';
export type AppLocale = string;
export type UsagePlanId = string;

export interface WorkspaceLanguage {
  code: AppLocale;
  englishName: string;
  nativeName: string;
  short: string;
  translations?: Record<string, string>;
}


export interface PlanLimits {
  maxWorkflows: number;
  maxPublishedWorkflows: number;
  dailyExecutionsLimit: number;
  /** Code-node attempts per UTC day, independent of workflow runs. */
  dailyJavaScriptExecutionsLimit?: number;
  dailyAiRequestsLimit: number;
  monthlyAiTokensLimit: number;
  minScheduleIntervalSeconds: number;
}

export type SupportTier = 'none' | 'standard' | 'priority';

export interface UsagePlanDefinition {
  id: UsagePlanId;
  name: string;
  audience: string;
  monthlyPriceUsd: number;
  yearlyEnabled?: boolean;
  yearlyDiscountPercent?: number;
  priceMnt?: number;
  description: string;
  supportTier?: SupportTier;
  limits: PlanLimits;
}

export interface UserUsageCounters {
  dailyDateKey: string;
  dailyExecutions: number;
  dailyAiRequests: number;
  dailyAiTokens: number;
  monthKey: string;
  monthlyExecutions: number;
  monthlyAiTokens: number;
}

export interface WorkspaceCreatorSummary {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  suspendedUntil?: string;
  plan: UsagePlanId | null;
  limits: PlanLimits;
  usage: UserUsageCounters;
  workflowCount: number;
  publishedCount: number;
  totalExecutions: number;
  errorCount: number;
  lastActiveAt?: string;
  createdAt: string;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  suspendedUntil?: string;
  plan?: UsagePlanId | null;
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

export interface AboutHighlightItem {
  title: string;
  description: string;
}

export interface WebsitePlatformSettings {
  platformName: string;
  siteTitle: string;
  logoUrl: string;
  logoLightUrl?: string;
  logoDarkUrl?: string;
  faviconUrl: string;
  heroImageUrl: string;
  pipelineImageUrl: string;
  seoDescription: string;
  seoKeywords: string;
  ogImageUrl: string;
  contactEmail: string;
  contactPhone: string;
  contactAddress: string;
  footerText: string;
  companyMission: string;
  aboutHeadline: string;
  aboutSubtitle: string;
  aboutStory: string;
  aboutFoundedYear: string;
  aboutHeadquarters: string;
  aboutTeamNote: string;
  aboutImageUrl: string;
  aboutHighlights: AboutHighlightItem[];
  showLogo: boolean;
  showFavicon: boolean;
  showHeroImage: boolean;
  showPipelineImage: boolean;
  showSeoMeta: boolean;
  showContactInfo: boolean;
  showCompanyMission: boolean;
  showAboutPage: boolean;
  showAboutImage: boolean;
  showMetrics: boolean;
  showCapabilities: boolean;
  showIntegrations: boolean;
  showPlans: boolean;
  showLanguageSwitcher: boolean;
}

export type SmsVerificationProvider = 'verify_mn' | 'twilio';

export interface SmsVerificationConfig {
  enabled: boolean;
  provider: SmsVerificationProvider;
  requireOnRegister: boolean;
  requireOnLogin: boolean;
  senderName?: string;
  verifyMnBaseUrl?: string;
  twilioVerifyServiceSid?: string;
  hasVerifyMnKey?: boolean;
  hasTwilioCredentials?: boolean;
}

export interface SupportEmailNotificationConfig {
  enabled: boolean;
  recipientEmails: string;
  notifyOnNewTicket: boolean;
  notifyOnCustomerReply: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  fromEmail: string;
  fromName: string;
  hasSmtpPassword?: boolean;
  lastTestedAt?: string;
  lastDeliveryStatus?: 'ok' | 'error';
  lastDeliveryError?: string;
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
  supportedLanguages?: WorkspaceLanguage[];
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

export interface WorkflowLogEntry {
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
