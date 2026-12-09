import crypto from 'node:crypto';
import { blockVerifiedPayment } from './serverCodeRuntime.ts';
import { stripeBlockedPayment, paypalBlockedPayment } from './serverPaidPaymentEvents.ts';
import { hasSqlConfig } from './src/db/index.ts';
import type { Request, Response } from 'express';
import {
  BILLING_ACCESS_DAYS,
  BILLING_PERIODS,
  GATEWAYS,
  GATEWAY_CURRENCIES,
  PAYMENT_MESSAGE_MAX_LENGTH,
  PAYMENT_MESSAGE_STEPS,
  WORKSPACE_GATEWAYS,
  isLoopbackPaymentHost,
  isPublicPaymentOrigin,
  paymentCredentialFields,
  planPrice,
} from './src/data/billing.ts';
import { isValidCurrencyCode, isZeroDecimalCurrency } from './src/data/currencies.ts';
import { paymentCredentialStatus, paymentCredentialUpdates, validateCustomHttpsUrl } from './serverBillingCredentials.ts';
import { BillingError, providerJson } from './serverPaymentHttp.ts';
import { createMntCheckout, mntCredentialsReady, verifyMntPayment } from './serverMntPayments.ts';
import { getCachedExchangeRateSync, getPlanExchangeRate } from './serverExchangeRate.ts';
import type {
  BillingOrder,
  BillingPeriod,
  BillingSettings,
  CheckoutSession,
  Gateway,
  GatewayStatus,
  PaymentMode,
  PaymentWorkflow,
  SettlementCurrency,
  WorkspaceGateway,
  WorkspacePaymentConnection,
} from './src/data/billing.ts';
import {
  billingReceipt,
  findWorkspacePaymentConnection,
  getBillingOrders,
  getBillingReceiptForUser,
  getBillingSettings,
  getUsagePlans,
  getWorkspacePaymentConnections,
  persistBillingOrder,
  saveWorkspacePaymentConnection,
  settleBillingOrder,
  updateBillingSettings,
} from './serverStore.ts';
import type { PublicUser, StoredPaymentConnection } from './serverStore.ts';
import type { UsagePlanDefinition } from './src/types/workflow.ts';

const STRIPE_BASE = 'https://api.stripe.com';
const PAYPAL_BASE = { test: 'https://api-m.sandbox.paypal.com', live: 'https://api-m.paypal.com' };
const inflight = new Set<string>();

const serverValue = (key: string) => process.env[key]?.trim();

function connectionValues(connection: StoredPaymentConnection) {
  return (key: string) => connection.values[key];
}

async function orderValues(order: BillingOrder) {
  if (!order.connectionId) return serverValue;
  const connection = await findWorkspacePaymentConnection(order.connectionId, order.userId);
  if (!connection || connection.gateway !== order.gateway || connection.mode !== order.mode) {
    throw new BillingError(403, 'The payment connection for this invoice is unavailable.');
  }
  return connectionValues(connection);
}

function stripeKeys(mode: PaymentMode, read = serverValue) {
  const suffix = mode.toUpperCase();
  const secret = read(`STRIPE_${suffix}_SECRET_KEY`) ?? '';
  const expected = mode === 'test' ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/;
  return { secret: expected.test(secret) ? secret : '', webhook: read(`STRIPE_${suffix}_WEBHOOK_SECRET`) ?? '' };
}

function paypalKeys(mode: PaymentMode, read = serverValue) {
  const suffix = mode.toUpperCase();
  return { client: read(`PAYPAL_${suffix}_CLIENT_ID`), secret: read(`PAYPAL_${suffix}_CLIENT_SECRET`), webhook: read(`PAYPAL_${suffix}_WEBHOOK_ID`) };
}

function customKeys(mode: PaymentMode, read = serverValue) {
  const prefix = `CUSTOM_${mode.toUpperCase()}`;
  const rawCurrency = (read(`${prefix}_CURRENCY`) || 'USD').toUpperCase();
  const currency: SettlementCurrency = isValidCurrencyCode(rawCurrency) ? rawCurrency : 'USD';
  return {
    endpointUrl: validateCustomHttpsUrl(read(`${prefix}_ENDPOINT_URL`) ?? ''),
    verifyUrl: validateCustomHttpsUrl(read(`${prefix}_VERIFY_URL`) ?? ''),
    currency,
    authHeader: read(`${prefix}_AUTH_HEADER`) || 'Authorization',
    apiKey: read(`${prefix}_API_KEY`) ?? '',
  };
}

function parseSiteOrigin(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackPaymentHost(url.hostname)))) return url;
  } catch { /* invalid origin */ }
  return undefined;
}

