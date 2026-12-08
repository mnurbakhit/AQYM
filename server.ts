import express from 'express';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { getPlanExchangeRate, startAutoExchangeRateRefresh } from './serverExchangeRate.ts';
import { convertPlanPrice } from './src/data/planExchangeRate.ts';
import { saveServerEnvironment } from './serverEnvironment.ts';
import { updatePaymentCredentials } from './serverBillingCredentials.ts';
import {
  billingConfiguration, billingConnections, saveGatewayCredentialMode, billingHistory, billingOffersAsync, billingOrderStatus, paypalWebhook, saveBillingConfiguration,
  startBillingCheckout, startStandaloneCheckout, workspaceBillingConnections, saveWorkspaceBillingConnection, stripeWebhook, verifyBillingCheckout, mntWebhook, hipayReturn,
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
  beginTwoFactorSetup,
  changeUserPlan,
  checkAiQuota,
  checkExecutionQuota,
  claimSuperAdminAccess,
  clearTranslationCache,
  clearUserLogs,
  chooseFreePlan,
  completeChallengeLogin,
  confirmTwoFactorSetup,
  createSessionToken,
  disableTwoFactor,
  flushPersistenceStore,
  getStorageBackendStatus,
  initPersistenceStore,
  isLocalPlanTesting,
  setLocalTestPlan,
  getAdminOverview,
  getCachedTranslations,
  getInsightsSummary,
  getOrCreateWorkspace,
  getPlatformSettings,
  getSmsVerificationAdminState,
  getSuperAdminEmails,
  getSupportEmailAdminState,
  getWorkspaceLanguages,
  markPhoneVerifiedForUser,
  saveUsagePlan,
  savePreferredLocale,
  saveWorkspaceLanguage,
  removeUsagePlan,
  removeWorkspaceLanguage,
  WORKSPACE_LANGUAGE_CODE,
  getWebhookOwners,
  listSupportTickets,
  getNewSupportTicketCount,
  findSupportTicket,
  createSupportTicket,
  updateSupportTicket,
  getPublicPlatformConfig,
  type PublicUser,
  recordExecutionUsage,
  recordServerAiUsage,
  registerUser,
  runSchedulerTickNow,
  saveCachedTranslations,
  startRealtimeBackgroundScheduler,
  syncUserWorkspace,
  triggerPublishedWebhooksOnServer,
  updatePlatformSettings,
  updateUserPassword,
  updateUserProfile,
  type UserRole,
  type UserStatus,
  verifySessionToken,
  verifyUserTotpOrRecovery,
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
import {
  dispatchSupportInboxEmail,
  sendTestSupportEmail,
} from './serverSupportMailer.ts';
import { getEncryptionStatus } from './serverCrypto.ts';
import { checkPostgresHealth } from './serverPostgres.ts';
import type { UsagePlanId } from './src/data/usagePlans.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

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
      message: `${message} Ask a Super Admin to check the shared Gemini key under Credentials.`,
    };
  }
  if (status === 402 || /prepayment credits are depleted/i.test(message)) {
    return { status: 402, message };
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(message)) {
    return {
      status: 403,
      message: `${message} Ask a Super Admin to check the shared Gemini project permissions.`,
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(message)) {
    return { status: 429, message };
  }
  return { status, message };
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
      // Do not retry prepayment depletion or invalid key
      if (!isRetryable || /prepayment credits|API_KEY_INVALID|PERMISSION_DENIED/i.test(parsed.message) || attempt === maxAttempts - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

function translateLabels(ai: GoogleGenAI, targetName: string, entries: { key: string; text: string }[]) {
  return generateContentWithRetry(ai, {
    model: 'gemini-3.1-flash-lite',
    contents: `Translate every item in this JSON array into ${targetName}. Preserve product names ("A2U", "Telegram", "Slack", "HubSpot", "GitHub", "Gemini") and template variables like {{ $json.name }} unchanged.\n${JSON.stringify(
      entries
    )}`,
    config: {
      systemInstruction:
        'You are a precision software localization engine. Return natural, idiomatic UI translations matching each exact input key.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          translations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING },
                text: { type: Type.STRING },
              },
              required: ['key', 'text'],
            },
          },
        },
        required: ['translations'],
      },
    },
  });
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

const webhookStore = new Map<string, WebhookEvent[]>();

