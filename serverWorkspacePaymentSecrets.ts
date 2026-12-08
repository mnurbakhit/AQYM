import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BillingError } from './serverPaymentHttp.ts';
import {
  decryptSecret,
  encryptSecret,
  getActiveKeyVersion,
  isEncryptedSecret,
} from './serverCrypto.ts';

const folder = fileURLToPath(new URL('./.flowcraft-data/', import.meta.url));
const legacyKeyFile = path.join(folder, 'payment-connections.key');

function paymentAad(id: string, ownerId: string): string {
  return `a2u:payment:${id}:${ownerId}`;
}

export function sealPaymentConnection(
  id: string,
  ownerId: string,
  values: Record<string, string>
): string {
  try {
    return encryptSecret(JSON.stringify(values), paymentAad(id, ownerId));
  } catch {
    throw new BillingError(503, 'Server encryption key is not configured for payment credentials.');
  }
}

export function openPaymentConnection(
  id: string,
  ownerId: string,
  encrypted: string
): Record<string, string> {
  if (isEncryptedSecret(encrypted)) {
    const raw = decryptSecret(encrypted, paymentAad(id, ownerId));
    if (!raw) {
      throw new BillingError(503, 'Could not read the workspace merchant credentials.');
    }
    try {
      return JSON.parse(raw) as Record<string, string>;
    } catch {
      throw new BillingError(503, 'Could not parse the workspace merchant credentials.');
    }
  }

  // Backward compatibility for legacy payment-connections.key payloads
  try {
    if (!fs.existsSync(legacyKeyFile)) {
      throw new Error('Legacy key file absent');
    }
    const key = fs.readFileSync(legacyKeyFile);
    const data = Buffer.from(encrypted, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(JSON.stringify([id, ownerId])));
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8')
    ) as Record<string, string>;
  } catch {
    throw new BillingError(503, 'Could not read the workspace merchant credentials.');
  }
}

export function paymentConnectionKeyVersion(): number {
  return getActiveKeyVersion();
}