async function effectiveSettings(detectedOrigin?: string): Promise<BillingSettings> {
  const settings = await getBillingSettings();
  const configured = parseSiteOrigin(process.env.A2U_SITE_ORIGIN || process.env.AQYM_SITE_ORIGIN);
  const detected = parseSiteOrigin(detectedOrigin);
  const saved = parseSiteOrigin(settings.siteOrigin);
  const origin = configured ?? (detected && (!isLoopbackPaymentHost(detected.hostname) || !saved || isLoopbackPaymentHost(saved.hostname)) ? detected : saved);
  return { ...settings, siteOrigin: origin?.origin ?? settings.siteOrigin };
}

function gatewayStatus(settings: BillingSettings, gateway: Gateway): GatewayStatus {
  const { mode, enabled } = settings.workflows[gateway];
  let credentialsReady: boolean;
  let webhookReady: boolean;
  if (gateway === 'stripe') {
    const stripe = stripeKeys(mode);
    credentialsReady = Boolean(stripe.secret);
    webhookReady = stripe.webhook.startsWith('whsec_');
  } else if (gateway === 'paypal') {
    const paypal = paypalKeys(mode);
    credentialsReady = Boolean(paypal.client && paypal.secret);
    webhookReady = Boolean(paypal.webhook);
  } else {
    credentialsReady = mntCredentialsReady(gateway, mode);
    webhookReady = isPublicPaymentOrigin(settings.siteOrigin);
  }
  const liveReady = isPublicPaymentOrigin(settings.siteOrigin) && webhookReady;
  const ready = enabled && credentialsReady && (mode === 'test' || liveReady);
  return { gateway, mode, enabled, credentialsReady, webhookReady, ready };
}

export async function billingOffersAsync() {
  const [settings, plans] = await Promise.all([effectiveSettings(), getUsagePlans()]);
  let exchangeRate = getCachedExchangeRateSync();
  if (!exchangeRate) {
    try {
      exchangeRate = await getPlanExchangeRate();
    } catch {
      exchangeRate = undefined;
    }
  }
  return {
    exchangeRate,
    plans,
    gateways: [...GATEWAYS].sort((a, b) => settings.workflows[a].displayOrder - settings.workflows[b].displayOrder)
      .map((gateway) => gatewayStatus(settings, gateway)).filter(({ ready }) => ready)
      .map(({ gateway, mode }) => {
        const { label, instructions, autoCheck, messages } = settings.workflows[gateway];
        return {
          gateway,
          mode,
          label,
          instructions,
          autoCheck,
          currency: GATEWAY_CURRENCIES[gateway],
          checkoutNotice: messages?.checkout_notice,
        };
      }),
  };
}

export async function billingConnections(user: PublicUser) {
  const settings = await effectiveSettings();
  return GATEWAYS.map((gateway) => {
    const status = gatewayStatus(settings, gateway);
    return {
      gateway, mode: status.mode, checkoutReady: status.ready,
      ...(user.role === 'super_admin' ? {
        credentialsReady: status.credentialsReady,
      } : {}),
    };
  });
}

export async function saveGatewayCredentialMode(
  actor: PublicUser,
  gateway: Gateway,
  mode: PaymentMode,
  detectedOrigin?: string
): Promise<string | undefined> {
  const settings = await effectiveSettings(detectedOrigin);
  const workflow = settings.workflows[gateway];
  if (mode === workflow.mode) return;
  if (mode === 'live' && !isPublicPaymentOrigin(settings.siteOrigin)) {
    return 'Live mode requires a public HTTPS A2U site origin. The active mode stayed the same.';
  }
  const next = { ...settings, workflows: { ...settings.workflows, [gateway]: { ...workflow, mode } } };
  if (!gatewayStatus(next, gateway).credentialsReady) {
    return 'Complete the credentials for this mode before making it active. The active mode stayed the same.';
  }
  if (!(await updateBillingSettings(actor, next))) {
    return 'Could not save the active gateway mode. Try saving the mode again.';
  }
}

export async function billingConfiguration(detectedOrigin?: string) {
  const settings = await effectiveSettings(detectedOrigin);
  return {
    settings,
    liveOriginReady: isPublicPaymentOrigin(settings.siteOrigin),
    gateways: GATEWAYS.map((gateway) => ({
      ...gatewayStatus(settings, gateway),
      credentials: {
        test: paymentCredentialStatus(gateway, 'test'),
        live: paymentCredentialStatus(gateway, 'live'),
      },
    })),
  };
}

