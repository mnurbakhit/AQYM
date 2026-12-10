import { googleConfigured, beginGoogleOAuth, finishGoogleOAuth } from './serverGoogleOAuth.ts';
import { runnerConfigured } from './serverRunner.ts';
import { resolveCodePermission, executeWorkspaceCode, CodeRateLimitError } from './serverCodePolicy.ts';
import { revokePaidCodeOrder, listPaidCodeOrders, memberExecutionConfigured } from './serverCodeRuntime.ts';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getPlanExchangeRate, startAutoExchangeRateRefresh } from './serverExchangeRate.ts';
import { convertPlanPrice } from './src/data/planExchangeRate.ts';
import { saveServerEnvironment, loadServerEnvironment } from './serverEnvironment.ts';
import { updatePaymentCredentials } from './serverBillingCredentials.ts';
import {
  billingConfiguration,
  billingConnections,
  billingHistory,
  billingOffersAsync,
  billingOrderStatus,
  hipayReturn,
  mntWebhook,
  paypalWebhook,
  saveBillingConfiguration,
  saveGatewayCredentialMode,
  saveWorkspaceBillingConnection,
  startBillingCheckout,
  startStandaloneCheckout,
  stripeWebhook,
  verifyBillingCheckout,
  workspaceBillingConnections,
} from './serverBilling.ts';
import { NODE_CATALOG, NODE_CATALOG_MAP } from './src/data/nodeCatalog.ts';
import type { NodeTypeId, WorkflowFlowType } from './src/types/workflow.ts';
import { STATIC_TRANSLATIONS } from './src/i18n/translations.ts';
import { GoogleGenAI, Type } from '@google/genai';
import {
  adminDeleteUser,
  adminToggleUserWorkflow,
  adminUpdateUser,
  type AppLocale,
  authenticateUserStep1,
  authenticateWithFirebaseToken,
  beginTwoFactorSetup,
  changeUserPlan,
  checkAiQuota,
  checkAndConsumeExecutionQuota,
  checkExecutionQuota,
  chooseFreePlan,
  claimSuperAdminAccess,
  clearTranslationCache,
  clearUserLogs,
  completeChallengeLogin,
  ConcurrencyConflictError,
  confirmTwoFactorSetup,
  DatabaseUnavailableError,
  deleteSingleCredential,
  deleteSingleWorkflow,
  disableTwoFactor,
  flushPersistenceStore,
  getAdminOverview,
  getCachedTranslations,
  getDecryptedCredentialForUser,
  getInsightsSummary,
  getOrCreateWorkspace,
  ensureStarterWorkspace,
  getPlatformSettings,
  getPublicPlatformConfig,
  getSmsVerificationAdminState,
  getStorageBackendStatus,
  getSuperAdminEmails,
  getSupportEmailAdminState,
  getWebhookOwners,
  getWorkspaceLanguages,
  initPersistenceStore,
  isLocalPlanTesting,
  isPostgresActive,
  listSupportTickets,
  findSupportTicket,
  createSupportTicket,
  updateSupportTicket,
  getNewSupportTicketCount,
  listUserSessions,
  markPhoneVerifiedForUser,
  type PublicUser,
  runAccountAiRequest,
  AccountAiQuotaError,
  registerUser,
  removeUsagePlan,
  removeWorkspaceLanguage,
  revokeAllUserSessions,
  revokeSessionById,
  revokeSessionToken,
  runSchedulerTickNow,
  saveCachedTranslations,
  savePreferredLocale,
  saveSingleCredential,
  saveSingleWorkflow,
  type ServerCredential,
  type ServerWorkflow,
  saveUsagePlan,
  saveWorkspaceLanguage,
  setLocalTestPlan,
  startRealtimeBackgroundScheduler,
  syncUserWorkspace,
  triggerPublishedWebhooksOnServer,
  UnauthorizedResourceError,
  updatePlatformSettings,
  updateUserPassword,
  updateUserProfile,
  type UserRole,
  type UserStatus,
  verifySessionToken,
  verifyUserTotpOrRecovery,
  WORKSPACE_LANGUAGE_CODE,
} from './serverStore.ts';
import {
  createAuthChallengeToken,
  defaultSmsVerificationConfig,
  dispatchSmsVerificationOtp,
  verifyAuthChallengeToken,
  verifySmsVerificationOtp,
} from './serverSecurity.ts';
import {
  FreeAiPoolExhaustedError,
  getFreeAiPoolSnapshot,
  runFreeTierAiWithFallback,
} from './serverFreeAiPool.ts';
import { dispatchSupportInboxEmail, sendTestSupportEmail } from './serverSupportMailer.ts';
import { getEncryptionStatus } from './serverCrypto.ts';
import { safeOutboundFetch, SsrfBlockedError } from './serverSsrf.ts';
import { getQueueStats } from './serverQueue.ts';
import {
  checkPostgresHealth,
  repoDeleteWebhookEvents,
  repoInsertWebhookEvent,
  repoListWebhookEvents,
  repoRotateAllEncryptedSecrets,
} from './serverPostgres.ts';

import type { UsagePlanId } from './src/data/usagePlans.ts';
import {beginPersonalAiOAuth,finishPersonalAiOAuth,personalAiOrigin,PERSONAL_AI_CALLBACK,PersonalAiError,credentialMatchesProvider,personalFreeCredential,callPersonalFreeModel} from './serverPersonalAi.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Compatibility argument for the scheduler; AI nodes now resolve their owner's credentials.
function getGeminiClient():GoogleGenAI|null{return null;}

function safeParseAiJson<T>(rawText: string, fallback: T): T {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return fallback;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function extractGeminiError(err: unknown, fallback = 'Gemini API request failed'): { status: number; message: string } {
  if(err instanceof AccountAiQuotaError || err instanceof PersonalAiError)return {status:err.status,message:err.message};
  const rawMessage = err instanceof Error ? err.message : String(err || fallback);
  const trimmed = rawMessage.trim();

  if (/^\s*<!doctype|^\s*<html/i.test(trimmed)) {
    return {
      status: 502,
      message: 'The AI upstream gateway temporarily returned an HTML response. Please retry shortly.',
    };
  }

  let status = 502;
  let message = trimmed || fallback;

  const jsonStart = trimmed.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
      };
      const inner = parsed.error ?? parsed;
      if (typeof inner.code === 'number' && inner.code >= 400 && inner.code < 600) {
        status = inner.code;
      }
      if (typeof inner.message === 'string' && inner.message.trim()) {
        message = inner.message.trim();
      }
    } catch {
      // Keep original message
    }
  }

  const sharedKey = process.env.GEMINI_API_KEY?.trim();
  if (sharedKey) message = message.replaceAll(sharedKey, '[redacted]');

  if (status === 400 || /API_KEY_INVALID|invalid api key/i.test(message)) {
    return {
      status: 400,
      message: `${message} Check your personal AI connection under Credentials.`,
    };
  }
  if (status === 402 || /prepayment credits are depleted/i.test(message)) {
    return { status: 402, message };
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(message)) {
    return {
      status: 403,
      message: `${message} Check your personal AI provider permissions.`,
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(message)) {
    return { status: 429, message };
  }
  return { status, message };
}

// Pool usage is model-specific telemetry, not a second account debit.
// The authenticated account row is reserved exactly once across all fallbacks.
async function runMeteredFreeTierAi(req:Parameters<typeof runFreeTierAiWithFallback>[0]){
  if(!personalFreeCredential(req.userCredentials))throw new PersonalAiError(401);
  const initial=getFreeAiPoolSnapshot(req.userId,req.planQuotaAllowed,req.userCredentials);
  if(initial.allExhausted)throw new FreeAiPoolExhaustedError('Your account quota or available AI models are exhausted.',initial);
  const result=await runAccountAiRequest(req.userId,()=>runFreeTierAiWithFallback({...req,planQuotaAllowed:true}),r=>r.usage.totalTokens);
  const quota=await checkAiQuota(req.userId);
  return {...result,poolStatus:getFreeAiPoolSnapshot(req.userId,quota.allowed,req.userCredentials)};
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxAttempts = 3
) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      lastErr = err;
      const parsed = extractGeminiError(err);
      const isRetryable =
        parsed.status === 429 ||
        parsed.status === 500 ||
        parsed.status === 502 ||
        parsed.status === 503 ||
        parsed.status === 504 ||
        /fetch failed|ECONNRESET|ETIMEDOUT|HTML response|Unexpected token/i.test(parsed.message);
      if (
        !isRetryable ||
        /prepayment credits|API_KEY_INVALID|PERMISSION_DENIED/i.test(parsed.message) ||
        attempt === maxAttempts - 1
      ) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

async function translateLabelsPersonal(userId:string,targetName:string,entries:{key:string;text:string}[]){
  const [quota,ws]=await Promise.all([checkAiQuota(userId),getOrCreateWorkspace(userId,true)]);
  return runMeteredFreeTierAi({userId,planQuotaAllowed:quota.allowed,userCredentials:ws.credentials,
    responseMimeType:'application/json',systemInstruction:'Translate each supplied label accurately. Return JSON object {"translations":[{"key":"original key","text":"translation"}]}. Preserve product names and template variables.',
    prompt:'Target language: '+targetName+'\n'+JSON.stringify(entries)});
}


interface WebhookEvent {
  ownerId?: string;
  id: string;
  hookId: string;
  method: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  receivedAt: string;
}

// Dev-mode fallback map ONLY when PostgreSQL is not active
const devWebhookStore = new Map<string, WebhookEvent[]>();

