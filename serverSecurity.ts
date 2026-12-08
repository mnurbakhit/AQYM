import crypto from 'crypto';
import type { SmsVerificationConfig, WebsitePlatformSettings } from './src/types/workflow.ts';
import { getSessionSigningSecret } from './serverCrypto.ts';

function getRuntimeSecret(): string {
  return getSessionSigningSecret();
}

function deriveAesKey(purpose: string): Buffer {
  return crypto.createHash('sha256').update(`${getRuntimeSecret()}:${purpose}`).digest();
}

export function sealUserSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const key = deriveAesKey('totp_secret_v1');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function openUserSecret(ciphertext: string): string | null {
  try {
    const parts = ciphertext.split('.');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    const key = deriveAesKey('totp_secret_v1');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function sanitizeImageOrUrl(raw: unknown, maxLength = 750_000): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim();
  if (!value) return '';
  if (value.length > maxLength) return undefined;
  // Allow safe raster data URLs (PNG/JPEG/WEBP/ICO) and disallow SVG scripts
  if (/^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(value)) {
    return value;
  }
  // Allow relative local assets (e.g. /src/assets/...)
  if (/^\/[A-Za-z0-9/_\-.]+$/.test(value) && !value.includes('..')) {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function defaultWebsiteSettings(): WebsitePlatformSettings {
  return {
    platformName: 'A2U',
    siteTitle: 'A2U — Visual Workflow Automation',
    logoUrl: '',
    logoLightUrl: '',
    logoDarkUrl: '',
    faviconUrl: '',
    heroImageUrl: '/src/assets/images/aqym_platform_hero_1796588414262.jpg',
    pipelineImageUrl: '/src/assets/images/aqym_cloud_pipeline_1796588415060.jpg',
    seoDescription:
      'A2U visual workflow automation platform with live webhooks, background scheduling, multi-LLM AI nodes, automated error repair, and 5-language support.',
    seoKeywords: 'workflow automation, AI agents, webhooks, scheduled pipelines, QPay integration',
    ogImageUrl: '',
    contactEmail: '',
    contactPhone: '',
    contactAddress: '',
    footerText: 'A2U Visual Automation Platform',
    companyMission:
      'Our mission is to empower every team to automate complex APIs, AI models, and everyday business operations from one dependable canvas.',
    aboutHeadline: 'Built to make resilient cloud automation effortless for growing teams.',
    aboutSubtitle:
      'A2U brings visual node orchestration, frontier AI providers, local payment rails, and continuous background execution into one cohesive platform.',
    aboutStory:
      'Teams shouldn’t have to stitch together brittle scripts, scattered cron jobs, and disconnected API glue just to run reliable daily operations.\n\nWe created A2U so engineers, operators, and product builders can inspect every JSON step visually, connect both global LLMs and regional merchant gateways like QPay, and let published workflows execute continuously on the server.',
    aboutFoundedYear: '2025',
    aboutHeadquarters: 'Ulaanbaatar & Global Cloud',
    aboutTeamNote:
      'Engineered by builders focused on clean developer ergonomics, transparent execution logs, and regional payment readiness.',
    aboutImageUrl: '/src/assets/images/aqym_cloud_pipeline_1796588415060.jpg',
    aboutHighlights: [
      {
        title: '01. Transparent Execution',
        description: 'Inspect live inputs, outputs, timings, and errors for every single workflow node without guesswork.',
      },
      {
        title: '02. Multi-Provider AI Choice',
        description: 'Pair built-in Gemini workflows with OpenAI, Anthropic Claude, DeepSeek, Grok, and custom credentials.',
      },
      {
        title: '03. Local & Global Integrations',
        description: 'Bridge messaging bots, CRMs, developer tools, and regional QPay/Stripe/PayPal checkout hooks in one flow.',
      },
    ],
    showLogo: true,
    showFavicon: true,
    showHeroImage: true,
    showPipelineImage: true,
    showSeoMeta: true,
    showContactInfo: true,
    showCompanyMission: true,
    showAboutPage: true,
    showAboutImage: true,
    showMetrics: true,
    showCapabilities: true,
    showIntegrations: true,
    showPlans: true,
    showLanguageSwitcher: true,
  };
}

export function defaultSmsVerificationConfig(): SmsVerificationConfig {
  return {
    enabled: false,
    provider: 'verify_mn',
    requireOnRegister: true,
    requireOnLogin: false,
    senderName: 'A2U',
    verifyMnBaseUrl: 'https://api.verify.mn/v1/otp/send',
    twilioVerifyServiceSid: '',
  };
}

// ---------- RFC 6238 TOTP (Google Authenticator / Authy) ----------

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(accountEmail: string, issuer: string, base32Secret: string): string {
  const safeIssuer = (issuer || 'A2U').trim().replace(/:/g, '');
  const label = encodeURIComponent(`${safeIssuer}:${accountEmail}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(base32Secret)}&issuer=${encodeURIComponent(safeIssuer)}&algorithm=SHA1&digits=6&period=30`;
}

function hotp(key: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(base32Secret: string, rawCode: string, windowSteps = 1): boolean {
  const clean = String(rawCode || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const key = base32Decode(base32Secret);
  if (key.length < 10) return false;
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const expectedBuf = Buffer.from(clean, 'utf8');
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = hotp(key, currentStep + delta);
    const candBuf = Buffer.from(candidate, 'utf8');
    if (candBuf.length === expectedBuf.length && crypto.timingSafeEqual(candBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export function generateRecoveryCodes(count = 6): string[] {
  return Array.from({ length: count }, () =>
    `${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
  );
}

export function hashRecoveryCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return crypto.createHash('sha256').update(`${getRuntimeSecret()}:recovery:${normalized}`).digest('hex');
}

// ---------- Challenge Tokens for 2FA / SMS Login ----------

export interface AuthChallengePayload {
  userId: string;
  methods: ('totp' | 'phone')[];
  phone?: string;
  exp: number;
}

export function createAuthChallengeToken(payload: Omit<AuthChallengePayload, 'exp'>): string {
  const body: AuthChallengePayload = { ...payload, exp: Date.now() + 10 * 60 * 1000 };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', deriveAesKey('auth_challenge')).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthChallengeToken(token: string): AuthChallengePayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', deriveAesKey('auth_challenge')).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthChallengePayload;
    if (!parsed.userId || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface FirebaseLinkTokenPayload {
  uid: string;
  email: string;
  provider: string;
  name?: string;
  picture?: string;
  exp: number;
}

export function createFirebaseLinkToken(payload: Omit<FirebaseLinkTokenPayload, 'exp'>): string {
  const body: FirebaseLinkTokenPayload = { ...payload, exp: Date.now() + 10 * 60 * 1000 };
  const encoded = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', deriveAesKey('firebase_link_v1')).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyFirebaseLinkToken(token: string): FirebaseLinkTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', deriveAesKey('firebase_link_v1')).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as FirebaseLinkTokenPayload;
    if (!parsed.uid || !parsed.email || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

const SENSITIVE_KEY_RE =
  /^(password|pass|secret|token|apiKey|api_key|authorization|x-api-key|clientSecret|client_secret|accessToken|access_token|refreshToken|refresh_token|privateKey|private_key|totpSecret|totp_secret|encryptionKey|sessionSecret|webhookSecret|paymentWebhookSecret)$/i;

export function redactSensitiveText(input: string, extraSecrets: string[] = []): string {
  if (!input || typeof input !== 'string') return input;
  let out = input;

  for (const rawSecret of extraSecrets) {
    if (typeof rawSecret !== 'string') continue;
    const trimmed = rawSecret.trim();
    if (trimmed.length >= 6) {
      out = out.replaceAll(trimmed, '[REDACTED]');
      const encoded = encodeURIComponent(trimmed);
      if (encoded !== trimmed && encoded.length >= 8) {
        out = out.replaceAll(encoded, '[REDACTED]');
      }
    }
  }

  out = out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1[REDACTED]')
    .replace(/(\/bot)\d{5,}:[A-Za-z0-9_-]{12,}/g, '$1[REDACTED]')
    .replace(/([?&](?:key|token|api_key|apikey|secret|password|access_token|auth|signature)=)[^&\s"'`]+/gi, '$1[REDACTED]')
    .replace(
      /\b(sk_live_[A-Za-z0-9]{10,}|sk_test_[A-Za-z0-9]{10,}|pk_live_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
      '[REDACTED]'
    )
    .replace(/((?:postgres(?:ql)?|redis):\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi, '$1[REDACTED]$3')
    .replace(
      /("(?:password|secret|token|apiKey|api_key|authorization|x-api-key|client_secret|clientSecret|access_token|accessToken|privateKey)":\s*")([^"]+)(")/gi,
      '$1[REDACTED]$3'
    );

  return out;
}

export function redactSensitiveData<T>(value: T, extraSecrets: string[] = [], depth = 0): T {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactSensitiveText(value, extraSecrets) as T;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, extraSecrets, depth + 1)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k) && v !== undefined && v !== null && v !== '') {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSensitiveData(v, extraSecrets, depth + 1);
    }
  }
  return out as T;
}

// ---------- SMS Verification (Verify.mn & Twilio) ----------

export function normalizePhoneNumber(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (/^\+\d{7,15}$/.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/[^\d]/g, '');
  // Support 8-digit Mongolian local numbers cleanly by prepending +976
  if (/^\d{8}$/.test(digits)) return `+976${digits}`;
  if (/^\d{9,15}$/.test(digits)) return `+${digits}`;
  return '';
}

export function maskPhoneNumber(phone: string): string {
  if (!phone) return '';
  if (phone.length <= 5) return '***';
  return `${phone.slice(0, 4)}****${phone.slice(-3)}`;
}

interface PendingOtpRecord {
  codeHash: string;
  provider: 'verify_mn' | 'twilio';
  usedTwilioVerifyService: boolean;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

const pendingPhoneOtps = new Map<string, PendingOtpRecord>();

function hashOtp(phone: string, purpose: string, code: string): string {
  return crypto.createHash('sha256').update(`${getRuntimeSecret()}:otp:${purpose}:${phone}:${code}`).digest('hex');
}

export async function dispatchSmsVerificationOtp(
  rawPhone: string,
  purpose: 'register' | 'login' | 'profile',
  config: SmsVerificationConfig
): Promise<{ ok: true; maskedPhone: string; provider: 'verify_mn' | 'twilio' } | { ok: false; status: number; error: string }> {
  const phone = normalizePhoneNumber(rawPhone);
  if (!phone) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid mobile phone number (e.g. +97699112233 or 99112233).',
    };
  }

  const key = `${purpose}:${phone}`;
  const existing = pendingPhoneOtps.get(key);
  if (existing && Date.now() - existing.lastSentAt < 30_000) {
    return { ok: false, status: 429, error: 'Please wait 30 seconds before requesting another SMS code.' };
  }

  const code = String(crypto.randomInt(100_000, 1_000_000));
  const brand = (config.senderName || 'A2U').trim();

  if (config.provider === 'verify_mn') {
    const apiKey = process.env.VERIFY_MN_API_KEY?.trim();
    const apiUrl = (config.verifyMnBaseUrl || process.env.VERIFY_MN_API_URL || 'https://api.verify.mn/v1/otp/send').trim();
    if (!apiKey) {
      return {
        ok: false,
        status: 503,
        error: 'Verify.mn API key is not configured. Ask Super Admin to set it under Core Runtime & Security Modules.',
      };
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(apiUrl);
      if (parsedUrl.protocol !== 'https:') throw new Error('HTTPS required');
    } catch {
      return { ok: false, status: 400, error: 'Verify.mn API endpoint URL must use HTTPS.' };
    }

    const res = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'X-API-Key': apiKey,
      },
      body: JSON.stringify({
        phone,
        to: phone,
        code,
        sender: brand,
        message: `${brand} verification code: ${code}. Valid for 10 minutes.`,
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        status: 502,
        error: `Verify.mn SMS delivery failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}.`,
      };
    }

    pendingPhoneOtps.set(key, {
      codeHash: hashOtp(phone, purpose, code),
      provider: 'verify_mn',
      usedTwilioVerifyService: false,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
      lastSentAt: Date.now(),
    });
    return { ok: true, maskedPhone: maskPhoneNumber(phone), provider: 'verify_mn' };
  }

  // Twilio provider
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const verifyServiceSid = (config.twilioVerifyServiceSid || process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();
  const fromPhone = process.env.TWILIO_FROM_PHONE?.trim();

  if (!accountSid || !authToken) {
    return {
      ok: false,
      status: 503,
      error: 'Twilio Account SID and Auth Token are not configured. Ask Super Admin to configure Twilio SMS.',
    };
  }

  const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  if (verifyServiceSid) {
    const form = new URLSearchParams({ To: phone, Channel: 'sms' });
    const res = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(verifyServiceSid)}/Verifications`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        status: 502,
        error: `Twilio Verify failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}.`,
      };
    }
    pendingPhoneOtps.set(key, {
      codeHash: '',
      provider: 'twilio',
      usedTwilioVerifyService: true,
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
      lastSentAt: Date.now(),
    });
    return { ok: true, maskedPhone: maskPhoneNumber(phone), provider: 'twilio' };
  }

  if (!fromPhone) {
    return {
      ok: false,
      status: 503,
      error: 'Configure either Twilio Verify Service SID or Twilio From Phone number in Super Admin.',
    };
  }

  const form = new URLSearchParams({
    To: phone,
    From: fromPhone,
    Body: `${brand} verification code: ${code}. Valid for 10 minutes.`,
  });
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return {
      ok: false,
      status: 502,
      error: `Twilio SMS send failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}.`,
    };
  }

  pendingPhoneOtps.set(key, {
    codeHash: hashOtp(phone, purpose, code),
    provider: 'twilio',
    usedTwilioVerifyService: false,
    expiresAt: Date.now() + 10 * 60 * 1000,
    attempts: 0,
    lastSentAt: Date.now(),
  });
  return { ok: true, maskedPhone: maskPhoneNumber(phone), provider: 'twilio' };
}

export async function verifySmsVerificationOtp(
  rawPhone: string,
  purpose: 'register' | 'login' | 'profile',
  rawCode: string,
  config: SmsVerificationConfig
): Promise<{ ok: true; phone: string } | { ok: false; error: string }> {
  const phone = normalizePhoneNumber(rawPhone);
  const code = String(rawCode || '').trim();
  if (!phone || !/^\d{4,8}$/.test(code)) {
    return { ok: false, error: 'Enter the numeric SMS verification code.' };
  }

  const key = `${purpose}:${phone}`;
  const record = pendingPhoneOtps.get(key);
  if (!record || Date.now() > record.expiresAt) {
    pendingPhoneOtps.delete(key);
    return { ok: false, error: 'Verification code expired or was not sent. Request a new code.' };
  }
  if (record.attempts >= 5) {
    pendingPhoneOtps.delete(key);
    return { ok: false, error: 'Too many invalid verification attempts. Request a new SMS code.' };
  }
  record.attempts += 1;

  if (record.usedTwilioVerifyService) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const verifyServiceSid = (config.twilioVerifyServiceSid || process.env.TWILIO_VERIFY_SERVICE_SID || '').trim();
    if (!accountSid || !authToken || !verifyServiceSid) {
      return { ok: false, error: 'Twilio Verify configuration is incomplete.' };
    }
    const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    const res = await fetch(
      `https://verify.twilio.com/v2/Services/${encodeURIComponent(verifyServiceSid)}/VerificationCheck`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: phone, Code: code }).toString(),
        signal: AbortSignal.timeout(12000),
      }
    );
    const body = (await res.json().catch(() => ({}))) as { status?: string };
    if (!res.ok || body.status !== 'approved') {
      return { ok: false, error: 'Invalid SMS verification code.' };
    }
    pendingPhoneOtps.delete(key);
    return { ok: true, phone };
  }

  const expected = Buffer.from(record.codeHash, 'utf8');
  const actual = Buffer.from(hashOtp(phone, purpose, code), 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return { ok: false, error: 'Invalid SMS verification code.' };
  }

  pendingPhoneOtps.delete(key);
  return { ok: true, phone };
}