export async function saveBillingConfiguration(actor: PublicUser, input: unknown) {
  const value = input as (Partial<BillingSettings> & Partial<Record<Gateway, Partial<PaymentWorkflow>>>) | undefined;
  if (value?.siteOrigin !== undefined && !parseSiteOrigin(value.siteOrigin)) {
    throw new BillingError(400, 'Use an HTTPS site origin or an HTTP loopback origin for local testing.');
  }
  const settings = await effectiveSettings(value?.siteOrigin);
  const origin = parseSiteOrigin(settings.siteOrigin);
  if (!origin) throw new BillingError(400, 'A2U could not determine a valid payment origin.');
  const workflows = structuredClone(settings.workflows);
  for (const gateway of GATEWAYS) {
    const update = value?.workflows?.[gateway] ?? value?.[gateway];
    if (update === undefined) continue;
    if (!update || typeof update !== 'object' || Array.isArray(update)) throw new BillingError(400, 'Invalid payment workflow.');
    const candidate = { ...workflows[gateway], ...update };
    if (typeof candidate.enabled !== 'boolean' || !['test', 'live'].includes(candidate.mode) ||
        (candidate.standaloneEnabled !== undefined && typeof candidate.standaloneEnabled !== 'boolean') ||
        typeof candidate.label !== 'string' || !candidate.label.trim() || candidate.label.length > 60 ||
        typeof candidate.instructions !== 'string' || candidate.instructions.length > 240 ||
        !Number.isInteger(candidate.displayOrder) || candidate.displayOrder < 0 || candidate.displayOrder > 1000 ||
        typeof candidate.autoCheck !== 'boolean') throw new BillingError(400, 'Choose valid payment workflow settings.');
    const { enabled, standaloneEnabled, mode, label, instructions, displayOrder, autoCheck } = candidate;
    const messages = { ...workflows[gateway].messages };
    if (update.messages !== undefined) {
      if (!update.messages || typeof update.messages !== 'object' || Array.isArray(update.messages)) {
        throw new BillingError(400, 'Invalid payment workflow nodes.');
      }
      for (const [id, message] of Object.entries(update.messages)) {
        const step = PAYMENT_MESSAGE_STEPS.find((entry) => entry === id);
        if (!step || typeof message !== 'string' || message.length > PAYMENT_MESSAGE_MAX_LENGTH) {
          throw new BillingError(400, 'Choose a supported payment node and enter a valid message.');
        }
        messages[step] = message.trim();
      }
    }
    workflows[gateway] = { enabled, standaloneEnabled, mode, label: label.trim(), instructions: instructions.trim(), displayOrder, autoCheck,
      ...(Object.keys(messages).length ? { messages } : {}) };
  }
  if (GATEWAYS.some((gateway) => {
    const { enabled, mode } = workflows[gateway];
    return enabled && mode === 'live' && !isPublicPaymentOrigin(origin.origin);
  })) {
    throw new BillingError(400, 'Live checkout requires a public HTTPS A2U origin for this gateway.');
  }
  if (!(await updateBillingSettings(actor, { siteOrigin: origin.origin, workflows }))) {
    throw new BillingError(503, 'Could not save payment workflow settings.');
  }
  return billingConfiguration();
}

function stripeCall<T>(mode: PaymentMode, path: string, init: RequestInit = {}, read = serverValue) {
  const { secret } = stripeKeys(mode, read);
  if (!secret) throw new BillingError(503, 'Stripe credentials are unavailable for this checkout.');
  return providerJson<T>(STRIPE_BASE + path, {
    ...init, headers: { Authorization: `Bearer ${secret}`, ...init.headers },
  }, 'Stripe could not process this request. Try again.');
}

async function paypalToken(mode: PaymentMode, read = serverValue) {
  const { client, secret } = paypalKeys(mode, read);
  if (!client || !secret) throw new BillingError(503, 'PayPal credentials are unavailable for this checkout.');
  const result = await providerJson<{ access_token?: string }>(PAYPAL_BASE[mode] + '/v1/oauth2/token', {
    method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${client}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  }, 'PayPal could not authenticate this gateway.');
  if (!result.access_token) throw new BillingError(502, 'PayPal returned no access token.');
  return result.access_token;
}

function paypalCall<T>(mode: PaymentMode, access: string, path: string, init: RequestInit = {}, allowedStatus?: number) {
  return providerJson<T>(PAYPAL_BASE[mode] + path, {
    ...init, headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json', ...init.headers },
  }, 'PayPal could not process this request. Try again.', allowedStatus);
}

interface StripeSession {
  id: string; url?: string; status: string; payment_status: string; mode: string; livemode: boolean;
  currency: string; amount_total: number; client_reference_id?: string; payment_intent?: string;
}
interface PayPalCapture { id: string; status: string; final_capture?: boolean; amount?: { currency_code: string; value: string } }
interface PayPalOrder {
  id: string; status: string; intent?: string; links?: { rel: string; href: string }[];
  purchase_units?: { custom_id?: string; amount?: { currency_code: string; value: string }; payments?: { captures?: PayPalCapture[] } }[];
}

function providerUrl(raw: string | undefined, gateway: Gateway) {
  if (!raw) throw new BillingError(502, 'The gateway did not return a checkout link.');
  const url = new URL(raw);
  const valid = gateway === 'stripe' ? url.hostname === 'checkout.stripe.com' : ['www.paypal.com', 'www.sandbox.paypal.com'].includes(url.hostname);
  if (!valid || url.protocol !== 'https:' || url.username || url.password) throw new BillingError(502, 'Invalid hosted checkout link.');
  return url.href;
}