async function startServer() {
  await initPersistenceStore();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.A2U_STRICT_SECURITY_HEADERS === 'true') {
      res.setHeader('X-Frame-Options', 'DENY');
      if (req.secure || req.get('x-forwarded-proto') === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
      }
    }
    next();
  });

  const apiHandler =
    (handler: (req: express.Request, res: express.Response) => unknown): express.RequestHandler =>
    (req, res, next) => {
      Promise.resolve()
        .then(async () => { await loadServerEnvironment(); return handler(req, res); })
        .catch(next);
    };

  app.post(
    '/api/billing/workspace-webhooks/stripe/:mode/:connectionId',
    express.raw({ type: 'application/json', limit: '256kb' }),
    apiHandler(stripeWebhook)
  );
  app.post(
    '/api/billing/webhooks/stripe/:mode',
    express.raw({ type: 'application/json', limit: '256kb' }),
    apiHandler(stripeWebhook)
  );
  app.use(express.json({ limit: '16mb' }));
  app.post('/api/billing/workspace-webhooks/paypal/:mode/:connectionId', apiHandler(paypalWebhook));
  app.post('/api/billing/webhooks/paypal/:mode', apiHandler(paypalWebhook));
  app.route('/api/billing/webhooks/:gateway(qpay)/:mode/:id/:token')
    .get(apiHandler(mntWebhook))
    .post(apiHandler(mntWebhook));
  app.get('/api/billing/webhooks/:gateway(hipay)/:mode/:id/:token', apiHandler(mntWebhook));
  app.post('/api/billing/return/hipay/:mode/:id/:token', apiHandler(hipayReturn));
  app.use(express.urlencoded({ extended: true, limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      ok: true,
      service: 'a2u',
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      rssMb: Math.round(mem.rss / 1024 / 1024),
      timestamp: new Date().toISOString(),
    });
  });

  app.get(
    '/api/ready',
    apiHandler(async (_req, res) => {
      const [encryption, pgHealth, storage, queueStats] = await Promise.all([
        Promise.resolve(getEncryptionStatus()),
        checkPostgresHealth(),
        getStorageBackendStatus(),
        isPostgresActive() ? getQueueStats().catch(() => null) : Promise.resolve(null),
      ]);
      const pgRequired = isPostgresActive();
      const ready =
        pgHealth.secretsReady &&
        (pgRequired ? pgHealth.configured && pgHealth.connected && pgHealth.migrationReady : true);
      res.status(ready ? 200 : 503).json({
        ready,
        service: 'a2u',
        storageBackend: storage.backend,
        schemaVersion: pgHealth.schemaVersion,
        expectedSchemaVersion: pgHealth.expectedSchemaVersion,
        migrationReady: pgHealth.migrationReady,
        secretsReady: pgHealth.secretsReady,
        encryption: {
          algorithm: encryption.algorithm,
          keyVersion: encryption.keyVersion,
          persistentReady: encryption.persistentReady,
          sessionSecretReady: encryption.sessionSecretReady,
        },
        postgresConfigured: pgHealth.configured,
        postgresConnected: pgHealth.connected,
        ...(queueStats ? { queue: queueStats } : {}),
        ...(pgHealth.error ? { postgresError: pgHealth.error } : {}),
        timestamp: new Date().toISOString(),
      });
    })
  );

  type AuthenticatedRequest = express.Request & { authUser?: PublicUser; authToken?: string };

  const SESSION_COOKIE_NAME = 'a2u_session';
  const SESSION_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

  const reqMeta = (req: express.Request) => ({
    userAgent: req.get('user-agent')?.slice(0, 240),
    ipAddress: (req.ip || req.socket.remoteAddress || '').slice(0, 64),
  });

  const parseCookieHeader = (cookieHeader: string | undefined): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!cookieHeader) return out;
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (!key) continue;
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
    return out;
  };

  const isHttpsRequest = (req: express.Request): boolean =>
    req.secure || req.get('x-forwarded-proto') === 'https';

  const setSessionCookie = (req: express.Request, res: express.Response, token: string): void => {
    const secure = isHttpsRequest(req);
    const attrs = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      `Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
      'HttpOnly',
      secure ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (secure) attrs.push('Secure', 'Partitioned');
    res.append('Set-Cookie', attrs.join('; '));
  };

  const clearSessionCookie = (req: express.Request, res: express.Response): void => {
    const secure = isHttpsRequest(req);
    const attrs = [
      `${SESSION_COOKIE_NAME}=`,
      'Path=/',
      'Max-Age=0',
      'HttpOnly',
      secure ? 'SameSite=None' : 'SameSite=Lax',
    ];
    if (secure) attrs.push('Secure', 'Partitioned');
    res.append('Set-Cookie', attrs.join('; '));
  };

  const hasValidCsrfCheck = (req: express.Request): boolean => {
    if (req.get('X-Requested-With')) return true;
    const origin = req.get('Origin');
    const host = (req.get('X-Forwarded-Host') || req.get('Host') || '').split(',')[0].trim();
    if (!origin || !host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  };

  const resolveAuthContext = async (
    req: express.Request
  ): Promise<{ user: PublicUser; token: string; source: 'bearer' | 'cookie' } | null> => {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearerToken) {
      const user = await verifySessionToken(bearerToken);
      return user ? { user, token: bearerToken, source: 'bearer' } : null;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
    if (cookieToken) {
      const user = await verifySessionToken(cookieToken);
      return user ? { user, token: cookieToken, source: 'cookie' } : null;
    }
    return null;
  };

  const getOptionalAuthUser = async (req: express.Request): Promise<PublicUser | null> => {
    const ctx = await resolveAuthContext(req);
    return ctx?.user ?? null;
  };

  const requireAuth: express.RequestHandler = (req, res, next) => {
    void (async () => {
      const ctx = await resolveAuthContext(req);
      if (!ctx) {
        res.status(401).json({ error: 'Authentication required. Please sign in.' });
        return;
      }
      const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
      if (ctx.source === 'cookie' && isMutating && !hasValidCsrfCheck(req)) {
        res.status(403).json({ error: 'Origin check failed for cookie-authenticated request.' });
        return;
      }
      res.set('Cache-Control', 'private, no-store');
      (req as AuthenticatedRequest).authUser = ctx.user;
      (req as AuthenticatedRequest).authToken = ctx.token;
      next();
    })().catch(next);
  };

  const requireSuperAdmin: express.RequestHandler = (req, res, next) => {
    const user = (req as AuthenticatedRequest).authUser;
    if (!user || user.role !== 'super_admin') {
      res.status(403).json({ error: 'Super Admin privileges required.' });
      return;
    }
    next();
  };

  app.get('/api/code/permission', requireAuth, apiHandler(async (req,res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    res.json(await resolveCodePermission(user, await getPlatformSettings(), true));
  }));

  app.post('/api/code/execute', requireAuth, apiHandler(async (req,res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const settings = await getPlatformSettings();
    const permission = await resolveCodePermission(user, settings, true, req.body?.code);
    if (!permission.allowed) { res.status(permission.status).json({error:permission.reason}); return; }
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    try { res.json({items:await executeWorkspaceCode(user,settings,req.body?.code,req.body?.items,controller.signal,true)}); }
    catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof CodeRateLimitError) { res.status(429).json({error:error.message}); return; }
      res.status(422).json({error:'Runner rejected or failed the execution.'});
    }
  }));

  app.get('/api/admin/runner', requireAuth, requireSuperAdmin, apiHandler(async (_req,res) => {
    res.json({configured:runnerConfigured(),mode:'trusted-staging',paidExecutionConfigured:memberExecutionConfigured(),publicExecution:false,
      enabled:(await getPlatformSettings()).codeNodeEnabled === true});
  }));

  // Old timed grants deliberately cannot authorize v2.4 paid execution.
  app.get('/api/admin/code-orders',requireAuth,requireSuperAdmin,apiHandler(async(_req,res)=>res.json({orders:await listPaidCodeOrders()})));
  app.put('/api/admin/code-orders/:orderId/revoke', requireAuth, requireSuperAdmin, apiHandler(async(req,res)=>{
    const actor=(req as AuthenticatedRequest).authUser!;
    if(!await revokePaidCodeOrder(actor.email,req.params.orderId)){res.status(404).json({error:'Paid order not found'});return;}
    res.json({ok:true});
  }));

  const localPlanRequest = (req: express.Request) =>
    isLocalPlanTesting() &&
    ['127.0.0.1', 'localhost'].includes(req.hostname) &&
    req.socket.remoteAddress === '127.0.0.1';

  app.get(
    '/api/billing/exchange-rate',
    apiHandler(async (_req, res) => {
      res.json(await getPlanExchangeRate());
    })
  );
  app.get(
    '/api/billing/offers',
    apiHandler(async (req, res) => {
      res.json({ ...(await billingOffersAsync()), localPlanTesting: localPlanRequest(req) });
    })
  );
  app.post(
    '/api/billing/test-plan',
    requireAuth,
    apiHandler(async (req, res) => {
      if (!localPlanRequest(req)) {
        res.status(404).json({ error: 'Local plan testing is unavailable.' });
        return;
      }
      const user = (req as AuthenticatedRequest).authUser!;
      const result = await setLocalTestPlan(user.id, req.body?.planId);
      res.status('error' in result ? result.status! : 200).json(result);
    })
  );
  app.get(
    '/api/billing/connections',
    requireAuth,
    apiHandler(async (req, res) => {
      res.json(await billingConnections((req as AuthenticatedRequest).authUser!));
    })
  );
  app.get(
    '/api/billing/orders',
    requireAuth,
    apiHandler(async (req, res) => {
      res.json(await billingHistory((req as AuthenticatedRequest).authUser!));
    })
  );
  app.get(
    '/api/billing/orders/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      res.json(await billingOrderStatus((req as AuthenticatedRequest).authUser!, req.params.id));
    })
  );
  app.post(
    '/api/billing/free-plan',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const result = await chooseFreePlan(user.id, req.body?.planId);
      res.status('error' in result ? result.status! : 200).json(result);
    })
  );
  app.post(
    '/api/billing/checkout',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      res.status(201).json(await startBillingCheckout(user, req.body?.planId, req.body?.gateway, req.body?.period));
    })
  );
  app.get(
    '/api/billing/workspace-connections',
    requireAuth,
    apiHandler(async (req, res) => {
      res.json(await workspaceBillingConnections((req as AuthenticatedRequest).authUser!.id));
    })
  );
  app.put(
    '/api/billing/workspace-connections',
    requireAuth,
    apiHandler(async (req, res) => {
      if (!req.is('application/json')) {
        res.status(415).json({ error: 'Send credential updates as JSON.' });
        return;
      }
      res.json(await saveWorkspaceBillingConnection((req as AuthenticatedRequest).authUser!.id, req.body ?? {}));
    })
  );
  app.post(
    '/api/billing/workflow-orders/:id/verify',
    requireAuth,
    apiHandler(async (req, res) => {
      res.json(await verifyBillingCheckout((req as AuthenticatedRequest).authUser!, req.params.id, true));
    })
  );
  app.post(
    '/api/billing/standalone',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      res.status(201).json(await startStandaloneCheckout(user, req.body ?? {}));
    })
  );
  app.post(
    '/api/billing/orders/:id/verify',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      res.json(await verifyBillingCheckout(user, req.params.id));
    })
  );

  // Retain the old endpoint as a fail-closed compatibility response.
  app.get('/api/admin/gemini',requireAuth,requireSuperAdmin,(_req,res)=>res.json({configured:false,disabled:true}));
  app.put('/api/admin/gemini',requireAuth,requireSuperAdmin,(_req,res)=>res.status(410).json({error:'Shared AI is disabled. Connect your personal AI account.'}));
  app.get('/api/ai/personal/status',requireAuth,apiHandler(async(req,res)=>{
    const actor=(req as AuthenticatedRequest).authUser!;
    const ws=await getOrCreateWorkspace(actor.id,true);
    res.json({connected:Boolean(personalFreeCredential(ws.credentials)),oauthConfigured:Boolean(personalAiOrigin()),shared:false});
  }));
  app.post('/api/ai/openrouter/start',requireAuth,apiHandler(async(req,res)=>{
    const auth=req as AuthenticatedRequest;
    if(!personalAiOrigin()||!isHttpsRequest(req)){res.status(503).json({error:'Configure the canonical HTTPS A2U Personal AI origin.'});return;}
    const flow=beginPersonalAiOAuth(auth.authUser!.id,auth.authToken!);
    res.cookie('a2u_personal_ai_state',flow.cookie,{httpOnly:true,secure:true,sameSite:'lax',path:PERSONAL_AI_CALLBACK,maxAge:300000});
    res.json({url:flow.url});
  }));
  app.get(PERSONAL_AI_CALLBACK,apiHandler(async(req,res)=>{
    const cookie=parseCookieHeader(req.headers.cookie).a2u_personal_ai_state||'';
    res.clearCookie('a2u_personal_ai_state',{httpOnly:true,secure:true,sameSite:'lax',path:PERSONAL_AI_CALLBACK});
    res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');
    try{
      const ctx=await resolveAuthContext(req);if(!ctx)throw Error('Sign in again');
      const key=await finishPersonalAiOAuth(cookie,typeof req.query.state==='string'?req.query.state:'',typeof req.query.code==='string'?req.query.code:'',ctx.user.id,ctx.token);
      // Use the existing encrypted account-scoped credential vault, never return the key.
      await saveSingleCredential(ctx.user.id,{id:'cred_'+crypto.randomUUID(),name:'Personal OpenRouter (OAuth)',provider:'OpenRouter',type:'bearer_token',value:key,createdAt:new Date().toISOString()});
      res.redirect(303,'/?personal_ai=connected');
    }catch{res.redirect(303,'/?personal_ai=failed');}
  }));
  
  app.post(
    '/api/admin/crypto/rotate',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      if (!isPostgresActive()) {
        res.status(400).json({ error: 'Database key rotation requires PostgreSQL storage.' });
        return;
      }
      const result = await repoRotateAllEncryptedSecrets(actor.email);
      res.json(result);
    })
  );

  app.get(
    '/api/admin/billing',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      res.json(await billingConfiguration(req.get('X-A2U-Site-Origin') ?? req.get('X-AQYM-Site-Origin')));
    })
  );
  app.put(
    '/api/admin/billing/credentials/:gateway/:mode',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      if (!req.is('application/json')) {
        res.status(415).json({ error: 'Send credential updates as JSON.' });
        return;
      }
      const { gateway, mode } = req.params;
      const actor = (req as AuthenticatedRequest).authUser!;
      const origin = req.get('X-A2U-Site-Origin') ?? req.get('X-AQYM-Site-Origin');
      const makeActive = req.body?.makeActive === true;
      const values = makeActive ? req.body.values : req.body;
      const saved = await updatePaymentCredentials(gateway, mode, values, makeActive);
      const modeWarning = makeActive ? await saveGatewayCredentialMode(actor, saved.gateway, saved.mode, origin) : undefined;
      res.json({ ...(await billingConfiguration(origin)), modeWarning });
    })
  );
  app.put(
    '/api/admin/billing',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      res.json(await saveBillingConfiguration(actor, req.body));
    })
  );

  app.get(
    '/api/admin/sms-verification',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (_req, res) => {
      res.json({ smsVerification: await getSmsVerificationAdminState() });
    })
  );

  app.put(
    '/api/admin/sms-verification',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      if (!req.is('application/json')) {
        res.status(415).json({ error: 'Send SMS verification configuration as JSON.' });
        return;
      }
      const actor = (req as AuthenticatedRequest).authUser!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const envUpdates = new Map<string, string>();
      const rejectBadEnv = (val: string) => /[\r\n]/.test(val);

      const setOptionalSecret = (envKey: string, fieldValue: unknown) => {
        if (typeof fieldValue !== 'string') return;
        const trimmed = fieldValue.trim();
        if (!trimmed) return;
        if (rejectBadEnv(trimmed) || trimmed.length > 256) {
          throw new Error(`Invalid format for ${envKey}.`);
        }
        envUpdates.set(envKey, trimmed);
      };

      try {
        setOptionalSecret('VERIFY_MN_API_KEY', body.verifyMnApiKey);
        setOptionalSecret('TWILIO_ACCOUNT_SID', body.twilioAccountSid);
        setOptionalSecret('TWILIO_AUTH_TOKEN', body.twilioAuthToken);
        setOptionalSecret('TWILIO_FROM_PHONE', body.twilioFromPhone);
        setOptionalSecret('TWILIO_VERIFY_SERVICE_SID', body.twilioVerifyServiceSid);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid SMS credential format.' });
        return;
      }

      if (envUpdates.size > 0) {
        await saveServerEnvironment(envUpdates);
      }

      const prevSms = await getSmsVerificationAdminState();
      const updated = await updatePlatformSettings(actor.email, {
        smsVerification: {
          enabled: typeof body.enabled === 'boolean' ? body.enabled : prevSms.enabled,
          provider: body.provider === 'twilio' || body.provider === 'verify_mn' ? body.provider : prevSms.provider,
          requireOnRegister: typeof body.requireOnRegister === 'boolean' ? body.requireOnRegister : prevSms.requireOnRegister,
          requireOnLogin: typeof body.requireOnLogin === 'boolean' ? body.requireOnLogin : prevSms.requireOnLogin,
          senderName: typeof body.senderName === 'string' ? body.senderName : prevSms.senderName,
          verifyMnBaseUrl: typeof body.verifyMnBaseUrl === 'string' ? body.verifyMnBaseUrl : prevSms.verifyMnBaseUrl,
          twilioVerifyServiceSid:
            typeof body.twilioVerifyServiceSid === 'string' && body.twilioVerifyServiceSid.trim()
              ? body.twilioVerifyServiceSid.trim()
              : prevSms.twilioVerifyServiceSid,
        },
      });

      res.json({ smsVerification: updated.smsVerification, settings: updated });
    })
  );

  app.get(
    '/api/admin/support-email',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (_req, res) => {
      res.json({ supportEmailNotification: await getSupportEmailAdminState() });
    })
  );

  app.put(
    '/api/admin/support-email',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      if (!req.is('application/json')) {
        res.status(415).json({ error: 'Send support email configuration as JSON.' });
        return;
      }
      const actor = (req as AuthenticatedRequest).authUser!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const envUpdates = new Map<string, string>();
      if (typeof body.smtpPassword === 'string' && body.smtpPassword.trim()) {
        const pw = body.smtpPassword.trim();
        if (/[\r\n]/.test(pw) || pw.length > 256) {
          res.status(400).json({ error: 'Invalid SMTP password format.' });
          return;
        }
        envUpdates.set('SUPPORT_SMTP_PASS', pw);
      }
      if (envUpdates.size > 0) {
        await saveServerEnvironment(envUpdates);
      }
      const prev = await getSupportEmailAdminState();
      const updated = await updatePlatformSettings(actor.email, {
        supportEmailNotification: {
          enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
          recipientEmails: typeof body.recipientEmails === 'string' ? body.recipientEmails : prev.recipientEmails,
          notifyOnNewTicket: typeof body.notifyOnNewTicket === 'boolean' ? body.notifyOnNewTicket : prev.notifyOnNewTicket,
          notifyOnCustomerReply:
            typeof body.notifyOnCustomerReply === 'boolean' ? body.notifyOnCustomerReply : prev.notifyOnCustomerReply,
          smtpHost: typeof body.smtpHost === 'string' ? body.smtpHost : prev.smtpHost,
          smtpPort: body.smtpPort !== undefined ? Number(body.smtpPort) : prev.smtpPort,
          smtpSecure: typeof body.smtpSecure === 'boolean' ? body.smtpSecure : prev.smtpSecure,
          smtpUser: typeof body.smtpUser === 'string' ? body.smtpUser : prev.smtpUser,
          fromEmail: typeof body.fromEmail === 'string' ? body.fromEmail : prev.fromEmail,
          fromName: typeof body.fromName === 'string' ? body.fromName : prev.fromName,
        },
      });
      res.json({
        supportEmailNotification: updated.supportEmailNotification,
        settings: updated,
      });
    })
  );

  app.post(
    '/api/admin/support-email/test',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const [cfg, settings] = await Promise.all([getSupportEmailAdminState(), getPlatformSettings()]);
      const platformName = settings.websiteSettings?.platformName || 'A2U';
      const result = await sendTestSupportEmail(cfg, actor.email, platformName);
      if (!result.ok) {
        res.status(400).json({ error: result.error || 'Could not send test email.' });
        return;
      }
      res.json({ ok: true, sentTo: result.sentTo });
    })
  );

  app.get(
    '/api/platform/public',
    apiHandler(async (_req, res) => {
      res.json(await getPublicPlatformConfig());
    })
  );

  app.post(
    '/api/auth/phone/send-code',
    apiHandler(async (req, res) => {
      const settings = await getPlatformSettings();
      const smsCfg = settings.smsVerification ?? defaultSmsVerificationConfig();
      const { purpose = 'register', phone, challengeToken } = req.body ?? {};

      if (!smsCfg.enabled) {
        res.status(403).json({ error: 'SMS verification is not enabled on this platform.' });
        return;
      }

      if (purpose === 'login') {
        const challenge = verifyAuthChallengeToken(String(challengeToken || ''));
        if (!challenge || !challenge.methods.includes('phone') || !challenge.phone) {
          res.status(400).json({ error: 'Invalid or expired login verification challenge.' });
          return;
        }
        const sent = await dispatchSmsVerificationOtp(challenge.phone, 'login', smsCfg);
        if (!sent.ok) {
          res.status(sent.status).json({ error: sent.error });
          return;
        }
        res.json({ ok: true, maskedPhone: sent.maskedPhone, provider: sent.provider });
        return;
      }

      if (purpose !== 'register') {
        res.status(400).json({ error: 'Invalid SMS verification purpose.' });
        return;
      }

      const sent = await dispatchSmsVerificationOtp(String(phone ?? ''), 'register', smsCfg);
      if (!sent.ok) {
        res.status(sent.status).json({ error: sent.error });
        return;
      }
      res.json({ ok: true, maskedPhone: sent.maskedPhone, provider: sent.provider });
    })
  );

  app.post(
    '/api/auth/register',
    apiHandler(async (req, res) => {
      const { name, email, password, preferredLocale, phone, otpCode } = req.body ?? {};
      const [languages, settings] = await Promise.all([getWorkspaceLanguages(), getPlatformSettings()]);
      const validLocales = new Set(languages.map(({ code }) => code));
      const locale: AppLocale = validLocales.has(String(preferredLocale))
        ? (String(preferredLocale) as AppLocale)
        : settings.defaultLanguage;

      const smsCfg = settings.smsVerification ?? defaultSmsVerificationConfig();
      let verifiedPhone = typeof phone === 'string' ? phone.trim() : '';
      let isPhoneVerified = false;

      if (smsCfg.enabled && smsCfg.requireOnRegister) {
        const check = await verifySmsVerificationOtp(verifiedPhone, 'register', String(otpCode ?? ''), smsCfg);
        if (!check.ok) {
          res.status(400).json({ error: check.error });
          return;
        }
        verifiedPhone = check.phone;
        isPhoneVerified = true;
      }

      const result = await registerUser(
        String(name ?? ''),
        String(email ?? ''),
        String(password ?? ''),
        locale,
        verifiedPhone || undefined,
        isPhoneVerified,
        reqMeta(req)
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token);
      res.status(201).json(result);
    })
  );

  app.get('/api/auth/providers', (_req,res) => {
    res.set('Cache-Control','no-store');
    res.json({google:googleConfigured(),firebase:process.env.A2U_FIREBASE_AUTH_ENABLED==='true'});
  });
  app.get('/api/auth/google/start', apiHandler(async (_req,res) => {
    if (!googleConfigured()) {res.status(503).send('Google sign-in is disabled.');return;}
    const flow=beginGoogleOAuth();
    res.set('Cache-Control','no-store');
    res.cookie('a2u_google_state',flow.cookie,{httpOnly:true,secure:true,sameSite:'lax',path:'/api/auth/google/callback',maxAge:300000});
    res.redirect(302,flow.url);
  }));
  app.get('/api/auth/google/callback', apiHandler(async (req,res) => {
    const cookie=parseCookieHeader(req.headers.cookie).a2u_google_state||'';
    res.clearCookie('a2u_google_state',{httpOnly:true,secure:true,sameSite:'lax',path:'/api/auth/google/callback'});
    res.set('Cache-Control','no-store');
    res.set('Referrer-Policy','no-referrer');
    try {
      const identity=await finishGoogleOAuth(cookie,typeof req.query.state==='string'?req.query.state:'',typeof req.query.code==='string'?req.query.code:'');
      const result=await authenticateWithFirebaseToken(identity,(await getPlatformSettings()).defaultLanguage,reqMeta(req));
      if ('error' in result) {res.status(result.status).send('Sign-in unavailable. Use your existing sign-in or verified account recovery.');return;}
      setSessionCookie(req,res,result.token);
      res.redirect(303,'/');
    } catch {res.status(400).send('Google sign-in failed. Return to A2U and try again.');}
  }));

  app.post(
    '/api/auth/firebase',
    apiHandler(async (req, res) => {
      if (process.env.A2U_FIREBASE_AUTH_ENABLED !== 'true') {
        res.status(503).json({ error: 'Google sign-in is disabled; use native authentication.' });
        return;
      }
      const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
      if (!idToken) {
        res.status(400).json({ error: 'Firebase ID token is required.' });
        return;
      }
      let decoded: { uid: string; email?: string; name?: string; picture?: string };
      try {
        const { adminAuth } = await import('./src/lib/firebase-admin.ts');
        const verified = await adminAuth.verifyIdToken(idToken, true);
        if (!verified.email_verified || verified.firebase.sign_in_provider !== 'google.com') throw new Error('Unverified Google identity');
        decoded = verified;
      } catch {
        res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
        return;
      }
      const [languages, settings] = await Promise.all([getWorkspaceLanguages(), getPlatformSettings()]);
      const validLocales = new Set(languages.map(({ code }) => code));
      const locale: AppLocale = validLocales.has(String(req.body?.preferredLocale))
        ? (String(req.body.preferredLocale) as AppLocale)
        : settings.defaultLanguage;

      const result = await authenticateWithFirebaseToken(decoded, locale, reqMeta(req));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token);
      res.json(result);
    })
  );

  app.post(
    '/api/auth/login',
    apiHandler(async (req, res) => {
      const { email, password } = req.body ?? {};
      const step1 = await authenticateUserStep1(String(email ?? ''), String(password ?? ''), reqMeta(req));
      if ('error' in step1) {
        res.status(step1.status).json({ error: step1.error });
        return;
      }

      if ('requiresVerification' in step1) {
        const challengeToken = createAuthChallengeToken({
          userId: step1.userId,
          methods: step1.methods,
          phone: step1.phone,
        });

        let smsDispatched = false;
        let smsError: string | undefined;
        if (step1.methods.includes('phone') && step1.phone && !step1.methods.includes('totp')) {
          const settings = await getPlatformSettings();
          const smsCfg = settings.smsVerification ?? defaultSmsVerificationConfig();
          const sent = await dispatchSmsVerificationOtp(step1.phone, 'login', smsCfg);
          if (sent.ok) smsDispatched = true;
          else smsError = sent.error;
        }

        res.json({
          requiresVerification: true,
          challengeToken,
          methods: step1.methods,
          maskedPhone: step1.maskedPhone,
          provider: step1.provider,
          smsDispatched,
          ...(smsError ? { smsError } : {}),
        });
        return;
      }

      setSessionCookie(req, res, step1.token);
      res.json(step1);
    })
  );

  app.post(
    '/api/auth/login/verify',
    apiHandler(async (req, res) => {
      const { challengeToken, method, code } = req.body ?? {};
      const challenge = verifyAuthChallengeToken(String(challengeToken ?? ''));
      if (!challenge) {
        res.status(401).json({ error: 'Verification session expired. Please enter your email and password again.' });
        return;
      }

      const chosenMethod = method === 'phone' ? 'phone' : 'totp';
      if (!challenge.methods.includes(chosenMethod)) {
        res.status(400).json({ error: 'Selected verification method is not valid for this sign-in session.' });
        return;
      }

      if (chosenMethod === 'totp') {
        if (!(await verifyUserTotpOrRecovery(challenge.userId, String(code ?? '')))) {
          res.status(401).json({ error: 'Invalid 6-digit authenticator code or recovery code.' });
          return;
        }
      } else {
        if (!challenge.phone) {
          res.status(400).json({ error: 'No verified phone number registered on this account.' });
          return;
        }
        const settings = await getPlatformSettings();
        const smsCfg = settings.smsVerification ?? defaultSmsVerificationConfig();
        const verified = await verifySmsVerificationOtp(challenge.phone, 'login', String(code ?? ''), smsCfg);
        if (!verified.ok) {
          res.status(401).json({ error: verified.error });
          return;
        }
      }

      const done = await completeChallengeLogin(challenge.userId, reqMeta(req));
      if ('error' in done) {
        res.status(done.status).json({ error: done.error });
        return;
      }
      setSessionCookie(req, res, done.token);
      res.json(done);
    })
  );

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const authReq = req as AuthenticatedRequest;
    res.json({ user: authReq.authUser!, token: authReq.authToken! });
  });

  app.post(
    '/api/auth/logout',
    apiHandler(async (req, res) => {
      const ctx = await resolveAuthContext(req);
      if (ctx) {
        await revokeSessionToken(ctx.token);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/auth/logout-all',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      await revokeAllUserSessions(user.id);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/profile/sessions',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      res.json({ sessions: await listUserSessions(user.id) });
    })
  );

  app.delete(
    '/api/profile/sessions/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const revoked = await revokeSessionById(user.id, req.params.id);
      if (!revoked) {
        res.status(404).json({ error: 'Session not found or already revoked.' });
        return;
      }
      res.json({ revoked: true });
    })
  );

  // User Profile & Two-Factor Authenticator routes
  app.put(
    '/api/profile',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const result = await updateUserProfile(user.id, req.body ?? {});
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.put(
    '/api/profile/password',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const { currentPassword, newPassword } = req.body ?? {};
      const result = await updateUserPassword(user.id, String(currentPassword ?? ''), String(newPassword ?? ''));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      clearSessionCookie(req, res);
      res.json(result);
    })
  );

  app.post(
    '/api/profile/phone/send-code',
    requireAuth,
    apiHandler(async (req, res) => {
      const settings = await getPlatformSettings();
      const smsCfg = settings.smsVerification ?? defaultSmsVerificationConfig();
      const sent = await dispatchSmsVerificationOtp(String(req.body?.phone ?? ''), 'profile', smsCfg);
      if (!sent.ok) {
        res.status(sent.status).json({ error: sent.error });
        return;
      }
      res.json({ ok: true, maskedPhone: sent.maskedPhone, provider: sent.provider });
    })
  );

  app.post(
    '/api/profile/phone/verify',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const settings = await getPlatformSettings();
      const smsCfg = settings.smsVerification ?? defaultSmsVerificationConfig();
      const check = await verifySmsVerificationOtp(String(req.body?.phone ?? ''), 'profile', String(req.body?.code ?? ''), smsCfg);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      const updatedUser = await markPhoneVerifiedForUser(user.id, check.phone);
      if (!updatedUser) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user: updatedUser });
    })
  );

  app.post(
    '/api/profile/2fa/setup',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const result = await beginTwoFactorSetup(user.id);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/profile/2fa/enable',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const result = await confirmTwoFactorSetup(user.id, String(req.body?.code ?? ''));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/profile/2fa/disable',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const result = await disableTwoFactor(user.id, {
        password: typeof req.body?.password === 'string' ? req.body.password : undefined,
        code: typeof req.body?.code === 'string' ? req.body.code : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/admin/claim',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : undefined;
      const result = await claimSuperAdminAccess(user.id, passcode, reqMeta(req));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      setSessionCookie(req, res, result.token);
      res.json(result);
    })
  );

  app.get(
    '/api/admin/overview',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (_req, res) => {
      res.json(await getAdminOverview());
    })
  );

  app.get(
    '/api/admin/usage-plans/exchange-rate',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (_req, res) => {
      res.json(await getPlanExchangeRate());
    })
  );
  app.put(
    '/api/admin/usage-plans',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const draft = req.body ?? {};
      const currency = draft.priceCurrency;
      if (currency === 'USD' || currency === 'MNT') {
        const amount = currency === 'USD' ? draft.monthlyPriceUsd : draft.priceMnt;
        const valid =
          typeof amount === 'number' &&
          Number.isFinite(amount) &&
          amount >= 0 &&
          (currency === 'USD'
            ? amount <= 1000000 && Math.round(amount * 100) / 100 === amount
            : Number.isSafeInteger(amount) && amount <= 1000000000 && (amount === 0 || amount >= 10));
        if (!valid) {
          res.status(400).json({ error: 'Enter a valid USD or MNT price.' });
          return;
        }
        const rate = amount ? (await getPlanExchangeRate()).mntPerUsd : 1;
        Object.assign(draft, convertPlanPrice(amount, currency, rate));
      } else if (currency !== undefined) {
        res.status(400).json({ error: 'Choose USD or MNT for conversion.' });
        return;
      }
      const result = await saveUsagePlan(actor.email, draft);
      res.status('error' in result ? 400 : 200).json(result);
    })
  );

  app.put(
    '/api/admin/languages',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const result = await saveWorkspaceLanguage(actor.email, req.body ?? {});
      res.status('error' in result ? 400 : 200).json(result);
    })
  );

  app.delete(
    '/api/admin/usage-plans/:id',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const result = await removeUsagePlan(actor.email, req.params.id, req.body?.replacementId);
      res.status('error' in result ? result.status! : 200).json(result);
    })
  );

  app.delete(
    '/api/admin/languages/:code',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const result = await removeWorkspaceLanguage(actor.email, req.params.code);
      res.status('error' in result ? result.status! : 200).json(result);
    })
  );

  app.post(
    '/api/admin/languages/translate',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
      if (!WORKSPACE_LANGUAGE_CODE.test(code)) {
        res.status(400).json({ error: 'Enter a language code such as ja or pt-br.' });
        return;
      }
      const settings = await getPlatformSettings();
      if (!settings.autoTranslationEnabled) {
        res.status(403).json({ error: 'The AI translation module is disabled.' });
        return;
      }
      let englishName: string | undefined;
      let nativeName: string | undefined;
      try {
        englishName = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code);
        nativeName = new Intl.DisplayNames([code], { type: 'language', fallback: 'none' }).of(code);
      } catch {
        res.status(400).json({ error: 'This language code could not be recognized.' });
        return;
      }
      if (!englishName) {
        res.status(400).json({ error: 'This language code could not be recognized.' });
        return;
      }
      if (code === 'en') {
        res.json({ code, englishName, nativeName: nativeName ?? englishName, translations: STATIC_TRANSLATIONS.en });
        return;
      }
      const entries = Object.entries(STATIC_TRANSLATIONS.en).map(([key, text]) => ({ key, text }));
      const translations: Record<string, string> = {};
      try {
        for (let offset = 0; offset < entries.length; offset += 25) {
          const batch = entries.slice(offset, offset + 25);
          const allowed = new Set(batch.map(({ key }) => key));
          const response=await translateLabelsPersonal(actor.id,englishName,batch);
          const parsed = safeParseAiJson<{ translations?: { key: string; text: string }[] }>(response.text ?? '', {});
          if (!Array.isArray(parsed.translations)) throw new Error('AI did not return a translation dictionary.');
          for (const item of parsed.translations) {
            if (item && allowed.has(item.key) && typeof item.text === 'string' && item.text.trim() && item.text.length <= 1200) {
              translations[item.key] = item.text;
            }
          }
        }
        if (Object.keys(translations).length !== entries.length) {
          res.status(502).json({ error: 'AI returned an incomplete dictionary. Try again or edit the translations manually.' });
          return;
        }
        res.json({ code, englishName, nativeName: nativeName ?? englishName, translations });
      } catch (error) {
        const { status, message } = extractGeminiError(error, 'Could not generate language translations.');
        res.status(status).json({ error: message });
      }
    })
  );

  app.put(
    '/api/admin/settings',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const updated = await updatePlatformSettings(actor.email, req.body ?? {});
      res.json({ settings: updated });
    })
  );

  app.patch(
    '/api/admin/users/:userId',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const { userId } = req.params;
      const { role, status, banHours, name, plan, customLimits } = req.body ?? {};
      const result = await adminUpdateUser(actor, userId, {
        role: role as UserRole | undefined,
        status: status as UserStatus | undefined,
        banHours,
        name: typeof name === 'string' ? name : undefined,
        plan: plan as UsagePlanId | undefined,
        customLimits: customLimits && typeof customLimits === 'object' ? customLimits : undefined,
      });
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.delete(
    '/api/admin/users/:userId',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const result = await adminDeleteUser(actor, req.params.userId);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/admin/workflows/:userId/:workflowId/toggle',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const { userId, workflowId } = req.params;
      const active = Boolean(req.body?.active);
      const result = await adminToggleUserWorkflow(actor, userId, workflowId, active);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/admin/scheduler/tick',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (_req, res) => {
      const triggered = await runSchedulerTickNow(getGeminiClient);
      res.json({ triggered, serverTime: new Date().toISOString() });
    })
  );

  app.delete(
    '/api/admin/translations',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const locale = typeof req.query.locale === 'string' ? req.query.locale : undefined;
      await clearTranslationCache(actor.email, locale);
      res.json({ cleared: true });
    })
  );

  app.post(
    '/api/ai/translate',
    requireAuth,
    apiHandler(async (req, res) => {
      const startedAt = Date.now();
      try {
        const settings = await getPlatformSettings();
        if (!settings.autoTranslationEnabled) {
          res.status(403).json({ error: 'Automatic translation is disabled by the Super Admin.' });
          return;
        }
        const actor = (req as AuthenticatedRequest).authUser!;

        const { targetLanguage = 'en', texts = {} } = req.body ?? {};
        const langMap: Record<string, string> = {
          en: 'English',
          mn: 'Mongolian (Cyrillic script, natural software terminology)',
          kk: 'Kazakh (Cyrillic script, natural software terminology)',
          zh: 'Simplified Chinese',
          ru: 'Russian',
        };

        const targetKey = String(targetLanguage);
        const languages = await getWorkspaceLanguages();
        const language = languages.find(({ code }) => code === targetKey);
        if (!language) {
          res.status(400).json({ error: 'Unsupported target language.' });
          return;
        }

        const targetName = langMap[targetKey] ?? language.englishName;
        if (!texts || typeof texts !== 'object' || Array.isArray(texts)) {
          res.status(400).json({ error: 'Texts object is required.' });
          return;
        }

        const entries = Object.entries(texts as Record<string, unknown>)
          .filter(([, v]) => typeof v === 'string' && v.trim().length > 0)
          .slice(0, 40)
          .map(([k, v]) => [k, String(v).slice(0, 1200)] as const);

        if (entries.length === 0) {
          res.json({ targetLanguage: targetKey, translations: {}, cachedCount: 0, translatedCount: 0 });
          return;
        }

        const cache = await getCachedTranslations(targetKey);
        const resultMap: Record<string, string> = {};
        const missing: { key: string; text: string }[] = [];

        for (const [k, sourceText] of entries) {
          if (cache[sourceText]) {
            resultMap[k] = cache[sourceText];
          } else {
            missing.push({ key: k, text: sourceText });
          }
        }

        if (missing.length === 0) {
          res.json({
            targetLanguage: targetKey,
            translations: resultMap,
            cachedCount: entries.length,
            translatedCount: 0,
            durationMs: Date.now() - startedAt,
          });
          return;
        }

        const response=await translateLabelsPersonal(actor.id,targetName,missing);
        const parsed = safeParseAiJson<{ translations?: { key: string; text: string }[] }>(
          response.text ?? '{}',
          {}
        );

        const newCachePairs: Record<string, string> = {};
        const sourceByKey = new Map(missing.map((m) => [m.key, m.text]));
        for (const item of parsed.translations || []) {
          if (item.key && typeof item.text === 'string') {
            resultMap[item.key] = item.text;
            const orig = sourceByKey.get(item.key);
            if (orig) newCachePairs[orig] = item.text;
          }
        }

        if (Object.keys(newCachePairs).length > 0) {
          await saveCachedTranslations(targetKey, newCachePairs);
        }

        const usageObj=response.usage;
         res.json({
          targetLanguage: targetKey,
          translations: resultMap,
          cachedCount: entries.length - missing.length,
          translatedCount: missing.length,
          usage: usageObj,
          durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        const { status, message } = extractGeminiError(err, 'Translation failed');
        res.status(status).json({ error: message, durationMs: Date.now() - startedAt });
      }
    })
  );

  const supportStreams = new Set<(ownerId: string) => void>();
  const notifySupport = (ownerId: string) => supportStreams.forEach((send) => send(ownerId));

  app.get('/api/support/events', requireAuth, (req, res) => {
    const initialUser = (req as AuthenticatedRequest).authUser!;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('data: ready\n\n');
    const send = (ownerId: string) => {
      if (initialUser.id === ownerId || initialUser.role === 'super_admin') {
        res.write('data: update\n\n');
      }
    };
    supportStreams.add(send);
    const heartbeat = setInterval(() => {
      void getOptionalAuthUser(req).then((u) => {
        if (!u) res.end();
        else res.write(': heartbeat\n\n');
      }).catch(() => res.end());
    }, 15000);
    res.on('close', () => {
      supportStreams.delete(send);
      clearInterval(heartbeat);
    });
  });

  app.get(
    '/api/support/inbox-count',
    requireAuth,
    requireSuperAdmin,
    apiHandler(async (_req, res) => {
      res.json({ count: await getNewSupportTicketCount() });
    })
  );

  app.get(
    '/api/support/tickets',
    requireAuth,
    apiHandler(async (req, res) => {
      res.json(await listSupportTickets((req as AuthenticatedRequest).authUser!));
    })
  );

  app.get(
    '/api/support/tickets/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const ticket = await findSupportTicket((req as AuthenticatedRequest).authUser!, req.params.id);
      if (!ticket) res.status(404).json({ error: 'Ticket not found.' });
      else res.json(ticket);
    })
  );

  app.post(
    '/api/support/tickets',
    requireAuth,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const result = await createSupportTicket(actor, req.body?.subject, req.body?.message);
      if ('error' in result) {
        res.status(result.status!).json({ error: result.error });
        return;
      }
      res.status(201).json(result.ticket);
      notifySupport(result.ticket.ownerId);
      const [supportEmailCfg, settings, adminEmails] = await Promise.all([
        getSupportEmailAdminState(),
        getPlatformSettings(),
        getSuperAdminEmails(),
      ]);
      if (supportEmailCfg.enabled && actor.role !== 'super_admin') {
        void dispatchSupportInboxEmail({
          config: supportEmailCfg,
          fallbackAdminEmails: adminEmails,
          eventType: 'new_ticket',
          ticket: result.ticket,
          latestMessage: String(req.body?.message || ''),
          senderName: actor.name,
          senderEmail: actor.email,
          platformName: settings.websiteSettings?.platformName || 'A2U',
        });
      }
    })
  );

  app.patch(
    '/api/support/tickets/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const result = await updateSupportTicket(actor, req.params.id, req.body ?? {});
      if ('error' in result) {
        res.status(result.status!).json({ error: result.error });
        return;
      }
      res.json(result.ticket);
      notifySupport(result.ticket.ownerId);
      const replyText = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const [supportEmailCfg, settings, adminEmails] = await Promise.all([
        getSupportEmailAdminState(),
        getPlatformSettings(),
        getSuperAdminEmails(),
      ]);
      if (replyText && supportEmailCfg.enabled && actor.role !== 'super_admin') {
        void dispatchSupportInboxEmail({
          config: supportEmailCfg,
          fallbackAdminEmails: adminEmails,
          eventType: 'customer_reply',
          ticket: result.ticket,
          latestMessage: replyText,
          senderName: actor.name,
          senderEmail: actor.email,
          platformName: settings.websiteSettings?.platformName || 'A2U',
        });
      }
    })
  );

  app.get(
    '/api/insights/summary',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      res.json(await getInsightsSummary(user));
    })
  );

  app.patch(
    '/api/workspace/language',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      if (!(await savePreferredLocale(user.id, req.body?.locale))) {
        res.status(400).json({ error: 'Unsupported workspace language.' });
        return;
      }
      res.json({ locale: req.body.locale });
    })
  );

  app.put(
    '/api/workspace/plan',
    requireAuth,
    apiHandler(async (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const { plan, targetUserId, customLimits } = req.body ?? {};
      const resolvedTargetId =
        typeof targetUserId === 'string' && targetUserId.trim() ? targetUserId.trim() : actor.id;
      const result = await changeUserPlan(
        actor,
        resolvedTargetId,
        String(plan || 'free') as UsagePlanId,
        customLimits && typeof customLimits === 'object' ? customLimits : undefined
      );
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        ...result,
        summary: await getInsightsSummary(actor),
      });
    })
  );

  app.get(
    '/api/workspace/usage',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const [{ allowed, usage, limits }, ws] = await Promise.all([
        checkAiQuota(user.id),
        getOrCreateWorkspace(user.id, true),
      ]);
      const freeAiPool = getFreeAiPoolSnapshot(user.id, allowed, ws.credentials);
      res.json({ usage, limits, freeAiPool });
    })
  );

  app.get(
    '/api/ai/free-pool',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const [{ allowed, usage, limits }, ws] = await Promise.all([
        checkAiQuota(user.id),
        getOrCreateWorkspace(user.id, true),
      ]);
      const freeAiPool = getFreeAiPoolSnapshot(user.id, allowed, ws.credentials);
      res.json({ usage, limits, freeAiPool });
    })
  );

  app.post(
    '/api/workspace/usage/execution',
    requireAuth,
    apiHandler(async (req, res) => {
      const settings = await getPlatformSettings();
      if (settings.manualRunsEnabled === false) {
        res.status(403).json({ error: 'Manual workflow runs are disabled.' });
        return;
      }
      const user = (req as AuthenticatedRequest).authUser!;
      const check = await checkAndConsumeExecutionQuota(user.id, 1);
      if (!check.allowed) {
        res.status(429).json({
          error: check.reason,
          usage: check.usage,
          limits: check.limits,
          plan: check.plan,
        });
        return;
      }
      res.json({
        allowed: true,
        usage: check.usage,
        limits: check.limits,
        plan: check.plan,
      });
    })
  );

  app.post('/api/workspace/bootstrap', requireAuth, apiHandler(async (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const ws = await ensureStarterWorkspace(user.id);
    res.json({ workflows: ws.workflows });
  }));

  app.get(
    '/api/workspace/state',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const [ws, quota] = await Promise.all([
        getOrCreateWorkspace(user.id, false),
        checkExecutionQuota(user.id),
      ]);
      res.json({
        workflows: ws.workflows,
        credentials: ws.credentials,
        executions: ws.executions,
        logs: ws.logs,
        usage: quota.usage,
        limits: quota.limits,
        plan: quota.plan,
        codePermission: await resolveCodePermission(user, await getPlatformSettings(), true),
        serverTime: new Date().toISOString(),
      });
    })
  );

  app.put(
    '/api/workspace/state',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const { workflows, credentials, executions, logs } = req.body ?? {};
      const ws = await syncUserWorkspace(user.id, {
        workflows: Array.isArray(workflows) ? workflows : undefined,
        credentials: Array.isArray(credentials) ? credentials : undefined,
        executions: Array.isArray(executions) ? executions : undefined,
        logs: Array.isArray(logs) ? logs : undefined,
      });
      const quota = await checkExecutionQuota(user.id);
      res.json({
        workflows: ws.workflows,
        credentials: ws.credentials,
        executions: ws.executions,
        logs: ws.logs,
        usage: quota.usage,
        limits: quota.limits,
        plan: quota.plan,
        serverTime: new Date().toISOString(),
      });
    })
  );

  // Explicit record-level Workflow & Credential CRUD routes with optimistic concurrency
  app.put(
    '/api/workspace/workflows/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const wf = (rawBody.workflow && typeof rawBody.workflow === 'object' ? rawBody.workflow : rawBody) as Record<string, unknown>;
      if (!String(wf.name || '').trim()) {
        res.status(400).json({ error: 'Workflow name is required.' });
        return;
      }
      const expectedVersion =
        typeof rawBody.expectedVersion === 'number'
          ? rawBody.expectedVersion
          : typeof wf.expectedVersion === 'number'
            ? wf.expectedVersion
            : typeof wf.version === 'number'
              ? wf.version
              : undefined;
      const saved = await saveSingleWorkflow(
        user.id,
        { ...(wf as unknown as ServerWorkflow), id: req.params.id },
        expectedVersion
      );
      res.json({ workflow: saved, serverTime: new Date().toISOString() });
    })
  );

  app.delete(
    '/api/workspace/workflows/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const deleted = await deleteSingleWorkflow(user.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      res.json({ deleted: true, id: req.params.id });
    })
  );

  app.put(
    '/api/workspace/credentials/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const cred = (rawBody.credential && typeof rawBody.credential === 'object' ? rawBody.credential : rawBody) as Record<string, unknown>;
      if (!String(cred.name || '').trim()) {
        res.status(400).json({ error: 'Credential name is required.' });
        return;
      }
      const expectedVersion =
        typeof rawBody.expectedVersion === 'number'
          ? rawBody.expectedVersion
          : typeof cred.expectedVersion === 'number'
            ? cred.expectedVersion
            : typeof cred.version === 'number'
              ? cred.version
              : undefined;
      const saved = await saveSingleCredential(
        user.id,
        { ...(cred as unknown as ServerCredential), id: req.params.id },
        expectedVersion
      );
      res.json({ credential: saved });
    })
  );

  app.delete(
    '/api/workspace/credentials/:id',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const deleted = await deleteSingleCredential(user.id, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Credential not found.' });
        return;
      }
      res.json({ deleted: true, id: req.params.id });
    })
  );

  app.delete(
    '/api/workspace/logs',
    requireAuth,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
      const logs = await clearUserLogs(user.id, workflowId);
      res.json({ logs });
    })
  );

  app.post(
    '/api/ai/gemini',
    requireAuth,
    apiHandler(async (req, res) => {
      const startedAt = Date.now();
      try {
        const user = (req as AuthenticatedRequest).authUser!;
        const [aiQuota, ws] = await Promise.all([
          checkAiQuota(user.id),
          getOrCreateWorkspace(user.id, true),
        ]);

        const {
          model = 'gemini-4-hydrogen',
          prompt,
          systemInstruction,
          responseMimeType,
        } = req.body ?? {};

        if (typeof prompt !== 'string' || !prompt.trim()) {
          res.status(400).json({ error: 'Prompt text is required.' });
          return;
        }

        const waterfall = await runMeteredFreeTierAi({
          userId: user.id,
          prompt: prompt.trim(),
          systemInstruction: typeof systemInstruction === 'string' ? systemInstruction.trim() : undefined,
          responseMimeType: responseMimeType === 'application/json' ? 'application/json' : 'text/plain',
          preferredModelId: typeof model === 'string' && model.trim() ? model.trim() : undefined,
          planQuotaAllowed: aiQuota.allowed,
          userCredentials: ws.credentials,
        });

        let parsedJson: unknown = undefined;
        if (responseMimeType === 'application/json') {
          parsedJson = safeParseAiJson<unknown>(waterfall.text, undefined);
        }

        // Already accounted for by runMeteredFreeTierAi.

        res.json({
          provider: waterfall.provider,
          model: waterfall.model,
          modelLabel: waterfall.modelLabel,
          switchedFrom: waterfall.switchedFrom,
          text: waterfall.text,
          parsedJson,
          usage: waterfall.usage,
          freeAiPool: waterfall.poolStatus,
          durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        if (err instanceof FreeAiPoolExhaustedError) {
          res.status(429).json({
            error: err.message,
            code: err.code,
            allExhausted: true,
            promptAddCredential: true,
            nextResetAt: err.poolStatus.nextResetAt,
            resetInSeconds: err.poolStatus.resetInSeconds,
            freeAiPool: err.poolStatus,
            durationMs,
          });
          return;
        }
        const { status, message } = extractGeminiError(err, 'AI generation failed');
        res.status(status).json({ error: message, durationMs });
      }
    })
  );

  app.post(
    '/api/ai/fix-workflow',
    requireAuth,
    apiHandler(async (req, res) => {
      const startedAt = Date.now();
      try {
        const settings = await getPlatformSettings();
        if (!settings.aiErrorFixerEnabled) {
          res.status(403).json({
            error: 'AI Workflow Error Fixer is currently disabled by the Super Admin.',
          });
          return;
        }
        const actor = (req as AuthenticatedRequest).authUser!;
        const aiQuota = await checkAiQuota(actor.id);
        const userCredentials = (await getOrCreateWorkspace(actor.id, true)).credentials;

        const {
          model = 'gemini-4-hydrogen',
          workflow,
          issues = [],
          failingNodeId,
          errorMessage,
          sampleInput,
          userQuestion,
          previousHistory = [],
        } = req.body ?? {};

        if (!workflow || !Array.isArray(workflow.nodes)) {
          res.status(400).json({ error: 'Workflow definition is required.' });
          return;
        }

        const allowedModels = new Set(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
        const selectedModel = allowedModels.has(String(model)) ? String(model) : undefined;

        const cleanQuestion = typeof userQuestion === 'string' ? userQuestion.trim() : '';
        const cleanHistory = Array.isArray(previousHistory)
          ? previousHistory.slice(-6).map((m: Record<string, unknown>) => ({
              role: m.role === 'user' ? 'user' : 'assistant',
              text: String(m.text || '').slice(0, 800),
            }))
          : [];

        const promptPayload = {
          workflowName: workflow.name,
          flowType: workflow.flowType || 'standard',
          failingNodeId: failingNodeId || null,
          errorMessage: errorMessage || null,
          issues,
          sampleInput: sampleInput ?? null,
          userQuestion: cleanQuestion || null,
          conversationHistory: cleanHistory,
          nodes: (workflow.nodes || []).map((n: Record<string, unknown>) => ({
            id: n.id,
            type: n.type,
            name: n.name,
            disabled: Boolean(n.disabled),
            parameters: n.parameters,
          })),
          edges: workflow.edges || [],
        };

        const systemInstruction = [
          'You are the A2U Workflow Error Fixer.',
          'Analyze workflow node configurations, JavaScript code nodes, {{ $json.* }} template expressions, HTTP URLs/methods, trigger presence, and runtime errors.',
          'If userQuestion is provided, answer the user directly in "answer" (e.g. explaining WHY the error happened, referencing exact node names/parameters/data shapes, or explaining your fix), AND provide an updated automatic fix in nodeFixes/addTriggerType/connectEdge whenever a code or config change can resolve or improve it.',
          'Return a concrete JSON object:',
          '- answer: Direct 2-4 sentence answer to userQuestion (or concise summary if no userQuestion was asked).',
          '- diagnosis: 1-3 clear sentences explaining the root cause.',
          '- fixSummary: 1 concise sentence explaining what the patch changes.',
          '- canAutoFix: true if node parameter edits, code fixes, trigger addition, or edge repair can solve the issue.',
          '- nodeFixes: array of patches for existing nodes where parametersJson is a valid JSON string containing ONLY the parameter keys to update.',
          '  * For code nodes, set parametersJson with {"jsCode": "..."}. Remember code runs with (items, $input, $json) and must return an array of { json: {...} } objects.',
          '  * For http_request nodes with missing/invalid URL, provide a valid https:// URL or fix headers/method.',
          '  * For AI nodes (ai_text, ai_classifier, ai_extractor), ensure prompt is non-empty and model is valid.',
          '  * If a required credential is missing for an external third-party API (Stripe, SendGrid, Slack, etc.), set canAutoFix false unless a safe placeholder/fix applies, and explain which credential needs to be connected.',
          '- addTriggerType: if the workflow has no trigger node and needs one, set to "manual_trigger", "webhook", or "schedule"; otherwise empty string.',
          '- connectEdge: optional { sourceId, sourceHandle, targetId, targetHandle } if two nodes are disconnected and should be wired.',
        ].join('\n');

        const fixResponseSchema = {
          type: Type.OBJECT,
          properties: {
            answer: {
              type: Type.STRING,
              description: 'Direct explanation answering why the issue occurred or addressing the user question.',
            },
            diagnosis: {
              type: Type.STRING,
              description: 'Plain-language root cause explanation.',
            },
            fixSummary: {
              type: Type.STRING,
              description: 'Concise summary of the applied patch.',
            },
            canAutoFix: {
              type: Type.BOOLEAN,
              description: 'Whether an automated patch is available.',
            },
            nodeFixes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  nodeId: { type: Type.STRING },
                  newName: { type: Type.STRING },
                  disabled: { type: Type.BOOLEAN },
                  parametersJson: {
                    type: Type.STRING,
                    description: 'JSON string of parameter keys to merge into node.parameters.',
                  },
                },
                required: ['nodeId', 'parametersJson'],
              },
            },
            addTriggerType: {
              type: Type.STRING,
              description: 'Optional trigger node type: manual_trigger, webhook, or schedule.',
            },
            connectEdge: {
              type: Type.OBJECT,
              properties: {
                sourceId: { type: Type.STRING },
                sourceHandle: { type: Type.STRING },
                targetId: { type: Type.STRING },
                targetHandle: { type: Type.STRING },
              },
            },
          },
          required: ['answer', 'diagnosis', 'fixSummary', 'canAutoFix', 'nodeFixes'],
        };

        const waterfall = await runMeteredFreeTierAi({
          userId: actor.id,
          prompt: cleanQuestion
            ? `Answer the user question ("${cleanQuestion}") and provide any applicable workflow fix:\n${JSON.stringify(promptPayload, null, 2)}`
            : `Diagnose and fix these workflow issues:\n${JSON.stringify(promptPayload, null, 2)}`,
          systemInstruction,
          responseMimeType: 'application/json',
          geminiResponseSchema: fixResponseSchema,
          preferredModelId: selectedModel,
          planQuotaAllowed: aiQuota.allowed,
          userCredentials,
        });

        const parsed = safeParseAiJson<{
          answer?: string;
          diagnosis?: string;
          fixSummary?: string;
          canAutoFix?: boolean;
          nodeFixes?: {
            nodeId: string;
            newName?: string;
            disabled?: boolean;
            parametersJson?: string;
          }[];
          addTriggerType?: string;
          connectEdge?: {
            sourceId?: string;
            sourceHandle?: string;
            targetId?: string;
            targetHandle?: string;
          };
        }>(waterfall.text ?? '{}', {});

        const normalizedFixes = (parsed.nodeFixes || []).map((nf) => {
          let parametersPatch: Record<string, unknown> = {};
          if (typeof nf.parametersJson === 'string' && nf.parametersJson.trim()) {
            try {
              const p = JSON.parse(nf.parametersJson);
              if (p && typeof p === 'object' && !Array.isArray(p)) {
                parametersPatch = p as Record<string, unknown>;
              }
            } catch {
              parametersPatch = {};
            }
          }
          return {
            nodeId: nf.nodeId,
            ...(nf.newName ? { newName: nf.newName } : {}),
            ...(typeof nf.disabled === 'boolean' ? { disabled: nf.disabled } : {}),
            parametersPatch,
          };
        });

        const usage = waterfall.usage;
 
        res.json({
          model: waterfall.modelId,
          modelLabel: waterfall.modelLabel,
          provider: waterfall.provider,
          switchedFrom: waterfall.switchedFrom,
          freeAiPool: waterfall.poolStatus,
          fix: {
            answer: parsed.answer || parsed.diagnosis || 'Analysis completed.',
            diagnosis: parsed.diagnosis || 'Analysis completed.',
            fixSummary: parsed.fixSummary || 'Updated node configuration.',
            canAutoFix: Boolean(parsed.canAutoFix),
            nodeFixes: normalizedFixes,
            addTriggerType: parsed.addTriggerType || '',
            connectEdge: parsed.connectEdge || null,
          },
          usage,
          durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        if (err instanceof FreeAiPoolExhaustedError) {
          res.status(429).json({
            error: err.message,
            allExhausted: true,
            promptAddCredential: true,
            nextResetAt: err.poolStatus.nextResetAt,
            resetInSeconds: err.poolStatus.resetInSeconds,
            freeAiPool: err.poolStatus,
            durationMs,
          });
          return;
        }
        const { status, message } = extractGeminiError(err, 'AI error analysis failed');
        res.status(status).json({ error: message, durationMs });
      }
    })
  );

  app.post(
    '/api/ai/generate-workflow',
    requireAuth,
    apiHandler(async (req, res) => {
      const startedAt = Date.now();
      try {
        const user = (req as AuthenticatedRequest).authUser!;
        const settings = await getPlatformSettings();
        if (settings.aiWorkflowBuilderEnabled === false) {
          res.status(403).json({ error: 'Create Workflow with AI is disabled by Super Admin.' });
          return;
        }

        const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
        const flowTypeHint = typeof req.body?.flowTypeHint === 'string' ? req.body.flowTypeHint.trim() : 'auto';
        const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim().toLowerCase() : 'gemini';
        const model = typeof req.body?.model === 'string' && req.body.model.trim() ? req.body.model.trim() : 'gemini-4-hydrogen';
        const credentialId = typeof req.body?.credentialId === 'string' ? req.body.credentialId.trim() : '';
        const fallbackApiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
        const selectedPlatforms: string[] = Array.isArray(req.body?.selectedPlatforms)
          ? req.body.selectedPlatforms
              .filter((p: unknown): p is string => typeof p === 'string' && Boolean(NODE_CATALOG_MAP[p as NodeTypeId]))
              .slice(0, 12)
          : [];

        if (!rawPrompt || rawPrompt.length < 4 || rawPrompt.length > 2500) {
          res.status(400).json({ error: 'Describe the workflow you want to build (4 to 2,500 characters).' });
          return;
        }

        const disabledSet = new Set(settings.disabledConnectorTypes ?? []);
        if (!(await resolveCodePermission(user, settings, true)).allowed) disabledSet.add('code');

        const catalogSummary = NODE_CATALOG.filter(
          (n) =>
            n.type !== 'payment_checkout' &&
            !n.type.endsWith('_checkout') &&
            n.type !== 'sticky_note' &&
            !disabledSet.has(n.type) &&
            settings.enabledCategories[n.category] !== false
        ).map((n) => ({
          type: n.type,
          name: n.name,
          category: n.category,
          isTrigger: n.isTrigger,
          inputs: n.inputs.map((i) => i.id),
          outputs: n.outputs.map((o) => o.id),
          paramKeys: Object.keys(n.defaultParams),
        }));

        const allowedCatalogTypes = new Set(catalogSummary.map((c) => c.type));
        const cleanSelectedPlatforms = selectedPlatforms.filter((t) => allowedCatalogTypes.has(t as NodeTypeId));

        const systemInstruction = [
          'You are the A2U AI Workflow Architect.',
          'Convert the user request into a ready-to-run node-based workflow using ONLY node types from the provided catalog.',
          'Return pure JSON strictly matching the object shape: {"name":string,"description":string,"flowType":string,"summary":string,"nodes":[{"id":string,"type":string,"name":string,"parametersJson":string}],"edges":[{"sourceId":string,"sourceHandle":string,"targetId":string,"targetHandle":string}]}.',
          'Always include exactly one trigger node first (e.g., webhook, schedule, manual_trigger, payment_received) unless building a reusable sub_workflow.',
          cleanSelectedPlatforms.length > 0
            ? `IMPORTANT: The user explicitly requested connecting these platforms/nodes whenever relevant: ${cleanSelectedPlatforms.join(', ')}. Include those exact catalog types in the workflow.`
            : '',
          'Keep the workflow practical, clean (3 to 8 nodes), with realistic parameter values and {{ $json.* }} expression bindings between steps.',
          `For AI nodes (ai_text, ai_classifier, ai_extractor), configure provider "${provider}" and model "${model}".`,
          'Every edge MUST reference valid sourceId/targetId node IDs and valid sourceHandle/targetHandle IDs matching the catalog.',
          'parametersJson must be a JSON string containing only parameters relevant to that node type.',
        ]
          .filter(Boolean)
          .join('\n');

        const userContents = `User Goal: ${rawPrompt}\nPreferred Flow Style: ${flowTypeHint}\nSelected Platforms: ${
          cleanSelectedPlatforms.length ? cleanSelectedPlatforms.join(', ') : 'Auto'
        }\n\nAvailable Node Catalog:\n${JSON.stringify(catalogSummary)}`;

        let rawResponseText = '{}';
        let usage = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
        let resolvedProvider = provider;
        let resolvedModel = model;
        let resolvedModelLabel = model;
        let switchedFrom: string[] = [];
        let freeAiPoolSnapshot = undefined;

        const ws = await getOrCreateWorkspace(user.id, true);
        const savedCred = ws.credentials.find((c) => c.id === credentialId && credentialMatchesProvider(provider,c));
        if(credentialId&&!savedCred&&provider!=='free_auto'){res.status(400).json({error:'Select your own matching provider credential.'});return;}
        const explicitApiKey = savedCred?.value?.trim() || '';
        if(fallbackApiKey&&!explicitApiKey){res.status(400).json({error:'Save your own API key under Credentials first.'});return;}

        const workflowResponseSchema = {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            description: { type: Type.STRING },
            flowType: { type: Type.STRING },
            summary: { type: Type.STRING },
            nodes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  type: { type: Type.STRING },
                  name: { type: Type.STRING },
                  parametersJson: { type: Type.STRING },
                },
                required: ['id', 'type', 'name', 'parametersJson'],
              },
            },
            edges: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sourceId: { type: Type.STRING },
                  sourceHandle: { type: Type.STRING },
                  targetId: { type: Type.STRING },
                  targetHandle: { type: Type.STRING },
                },
                required: ['sourceId', 'sourceHandle', 'targetId', 'targetHandle'],
              },
            },
          },
          required: ['name', 'description', 'flowType', 'summary', 'nodes', 'edges'],
        };

        if (provider === 'free_auto' || (provider === 'gemini' && !explicitApiKey)) {
          const aiQuota = await checkAiQuota(user.id);
          try {
            const waterfall = await runMeteredFreeTierAi({
              userId: user.id,
              prompt: userContents,
              systemInstruction,
              responseMimeType: 'application/json',
              geminiResponseSchema: workflowResponseSchema,
              preferredModelId: provider === 'gemini' ? model : undefined,
              planQuotaAllowed: aiQuota.allowed,
              userCredentials: ws.credentials,
            });
            rawResponseText = waterfall.text || '{}';
            usage = waterfall.usage;
            resolvedProvider = waterfall.provider;
            resolvedModel = waterfall.model;
            resolvedModelLabel = waterfall.modelLabel;
            switchedFrom = waterfall.switchedFrom;
            freeAiPoolSnapshot = waterfall.poolStatus;
            // Already accounted for by runMeteredFreeTierAi.
          } catch (err) {
            if (err instanceof FreeAiPoolExhaustedError) {
              res.status(429).json({
                error: err.message,
                code: err.code,
                allExhausted: true,
                promptAddCredential: true,
                nextResetAt: err.poolStatus.nextResetAt,
                resetInSeconds: err.poolStatus.resetInSeconds,
                freeAiPool: err.poolStatus,
                durationMs: Date.now() - startedAt,
              });
              return;
            }
            throw err;
          }
        } else if (provider === 'openrouter' && explicitApiKey) {
          const result=await runAccountAiRequest(user.id,()=>callPersonalFreeModel(explicitApiKey,userContents,systemInstruction,true),r=>r.usage.totalTokens);
          rawResponseText=result.text;usage=result.usage;resolvedModel='openrouter/free';resolvedModelLabel='Personal OpenRouter Free Router';
        } else if (provider === 'gemini' && explicitApiKey) {
          const userAi = new GoogleGenAI({
            apiKey: explicitApiKey,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          });
          const response = await generateContentWithRetry(userAi, {
            model: model || 'gemini-4-hydrogen',
            contents: userContents,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: workflowResponseSchema,
            },
          });
          rawResponseText = response.text ?? '{}';
          const usageMeta = response.usageMetadata;
          usage = {
            promptTokens: usageMeta?.promptTokenCount ?? 0,
            outputTokens: usageMeta?.candidatesTokenCount ?? 0,
            totalTokens:
              usageMeta?.totalTokenCount ??
              (usageMeta?.promptTokenCount ?? 0) + (usageMeta?.candidatesTokenCount ?? 0),
          };
        } else {
          const apiKey = explicitApiKey;
          if (!apiKey) {
            res.status(400).json({
              error: `Select a saved ${provider.toUpperCase()} API credential under Credentials first.`,
            });
            return;
          }

          if (provider === 'anthropic') {
            const upstream = await fetch('https://api.anthropic.com/v1/messages', {
              method: 'POST',
              headers: {
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model,
                max_tokens: 2048,
                system: systemInstruction,
                messages: [{ role: 'user', content: userContents }],
              }),
              signal: AbortSignal.timeout(25000),
            });
            const data = (await upstream.json().catch(() => ({}))) as {
              content?: { text?: string }[];
              usage?: { input_tokens?: number; output_tokens?: number };
              error?: { message?: string };
            };
            if (!upstream.ok) {
              res.status(upstream.status).json({
                error: data.error?.message || `Anthropic request failed (HTTP ${upstream.status}).`,
              });
              return;
            }
            rawResponseText = (data.content || []).map((b) => b.text || '').join('\n').trim();
            const pt = data.usage?.input_tokens ?? 0;
            const ot = data.usage?.output_tokens ?? 0;
            usage = { promptTokens: pt, outputTokens: ot, totalTokens: pt + ot };
          } else if (provider === 'cohere') {
            const upstream = await fetch('https://api.cohere.com/v2/chat', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model,
                response_format: { type: 'json_object' },
                messages: [
                  { role: 'system', content: systemInstruction },
                  { role: 'user', content: userContents },
                ],
              }),
              signal: AbortSignal.timeout(25000),
            });
            const data = (await upstream.json().catch(() => ({}))) as {
              message?: { content?: Array<{ text?: string }> };
              usage?: { billed_units?: { input_tokens?: number; output_tokens?: number } };
              error?: { message?: string };
            };
            if (!upstream.ok) {
              res.status(upstream.status).json({
                error: data.error?.message || `Cohere request failed (HTTP ${upstream.status}).`,
              });
              return;
            }
            rawResponseText = (data.message?.content || []).map((b) => b.text || '').join('\n').trim();
            const pt = data.usage?.billed_units?.input_tokens ?? 0;
            const ot = data.usage?.billed_units?.output_tokens ?? 0;
            usage = { promptTokens: pt, outputTokens: ot, totalTokens: pt + ot };
          } else {
            const endpointMap: Record<string, string> = {
              openai: 'https://api.openai.com/v1/chat/completions',
              deepseek: 'https://api.deepseek.com/chat/completions',
              xai: 'https://api.x.ai/v1/chat/completions',
              openrouter: 'https://openrouter.ai/api/v1/chat/completions',
              groq: 'https://api.groq.com/openai/v1/chat/completions',
              mistral: 'https://api.mistral.ai/v1/chat/completions',
              perplexity: 'https://api.perplexity.ai/chat/completions',
              cerebras: 'https://api.cerebras.ai/v1/chat/completions',
            };
            const targetEndpoint = endpointMap[provider];
            if (!targetEndpoint) {
              res.status(400).json({ error: `Unsupported AI provider "${provider}".` });
              return;
            }
            const upstream = await fetch(targetEndpoint, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model,
                ...(provider === 'openai' ||
                provider === 'deepseek' ||
                provider === 'groq' ||
                provider === 'mistral' ||
                provider === 'cerebras'
                  ? { response_format: { type: 'json_object' } }
                  : {}),
                messages: [
                  { role: 'system', content: systemInstruction },
                  { role: 'user', content: userContents },
                ],
              }),
              signal: AbortSignal.timeout(25000),
            });
            const data = (await upstream.json().catch(() => ({}))) as {
              choices?: { message?: { content?: string } }[];
              usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
              error?: { message?: string };
            };
            if (!upstream.ok) {
              res.status(upstream.status).json({
                error: data.error?.message || `${provider.toUpperCase()} request failed (HTTP ${upstream.status}).`,
              });
              return;
            }
            rawResponseText = data.choices?.[0]?.message?.content?.trim() || '{}';
            usage = {
              promptTokens: data.usage?.prompt_tokens ?? 0,
              outputTokens: data.usage?.completion_tokens ?? 0,
              totalTokens: data.usage?.total_tokens ?? 0,
            };
          }
        }

        const parsed = safeParseAiJson<{
          name?: string;
          description?: string;
          flowType?: string;
          summary?: string;
          nodes?: { id?: string; type?: string; name?: string; parametersJson?: string }[];
          edges?: { sourceId?: string; sourceHandle?: string; targetId?: string; targetHandle?: string }[];
        }>(rawResponseText, {});

        const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
        const validNodes: {
          id: string;
          type: NodeTypeId;
          name: string;
          position: { x: number; y: number };
          parameters: Record<string, unknown>;
        }[] = [];
        const idRemap = new Map<string, string>();
        const stamp = Date.now();

        rawNodes.slice(0, 14).forEach((item, index) => {
          const typeKey = String(item.type || '') as NodeTypeId;
          const def = NODE_CATALOG_MAP[typeKey];
          if (!def || !allowedCatalogTypes.has(def.type)) return;
          const originalId = String(item.id || `node_${index + 1}`);
          const uniqueId = `ai_${stamp}_${index}_${Math.random().toString(36).slice(2, 6)}`;
          idRemap.set(originalId, uniqueId);

          let customParams: Record<string, unknown> = {};
          if (typeof item.parametersJson === 'string' && item.parametersJson.trim()) {
            try {
              const p = JSON.parse(item.parametersJson);
              if (p && typeof p === 'object' && !Array.isArray(p)) {
                customParams = p as Record<string, unknown>;
              }
            } catch {
              customParams = {};
            }
          }

          const mergedParams: Record<string, unknown> = {
            ...structuredClone(def.defaultParams),
            ...customParams,
          };
          if (def.type === 'ai_text' || def.type === 'ai_classifier' || def.type === 'ai_extractor') {
            if (!mergedParams.provider) mergedParams.provider = provider;
            if (!mergedParams.model && provider === mergedParams.provider) mergedParams.model = model;
            if (provider !== 'gemini' && credentialId && !mergedParams.credentialId) {
              mergedParams.credentialId = credentialId;
            }
          }
          if (def.type === 'webhook' && (!mergedParams.hookId || mergedParams.hookId === 'order-events')) {
            mergedParams.hookId = `ai-hook-${stamp.toString(36).slice(-5)}`;
          }

          const col = index % 5;
          const row = Math.floor(index / 5);
          validNodes.push({
            id: uniqueId,
            type: def.type,
            name: String(item.name || def.name).trim().slice(0, 64) || def.name,
            position: { x: 100 + col * 290, y: 180 + row * 190 },
            parameters: mergedParams,
          });
        });

        if (validNodes.length === 0) {
          res.status(502).json({ error: 'AI could not generate valid workflow nodes. Please rephrase your request.' });
          return;
        }

        const nodeByNewId = new Map(validNodes.map((n) => [n.id, n]));
        const validEdges: { id: string; source: string; sourceHandle: string; target: string; targetHandle: string }[] = [];
        const rawEdges = Array.isArray(parsed.edges) ? parsed.edges : [];
        rawEdges.forEach((edge, idx) => {
          const src = idRemap.get(String(edge.sourceId || ''));
          const tgt = idRemap.get(String(edge.targetId || ''));
          if (!src || !tgt || src === tgt) return;
          const srcNode = nodeByNewId.get(src);
          const tgtNode = nodeByNewId.get(tgt);
          if (!srcNode || !tgtNode) return;
          const srcDef = NODE_CATALOG_MAP[srcNode.type];
          const tgtDef = NODE_CATALOG_MAP[tgtNode.type];
          const validSrcHandle =
            srcDef.outputs.find((o) => o.id === edge.sourceHandle)?.id ?? srcDef.outputs[0]?.id ?? 'main';
          const validTgtHandle =
            tgtDef.inputs.find((i) => i.id === edge.targetHandle)?.id ?? tgtDef.inputs[0]?.id ?? 'main';
          if (!srcDef.outputs.length || !tgtDef.inputs.length) return;
          if (
            !validEdges.some(
              (e) =>
                e.source === src &&
                e.sourceHandle === validSrcHandle &&
                e.target === tgt &&
                e.targetHandle === validTgtHandle
            )
          ) {
            validEdges.push({
              id: `ai_edge_${stamp}_${idx}`,
              source: src,
              sourceHandle: validSrcHandle,
              target: tgt,
              targetHandle: validTgtHandle,
            });
          }
        });

        if (validEdges.length === 0 && validNodes.length > 1) {
          for (let i = 0; i < validNodes.length - 1; i++) {
            const a = validNodes[i];
            const b = validNodes[i + 1];
            const aDef = NODE_CATALOG_MAP[a.type];
            const bDef = NODE_CATALOG_MAP[b.type];
            if (aDef.outputs[0] && bDef.inputs[0]) {
              validEdges.push({
                id: `ai_edge_${stamp}_seq_${i}`,
                source: a.id,
                sourceHandle: aDef.outputs[0].id,
                target: b.id,
                targetHandle: bDef.inputs[0].id,
              });
            }
          }
        }

        const allowedFlowTypes = new Set<WorkflowFlowType>([
          'standard',
          'webhook_event',
          'scheduled_batch',
          'ai_agent',
          'sub_workflow',
        ]);
        const resolvedFlowType: WorkflowFlowType = allowedFlowTypes.has(parsed.flowType as WorkflowFlowType)
          ? (parsed.flowType as WorkflowFlowType)
          : validNodes.some((n) => n.type === 'webhook')
            ? 'webhook_event'
            : validNodes.some((n) => n.type === 'schedule')
              ? 'scheduled_batch'
              : validNodes.some((n) => n.type.startsWith('ai_'))
                ? 'ai_agent'
                : 'standard';

        const nowIso = new Date().toISOString();
        const workflow = {
          id: `wf_ai_${stamp}`,
          name: String(parsed.name || 'AI Generated Workflow').trim().slice(0, 80),
          description: String(parsed.description || rawPrompt).trim().slice(0, 240),
          flowType: resolvedFlowType,
          active: false,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdByUserId: user.id,
          createdByName: user.name,
          createdByEmail: user.email,
          groups: [],
          nodes: validNodes,
          edges: validEdges,
        };

        res.json({
          workflow,
          summary: String(parsed.summary || workflow.description),
          usage,
          provider: resolvedProvider,
          model: resolvedModel,
          modelLabel: resolvedModelLabel,
          switchedFrom,
          freeAiPool: freeAiPoolSnapshot,
          durationMs: Date.now() - startedAt,
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const { status, message } = extractGeminiError(err, 'AI workflow generation failed');
        res.status(status).json({ error: message, durationMs });
      }
    })
  );

  // Real HTTP Request node proxy with DNS-resolving SSRF protection and server-side credential resolution
  app.post(
    '/api/http-proxy',
    apiHandler(async (req, res) => {
      const settings = await getPlatformSettings();
      if (settings.httpProxyEnabled === false) {
        res.status(403).json({ error: 'The workspace HTTP proxy is disabled.' });
        return;
      }
      const startedAt = Date.now();
      try {
        const { url, method = 'GET', headers = {}, body, credentialId, credentialQueryParam } = req.body ?? {};
        if (typeof url !== 'string' || !url.trim()) {
          res.status(400).json({ error: 'A valid URL is required.' });
          return;
        }

        const outboundHeaders: Record<string, string> = {
          Accept: 'application/json, text/plain, */*',
          'User-Agent': 'A2U-Automation/2.0',
        };

        if (headers && typeof headers === 'object') {
          for (const [k, v] of Object.entries(headers)) {
            if (typeof k === 'string' && typeof v === 'string' && k.trim()) {
              const lowerKey = k.toLowerCase();
              if (lowerKey !== 'host' && lowerKey !== 'content-length') {
                outboundHeaders[k.trim()] = v;
              }
            }
          }
        }

        let finalUrl = url.trim();
        let finalBody = body;

        // Server-side credential injection when credentialId is supplied by an authenticated owner
        if (typeof credentialId === 'string' && credentialId.trim()) {
          const authUser = await getOptionalAuthUser(req);
          if (!authUser) {
            res.status(401).json({ error: 'Sign in to execute nodes with saved workspace credentials.' });
            return;
          }
          const cred = await getDecryptedCredentialForUser(authUser.id, credentialId.trim());
          if (!cred || !cred.value) {
            res.status(404).json({ error: 'Saved credential not found or has no secret value configured.' });
            return;
          }

          if (credentialQueryParam === 'trello') {
            const parsed = new URL(finalUrl);
            parsed.searchParams.set('key', cred.username || '');
            parsed.searchParams.set('token', cred.value);
            finalUrl = parsed.toString();
          } else if (finalUrl.includes('__A2U_CREDENTIAL_VALUE__')) {
            finalUrl = finalUrl.replaceAll('__A2U_CREDENTIAL_VALUE__', encodeURIComponent(cred.value));
          } else if (outboundHeaders['__A2U_TELEGRAM_BOT__']) {
            delete outboundHeaders['__A2U_TELEGRAM_BOT__'];
            const safeBotToken = cred.value.trim().replace(/[^a-zA-Z0-9:_-]/g, '');
            finalUrl = finalUrl.replace('__BOT_TOKEN__', safeBotToken);
          } else if (cred.provider === 'anthropic' || (cred.type === 'api_key_header' && cred.headerName?.toLowerCase() === 'x-api-key')) {
            outboundHeaders[cred.headerName || 'x-api-key'] = cred.value;
          } else if (cred.type === 'api_key_header' && cred.headerName) {
            outboundHeaders[cred.headerName] = cred.value;
          } else if (cred.type === 'basic_auth') {
            outboundHeaders['Authorization'] = `Basic ${Buffer.from(`${cred.username || ''}:${cred.value}`).toString('base64')}`;
          } else {
            outboundHeaders['Authorization'] = `Bearer ${cred.value}`;
          }
        }

        const safeMethod = String(method).toUpperCase();
        const allowedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
        if (!allowedMethods.includes(safeMethod)) {
          res.status(400).json({ error: `Unsupported HTTP method: ${safeMethod}` });
          return;
        }

        const upstreamRes = await safeOutboundFetch(
          finalUrl,
          {
            method: safeMethod,
            headers: outboundHeaders,
            body: finalBody,
            timeoutMs: 15000,
          },
          settings.ssrfProtectionEnabled !== false
        );

        const durationMs = Date.now() - startedAt;
        const contentType = upstreamRes.headers['content-type'] || '';
        const rawText = upstreamRes.rawText;

        let parsedData: unknown = rawText;
        if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
          try {
            parsedData = JSON.parse(rawText);
          } catch {
            parsedData = rawText;
          }
        }

        res.json({
          status: upstreamRes.status,
          statusText: upstreamRes.statusText,
          headers: upstreamRes.headers,
          data: parsedData,
          durationMs,
        });
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        if (err instanceof SsrfBlockedError) {
          res.status(403).json({ error: err.message, durationMs });
          return;
        }
        const message = err instanceof Error ? err.message : 'Request failed';
        res.status(502).json({
          error: message,
          durationMs,
        });
      }
    })
  );

  // Live Webhook receiver endpoints
  app.all(
    '/api/webhook/:hookId',
    apiHandler(async (req, res) => {
      const { hookId } = req.params;
      const cleanHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string' && k !== 'x-a2u-webhook-secret' && k !== 'x-aqym-webhook-secret') cleanHeaders[k] = v;
      }
      const cleanQuery: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.query)) {
        if (typeof v === 'string') cleanQuery[k] = v;
      }

      const owners = await getWebhookOwners(hookId);
      const event: WebhookEvent = {
        ownerId: owners.length === 1 ? owners[0] : undefined,
        id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        hookId,
        method: req.method,
        headers: cleanHeaders,
        query: cleanQuery,
        body: req.body ?? {},
        receivedAt: new Date().toISOString(),
      };

      if (isPostgresActive()) {
        await repoInsertWebhookEvent({
          id: event.id,
          hookId: event.hookId,
          ownerUserId: event.ownerId,
          method: event.method,
          query: event.query,
          body: event.body,
          receivedAt: event.receivedAt,
        });
      } else {
        const existing = devWebhookStore.get(hookId) ?? [];
        existing.unshift(event);
        devWebhookStore.set(hookId, existing.slice(0, 25));
      }

      triggerPublishedWebhooksOnServer(
        hookId,
        req.body ?? {},
        getGeminiClient,
        req.get('X-A2U-Webhook-Secret') ?? req.get('X-AQYM-Webhook-Secret') ?? '',
        event.id
      ).catch(() => undefined);

      res.status(200).json({
        received: true,
        eventId: event.id,
        hookId,
        receivedAt: event.receivedAt,
      });
    })
  );

  const authorizeWebhookHistory: express.RequestHandler = (req, res, next) => {
    void (async () => {
      const user = (req as AuthenticatedRequest).authUser!;
      const owners = await getWebhookOwners(req.params.hookId);
      if (user.role !== 'super_admin' && !owners.includes(user.id)) {
        res.status(404).json({ error: 'Webhook not found in your workspace.' });
        return;
      }
      next();
    })().catch(next);
  };

  app.get(
    '/api/webhook/:hookId/events',
    requireAuth,
    authorizeWebhookHistory,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      if (isPostgresActive()) {
        const events = await repoListWebhookEvents(
          req.params.hookId,
          user.role === 'super_admin' ? undefined : user.id
        );
        res.json({ events });
        return;
      }
      const events = (devWebhookStore.get(req.params.hookId) ?? [])
        .filter((event) => user.role === 'super_admin' || event.ownerId === user.id)
        .map(({ ownerId: _o, headers: _h, ...event }) => event);
      res.json({ events });
    })
  );

  app.delete(
    '/api/webhook/:hookId/events',
    requireAuth,
    authorizeWebhookHistory,
    apiHandler(async (req, res) => {
      const user = (req as AuthenticatedRequest).authUser!;
      const { hookId } = req.params;
      if (isPostgresActive()) {
        await repoDeleteWebhookEvents(hookId, user.role === 'super_admin' ? undefined : user.id);
        res.json({ cleared: true });
        return;
      }
      const remaining =
        user.role === 'super_admin'
          ? []
          : (devWebhookStore.get(hookId) ?? []).filter((event) => event.ownerId !== user.id);
      if (remaining.length) devWebhookStore.set(hookId, remaining);
      else devWebhookStore.delete(hookId);
      res.json({ cleared: true });
    })
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof ConcurrencyConflictError) {
      res.status(409).json({ error: err.message, code: 'CONCURRENCY_CONFLICT' });
      return;
    }
    if (err instanceof UnauthorizedResourceError) {
      res.status(403).json({ error: err.message });
      return;
    }
    if (err instanceof DatabaseUnavailableError) {
      res.status(503).json({ error: 'Database service temporarily unavailable. Please retry.' });
      return;
    }
    if (err instanceof SsrfBlockedError) {
      res.status(403).json({ error: err.message });
      return;
    }

    const errObj = err as { status?: number; type?: string; message?: string; code?: string };
    if (errObj?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large. Reduce node input size and try again.' });
      return;
    }

    const status = typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600 ? errObj.status : 500;
    const isProd = process.env.NODE_ENV === 'production';
    const safeMessage =
      status >= 500 && isProd
        ? 'An internal server error occurred while saving or loading data.'
        : errObj?.message || 'Unexpected API error.';

    res.status(status).json({ error: safeMessage });
  });

  const distPath = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distPath, 'index.html');
  const hasBuiltDist = fs.existsSync(distIndex);
  const useProductionStatic =
    hasBuiltDist &&
    (process.env.NODE_ENV === 'production' ||
      Boolean(process.env.K_SERVICE) ||
      Boolean(process.env.CLOUD_RUN_JOB) ||
      process.env.npm_lifecycle_event === 'start');

  if (!useProductionStatic) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      envDir: false,
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  const host = isLocalPlanTesting() ? '127.0.0.1' : process.env.A2U_BIND_HOST?.trim() || '0.0.0.0';
  const server = app.listen(PORT, host, () => {
    console.log(`A2U listening on http://${host}:${PORT}${isLocalPlanTesting() ? ' (local plan testing)' : ''}`);
    if (process.env.A2U_DISABLE_INLINE_SCHEDULER !== 'true') {
      startRealtimeBackgroundScheduler(getGeminiClient);
    }
    startAutoExchangeRateRefresh();
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`[A2U] Received ${signal}, flushing database connections and shutting down gracefully...`);
    server.close(() => {
      void flushPersistenceStore()
        .catch(() => undefined)
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[A2U] Fatal startup error:', err);
  process.exit(1);
});
