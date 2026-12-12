import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const a2uSchemaMigrations = pgTable('a2u_schema_migrations', {
  version: integer('version').primaryKey(),
  name: text('name').notNull(),
  checksum: text('checksum').notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }).defaultNow().notNull(),
});

export const a2uUsers = pgTable(
  'a2u_users',
  {
    id: text('id').primaryKey(),
    firebaseUid: text('firebase_uid'),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: text('role').default('member').notNull(),
    status: text('status').default('active').notNull(),
    suspendedUntil: timestamp('suspended_until', { withTimezone: true }),
    plan: text('plan'),
    customLimits: jsonb('custom_limits'),
    preferredLocale: text('preferred_locale').default('mn').notNull(),
    avatarUrl: text('avatar_url'),
    phone: text('phone'),
    phoneVerified: boolean('phone_verified').default(false).notNull(),
    jobTitle: text('job_title'),
    bio: text('bio'),
    twoFactorEnabled: boolean('two_factor_enabled').default(false).notNull(),
    totpSecretEncrypted: text('totp_secret_encrypted'),
    pendingTotpSecretEncrypted: text('pending_totp_secret_encrypted'),
    recoveryCodeHashes: jsonb('recovery_code_hashes').default([]).notNull(),
    passwordHash: text('password_hash').notNull(),
    salt: text('salt').notNull(),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_a2u_users_email').on(table.email),
    uniqueIndex('uq_a2u_users_firebase_uid').on(table.firebaseUid),
  ]
);

export const a2uSessions = pgTable(
  'a2u_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_a2u_sessions_token_hash').on(table.tokenHash),
    index('idx_a2u_sessions_user_id').on(table.userId),
    index('idx_a2u_sessions_expires').on(table.expiresAt),
  ]
);

export const a2uWorkspaces = pgTable('a2u_workspaces', {
  userId: text('user_id')
    .primaryKey()
    .references(() => a2uUsers.id, { onDelete: 'cascade' }),
  version: integer('version').default(1).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const a2uWorkflows = pgTable(
  'a2u_workflows',
  {
    id: text('id').primaryKey(),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    active: boolean('active').default(false).notNull(),
    flowType: text('flow_type').default('general').notNull(),
    tags: jsonb('tags').default([]).notNull(),
    settings: jsonb('settings').default({}).notNull(),
    createdByUserId: text('created_by_user_id'),
    createdByName: text('created_by_name'),
    createdByEmail: text('created_by_email'),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_a2u_workflows_workspace').on(table.workspaceUserId),
    index('idx_a2u_workflows_active').on(table.active),
  ]
);

export const a2uWorkflowNodes = pgTable(
  'a2u_workflow_nodes',
  {
    id: text('id').notNull(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => a2uWorkflows.id, { onDelete: 'cascade' }),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    name: text('name').notNull(),
    positionX: doublePrecision('position_x').default(0).notNull(),
    positionY: doublePrecision('position_y').default(0).notNull(),
    disabled: boolean('disabled').default(false).notNull(),
    credentialId: text('credential_id'),
    parameters: jsonb('parameters').default({}).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.id] }),
    index('idx_a2u_wf_nodes_workspace').on(table.workspaceUserId),
    index('idx_a2u_wf_nodes_type').on(table.type),
  ]
);

export const a2uWorkflowEdges = pgTable(
  'a2u_workflow_edges',
  {
    id: text('id').notNull(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => a2uWorkflows.id, { onDelete: 'cascade' }),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    sourceNodeId: text('source_node_id').notNull(),
    sourceHandle: text('source_handle'),
    targetNodeId: text('target_node_id').notNull(),
    targetHandle: text('target_handle'),
    label: text('label'),
  },
  (table) => [
    primaryKey({ columns: [table.workflowId, table.id] }),
    index('idx_a2u_wf_edges_workspace').on(table.workspaceUserId),
  ]
);

