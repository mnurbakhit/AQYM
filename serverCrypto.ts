import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = fileURLToPath(new URL('./.flowcraft-data/', import.meta.url));
const MASTER_KEY_FILE = path.join(DATA_DIR, 'a2u-master.key');
const ENCRYPTED_PREFIX = 'enc:v1:';

let cachedKey: Buffer | null = null;

/**
 * Resolves a 32-byte AES-256-GCM encryption key.
 * Priority:
 *  1) A2U_ENCRYPTION_KEY environment variable (64-char hex, base64, or passphrase hashed via SHA-256)
 *  2) Persistent 32-byte key file inside .flowcraft-data/ (0600 permissions)
 */
export function getMasterEncryptionKey(): Buffer {
  const envRaw = process.env.A2U_ENCRYPTION_KEY?.trim();
  if (envRaw) {
    if (/^[a-fA-F0-9]{64}$/.test(envRaw)) {
      return Buffer.from(envRaw, 'hex');
    }
    try {
      const b64 = Buffer.from(envRaw, 'base64');
      if (b64.length === 32) return b64;
    } catch {
      // Fall through to SHA-256 derivation
    }
    return crypto.createHash('sha256').update(envRaw, 'utf8').digest();
  }

  if (cachedKey) return cachedKey;

  if (!fs.existsSync(MASTER_KEY_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try {
      fs.writeFileSync(MASTER_KEY_FILE, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  cachedKey = fs.readFileSync(MASTER_KEY_FILE);
  return cachedKey;
}

export function isEncryptedSecret(value: string | undefined | null): boolean {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}

export function encryptSecret(plaintext: string, aad = 'a2u:secret'): string {
  if (!plaintext) return '';
  if (isEncryptedSecret(plaintext)) return plaintext;
  const iv = crypto.randomBytes(12);
  const key = getMasterEncryptionKey();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  return `${ENCRYPTED_PREFIX}${payload}`;
}

export function decryptSecret(stored: string, aad = 'a2u:secret'): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;
  try {
    const raw = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const body = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterEncryptionKey(), iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function getEncryptionStatus(): { configuredViaEnv: boolean; algorithm: string } {
  return {
    configuredViaEnv: Boolean(process.env.A2U_ENCRYPTION_KEY?.trim()),
    algorithm: 'aes-256-gcm',
  };
}
