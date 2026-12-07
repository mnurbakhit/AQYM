import { GATEWAYS, paymentCredentialFields } from './src/data/billing.ts';
import type { Gateway, PaymentMode } from './src/data/billing.ts';
import { BillingError } from './serverPaymentHttp.ts';
import { parseHipayLiveOrigin } from './serverMntPayments.ts';

import { saveServerEnvironment } from './serverEnvironment.ts';

export function paymentCredentialStatus(gateway: Gateway, mode: PaymentMode): Record<string, boolean> {
  return Object.fromEntries(paymentCredentialFields(gateway, mode).map(({ key }) => [key, Boolean(process.env[key]?.trim())]));
}

export function paymentCredentialUpdates(gateway: Gateway, modeId: PaymentMode, input: unknown): Map<string, string> {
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
  return updates;
}

export function updatePaymentCredentials(gatewayId: string, modeId: string, input: unknown, allowEmpty = false): { gateway: Gateway; mode: PaymentMode } {
  const gateway = GATEWAYS.find((id) => id === gatewayId);
  if (!gateway || (modeId !== 'test' && modeId !== 'live')) throw new BillingError(404, 'Payment connection not found.');
  const updates = paymentCredentialUpdates(gateway, modeId, input);
  if (!updates.size) {
    if (allowEmpty) return { gateway, mode: modeId };
    throw new BillingError(400, 'Enter at least one new credential value.');
  }

  saveServerEnvironment(updates);
  return { gateway, mode: modeId };
}