export const a2uCredentials = pgTable(
  'a2u_credentials',
  {
    id: text('id').primaryKey(),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    encryptedData: text('encrypted_data').notNull(),
    keyVersion: integer('key_version').default(1).notNull(),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_a2u_credentials_workspace').on(table.workspaceUserId)]
);

export const a2uExecutions = pgTable(
  'a2u_executions',
  {
    id: text('id').primaryKey(),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    workflowId: text('workflow_id').notNull(),
    workflowName: text('workflow_name').notNull(),
    mode: text('mode').notNull(),
    status: text('status').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    durationMs: integer('duration_ms').default(0).notNull(),
    triggeredByName: text('triggered_by_name'),
    errorMessage: text('error_message'),
    executionOrder: jsonb('execution_order').default([]).notNull(),
    logs: jsonb('logs').default([]).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_a2u_executions_workspace_started').on(table.workspaceUserId, table.startedAt),
    index('idx_a2u_executions_workflow').on(table.workflowId),
  ]
);

export const a2uExecutionSteps = pgTable(
  'a2u_execution_steps',
  {
    id: serial('id').primaryKey(),
    executionId: text('execution_id')
      .notNull()
      .references(() => a2uExecutions.id, { onDelete: 'cascade' }),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    nodeName: text('node_name').notNull(),
    nodeType: text('node_type').notNull(),
    status: text('status').notNull(),
    durationMs: integer('duration_ms').default(0).notNull(),
    inputPayload: jsonb('input_payload'),
    outputPayload: jsonb('output_payload'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    stepOrder: integer('step_order').default(0).notNull(),
  },
  (table) => [index('idx_a2u_exec_steps_execution').on(table.executionId)]
);

export const a2uSchedules = pgTable(
  'a2u_schedules',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => a2uWorkflows.id, { onDelete: 'cascade' }),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    triggerNodeId: text('trigger_node_id').notNull(),
    intervalMs: integer('interval_ms').notNull(),
    active: boolean('active').default(true).notNull(),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).defaultNow().notNull(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lockedBy: text('locked_by'),
    version: integer('version').default(1).notNull(),
  },
  (table) => [
    index('idx_a2u_schedules_due').on(table.active, table.nextRunAt),
    index('idx_a2u_schedules_workspace').on(table.workspaceUserId),
  ]
);

