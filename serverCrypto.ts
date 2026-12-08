import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = fileURLToPath(new URL('./.flowcraft-data/', import.meta.url));
const MASTER_KEY_FILE = path.join(DATA_DIR, 'a2u-master.key');
const ENCRYPTED_V1_PREFIX = 'enc:v1:';
const ENCRYPTED_V2_PREFIX = 'enc:v2:';

let cachedDevKey: Buffer | null = null;

function parseKeyMaterial(raw: string): Buffer {
  if (/^[a-fA-F0-9]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  try {
    const b64 = Buffer.from(raw, 'base64');
    if (b64.length === 32) return b64;
  } catch {
    // Fall through to SHA-256 derivation
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function getActiveKeyVersion(): number {
  const parsed = Number(process.env.A2U_ENCRYPTION_KEY_VERSION || 1);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export function isProductionMode(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function hasPersistentEncryptionKey(): boolean {
  if (process.env.A2U_ENCRYPTION_KEY?.trim()) return true;
  if (!isProductionMode()) return true;
  return fs.existsSync(MASTER_KEY_FILE);
}

export function hasPersistentSessionSecret(): boolean {
  if (process.env.SESSION_SECRET?.trim() || process.env.A2U_SESSION_SECRET?.trim()) {
    return true;
  }
  return !isProductionMode();
}

export function getSessionSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim() || process.env.A2U_SESSION_SECRET?.trim();
  if (envSecret) {
    return envSecret;
  }
  if (isProductionMode()) {
    throw new Error('SESSION_SECRET environment variable is required in production.');
  }
  return crypto
    .createHmac('sha256', getMasterEncryptionKey())
    .update('a2u:dev-session-secret:v1')
    .digest('hex');
}

/**
 * Resolves a 32-byte AES-256-GCM encryption key.
 * In production, A2U_ENCRYPTION_KEY MUST be configured (never generates temporary production keys).
 * In non-production dev environments, falls back to persistent .flowcraft-data/a2u-master.key.
 */
export function getMasterEncryptionKey(): Buffer {
  const envRaw = process.env.A2U_ENCRYPTION_KEY?.trim();
  if (envRaw) {
    return parseKeyMaterial(envRaw);
  }

  if (isProductionMode()) {
    if (process.env.A2U_ALLOW_KEYFILE === 'true' && fs.existsSync(MASTER_KEY_FILE)) {
      return fs.readFileSync(MASTER_KEY_FILE);
    }
    throw new Error('A2U_ENCRYPTION_KEY environment variable is required in production.');
  }

  if (cachedDevKey) return cachedDevKey;

  if (!fs.existsSync(MASTER_KEY_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try {
      fs.writeFileSync(MASTER_KEY_FILE, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  cachedDevKey = fs.readFileSync(MASTER_KEY_FILE);
  return cachedDevKey;
}

function getKeyring(): Map<number, Buffer> {
  const ring = new Map<number, Buffer>();
  const activeVersion = getActiveKeyVersion();
  ring.set(activeVersion, getMasterEncryptionKey());

  const prevRaw = process.env.A2U_ENCRYPTION_PREVIOUS_KEYS?.trim();
  if (prevRaw) {
    let fallbackVer = activeVersion > 1 ? activeVersion - 1 : 0;
    for (const part of prevRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
      const colonIdx = part.indexOf(':');
      if (colonIdx > 0 && /^\d+$/.test(part.slice(0, colonIdx))) {
        const ver = Number(part.slice(0, colonIdx));
        const mat = part.slice(colonIdx + 1).trim();
        if (mat) ring.set(ver, parseKeyMaterial(mat));
      } else {
        ring.set(fallbackVer--, parseKeyMaterial(part));
      }
    }
  }
  return ring;
}

export function isEncryptedSecret(value: string | undefined | null): boolean {
  return (
    typeof value === 'string' &&
    (value.startsWith(ENCRYPTED_V2_PREFIX) || value.startsWith(ENCRYPTED_V1_PREFIX))
  );
}

export function encryptSecret(plaintext: string, aad = 'a2u:secret'): string {
  if (!plaintext) return '';
  const keyVersion = getActiveKeyVersion();
  const key = getMasterEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  return `${ENCRYPTED_V2_PREFIX}${keyVersion}:${payload}`;
}

export function decryptSecret(stored: string, aad = 'a2u:secret'): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;

  let preferredVersion: number | undefined;
  let b64Payload = '';
  if (stored.startsWith(ENCRYPTED_V2_PREFIX)) {
    const rest = stored.slice(ENCRYPTED_V2_PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) return '';
    preferredVersion = Number(rest.slice(0, sep));
    b64Payload = rest.slice(sep + 1);
  } else {
    b64Payload = stored.slice(ENCRYPTED_V1_PREFIX.length);
  }

  let raw: Buffer;
  try {
    raw = Buffer.from(b64Payload, 'base64');
    if (raw.length < 28) return '';
  } catch {
    return '';
  }

  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const body = raw.subarray(28);

  const ring = getKeyring();
  const candidates: Buffer[] = [];
  if (preferredVersion !== undefined && ring.has(preferredVersion)) {
    candidates.push(ring.get(preferredVersion)!);
  }
  for (const [ver, key] of ring.entries()) {
    if (ver !== preferredVersion) candidates.push(key);
  }

  for (const key of candidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      // Try next key in keyring (supports rotated keys)
    }
  }
  return '';
}

export function extractKeyVersion(stored: string): number {
  if (stored.startsWith(ENCRYPTED_V2_PREFIX)) {
    const rest = stored.slice(ENCRYPTED_V2_PREFIX.length);
    const sep = rest.indexOf(':');
    if (sep > 0) {
      const parsed = Number(rest.slice(0, sep));
      if (Number.isSafeInteger(parsed) && parsed >= 1) return parsed;
    }
  }
  return 0;
}

export function rotateEncryptedPayload(
  stored: string,
  aad = 'a2u:secret'
): { rotated: boolean; encrypted: string; keyVersion: number } {
  const activeVersion = getActiveKeyVersion();
  const currentVersion = extractKeyVersion(stored);
  if (stored.startsWith(ENCRYPTED_V2_PREFIX) && currentVersion === activeVersion) {
    return { rotated: false, encrypted: stored, keyVersion: activeVersion };
  }
  const plaintext = decryptSecret(stored, aad);
  if (!plaintext) {
    throw new Error('Failed to decrypt existing secret with current or previous encryption keys.');
  }
  return {
    rotated: true,
    encrypted: encryptSecret(plaintext, aad),
    keyVersion: activeVersion,
  };
}

export function getEncryptionStatus(): {
  configuredViaEnv: boolean;
  persistentReady: boolean;
  sessionSecretReady: boolean;
  algorithm: string;
  keyVersion: number;
} {
  return {
    configuredViaEnv: Boolean(process.env.A2U_ENCRYPTION_KEY?.trim()),
    persistentReady: hasPersistentEncryptionKey(),
    sessionSecretReady: hasPersistentSessionSecret(),
    algorithm: 'aes-256-gcm',
    keyVersion: getActiveKeyVersion(),
  };
}