function checkoutReturnUrl(order: BillingOrder, cancelled = false) {
  const url = new URL('/', order.origin);
  if (order.plan) {
    url.searchParams.set('checkout', order.id);
    if (cancelled) url.searchParams.set('cancelled', '1');
  } else url.searchParams.set('payment', cancelled ? 'cancelled' : 'returned');
  url.hash = 'plans';
  return url.href;
}

function customAuthHeaderValue(headerName: string, apiKey: string): string {
  if (headerName.toLowerCase() === 'authorization' && !/^(Bearer|Basic)\s+/i.test(apiKey)) {
    return `Bearer ${apiKey}`;
  }
  return apiKey;
}

async function createCheckout(order: BillingOrder) {
  const readValues = await orderValues(order);
  if (order.gateway === 'qpay' || order.gateway === 'hipay') return createMntCheckout(order, readValues);
  const success = checkoutReturnUrl(order);
  const cancel = checkoutReturnUrl(order, true);
  const description = order.plan ? `${order.plan.name} · ${BILLING_ACCESS_DAYS[order.period ?? 'monthly']} days of A2U access` : order.description!;

  if (order.gateway === 'custom') {
    const keys = customKeys(order.mode, readValues);
    if (!keys.endpointUrl || !keys.apiKey) {
      throw new BillingError(503, 'Custom payment endpoint URL or API key is unavailable.');
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      [keys.authHeader]: customAuthHeaderValue(keys.authHeader, keys.apiKey),
    };
    const response = await providerJson<{
      id?: string;
      providerId?: string;
      checkoutId?: string;
      url?: string;
      checkoutUrl?: string;
      paymentUrl?: string;
      qrImage?: string;
    }>(
      keys.endpointUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          orderId: order.id,
          reference: order.reference,
          amount: order.amountCents / 100,
          amountCents: order.amountCents,
          currency: keys.currency,
          description,
          mode: order.mode,
          returnUrl: success,
          cancelUrl: cancel,
        }),
      },
      'Custom payment gateway could not create a checkout.'
    );
    const providerId = String(response.providerId || response.checkoutId || response.id || order.id);
    const rawCheckoutUrl = response.checkoutUrl || response.paymentUrl || response.url;
    const checkoutUrl = rawCheckoutUrl ? validateCustomHttpsUrl(rawCheckoutUrl) : undefined;
    const qrImage =
      typeof response.qrImage === 'string' && response.qrImage.length <= 200000 && /^iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(response.qrImage)
        ? response.qrImage
        : undefined;
    if (!checkoutUrl && !qrImage) {
      throw new BillingError(502, 'Custom gateway response must include an HTTPS checkoutUrl/url or PNG qrImage.');
    }
    return { providerId, checkoutUrl, qrImage };
  }

  if (order.gateway === 'stripe') {
    const data = new URLSearchParams({ mode: 'payment', success_url: success, cancel_url: cancel,
      client_reference_id: order.id, 'metadata[checkout_id]': order.id,
      'payment_method_types[0]': 'card', 'adaptive_pricing[enabled]': 'false',
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(order.amountCents),
      'line_items[0][price_data][product_data][name]': description,
    });
    const session = await stripeCall<StripeSession>(order.mode, '/v1/checkout/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': order.id }, body: data,
    }, readValues);
    if (!session.id) throw new BillingError(502, 'Stripe did not return a checkout ID.');
    return { providerId: session.id, checkoutUrl: providerUrl(session.url, order.gateway) };
  }

  const access = await paypalToken(order.mode, readValues);
  const result = await paypalCall<PayPalOrder>(order.mode, access, '/v2/checkout/orders', {
    method: 'POST', headers: { 'PayPal-Request-Id': order.id },
    body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ custom_id: order.id, description,
      amount: { currency_code: 'USD', value: (order.amountCents / 100).toFixed(2) } }],
      payment_source: { paypal: { experience_context: { user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', return_url: success, cancel_url: cancel } } },
    }),
  });
  if (!result.id) throw new BillingError(502, 'PayPal did not return an order ID.');
  return { providerId: result.id, checkoutUrl: providerUrl(result.links?.find(({ rel }) => rel === 'payer-action' || rel === 'approve')?.href, order.gateway) };
}

function checkoutSession(order: BillingOrder): CheckoutSession {
  return {
    id: order.id,
    url: order.checkoutUrl,
    qrImage: order.qrImage,
    mode: order.mode,
    period: order.period,
    reference: order.reference,
    amountCents: order.amountCents,
    currency: order.currency ?? 'USD',
  };
}