export const a2uWebhookEvents = pgTable(
  'a2u_webhook_events',
  {
    id: text('id').primaryKey(),
    hookId: text('hook_id').notNull(),
    ownerUserId: text('owner_user_id').references(() => a2uUsers.id, { onDelete: 'set null' }),
    method: text('method').notNull(),
    query: jsonb('query').default({}).notNull(),
    body: jsonb('body').default({}).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_a2u_webhook_events_hook_ts').on(table.hookId, table.receivedAt)]
);

export const a2uExecutionJobs = pgTable(
  'a2u_execution_jobs',
  {
    id: text('id').primaryKey(),
    workspaceUserId: text('workspace_user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    workflowId: text('workflow_id').notNull(),
    triggerNodeId: text('trigger_node_id'),
    mode: text('mode').notNull(),
    idempotencyKey: text('idempotency_key'),
    payload: jsonb('payload').default({}).notNull(),
    status: text('status').default('queued').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    maxAttempts: integer('max_attempts').default(3).notNull(),
    runAfter: timestamp('run_after', { withTimezone: true }).defaultNow().notNull(),
    leasedUntil: timestamp('leased_until', { withTimezone: true }),
    workerId: text('worker_id'),
    fencingToken: bigint('fencing_token', { mode: 'number' }).default(0).notNull(),
    sideEffectDispatched: boolean('side_effect_dispatched').default(false).notNull(),
    lastError: text('last_error'),
    executionId: text('execution_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_a2u_execution_jobs_idempotency').on(table.idempotencyKey),
    index('idx_a2u_execution_jobs_claim').on(table.status, table.runAfter),
    index('idx_a2u_execution_jobs_workspace').on(table.workspaceUserId),
    index('idx_a2u_execution_jobs_running_lease').on(table.status, table.leasedUntil),
    index('idx_a2u_execution_jobs_worker_fence').on(table.id, table.workerId, table.fencingToken),
  ]
);

export const a2uUsageCounters = pgTable('a2u_usage_counters', {
  userId: text('user_id')
    .primaryKey()
    .references(() => a2uUsers.id, { onDelete: 'cascade' }),
  dailyDateKey: text('daily_date_key').notNull(),
  dailyExecutions: integer('daily_executions').default(0).notNull(),
  dailyAiRequests: integer('daily_ai_requests').default(0).notNull(),
  dailyAiTokens: integer('daily_ai_tokens').default(0).notNull(),
  monthKey: text('month_key').notNull(),
  monthlyExecutions: integer('monthly_executions').default(0).notNull(),
  monthlyAiTokens: integer('monthly_ai_tokens').default(0).notNull(),
  version: integer('version').default(1).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const a2uBillingOrders = pgTable(
  'a2u_billing_orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull(),
    gateway: text('gateway').notNull(),
    status: text('status').notNull(),
    planId: text('plan_id'),
    amountMinor: integer('amount_minor'),
    currency: text('currency'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    codeRevokedAt: timestamp('code_revoked_at', { withTimezone: true }),
    pendingPaymentWorkflowIds: jsonb('pending_payment_workflow_ids').default([]).notNull(),
    data: jsonb('data').notNull(),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_a2u_billing_orders_user').on(table.userId),
    index('idx_a2u_billing_orders_gateway_mode').on(table.gateway, table.mode),
  ]
);

export const a2uPaymentConnections = pgTable(
  'a2u_payment_connections',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    gateway: text('gateway').notNull(),
    mode: text('mode').notNull(),
    encryptedValues: text('encrypted_values').notNull(),
    keyVersion: integer('key_version').default(1).notNull(),
    version: integer('version').default(1).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_a2u_payment_conns_owner').on(table.ownerId)]
);

export const a2uSupportTickets = pgTable(
  'a2u_support_tickets',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    ownerEmail: text('owner_email').notNull(),
    subject: text('subject').notNull(),
    status: text('status').notNull(),
    priority: text('priority').default('normal').notNull(),
    category: text('category').default('general').notNull(),
    assignedTo: text('assigned_to'),
    data: jsonb('data').notNull(),
    version: integer('version').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_a2u_support_tickets_owner').on(table.ownerId)]
);

export const a2uSupportMessages = pgTable(
  'a2u_support_messages',
  {
    id: text('id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => a2uSupportTickets.id, { onDelete: 'cascade' }),
    senderId: text('sender_id').notNull(),
    senderRole: text('sender_role').notNull(),
    senderName: text('sender_name').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_a2u_support_messages_ticket').on(table.ticketId, table.createdAt)]
);

export const a2uPlatformSettings = pgTable('a2u_platform_settings', {
  id: text('id').primaryKey(),
  data: jsonb('data').notNull(),
  billingSettings: jsonb('billing_settings').notNull(),
  translationCache: jsonb('translation_cache').default({}).notNull(),
  version: integer('version').default(1).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const a2uAuditLogs = pgTable(
  'a2u_audit_logs',
  {
    id: text('id').primaryKey(),
    timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(),
    target: text('target'),
    details: text('details').notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
  },
  (table) => [index('idx_a2u_audit_logs_ts').on(table.timestamp)]
);

export const usersRelations = relations(a2uUsers, ({ many, one }) => ({
  sessions: many(a2uSessions),
  workflows: many(a2uWorkflows),
  credentials: many(a2uCredentials),
  executions: many(a2uExecutions),
  usageCounters: one(a2uUsageCounters, {
    fields: [a2uUsers.id],
    references: [a2uUsageCounters.userId],
  }),
}));

export const workflowsRelations = relations(a2uWorkflows, ({ one, many }) => ({
  owner: one(a2uUsers, {
    fields: [a2uWorkflows.workspaceUserId],
    references: [a2uUsers.id],
  }),
  nodes: many(a2uWorkflowNodes),
  edges: many(a2uWorkflowEdges),
  schedules: many(a2uSchedules),
}));

export const ticketsRelations = relations(a2uSupportTickets, ({ many }) => ({
  messages: many(a2uSupportMessages),
}));

export const a2uServerSecrets = pgTable('a2u_server_secrets', {
  name: text('name').primaryKey(),
  encryptedValue: text('encrypted_value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const a2uCodeRuntime = pgTable(
  'a2u_code_runtime',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => a2uUsers.id, { onDelete: 'cascade' }),
    grantUntil: timestamp('grant_until', { withTimezone: true }),
    windowStartedAt: timestamp('window_started_at', { withTimezone: true }).defaultNow().notNull(),
    attempts: integer('attempts').default(0).notNull(),
    leaseToken: text('lease_token'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    dailyKey: date('daily_key'),
    dailyAttempts: integer('daily_attempts').default(0).notNull(),
  },
  (table) => [
    index('idx_a2u_code_active_lease').on(table.leaseUntil),
    check('a2u_code_runtime_attempts_check', sql`${table.attempts} >= 0`),
    check('a2u_code_runtime_daily_attempts_check', sql`${table.dailyAttempts} >= 0`),
  ]
);

export const a2uCodePaymentBlocks = pgTable(
  'a2u_code_payment_blocks',
  {
    gateway: text('gateway').notNull(),
    paymentId: text('payment_id').notNull(),
    eventKind: text('event_kind').notNull(),
    blockedAt: timestamp('blocked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.gateway, table.paymentId] })]
);
