import { GATEWAYS, paymentCredentialFields } from './src/data/billing.ts';
import { isValidCurrencyCode } from './src/data/currencies.ts';
import type { Gateway, PaymentMode, WorkspaceGateway } from './src/data/billing.ts';
import { BillingError } from './serverPaymentHttp.ts';
import { parseHipayLiveOrigin } from './serverMntPayments.ts';

import { saveServerEnvironment } from './serverEnvironment.ts';

export function isBlockedCustomHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const cleanHost = lower.replace(/^\[|\]$/g, '');
  if (cleanHost.startsWith('fc') || cleanHost.startsWith('fd') || cleanHost.startsWith('fe80:')) {
    return true;
  }
  const ipv4Match = cleanHost.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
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

export function validateCustomHttpsUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || isBlockedCustomHost(url.hostname)) {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
}

export function paymentCredentialStatus(gateway: Gateway, mode: PaymentMode): Record<string, boolean> {
  return Object.fromEntries(paymentCredentialFields(gateway, mode).map(({ key }) => [key, Boolean(process.env[key]?.trim())]));
}

export function paymentCredentialUpdates(gateway: WorkspaceGateway, modeId: PaymentMode, input: unknown): Map<string, string> {
  const fields = paymentCredentialFields(gateway, modeId);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BillingError(400, 'Enter the credentials to update.');

  const updates = new Map<string, string>();
  for (const [key, raw] of Object.entries(input)) {
    const field = fields.find((item) => item.key === key);
    if (!field || typeof raw !== 'string') throw new BillingError(400, 'Choose a credential for this gateway and mode.');
    let value = raw.trim();
    if (!value) continue;

    if (gateway === 'custom') {
      if (value.length > 1024 || /[\x00-\x1f\x7f"'\x60\\]/u.test(value)) {
        throw new BillingError(400, `Enter a valid ${field.label.toLowerCase()}.`);
      }
      if (key.endsWith('_ENDPOINT_URL') || key.endsWith('_VERIFY_URL')) {
        const safe = validateCustomHttpsUrl(value);
        if (!safe) {
          throw new BillingError(400, `Enter a valid public HTTPS URL for ${field.label.toLowerCase()}.`);
        }
        value = safe;
      } else if (key.endsWith('_CURRENCY')) {
        const upper = value.toUpperCase();
        if (!isValidCurrencyCode(upper)) {
          throw new BillingError(400, 'Select a valid 3-letter ISO 4217 settlement currency code.');
        }
        value = upper;
      } else if (key.endsWith('_AUTH_HEADER')) {
        if (!/^[A-Za-z0-9-]{2,64}$/.test(value)) {
          throw new BillingError(400, 'Enter a valid HTTP header name (for example Authorization or X-API-Key).');
        }
      }
      updates.set(key, value);
      continue;
    }

    if (value.length > 1024 || /[\s\x00-\x1f\x7f"'\x60#\\]/u.test(value)) {
      throw new BillingError(400, `Enter a valid ${field.label.toLowerCase()}.`);
    }
    if (gateway === 'stripe' && key.endsWith('_SECRET_KEY') && !new RegExp(`^(sk|rk)_${modeId}_\\w+$`).test(value)) {
      throw new BillingError(400, `Enter a Stripe ${modeId} secret or restricted key.`);
    }
    if (gateway === 'stripe' && key.endsWith('_WEBHOOK_SECRET') && !/^whsec_\w+$/.test(value)) {
      throw new BillingError(400, 'Enter a Stripe webhook signing secret.');
    }
    if (key === 'HIPAY_LIVE_ORIGIN' && !parseHipayLiveOrigin(value)) {
      throw new BillingError(400, 'Enter the HTTPS merchant API origin provided by Hipay.');
    }
    updates.set(key, value);
  }
  return updates;
}

export async function updatePaymentCredentials(gatewayId: string, modeId: string, input: unknown, allowEmpty = false): Promise<{ gateway: Gateway; mode: PaymentMode }> {
  const gateway = GATEWAYS.find((id) => id === gatewayId);
  if (!gateway || (modeId !== 'test' && modeId !== 'live')) throw new BillingError(404, 'Payment connection not found.');
  const updates = paymentCredentialUpdates(gateway, modeId, input);
  if (!updates.size) {
    if (allowEmpty) return { gateway, mode: modeId };
    throw new BillingError(400, 'Enter at least one new credential value.');
  }

  await saveServerEnvironment(updates);
  return { gateway, mode: modeId };
}
