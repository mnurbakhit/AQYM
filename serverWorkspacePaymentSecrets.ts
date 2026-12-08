import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BillingError } from './serverPaymentHttp.ts';

const folder = fileURLToPath(new URL('./.flowcraft-data/', import.meta.url));
const keyFile = path.join(folder, 'payment-connections.key');

function encryptionKey(create = false): Buffer {
  const envRaw = process.env.A2U_ENCRYPTION_KEY?.trim();
  if (envRaw && !fs.existsSync(keyFile)) {
    if (/^[a-fA-F0-9]{64}$/.test(envRaw)) return Buffer.from(envRaw, 'hex');
    return crypto.createHash('sha256').update(envRaw, 'utf8').digest();
  }
  if (create && !fs.existsSync(keyFile)) {
    fs.mkdirSync(folder, { recursive: true });
    try { fs.writeFileSync(keyFile, crypto.randomBytes(32), { flag: 'wx', mode: 0o600 }); }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause; }
  }
  return fs.readFileSync(keyFile);
}

export function sealPaymentConnection(id: string, ownerId: string, values: Record<string, string>): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(true), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([id, ownerId])));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(values), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function openPaymentConnection(id: string, ownerId: string, encrypted: string): Record<string, string> {
  try {
    const data = Buffer.from(encrypted, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12));
    decipher.setAAD(Buffer.from(JSON.stringify([id, ownerId])));
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
  } catch {
    throw new BillingError(503, 'Could not read the workspace merchant credentials.');
  }
}
