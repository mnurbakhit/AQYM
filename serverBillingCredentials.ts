import crypto from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { GATEWAYS, paymentCredentialFields } from './src/data/billing.ts';
import type { Gateway, PaymentMode } from './src/data/billing.ts';
import { BillingError } from './serverPaymentHttp.ts';
import { parseHipayLiveOrigin } from './serverMntPayments.ts';

const envFile = path.resolve('.env');

export function paymentCredentialStatus(gateway: Gateway, mode: PaymentMode): Record<string, boolean> {
  return Object.fromEntries(paymentCredentialFields(gateway, mode).map(({ key }) => [key, Boolean(process.env[key]?.trim())]));
}

export function updatePaymentCredentials(gatewayId: string, modeId: string, input: unknown) {
  const gateway = GATEWAYS.find((id) => id === gatewayId);
  if (!gateway || (modeId !== 'test' && modeId !== 'live')) throw new BillingError(404, 'Payment connection not found.');
  const fields = paymentCredentialFields(gateway, modeId);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BillingError(400, 'Enter the credentials to update.');

  const updates = new Map<string, string>();
  for (const [key, raw] of Object.entries(input)) {
    const field = fields.find((item) => item.key === key);
    if (!field || typeof raw !== 'string') throw new BillingError(400, 'Choose a credential for this gateway and mode.');
    const value = raw.trim();
    if (!value) continue;
    if (value.length > 1024 || /[\s\x00-\x1f\x7f"'\x60#\\]/u.test(value)) throw new BillingError(400, `Enter a valid ${field.label.toLowerCase()}.`);
    if (gateway === 'stripe' && key.endsWith('_SECRET_KEY') && !new RegExp(`^(sk|rk)_${modeId}_\\w+$`).test(value)) {
      throw new BillingError(400, `Enter a Stripe ${modeId} secret or restricted key.`);
    }
    if (gateway === 'stripe' && key.endsWith('_WEBHOOK_SECRET') && !/^whsec_\w+$/.test(value)) {
      throw new BillingError(400, 'Enter a Stripe webhook signing secret.');
    }
    if (key === 'HIPAY_LIVE_ORIGIN' && !parseHipayLiveOrigin(value)) throw new BillingError(400, 'Enter the HTTPS merchant API origin provided by Hipay.');
    updates.set(key, value);
  }
  if (!updates.size) throw new BillingError(400, 'Enter at least one new credential value.');

  const tempFile = `${envFile}.${crypto.randomUUID()}.tmp`;
  try {
    const existing = fs.lstatSync(envFile, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw new Error('Unsupported environment file');
    const previous = existing ? fs.readFileSync(envFile, 'utf8') : '';
    const newline = previous.includes('\r\n') ? '\r\n' : '\n';
    let next = previous;
    for (const [key, value] of updates) {
      // Keep the rest of the environment file verbatim, including comments and multiline values.
      const assignment = new RegExp(
        `^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*(?:=|:[ \\t]+)[ \\t]*(?:"(?:\\\\"|[^"])*"|'(?:\\\\'|[^'])*'|\`(?:\\\\\`|[^\`])*\`|[^#\\r\\n]*)[ \\t]*`, 'gm'
      );
      const line = `${key}=${value}`;
      if (assignment.test(next)) next = next.replace(assignment, () => line + ' ');
      else next += `${next && !next.endsWith('\n') ? newline : ''}${line}${newline}`;
    }
    const parsed = dotenv.parse(next);
    const previousValues = dotenv.parse(previous);
    if ([...updates].some(([key, value]) => parsed[key] !== value) ||
        Object.entries(previousValues).some(([key, value]) => !updates.has(key) && parsed[key] !== value)) {
      throw new Error('Could not preserve environment settings');
    }
    fs.writeFileSync(tempFile, next, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(tempFile, envFile);
  } catch {
    try { fs.unlinkSync(tempFile); } catch { /* missing or already renamed */ }
    throw new BillingError(503, 'Could not update the server .env file. Check that the AQYM server can write to it.');
  }

  for (const [key, value] of updates) process.env[key] = value;
}