export async function startBillingCheckout(user: PublicUser, planId: unknown, selectedGateway: unknown, selectedPeriod: unknown = 'monthly') {
  if (user.role === 'super_admin') throw new BillingError(403, 'Super Admin already has unlimited access.');
  const gateway = GATEWAYS.find((entry) => entry === selectedGateway);
  if (!gateway) throw new BillingError(400, 'Choose a payment gateway.');
  const plans = await getUsagePlans();
  const plan = plans.find(({ id }) => id === planId);
  if (!plan || plan.monthlyPriceUsd <= 0) throw new BillingError(400, 'Select a paid plan.');
  const currency = GATEWAY_CURRENCIES[gateway];
  const period = BILLING_PERIODS.find((entry) => entry === selectedPeriod);
  if (!period) throw new BillingError(400, 'Choose Monthly or Yearly billing.');
  let liveMntPerUsd: number | undefined;
  if (currency === 'MNT' && (!plan.priceMnt || plan.priceMnt <= 0)) {
    const rate = await getPlanExchangeRate();
    liveMntPerUsd = rate.mntPerUsd;
  }
  const amountCents = planPrice(plan, period, currency, liveMntPerUsd);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new BillingError(400, 'This billing period is unavailable in the gateway currency.');
  }
  return prepareCheckout(user, gateway, amountCents, { plan, period });
}

function workspaceConnectionSummary(connection: StoredPaymentConnection, siteOrigin: string): WorkspacePaymentConnection {
  const { gateway, id, name, mode, values } = connection;
  const webhookUrl = (gateway === 'stripe' || gateway === 'paypal') && isPublicPaymentOrigin(siteOrigin)
    ? `${siteOrigin}/api/billing/workspace-webhooks/${gateway}/${mode}/${id}` : undefined;
  const prefix = `CUSTOM_${mode.toUpperCase()}`;
  const customMeta =
    gateway === 'custom'
      ? {
          currency: (isValidCurrencyCode((values[`${prefix}_CURRENCY`] || 'USD').toUpperCase())
            ? (values[`${prefix}_CURRENCY`] || 'USD').toUpperCase()
            : 'USD') as SettlementCurrency,
          endpointUrl: values[`${prefix}_ENDPOINT_URL`],
          verifyUrl: values[`${prefix}_VERIFY_URL`],
          authHeader: values[`${prefix}_AUTH_HEADER`] || 'Authorization',
        }
      : undefined;
  return {
    gateway,
    id,
    name,
    mode,
    webhookUrl,
    ...(customMeta ? { customMeta } : {}),
    configured: Object.fromEntries(paymentCredentialFields(gateway, mode).map(({ key }) => [key, Boolean(values[key])])),
  };
}

export async function workspaceBillingConnections(userId: string) {
  const [settings, connections] = await Promise.all([
    effectiveSettings(),
    getWorkspacePaymentConnections(userId),
  ]);
  return connections.map((c) => workspaceConnectionSummary(c, settings.siteOrigin));
}

export async function saveWorkspaceBillingConnection(
  userId: string,
  input: { id?: unknown; gateway?: unknown; mode?: unknown; name?: unknown; values?: unknown }
) {
  const previous = typeof input.id === 'string' ? await findWorkspacePaymentConnection(input.id, userId) : undefined;
  if (input.id !== undefined && !previous) throw new BillingError(404, 'Workspace payment connection not found.');
  const gateway = WORKSPACE_GATEWAYS.find((entry) => entry === input.gateway);
  const mode = input.mode;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!gateway || (mode !== 'test' && mode !== 'live') || !name || name.length > 80) {
    throw new BillingError(400, 'Choose a gateway, mode and connection name.');
  }
  if (previous && (previous.gateway !== gateway || previous.mode !== mode)) {
    throw new BillingError(400, 'Create a new connection to use a different gateway or mode.');
  }
  const existingConnections = await getWorkspacePaymentConnections(userId);
  if (!previous && existingConnections.length >= 32) {
    throw new BillingError(409, 'Workspace payment connection limit reached.');
  }
  const values = { ...previous?.values, ...Object.fromEntries(paymentCredentialUpdates(gateway, mode, input.values ?? {})) };
  const required = paymentCredentialFields(gateway, mode).filter(({ key, optional }) => !optional && !key.includes('_WEBHOOK_'));
  if (required.some(({ key }) => !values[key])) throw new BillingError(400, 'Complete the required merchant credentials.');
  const connection: StoredPaymentConnection = { id: previous?.id ?? crypto.randomUUID(), ownerId: userId, gateway, mode, name, values };
  if (!(await saveWorkspacePaymentConnection(connection))) {
    throw new BillingError(503, 'Could not save the workspace connection.');
  }
  const settings = await effectiveSettings();
  return workspaceConnectionSummary(connection, settings.siteOrigin);
}