function isBlockedHostname(hostname: string): boolean {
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
  // Block private IPv4 ranges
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

async function startServer() {
  await initPersistenceStore();

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with preview & strict VPS production mode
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

  const billingRoute = (handler: (req: express.Request, res: express.Response) => unknown): express.RequestHandler =>
    (req, res, next) => { Promise.resolve().then(() => handler(req, res)).catch(next); };
  app.post('/api/billing/workspace-webhooks/stripe/:mode/:connectionId', express.raw({ type: 'application/json', limit: '256kb' }), billingRoute(stripeWebhook));
  app.post('/api/billing/webhooks/stripe/:mode', express.raw({ type: 'application/json', limit: '256kb' }), billingRoute(stripeWebhook));
  app.use(express.json({ limit: '16mb' }));
  app.post('/api/billing/workspace-webhooks/paypal/:mode/:connectionId', billingRoute(paypalWebhook));
  app.post('/api/billing/webhooks/paypal/:mode', billingRoute(paypalWebhook));
  app.route('/api/billing/webhooks/:gateway(qpay)/:mode/:id/:token').get(billingRoute(mntWebhook)).post(billingRoute(mntWebhook));
  app.get('/api/billing/webhooks/:gateway(hipay)/:mode/:id/:token', billingRoute(mntWebhook));
  app.post('/api/billing/return/hipay/:mode/:id/:token', billingRoute(hipayReturn));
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

  app.get('/api/ready', async (_req, res) => {
    const encryption = getEncryptionStatus();
    const pgHealth = await checkPostgresHealth();
    const storage = getStorageBackendStatus();
    const ready = !pgHealth.configured || pgHealth.connected;
    res.status(ready ? 200 : 503).json({
      ready,
      service: 'a2u',
      storageBackend: storage.backend,
      storeVersion: storage.version,
      pendingWrites: storage.pendingWrites,
      encryption,
      postgresConfigured: pgHealth.configured,
      postgresConnected: pgHealth.connected,
      ...(pgHealth.error ? { postgresError: pgHealth.error } : {}),
      redisConfigured: Boolean(process.env.REDIS_URL?.trim()),
      timestamp: new Date().toISOString(),
    });
  });

  type AuthenticatedRequest = express.Request & { authUser?: PublicUser; authToken?: string };

  const SESSION_COOKIE_NAME = 'a2u_session';
  const SESSION_COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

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

  const resolveAuthContext = (
    req: express.Request
  ): { user: PublicUser; token: string; source: 'bearer' | 'cookie' } | null => {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearerToken) {
      const user = verifySessionToken(bearerToken);
      return user ? { user, token: bearerToken, source: 'bearer' } : null;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
    if (cookieToken) {
      const user = verifySessionToken(cookieToken);
      return user ? { user, token: cookieToken, source: 'cookie' } : null;
    }
    return null;
  };

  const getOptionalAuthUser = (req: express.Request): PublicUser | null => {
    return resolveAuthContext(req)?.user ?? null;
  };

  const requireAuth: express.RequestHandler = (req, res, next) => {
    const ctx = resolveAuthContext(req);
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
  };

  const requireSuperAdmin: express.RequestHandler = (req, res, next) => {
    const user = (req as AuthenticatedRequest).authUser;
    if (!user || user.role !== 'super_admin') {
      res.status(403).json({ error: 'Super Admin privileges required.' });
      return;
    }
    next();
  };

  const localPlanRequest = (req: express.Request) => isLocalPlanTesting() &&
    ['127.0.0.1', 'localhost'].includes(req.hostname) && req.socket.remoteAddress === '127.0.0.1';

  app.get('/api/billing/exchange-rate', billingRoute(async (_req, res) => {
    res.json(await getPlanExchangeRate());
  }));
  app.get('/api/billing/offers', billingRoute(async (req, res) => {
    res.json({ ...(await billingOffersAsync()), localPlanTesting: localPlanRequest(req) });
  }));
  app.post('/api/billing/test-plan', requireAuth, (req, res) => {
    if (!localPlanRequest(req)) {
      res.status(404).json({ error: 'Local plan testing is unavailable.' });
      return;
    }
    const user = (req as AuthenticatedRequest).authUser!;
    const result = setLocalTestPlan(user.id, req.body?.planId);
    res.status('error' in result ? result.status! : 200).json(result);
  });
  app.get('/api/billing/connections', requireAuth, (req, res) =>
    res.json(billingConnections((req as AuthenticatedRequest).authUser!)));
  app.get('/api/billing/orders', requireAuth, billingRoute((req, res) =>
    res.json(billingHistory((req as AuthenticatedRequest).authUser!))));
  app.get('/api/billing/orders/:id', requireAuth, billingRoute((req, res) =>
    res.json(billingOrderStatus((req as AuthenticatedRequest).authUser!, req.params.id))));
  app.post('/api/billing/free-plan', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const result = chooseFreePlan(user.id, req.body?.planId);
    res.status('error' in result ? result.status! : 200).json(result);
  });
  app.post('/api/billing/checkout', requireAuth, billingRoute(async (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    res.status(201).json(await startBillingCheckout(user, req.body?.planId, req.body?.gateway, req.body?.period));
  }));
  app.get('/api/billing/workspace-connections', requireAuth, (req, res) => {
    res.json(workspaceBillingConnections((req as AuthenticatedRequest).authUser!.id));
  });
  app.put('/api/billing/workspace-connections', requireAuth, billingRoute((req, res) => {
    if (!req.is('application/json')) { res.status(415).json({ error: 'Send credential updates as JSON.' }); return; }
    res.json(saveWorkspaceBillingConnection((req as AuthenticatedRequest).authUser!.id, req.body ?? {}));
  }));
  app.post('/api/billing/workflow-orders/:id/verify', requireAuth, billingRoute(async (req, res) => {
    res.json(await verifyBillingCheckout((req as AuthenticatedRequest).authUser!, req.params.id, true));
  }));
  app.post('/api/billing/standalone', requireAuth, billingRoute(async (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    res.status(201).json(await startStandaloneCheckout(user, req.body ?? {}));
  }));
  app.post('/api/billing/orders/:id/verify', requireAuth, billingRoute(async (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    res.json(await verifyBillingCheckout(user, req.params.id));
  }));
  app.get('/api/admin/gemini', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json({ configured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
  });
  app.put('/api/admin/gemini', requireAuth, requireSuperAdmin, billingRoute((req, res) => {
    if (!req.is('application/json')) { res.status(415).json({ error: 'Send credential updates as JSON.' }); return; }
    const key = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (!/^[A-Za-z0-9_-]{20,256}$/.test(key) || key === 'MY_GEMINI_API_KEY') {
      res.status(400).json({ error: 'Enter a Gemini API key from Google AI Studio.' });
      return;
    }
    saveServerEnvironment(new Map([['GEMINI_API_KEY', key]]));
    res.json({ configured: true });
  }));

  app.get('/api/admin/billing', requireAuth, requireSuperAdmin, (req, res) =>
    res.json(billingConfiguration(req.get('X-A2U-Site-Origin') ?? req.get('X-AQYM-Site-Origin'))));
  app.put('/api/admin/billing/credentials/:gateway/:mode', requireAuth, requireSuperAdmin, billingRoute((req, res) => {
    if (!req.is('application/json')) { res.status(415).json({ error: 'Send credential updates as JSON.' }); return; }
    const { gateway, mode } = req.params;
    const actor = (req as AuthenticatedRequest).authUser!;
    const origin = req.get('X-A2U-Site-Origin') ?? req.get('X-AQYM-Site-Origin');
    const makeActive = req.body?.makeActive === true;
    const values = makeActive ? req.body.values : req.body;
    const saved = updatePaymentCredentials(gateway, mode, values, makeActive);
    const modeWarning = makeActive ? saveGatewayCredentialMode(actor, saved.gateway, saved.mode, origin) : undefined;
    res.json({ ...billingConfiguration(origin), modeWarning });
  }));
  app.put('/api/admin/billing', requireAuth, requireSuperAdmin, billingRoute((req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    res.json(saveBillingConfiguration(actor, req.body));
  }));

  app.get('/api/admin/sms-verification', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json({ smsVerification: getSmsVerificationAdminState() });
  });

  app.put('/api/admin/sms-verification', requireAuth, requireSuperAdmin, billingRoute((req, res) => {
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
      saveServerEnvironment(envUpdates);
    }

    const updated = updatePlatformSettings(actor.email, {
      smsVerification: {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : getSmsVerificationAdminState().enabled,
        provider: body.provider === 'twilio' || body.provider === 'verify_mn' ? body.provider : getSmsVerificationAdminState().provider,
        requireOnRegister:
          typeof body.requireOnRegister === 'boolean'
            ? body.requireOnRegister
            : getSmsVerificationAdminState().requireOnRegister,
        requireOnLogin:
          typeof body.requireOnLogin === 'boolean'
            ? body.requireOnLogin
            : getSmsVerificationAdminState().requireOnLogin,
        senderName: typeof body.senderName === 'string' ? body.senderName : getSmsVerificationAdminState().senderName,
        verifyMnBaseUrl:
          typeof body.verifyMnBaseUrl === 'string' ? body.verifyMnBaseUrl : getSmsVerificationAdminState().verifyMnBaseUrl,
        twilioVerifyServiceSid:
          typeof body.twilioVerifyServiceSid === 'string' && body.twilioVerifyServiceSid.trim()
            ? body.twilioVerifyServiceSid.trim()
            : getSmsVerificationAdminState().twilioVerifyServiceSid,
      },
    });

    res.json({ smsVerification: updated.smsVerification, settings: updated });
  }));

  app.get('/api/admin/support-email', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json({ supportEmailNotification: getSupportEmailAdminState() });
  });

  app.put('/api/admin/support-email', requireAuth, requireSuperAdmin, billingRoute((req, res) => {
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
      saveServerEnvironment(envUpdates);
    }
    const prev = getSupportEmailAdminState();
    const updated = updatePlatformSettings(actor.email, {
      supportEmailNotification: {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
        recipientEmails: typeof body.recipientEmails === 'string' ? body.recipientEmails : prev.recipientEmails,
        notifyOnNewTicket:
          typeof body.notifyOnNewTicket === 'boolean' ? body.notifyOnNewTicket : prev.notifyOnNewTicket,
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
  }));

  app.post('/api/admin/support-email/test', requireAuth, requireSuperAdmin, billingRoute(async (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const cfg = getSupportEmailAdminState();
    const platformName = getPlatformSettings().websiteSettings?.platformName || 'A2U';
    const result = await sendTestSupportEmail(cfg, actor.email, platformName);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Could not send test email.' });
      return;
    }
    res.json({ ok: true, sentTo: result.sentTo });
  }));

  app.get('/api/platform/public', (_req, res) => {
    res.json(getPublicPlatformConfig());
  });

  app.post('/api/auth/phone/send-code', billingRoute(async (req, res) => {
    const smsCfg = getPlatformSettings().smsVerification ?? defaultSmsVerificationConfig();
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
  }));

  app.post('/api/auth/register', billingRoute(async (req, res) => {
    const { name, email, password, preferredLocale, phone, otpCode } = req.body ?? {};
    const validLocales = new Set(getWorkspaceLanguages().map(({ code }) => code));
    const locale: AppLocale = validLocales.has(String(preferredLocale))
      ? (String(preferredLocale) as AppLocale)
      : getPlatformSettings().defaultLanguage;

    const smsCfg = getPlatformSettings().smsVerification ?? defaultSmsVerificationConfig();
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

    const result = registerUser(
      String(name ?? ''),
      String(email ?? ''),
      String(password ?? ''),
      locale,
      verifiedPhone || undefined,
      isPhoneVerified
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    setSessionCookie(req, res, result.token);
    res.status(201).json(result);
  }));

  app.post('/api/auth/login', billingRoute(async (req, res) => {
    const { email, password } = req.body ?? {};
    const step1 = authenticateUserStep1(String(email ?? ''), String(password ?? ''));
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
        const smsCfg = getPlatformSettings().smsVerification ?? defaultSmsVerificationConfig();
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
  }));

  app.post('/api/auth/login/verify', billingRoute(async (req, res) => {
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
      if (!verifyUserTotpOrRecovery(challenge.userId, String(code ?? ''))) {
        res.status(401).json({ error: 'Invalid 6-digit authenticator code or recovery code.' });
        return;
      }
    } else {
      if (!challenge.phone) {
        res.status(400).json({ error: 'No verified phone number registered on this account.' });
        return;
      }
      const smsCfg = getPlatformSettings().smsVerification ?? defaultSmsVerificationConfig();
      const verified = await verifySmsVerificationOtp(challenge.phone, 'login', String(code ?? ''), smsCfg);
      if (!verified.ok) {
        res.status(401).json({ error: verified.error });
        return;
      }
    }

    const done = completeChallengeLogin(challenge.userId);
    if ('error' in done) {
      res.status(done.status).json({ error: done.error });
      return;
    }
    setSessionCookie(req, res, done.token);
    res.json(done);
  }));

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const freshToken = createSessionToken(user);
    setSessionCookie(req, res, freshToken);
    res.json({ user, token: freshToken });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // User Profile & Two-Factor Authenticator routes
  app.put('/api/profile', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const result = updateUserProfile(user.id, req.body ?? {});
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.put('/api/profile/password', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const { currentPassword, newPassword } = req.body ?? {};
    const result = updateUserPassword(user.id, String(currentPassword ?? ''), String(newPassword ?? ''));
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/profile/phone/send-code', requireAuth, billingRoute(async (req, res) => {
    const smsCfg = getPlatformSettings().smsVerification ?? defaultSmsVerificationConfig();
    const sent = await dispatchSmsVerificationOtp(String(req.body?.phone ?? ''), 'profile', smsCfg);
    if (!sent.ok) {
      res.status(sent.status).json({ error: sent.error });
      return;
    }
    res.json({ ok: true, maskedPhone: sent.maskedPhone, provider: sent.provider });
  }));

  app.post('/api/profile/phone/verify', requireAuth, billingRoute(async (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const smsCfg = getPlatformSettings().smsVerification ?? defaultSmsVerificationConfig();
    const check = await verifySmsVerificationOtp(String(req.body?.phone ?? ''), 'profile', String(req.body?.code ?? ''), smsCfg);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const updatedUser = markPhoneVerifiedForUser(user.id, check.phone);
    if (!updatedUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: updatedUser });
  }));

  app.post('/api/profile/2fa/setup', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const result = beginTwoFactorSetup(user.id);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/profile/2fa/enable', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const result = confirmTwoFactorSetup(user.id, String(req.body?.code ?? ''));
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/profile/2fa/disable', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const result = disableTwoFactor(user.id, {
      password: typeof req.body?.password === 'string' ? req.body.password : undefined,
      code: typeof req.body?.code === 'string' ? req.body.code : undefined,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/admin/claim', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : undefined;
    const result = claimSuperAdminAccess(user.id, passcode);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/admin/overview', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json(getAdminOverview());
  });

  app.get('/api/admin/usage-plans/exchange-rate', requireAuth, requireSuperAdmin, billingRoute(async (_req, res) => {
    res.json(await getPlanExchangeRate());
  }));
  app.put('/api/admin/usage-plans', requireAuth, requireSuperAdmin, billingRoute(async (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const draft = req.body ?? {};
    const currency = draft.priceCurrency;
    if (currency === 'USD' || currency === 'MNT') {
      const amount = currency === 'USD' ? draft.monthlyPriceUsd : draft.priceMnt;
      const valid = typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 &&
        (currency === 'USD' ? amount <= 1000000 && Math.round(amount * 100) / 100 === amount
          : Number.isSafeInteger(amount) && amount <= 1000000000 && (amount === 0 || amount >= 10));
      if (!valid) { res.status(400).json({ error: 'Enter a valid USD or MNT price.' }); return; }
      const rate = amount ? (await getPlanExchangeRate()).mntPerUsd : 1;
      Object.assign(draft, convertPlanPrice(amount, currency, rate));
    } else if (currency !== undefined) {
      res.status(400).json({ error: 'Choose USD or MNT for conversion.' }); return;
    }
    const result = saveUsagePlan(actor.email, draft);
    res.status('error' in result ? 400 : 200).json(result);
  }));

  app.put('/api/admin/languages', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = saveWorkspaceLanguage(actor.email, req.body ?? {});
    res.status('error' in result ? 400 : 200).json(result);
  });

  app.delete('/api/admin/usage-plans/:id', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = removeUsagePlan(actor.email, req.params.id, req.body?.replacementId);
    res.status('error' in result ? result.status! : 200).json(result);
  });

  app.delete('/api/admin/languages/:code', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = removeWorkspaceLanguage(actor.email, req.params.code);
    res.status('error' in result ? result.status! : 200).json(result);
  });

  app.post('/api/admin/languages/translate', requireAuth, requireSuperAdmin, async (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
    if (!WORKSPACE_LANGUAGE_CODE.test(code)) {
      res.status(400).json({ error: 'Enter a language code such as ja or pt-br.' });
      return;
    }
    if (!getPlatformSettings().autoTranslationEnabled) {
      res.status(403).json({ error: 'The AI translation module is disabled.' });
      return;
    }
    let englishName: string | undefined;
    let nativeName: string | undefined;
    try {
      englishName = new Intl.DisplayNames(['en'], {type: 'language', fallback: 'none'}).of(code);
      nativeName = new Intl.DisplayNames([code], {type: 'language', fallback: 'none'}).of(code);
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
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Shared Gemini is unavailable. Add the server key under Credentials → Shared Gemini.' });
      return;
    }
    const entries = Object.entries(STATIC_TRANSLATIONS.en).map(([key, text]) => ({ key, text }));
    const translations: Record<string, string> = {};
    try {
      for (let offset = 0; offset < entries.length; offset += 25) {
        const batch = entries.slice(offset, offset + 25);
        const allowed = new Set(batch.map(({ key }) => key));
        const response = await translateLabels(ai, englishName, batch);
        const usage = response.usageMetadata;
        recordServerAiUsage(actor.id, usage?.totalTokenCount ?? ((usage?.promptTokenCount ?? 0) + (usage?.candidatesTokenCount ?? 0)));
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
  });

  app.put('/api/admin/settings', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const updated = updatePlatformSettings(actor.email, req.body ?? {});
    res.json({ settings: updated });
  });

  app.patch('/api/admin/users/:userId', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const { userId } = req.params;
    const { role, status, banHours, name, plan, customLimits } = req.body ?? {};
    const result = adminUpdateUser(actor, userId, {
      role: role as UserRole | undefined,
      status: status as UserStatus | undefined,
      banHours,
      name: typeof name === 'string' ? name : undefined,
      plan: plan as UsagePlanId | undefined,
      customLimits:
        customLimits && typeof customLimits === 'object' ? customLimits : undefined,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.delete('/api/admin/users/:userId', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = adminDeleteUser(actor, req.params.userId);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post(
    '/api/admin/workflows/:userId/:workflowId/toggle',
    requireAuth,
    requireSuperAdmin,
    (req, res) => {
      const actor = (req as AuthenticatedRequest).authUser!;
      const { userId, workflowId } = req.params;
      const active = Boolean(req.body?.active);
      const result = adminToggleUserWorkflow(actor, userId, workflowId, active);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    }
  );

  app.post('/api/admin/scheduler/tick', requireAuth, requireSuperAdmin, async (_req, res) => {
    const triggered = await runSchedulerTickNow(getGeminiClient);
    res.json({ triggered, serverTime: new Date().toISOString() });
  });

  app.delete('/api/admin/translations', requireAuth, requireSuperAdmin, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const locale = typeof req.query.locale === 'string' ? req.query.locale : undefined;
    clearTranslationCache(actor.email, locale);
    res.json({ cleared: true });
  });

  app.post('/api/ai/translate', requireAuth, async (req, res) => {
    const startedAt = Date.now();
    try {
      const settings = getPlatformSettings();
      if (!settings.autoTranslationEnabled) {
        res.status(403).json({ error: 'Automatic translation is disabled by the Super Admin.' });
        return;
      }
      const optionalUser = getOptionalAuthUser(req);
      if (optionalUser) {
        const aiQuota = checkAiQuota(optionalUser.id);
        if (!aiQuota.allowed) {
          res.status(429).json({ error: aiQuota.reason });
          return;
        }
      }

      const { targetLanguage = 'en', texts = {} } = req.body ?? {};
      const langMap: Record<string, string> = {
        en: 'English',
        mn: 'Mongolian (Cyrillic script, natural software terminology)',
        kk: 'Kazakh (Cyrillic script, natural software terminology)',
        zh: 'Simplified Chinese',
        ru: 'Russian',
      };

      const targetKey = String(targetLanguage);
      const language = getWorkspaceLanguages().find(({ code }) => code === targetKey);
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

      const cache = getCachedTranslations(targetKey);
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

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Shared Gemini is unavailable. Ask a Super Admin to add the server key under Credentials → Shared Gemini.',
        });
        return;
      }

      const response = await translateLabels(ai, targetName, missing);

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
        saveCachedTranslations(targetKey, newCachePairs);
      }

      const usageMeta = response.usageMetadata;
      const usageObj = {
        promptTokens: usageMeta?.promptTokenCount ?? 0,
        outputTokens: usageMeta?.candidatesTokenCount ?? 0,
        totalTokens:
          usageMeta?.totalTokenCount ??
          (usageMeta?.promptTokenCount ?? 0) + (usageMeta?.candidatesTokenCount ?? 0),
      };
      if (optionalUser) {
        recordServerAiUsage(optionalUser.id, usageObj.totalTokens);
      }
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
  });

  const supportStreams = new Set<(ownerId: string) => void>();
  const notifySupport = (ownerId: string) => supportStreams.forEach((send) => send(ownerId));

  app.get('/api/support/events', requireAuth, (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('data: ready\n\n');
    const send = (ownerId: string) => {
      const user = getOptionalAuthUser(req);
      if (user && (user.id === ownerId || user.role === 'super_admin')) res.write('data: update\n\n');
    };
    supportStreams.add(send);
    const heartbeat = setInterval(() => {
      if (!getOptionalAuthUser(req)) res.end();
      else res.write(': heartbeat\n\n');
    }, 15000);
    res.on('close', () => {
      supportStreams.delete(send);
      clearInterval(heartbeat);
    });
  });

  app.get('/api/support/inbox-count', requireAuth, requireSuperAdmin, (_req, res) => {
    res.json({ count: getNewSupportTicketCount() });
  });

  app.get('/api/support/tickets', requireAuth, (req, res) => {
    res.json(listSupportTickets((req as AuthenticatedRequest).authUser!));
  });

  app.get('/api/support/tickets/:id', requireAuth, (req, res) => {
    const ticket = findSupportTicket((req as AuthenticatedRequest).authUser!, req.params.id);
    if (!ticket) res.status(404).json({ error: 'Ticket not found.' });
    else res.json(ticket);
  });

  app.post('/api/support/tickets', requireAuth, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = createSupportTicket(actor, req.body?.subject, req.body?.message);
    if ('error' in result) { res.status(result.status!).json({ error: result.error }); return; }
    res.status(201).json(result.ticket);
    notifySupport(result.ticket.ownerId);
    const supportEmailCfg = getSupportEmailAdminState();
    if (supportEmailCfg.enabled && actor.role !== 'super_admin') {
      void dispatchSupportInboxEmail({
        config: supportEmailCfg,
        fallbackAdminEmails: getSuperAdminEmails(),
        eventType: 'new_ticket',
        ticket: result.ticket,
        latestMessage: String(req.body?.message || ''),
        senderName: actor.name,
        senderEmail: actor.email,
        platformName: getPlatformSettings().websiteSettings?.platformName || 'A2U',
      });
    }
  });

  app.patch('/api/support/tickets/:id', requireAuth, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const result = updateSupportTicket(actor, req.params.id, req.body ?? {});
    if ('error' in result) { res.status(result.status!).json({ error: result.error }); return; }
    res.json(result.ticket);
    notifySupport(result.ticket.ownerId);
    const replyText = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const supportEmailCfg = getSupportEmailAdminState();
    if (replyText && supportEmailCfg.enabled && actor.role !== 'super_admin') {
      void dispatchSupportInboxEmail({
        config: supportEmailCfg,
        fallbackAdminEmails: getSuperAdminEmails(),
        eventType: 'customer_reply',
        ticket: result.ticket,
        latestMessage: replyText,
        senderName: actor.name,
        senderEmail: actor.email,
        platformName: getPlatformSettings().websiteSettings?.platformName || 'A2U',
      });
    }
  });

  app.get('/api/insights/summary', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    res.json(getInsightsSummary(user));
  });

  app.patch('/api/workspace/language', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    if (!savePreferredLocale(user.id, req.body?.locale)) {
      res.status(400).json({ error: 'Unsupported workspace language.' });
      return;
    }
    res.json({ locale: req.body.locale });
  });

  app.put('/api/workspace/plan', requireAuth, (req, res) => {
    const actor = (req as AuthenticatedRequest).authUser!;
    const { plan, targetUserId, customLimits } = req.body ?? {};
    const resolvedTargetId =
      typeof targetUserId === 'string' && targetUserId.trim() ? targetUserId.trim() : actor.id;
    const result = changeUserPlan(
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
      summary: getInsightsSummary(actor),
    });
  });

  app.get('/api/workspace/usage', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const { allowed, usage, limits } = checkAiQuota(user.id);
    const ws = getOrCreateWorkspace(user.id);
    const freeAiPool = getFreeAiPoolSnapshot(user.id, allowed, ws.credentials);
    res.json({ usage, limits, freeAiPool });
  });

  app.get('/api/ai/free-pool', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const { allowed, usage, limits } = checkAiQuota(user.id);
    const ws = getOrCreateWorkspace(user.id);
    const freeAiPool = getFreeAiPoolSnapshot(user.id, allowed, ws.credentials);
    res.json({ usage, limits, freeAiPool });
  });

  app.post('/api/workspace/usage/execution', requireAuth, (req, res) => {
    if (getPlatformSettings().manualRunsEnabled === false) {
      res.status(403).json({ error: 'Manual workflow runs are disabled.' });
      return;
    }
    const user = (req as AuthenticatedRequest).authUser!;
    const check = checkExecutionQuota(user.id);
    if (!check.allowed) {
      res.status(429).json({
        error: check.reason,
        usage: check.usage,
        limits: check.limits,
        plan: check.plan,
      });
      return;
    }
    const updated = recordExecutionUsage(user.id, 1);
    res.json({
      allowed: true,
      usage: updated,
      limits: check.limits,
      plan: check.plan,
    });
  });

  app.get('/api/workspace/state', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const ws = getOrCreateWorkspace(user.id);
    const quota = checkExecutionQuota(user.id);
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
  });

  app.put('/api/workspace/state', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const { workflows, credentials, executions, logs } = req.body ?? {};
    const ws = syncUserWorkspace(user.id, {
      workflows: Array.isArray(workflows) ? workflows : undefined,
      credentials: Array.isArray(credentials) ? credentials : undefined,
      executions: Array.isArray(executions) ? executions : undefined,
      logs: Array.isArray(logs) ? logs : undefined,
    });
    const quota = checkExecutionQuota(user.id);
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
  });

  app.delete('/api/workspace/logs', requireAuth, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
    const logs = clearUserLogs(user.id, workflowId);
    res.json({ logs });
  });

  // Server-side Free-Tier Multi-Model AI generation route with automatic waterfall failover
  app.post('/api/ai/gemini', requireAuth, async (req, res) => {
    const startedAt = Date.now();
    try {
      const user = (req as AuthenticatedRequest).authUser!;
      const aiQuota = checkAiQuota(user.id);
      const ws = getOrCreateWorkspace(user.id);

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

      const waterfall = await runFreeTierAiWithFallback({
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

      recordServerAiUsage(user.id, waterfall.usage.totalTokens);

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
  });

  // Server-side Free Gemini AI Error & Workflow Fixer route
  app.post('/api/ai/fix-workflow', requireAuth, async (req, res) => {
    const startedAt = Date.now();
    try {
      if (!getPlatformSettings().aiErrorFixerEnabled) {
        res.status(403).json({
          error: 'AI Workflow Error Fixer is currently disabled by the Super Admin.',
        });
        return;
      }
      const optionalUser = getOptionalAuthUser(req);
      const aiQuota = optionalUser ? checkAiQuota(optionalUser.id) : { allowed: true };
      const userCredentials = optionalUser ? getOrCreateWorkspace(optionalUser.id).credentials : [];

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
      const selectedModel = allowedModels.has(String(model))
        ? String(model)
        : undefined;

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

      const waterfall = await runFreeTierAiWithFallback({
        userId: optionalUser?.id ?? 'anonymous',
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
      if (optionalUser) {
        recordServerAiUsage(optionalUser.id, usage.totalTokens);
      }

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
  });

  // Server-side Multi-Provider AI Workflow Builder route
  app.post('/api/ai/generate-workflow', requireAuth, async (req, res) => {
    const startedAt = Date.now();
    try {
      const user = (req as AuthenticatedRequest).authUser!;
      const settings = getPlatformSettings();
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
        ? req.body.selectedPlatforms.filter((p: unknown): p is string => typeof p === 'string' && Boolean(NODE_CATALOG_MAP[p as NodeTypeId])).slice(0, 12)
        : [];

      if (!rawPrompt || rawPrompt.length < 4 || rawPrompt.length > 2500) {
        res.status(400).json({ error: 'Describe the workflow you want to build (4 to 2,500 characters).' });
        return;
      }

      const disabledSet = new Set(settings.disabledConnectorTypes ?? []);
      if (settings.codeNodeEnabled === false) disabledSet.add('code');

      const catalogSummary = NODE_CATALOG
        .filter(
          (n) =>
            n.type !== 'payment_checkout' &&
            !n.type.endsWith('_checkout') &&
            n.type !== 'sticky_note' &&
            !disabledSet.has(n.type) &&
            settings.enabledCategories[n.category] !== false
        )
        .map((n) => ({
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

      const ws = getOrCreateWorkspace(user.id);
      const savedCred = ws.credentials.find((c) => c.id === credentialId);
      const explicitApiKey = savedCred?.value?.trim() || fallbackApiKey;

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
        const aiQuota = checkAiQuota(user.id);
        try {
          const waterfall = await runFreeTierAiWithFallback({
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
          recordServerAiUsage(user.id, usage.totalTokens);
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
            ((usageMeta?.promptTokenCount ?? 0) + (usageMeta?.candidatesTokenCount ?? 0)),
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
              ...(provider === 'openai' || provider === 'deepseek' || provider === 'groq' || provider === 'mistral' || provider === 'cerebras'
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
        if (!validEdges.some((e) => e.source === src && e.sourceHandle === validSrcHandle && e.target === tgt && e.targetHandle === validTgtHandle)) {
          validEdges.push({
            id: `ai_edge_${stamp}_${idx}`,
            source: src,
            sourceHandle: validSrcHandle,
            target: tgt,
            targetHandle: validTgtHandle,
          });
        }
      });

      // Fallback sequential wiring if AI omitted edges between sequential nodes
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

      const allowedFlowTypes = new Set<WorkflowFlowType>(['standard', 'webhook_event', 'scheduled_batch', 'ai_agent', 'sub_workflow']);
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
  });

  // Real HTTP Request node proxy (avoids browser CORS issues while validating URLs)
  app.post('/api/http-proxy', async (req, res) => {
    if (getPlatformSettings().httpProxyEnabled === false) {
      res.status(403).json({ error: 'The workspace HTTP proxy is disabled.' });
      return;
    }
    const startedAt = Date.now();
    try {
      const { url, method = 'GET', headers = {}, body } = req.body ?? {};
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'A valid URL is required.' });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url.trim());
      } catch {
        res.status(400).json({ error: 'Invalid URL format.' });
        return;
      }

      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        res.status(400).json({ error: 'Only http:// and https:// protocols are supported.' });
        return;
      }

      if (getPlatformSettings().ssrfProtectionEnabled !== false && isBlockedHostname(parsedUrl.hostname)) {
        res.status(403).json({ error: 'Requests to private or loopback addresses are blocked.' });
        return;
      }

      const safeMethod = String(method).toUpperCase();
      const allowedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];
      if (!allowedMethods.includes(safeMethod)) {
        res.status(400).json({ error: `Unsupported HTTP method: ${safeMethod}` });
        return;
      }

      const outboundHeaders: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'Flowcraft-Automation/1.0',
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

      const fetchInit: RequestInit = {
        method: safeMethod,
        headers: outboundHeaders,
        signal: AbortSignal.timeout(15000),
      };

      if (safeMethod !== 'GET' && safeMethod !== 'HEAD' && body !== undefined && body !== null && body !== '') {
        if (typeof body === 'string') {
          fetchInit.body = body;
          if (!outboundHeaders['Content-Type'] && !outboundHeaders['content-type']) {
            outboundHeaders['Content-Type'] = 'application/json';
          }
        } else {
          fetchInit.body = JSON.stringify(body);
          if (!outboundHeaders['Content-Type'] && !outboundHeaders['content-type']) {
            outboundHeaders['Content-Type'] = 'application/json';
          }
        }
      }

      const upstreamRes = await fetch(parsedUrl.toString(), fetchInit);
      const durationMs = Date.now() - startedAt;
      const contentType = upstreamRes.headers.get('content-type') || '';
      const rawText = await upstreamRes.text();

      let parsedData: unknown = rawText;
      if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
        try {
          parsedData = JSON.parse(rawText);
        } catch {
          parsedData = rawText;
        }
      }

      const responseHeaders: Record<string, string> = {};
      upstreamRes.headers.forEach((val, key) => {
        responseHeaders[key] = val;
      });

      res.json({
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: responseHeaders,
        data: parsedData,
        durationMs,
      });
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const message = err instanceof Error ? err.message : 'Request failed';
      res.status(502).json({
        error: message,
        durationMs,
      });
    }
  });

  // Live Webhook receiver endpoints
  app.all('/api/webhook/:hookId', (req, res) => {
    const { hookId } = req.params;
    const cleanHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string' && k !== 'x-a2u-webhook-secret' && k !== 'x-aqym-webhook-secret') cleanHeaders[k] = v;
    }
    const cleanQuery: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === 'string') cleanQuery[k] = v;
    }

    const owners = getWebhookOwners(hookId);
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

    const existing = webhookStore.get(hookId) ?? [];
    existing.unshift(event);
    webhookStore.set(hookId, existing.slice(0, 25));

    triggerPublishedWebhooksOnServer(
      hookId,
      req.body ?? {},
      getGeminiClient,
      req.get('X-A2U-Webhook-Secret') ?? req.get('X-AQYM-Webhook-Secret') ?? ''
    ).catch(() => {
      // Background webhook execution errors are recorded in user logs/executions
    });

    res.status(200).json({
      received: true,
      eventId: event.id,
      hookId,
      receivedAt: event.receivedAt,
    });
  });

  const authorizeWebhookHistory: express.RequestHandler = (req, res, next) => {
    const user = (req as AuthenticatedRequest).authUser!;
    if (user.role !== 'super_admin' && !getWebhookOwners(req.params.hookId).includes(user.id)) {
      res.status(404).json({ error: 'Webhook not found in your workspace.' });
      return;
    }
    next();
  };

  app.get('/api/webhook/:hookId/events', requireAuth, authorizeWebhookHistory, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const events = (webhookStore.get(req.params.hookId) ?? [])
      .filter((event) => user.role === 'super_admin' || event.ownerId === user.id)
      .map(({ ownerId, headers, ...event }) => event);
    res.json({ events });
  });

  app.delete('/api/webhook/:hookId/events', requireAuth, authorizeWebhookHistory, (req, res) => {
    const user = (req as AuthenticatedRequest).authUser!;
    const { hookId } = req.params;
    const remaining = user.role === 'super_admin' ? [] : (webhookStore.get(hookId) ?? []).filter((event) => event.ownerId !== user.id);
    if (remaining.length) webhookStore.set(hookId, remaining);
    else webhookStore.delete(hookId);
    res.json({ cleared: true });
  });

  // Guarantee /api routes always return JSON and never fall through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const errObj = err as { status?: number; type?: string; message?: string };
    const status = typeof errObj?.status === 'number' && errObj.status >= 400 ? errObj.status : 500;
    const message =
      errObj?.type === 'entity.too.large'
        ? 'Request payload is too large. Reduce node input size and try again.'
        : errObj?.message || 'Unexpected API error.';
    res.status(status).json({ error: message });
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
      // dotenv is owned by the API server. Credential updates apply in-process.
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
    console.log(`[A2U] Received ${signal}, flushing database writes and shutting down gracefully...`);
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