export async function startStandaloneCheckout(
  user: Pick<PublicUser, 'id'>,
  input: { gateway?: unknown; connectionId?: unknown; amount?: unknown; description?: unknown; reference?: unknown }
) {
  const gateway = WORKSPACE_GATEWAYS.find((entry) => entry === input.gateway);
  if (!gateway) throw new BillingError(400, 'Choose a payment gateway.');
  if (typeof input.connectionId !== 'string' || !input.connectionId) {
    throw new BillingError(400, 'Select your merchant connection in the payment node.');
  }
  const connection = await findWorkspacePaymentConnection(input.connectionId, user.id);
  if (!connection || connection.gateway !== gateway) {
    throw new BillingError(404, 'Workspace payment connection not found for this gateway.');
  }
  const amount = typeof input.amount === 'number' || typeof input.amount === 'string' ? String(input.amount) : '';
  const connCurrency: SettlementCurrency =
    gateway === 'custom'
      ? customKeys(connection.mode, connectionValues(connection)).currency
      : GATEWAY_CURRENCIES[gateway];
  const decimals = isZeroDecimalCurrency(connCurrency) ? /^\d+$/ : /^\d+(?:\.\d{1,2})?$/;
  const amountCents = Math.round(Number(amount) * 100);
  if (!decimals.test(amount) || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 100_000_000) {
    throw new BillingError(400, `Enter a valid positive amount in ${connCurrency} (up to 1,000,000).`);
  }
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!description || description.length > 64 || !/^[a-zA-Z\d_.:-]{1,80}$/.test(reference)) {
    throw new BillingError(400, 'Enter a description up to 64 characters and a reference using letters, numbers, periods, underscores, colons or hyphens.');
  }
  return prepareCheckout(user, gateway, amountCents, { description, reference }, connection, connCurrency);
}

type CheckoutDetails = { plan: UsagePlanDefinition; period: BillingPeriod } | { description: string; reference: string };

async function prepareCheckout(
  user: Pick<PublicUser, 'id'>,
  gateway: WorkspaceGateway,
  amountCents: number,
  details: CheckoutDetails,
  connection?: StoredPaymentConnection,
  explicitCurrency?: SettlementCurrency
) {
  const settings = await effectiveSettings();
  const config = gateway !== 'custom' ? settings.workflows[gateway] : undefined;
  const planCheckout = 'plan' in details;
  if (!connection && gateway === 'custom') throw new BillingError(400, 'Custom payment connections are workspace-only.');
  const status = gateway !== 'custom' ? gatewayStatus(settings, gateway) : undefined;
  if (!connection && !status?.ready) throw new BillingError(503, 'This payment gateway is unavailable.');
  const mode = connection?.mode ?? status!.mode;
  const connectionId = connection?.id;
  const currency: SettlementCurrency = explicitCurrency ?? (gateway === 'custom' ? 'USD' : GATEWAY_CURRENCIES[gateway]);
  const key = `account:${user.id}`;
  if (inflight.has(key)) throw new BillingError(409, 'Checkout is being prepared. Try again shortly.');
  inflight.add(key);
  try {
    const orders = await getBillingOrders(user.id);
    const existing = orders.find((order) => order.mode === mode && order.gateway === gateway && order.connectionId === connectionId && (planCheckout
      ? !order.paidAt && order.plan?.id === details.plan.id && (order.period ?? 'monthly') === details.period &&
        order.amountCents === amountCents && Date.now() - Date.parse(order.createdAt) < 30 * 60000
      : !order.plan && order.reference === details.reference));
    if (existing && !planCheckout && (existing.amountCents !== amountCents || existing.description !== details.description)) {
      throw new BillingError(409, 'This payment reference already belongs to a checkout with different details.');
    }
    if (existing?.checkoutUrl || existing?.qrImage) return checkoutSession(existing);
    if (!existing && orders.filter((order) => Date.now() - Date.parse(order.createdAt) < 3600000).length >= 8) {
      throw new BillingError(429, 'Too many checkouts started recently. Review your checkout history before trying again.');
    }
    const order: BillingOrder = existing ?? { id: crypto.randomUUID(), userId: user.id, gateway, mode, connectionId,
      ...details, amountCents, currency, callbackToken: currency === 'MNT' ? crypto.randomBytes(24).toString('hex') : undefined,
      origin: settings.siteOrigin, createdAt: new Date().toISOString(),
      receiptMessage: planCheckout ? config?.messages?.receipt_message : undefined };
    if (!existing && !(await persistBillingOrder(order))) throw new BillingError(503, 'Could not save checkout. Try again.');
    const providerCheckout = await createCheckout(order);
    const currentOrders = await getBillingOrders(user.id);
    const current = currentOrders.find(({ id }) => id === order.id) ?? order;
    const completed = { ...current, ...providerCheckout };
    if (!(await persistBillingOrder(completed))) throw new BillingError(503, 'Could not save the checkout. Try again.');
    return checkoutSession(completed);
  } finally { inflight.delete(key); }
}

async function verifyPayment(order: BillingOrder, providerId: string, capture: boolean): Promise<string | undefined> {
  const readValues = await orderValues(order);
  if (order.gateway === 'qpay' || order.gateway === 'hipay') return verifyMntPayment(order, providerId, readValues);
  if (order.gateway === 'custom') {
    const keys = customKeys(order.mode, readValues);
    if (!keys.verifyUrl || !keys.apiKey) return undefined;
    const result = await providerJson<{ status?: string; paid?: boolean; paymentId?: string }>(
      keys.verifyUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [keys.authHeader]: customAuthHeaderValue(keys.authHeader, keys.apiKey),
        },
        body: JSON.stringify({ orderId: order.id, providerId, reference: order.reference, mode: order.mode }),
      },
      'Custom gateway verification failed.'
    );
    const isPaid = result.paid === true || String(result.status || '').toLowerCase() === 'paid';
    return isPaid ? String(result.paymentId || providerId) : undefined;
  }
  if (order.gateway === 'stripe') {
    const session = await stripeCall<StripeSession>(order.mode, `/v1/checkout/sessions/${encodeURIComponent(providerId)}`, {}, readValues);
    if (session.id !== providerId || session.mode !== 'payment' || session.livemode !== (order.mode === 'live') ||
        session.client_reference_id !== order.id || session.amount_total !== order.amountCents || session.currency !== 'usd') {
      throw new BillingError(409, 'The Stripe session does not match this checkout.');
    }
    return session.status === 'complete' && session.payment_status === 'paid' ? session.payment_intent : undefined;
  }
  const access = await paypalToken(order.mode, readValues);
  const endpoint = `/v2/checkout/orders/${encodeURIComponent(providerId)}`;
  const paypal = await paypalCall<PayPalOrder>(order.mode, access, endpoint);
  const unit = paypal.purchase_units?.length === 1 ? paypal.purchase_units[0] : undefined;
  const amount = (order.amountCents / 100).toFixed(2);
  if (paypal.id !== providerId || paypal.intent !== 'CAPTURE' || unit?.custom_id !== order.id || unit.amount?.currency_code !== 'USD' || unit.amount.value !== amount) {
    throw new BillingError(409, 'The PayPal order does not match this checkout.');
  }
  let completed = paypal;
  if (capture && paypal.status === 'APPROVED') {
    await paypalCall<unknown>(order.mode, access, `${endpoint}/capture`, {
      method: 'POST', headers: { 'PayPal-Request-Id': crypto.createHash('sha256').update(`capture:${order.id}`).digest('hex').slice(0, 36) }, body: '{}',
    }, 422);
    completed = await paypalCall<PayPalOrder>(order.mode, access, endpoint);
  }
  const payment = completed.purchase_units?.[0]?.payments?.captures?.find((item) =>
    item.status === 'COMPLETED' && item.final_capture === true && item.amount?.currency_code === 'USD' && item.amount.value === amount);
  return completed.status === 'COMPLETED' ? payment?.id : undefined;
}

async function finishBillingOrder(order: BillingOrder, providerId = order.providerId, capture = true) {
  if (order.paidAt || !providerId) return billingReceipt(order);
  const key = `verify:${order.id}`;
  if (inflight.has(key)) throw new BillingError(409, 'Payment verification is in progress. Try again shortly.');
  inflight.add(key);
  try {
    const payment = await verifyPayment(order, providerId, capture);
    return billingReceipt(payment ? await settleBillingOrder(order.id, payment) : order);
  } finally { inflight.delete(key); }
}

export async function verifyBillingCheckout(user: Pick<PublicUser, 'id'>, orderId: string, workflowOnly = false) {
  const orders = await getBillingOrders(user.id);
  const order = orders.find(({ id }) => id === orderId);
  if (!order || (workflowOnly && order.plan)) throw new BillingError(404, 'Checkout not found on this account.');
  return finishBillingOrder(order);
}

export async function billingOrderStatus(user: PublicUser, orderId: string) {
  const receipt = await getBillingReceiptForUser(user.id, orderId);
  if (!receipt) throw new BillingError(404, 'Checkout not found on this account.');
  return receipt;
}

export async function billingHistory(user: PublicUser) {
  const orders = await getBillingOrders(user.id);
  return orders.filter((order) => order.plan).reverse().slice(0, 25).map(billingReceipt);
}

function stripeSignature(raw: Buffer, header: string, secret: string) {
  const parts = header.split(',').map((part) => part.trim().split('=', 2));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest();
  return parts.some(([key, value]) => key === 'v1' && /^[a-f\d]{64}$/i.test(value ?? '') && crypto.timingSafeEqual(Buffer.from(value, 'hex'), digest));
}

async function webhookValues(req: Request, gateway: Gateway, mode: PaymentMode) {
  if (!req.params.connectionId) return serverValue;
  const connection = await findWorkspacePaymentConnection(req.params.connectionId);
  if (!connection || connection.gateway !== gateway || connection.mode !== mode) throw new BillingError(404, 'Payment endpoint not found.');
  return connectionValues(connection);
}

export async function stripeWebhook(req: Request, res: Response) {
  const mode = parseMode(req.params.mode);
  const read = await webhookValues(req, 'stripe', mode);
  const { webhook } = stripeKeys(mode, read);
  if (!Buffer.isBuffer(req.body) || !webhook || !stripeSignature(req.body, req.get('Stripe-Signature') ?? '', webhook)) {
    throw new BillingError(400, 'Invalid Stripe signature.');
  }
  let event;
  try { event = JSON.parse(req.body.toString('utf8')); }
  catch { throw new BillingError(400, 'Invalid Stripe event.'); }
  if(mode==='live'&&!req.params.connectionId){
    const payment=stripeBlockedPayment(event);
    if(payment){
      if(!hasSqlConfig())throw new BillingError(503,'Persistent billing storage required');
      await blockVerifiedPayment('stripe',payment,event.type);
    }
  }
  if (event.livemode === (mode === 'live') && ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    const session = event.data?.object;
    const allOrders = await getBillingOrders();
    const order = allOrders.find((entry) => entry.id === session?.client_reference_id && entry.gateway === 'stripe' && entry.mode === mode && entry.connectionId === req.params.connectionId);
    if (order && typeof session.id === 'string' && (!order.providerId || order.providerId === session.id)) await finishBillingOrder(order, session.id);
  }
  res.json({ received: true });
}

function parseMode(value: string): PaymentMode {
  if (value !== 'test' && value !== 'live') throw new BillingError(404, 'Payment endpoint not found.');
  return value;
}

export async function paypalWebhook(req: Request, res: Response) {
  const mode = parseMode(req.params.mode);
  const read = await webhookValues(req, 'paypal', mode);
  const { webhook } = paypalKeys(mode, read);
  const headers = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
  if (!webhook || headers.some((header) => !req.get(header))) throw new BillingError(400, 'Missing PayPal webhook verification data.');
  const access = await paypalToken(mode, read);
  const verification = await paypalCall<{ verification_status: string }>(mode, access, '/v1/notifications/verify-webhook-signature', {
    method: 'POST', body: JSON.stringify({
      auth_algo: req.get(headers[0]), cert_url: req.get(headers[1]), transmission_id: req.get(headers[2]),
      transmission_sig: req.get(headers[3]), transmission_time: req.get(headers[4]), webhook_id: webhook, webhook_event: req.body,
    }),
  });
  if (verification.verification_status !== 'SUCCESS') throw new BillingError(400, 'Invalid PayPal signature.');
  const type = req.body?.event_type;
  if(mode==='live'&&!req.params.connectionId){
    const payment=paypalBlockedPayment(req.body);
    if(payment){
      if(!hasSqlConfig())throw new BillingError(503,'Persistent billing storage required');
      await blockVerifiedPayment('paypal',payment,type);
    }
  }
  const providerId = type === 'CHECKOUT.ORDER.APPROVED' ? req.body?.resource?.id
    : type === 'PAYMENT.CAPTURE.COMPLETED' ? req.body?.resource?.supplementary_data?.related_ids?.order_id : undefined;
  const allOrders = await getBillingOrders();
  const order = providerId && allOrders.find((entry) => entry.gateway === 'paypal' && entry.mode === mode && entry.providerId === providerId && entry.connectionId === req.params.connectionId);
  if (order) await finishBillingOrder(order, providerId, type === 'CHECKOUT.ORDER.APPROVED');
  res.json({ received: true });
}

async function mntCallbackOrder(req: Request, gateway: 'qpay' | 'hipay') {
  const mode = parseMode(req.params.mode);
  const allOrders = await getBillingOrders();
  const order = allOrders.find((entry) => entry.id === req.params.id && entry.gateway === gateway && entry.mode === mode);
  if (!order?.callbackToken || !/^[a-f0-9]{48}$/.test(req.params.token) ||
      !crypto.timingSafeEqual(Buffer.from(order.callbackToken, 'hex'), Buffer.from(req.params.token, 'hex'))) {
    throw new BillingError(404, 'Payment callback not found.');
  }
  return order;
}

export async function mntWebhook(req: Request, res: Response) {
  const gateway = req.params.gateway;
  if (gateway !== 'qpay' && gateway !== 'hipay') throw new BillingError(404, 'Payment callback not found.');
  const order = await mntCallbackOrder(req, gateway);
  if (!order.providerId) throw new BillingError(503, 'The invoice is still being saved.');
  if (gateway === 'hipay' && req.query.checkoutId !== undefined && req.query.checkoutId !== order.providerId) {
    throw new BillingError(404, 'Payment callback not found.');
  }
  const receipt = await finishBillingOrder(order);
  if (!receipt.paidAt) throw new BillingError(503, 'The provider has not confirmed payment yet.');
  res.json({ received: true });
}

export async function hipayReturn(req: Request, res: Response) {
  const order = await mntCallbackOrder(req, 'hipay');
  res.redirect(303, checkoutReturnUrl(order));
}
