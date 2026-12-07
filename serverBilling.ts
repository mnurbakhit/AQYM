import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { BILLING_ACCESS_DAYS, BILLING_PERIODS, GATEWAYS, GATEWAY_CURRENCIES, PAYMENT_MESSAGE_MAX_LENGTH, PAYMENT_MESSAGE_STEPS, planPrice } from './src/data/billing.ts';
import { paymentCredentialStatus } from './serverBillingCredentials.ts';
import { BillingError, providerJson } from './serverPaymentHttp.ts';
import { createMntCheckout, mntCredentialsReady, verifyMntPayment } from './serverMntPayments.ts';
import type { BillingOrder, BillingPeriod, BillingSettings, CheckoutSession, Gateway, GatewayStatus, PaymentMode, PaymentWorkflow } from './src/data/billing.ts';
import {
  billingReceipt, getBillingOrders, getBillingReceiptForUser, getBillingSettings, getUsagePlans,
  persistBillingOrder, settleBillingOrder, updateBillingSettings,
} from './serverStore.ts';
import type { PublicUser } from './serverStore.ts';
import type { UsagePlanDefinition } from './src/types/workflow.ts';

const STRIPE_BASE = 'https://api.stripe.com';
const PAYPAL_BASE = { test: 'https://api-m.sandbox.paypal.com', live: 'https://api-m.paypal.com' };
const inflight = new Set<string>();

function stripeKeys(mode: PaymentMode) {
  const suffix = mode.toUpperCase();
  const secret = process.env[`STRIPE_${suffix}_SECRET_KEY`]?.trim() ?? '';
  const expected = mode === 'test' ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/;
  return { secret: expected.test(secret) ? secret : '', webhook: process.env[`STRIPE_${suffix}_WEBHOOK_SECRET`]?.trim() ?? '' };
}

function paypalKeys(mode: PaymentMode) {
  const suffix = mode.toUpperCase();
  return { client: process.env[`PAYPAL_${suffix}_CLIENT_ID`]?.trim(), secret: process.env[`PAYPAL_${suffix}_CLIENT_SECRET`]?.trim(), webhook: process.env[`PAYPAL_${suffix}_WEBHOOK_ID`]?.trim() };
}

function parseSiteOrigin(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && url.pathname === '/' && !url.search && !url.hash &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackOrigin(url)))) return url;
  } catch { /* invalid origin */ }
  return undefined;
}

function isLoopbackOrigin(url: URL): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function effectiveSettings(detectedOrigin?: string): BillingSettings {
  const settings = getBillingSettings();
  const configured = parseSiteOrigin(process.env.AQYM_SITE_ORIGIN);
  const detected = parseSiteOrigin(detectedOrigin);
  const saved = parseSiteOrigin(settings.siteOrigin);
  // A local admin session must never replace an existing public HTTPS callback origin.
  const origin = configured ?? (detected && (!isLoopbackOrigin(detected) || !saved || isLoopbackOrigin(saved)) ? detected : saved);
  return { ...settings, siteOrigin: origin?.origin ?? settings.siteOrigin };
}

function gatewayStatus(settings: BillingSettings, gateway: Gateway, standalone = false): GatewayStatus {
  const { mode, enabled: planEnabled, standaloneEnabled } = settings.workflows[gateway];
  const enabled = standalone ? standaloneEnabled === true : planEnabled;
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
    webhookReady = settings.siteOrigin.startsWith('https://');
  }
  const origin = parseSiteOrigin(settings.siteOrigin);
  const publicHttps = origin?.protocol === 'https:' && !isLoopbackOrigin(origin);
  const ready = enabled && credentialsReady && (mode === 'test' || (publicHttps && webhookReady));
  return { gateway, mode, enabled, credentialsReady, webhookReady, ready };
}

export function billingOffers() {
  const settings = effectiveSettings();
  return {
    plans: getUsagePlans(),
    gateways: [...GATEWAYS].sort((a, b) => settings.workflows[a].displayOrder - settings.workflows[b].displayOrder)
      .map((gateway) => gatewayStatus(settings, gateway)).filter(({ ready }) => ready)
      .map(({ gateway, mode }) => {
        const { label, instructions, autoCheck, messages } = settings.workflows[gateway];
        return { gateway, mode, label, instructions, autoCheck, currency: GATEWAY_CURRENCIES[gateway],
          checkoutNotice: messages?.checkout_notice };
      }),
  };
}

export function billingConnections(user: PublicUser) {
  const settings = effectiveSettings();
  return GATEWAYS.map((gateway) => {
    const status = gatewayStatus(settings, gateway);
    return {
      gateway, mode: status.mode, checkoutReady: status.ready,
      ...(user.role === 'super_admin' ? {
        credentialsReady: status.credentialsReady,
        standaloneReady: gatewayStatus(settings, gateway, true).ready,
      } : {}),
    };
  });
}

export function billingConfiguration(detectedOrigin?: string) {
  const settings = effectiveSettings(detectedOrigin);
  return {
    settings,
    gateways: GATEWAYS.map((gateway) => ({
      ...gatewayStatus(settings, gateway),
      standaloneReady: gatewayStatus(settings, gateway, true).ready,
      credentials: {
        test: paymentCredentialStatus(gateway, 'test'),
        live: paymentCredentialStatus(gateway, 'live'),
      },
    })),
  };
}

export function saveBillingConfiguration(actor: PublicUser, input: unknown) {
  const value = input as (Partial<BillingSettings> & Partial<Record<Gateway, Partial<PaymentWorkflow>>>) | undefined;
  if (value?.siteOrigin !== undefined && !parseSiteOrigin(value.siteOrigin)) {
    throw new BillingError(400, 'Use an HTTPS site origin or an HTTP loopback origin for local testing.');
  }
  const settings = effectiveSettings(value?.siteOrigin);
  const origin = parseSiteOrigin(settings.siteOrigin);
  if (!origin) throw new BillingError(400, 'AQYM could not determine a valid payment origin.');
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
  if (Object.values(workflows).some(({ enabled, standaloneEnabled, mode }) => (enabled || standaloneEnabled) && mode === 'live') && (origin.protocol !== 'https:' || isLoopbackOrigin(origin))) {
    throw new BillingError(400, 'Live checkout requires a public HTTPS AQYM origin.');
  }
  if (!updateBillingSettings(actor, { siteOrigin: origin.origin, workflows })) {
    throw new BillingError(503, 'Could not save payment workflow settings.');
  }
  return billingConfiguration();
}

function stripeCall<T>(mode: PaymentMode, path: string, init: RequestInit = {}) {
  const { secret } = stripeKeys(mode);
  if (!secret) throw new BillingError(503, 'Stripe credentials are unavailable for this checkout.');
  return providerJson<T>(STRIPE_BASE + path, {
    ...init, headers: { Authorization: `Bearer ${secret}`, ...init.headers },
  }, 'Stripe could not process this request. Try again.');
}

async function paypalToken(mode: PaymentMode) {
  const { client, secret } = paypalKeys(mode);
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

async function createCheckout(order: BillingOrder) {
  if (order.gateway === 'qpay' || order.gateway === 'hipay') return createMntCheckout(order);
  const success = checkoutReturnUrl(order);
  const cancel = checkoutReturnUrl(order, true);
  const description = order.plan ? `${order.plan.name} · ${BILLING_ACCESS_DAYS[order.period ?? 'monthly']} days of AQYM access` : order.description!;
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
    });
    if (!session.id) throw new BillingError(502, 'Stripe did not return a checkout ID.');
    return { providerId: session.id, checkoutUrl: providerUrl(session.url, order.gateway) };
  }
  const access = await paypalToken(order.mode);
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
  return { id: order.id, url: order.checkoutUrl, qrImage: order.qrImage, mode: order.mode, period: order.period, reference: order.reference,
    amountCents: order.amountCents, currency: order.currency ?? 'USD' };
}

export async function startBillingCheckout(user: PublicUser, planId: unknown, selectedGateway: unknown, selectedPeriod: unknown = 'monthly') {
  if (user.role === 'super_admin') throw new BillingError(403, 'Super Admin already has unlimited access.');
  const gateway = GATEWAYS.find((entry) => entry === selectedGateway);
  if (!gateway) throw new BillingError(400, 'Choose a payment gateway.');
  const plan = getUsagePlans().find(({ id }) => id === planId);
  if (!plan || plan.monthlyPriceUsd <= 0) throw new BillingError(400, 'Select a paid plan.');
  const currency = GATEWAY_CURRENCIES[gateway];
  const period = BILLING_PERIODS.find((entry) => entry === selectedPeriod);
  if (!period) throw new BillingError(400, 'Choose Monthly or Yearly billing.');
  const amountCents = planPrice(plan, period, currency);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new BillingError(400, 'This billing period is unavailable in the gateway currency.');
  return prepareCheckout(user, gateway, amountCents, { plan, period });
}

export function startStandaloneCheckout(user: PublicUser, input: { gateway?: unknown; amount?: unknown; description?: unknown; reference?: unknown }) {
  if (user.role !== 'super_admin') throw new BillingError(403, 'Standalone payments require Super Admin access.');
  const gateway = GATEWAYS.find((entry) => entry === input.gateway);
  if (!gateway) throw new BillingError(400, 'Choose a payment gateway.');
  const amount = typeof input.amount === 'number' || typeof input.amount === 'string' ? String(input.amount) : '';
  const decimals = GATEWAY_CURRENCIES[gateway] === 'MNT' ? /^\d+$/ : /^\d+(?:\.\d{1,2})?$/;
  const amountCents = Math.round(Number(amount) * 100);
  if (!decimals.test(amount) || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 100_000_000) {
    throw new BillingError(400, 'Enter a valid positive amount in the gateway currency (up to 1,000,000).');
  }
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!description || description.length > 64 || !/^[a-zA-Z\d_.:-]{1,80}$/.test(reference)) {
    throw new BillingError(400, 'Enter a description up to 64 characters and a reference using letters, numbers, periods, underscores, colons or hyphens.');
  }
  return prepareCheckout(user, gateway, amountCents, { description, reference });
}

type CheckoutDetails = { plan: UsagePlanDefinition; period: BillingPeriod } | { description: string; reference: string };

async function prepareCheckout(user: PublicUser, gateway: Gateway, amountCents: number, details: CheckoutDetails) {
  const settings = effectiveSettings();
  const config = settings.workflows[gateway];
  const planCheckout = 'plan' in details;
  const status = gatewayStatus(settings, gateway, !planCheckout);
  if (!status.ready) throw new BillingError(503, planCheckout ? 'This payment gateway is unavailable.' : 'Enable standalone payments and configure this gateway in Super Admin.');
  const currency = GATEWAY_CURRENCIES[gateway];
  const key = `account:${user.id}`;
  if (inflight.has(key)) throw new BillingError(409, 'Checkout is being prepared. Try again shortly.');
  inflight.add(key);
  try {
    const orders = getBillingOrders(user.id);
    const existing = orders.find((order) => order.mode === status.mode && order.gateway === gateway && (planCheckout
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
    const order: BillingOrder = existing ?? { id: crypto.randomUUID(), userId: user.id, gateway, mode: status.mode,
      ...details, amountCents, currency, callbackToken: currency === 'MNT' ? crypto.randomBytes(24).toString('hex') : undefined,
      origin: settings.siteOrigin, createdAt: new Date().toISOString(),
      receiptMessage: planCheckout ? config.messages?.receipt_message : undefined };
    if (!existing && !persistBillingOrder(order)) throw new BillingError(503, 'Could not save checkout. Try again.');
    const providerCheckout = await createCheckout(order);
    const current = getBillingOrders(user.id).find(({ id }) => id === order.id) ?? order;
    const completed = { ...current, ...providerCheckout };
    if (!persistBillingOrder(completed)) throw new BillingError(503, 'Could not save the checkout. Try again.');
    return checkoutSession(completed);
  } finally { inflight.delete(key); }
}

async function verifyPayment(order: BillingOrder, providerId: string, capture: boolean): Promise<string | undefined> {
  if (order.gateway === 'qpay' || order.gateway === 'hipay') return verifyMntPayment(order, providerId);
  if (order.gateway === 'stripe') {
    const session = await stripeCall<StripeSession>(order.mode, `/v1/checkout/sessions/${encodeURIComponent(providerId)}`);
    if (session.id !== providerId || session.mode !== 'payment' || session.livemode !== (order.mode === 'live') ||
        session.client_reference_id !== order.id || session.amount_total !== order.amountCents || session.currency !== 'usd') {
      throw new BillingError(409, 'The Stripe session does not match this checkout.');
    }
    return session.status === 'complete' && session.payment_status === 'paid' ? session.payment_intent : undefined;
  }
  const access = await paypalToken(order.mode);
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
    return billingReceipt(payment ? settleBillingOrder(order.id, payment) : order);
  } finally { inflight.delete(key); }
}

export function verifyBillingCheckout(user: PublicUser, orderId: string) {
  const order = getBillingOrders(user.id).find(({ id }) => id === orderId);
  if (!order) throw new BillingError(404, 'Checkout not found on this account.');
  return finishBillingOrder(order);
}

export function billingOrderStatus(user: PublicUser, orderId: string) {
  const receipt = getBillingReceiptForUser(user.id, orderId);
  if (!receipt) throw new BillingError(404, 'Checkout not found on this account.');
  return receipt;
}

export function billingHistory(user: PublicUser) {
  return getBillingOrders(user.id).filter((order) => order.plan).reverse().slice(0, 25).map(billingReceipt);
}

function stripeSignature(raw: Buffer, header: string, secret: string) {
  const parts = header.split(',').map((part) => part.trim().split('=', 2));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest();
  return parts.some(([key, value]) => key === 'v1' && /^[a-f\d]{64}$/i.test(value ?? '') && crypto.timingSafeEqual(Buffer.from(value, 'hex'), digest));
}

export async function stripeWebhook(req: Request, res: Response) {
  const mode = parseMode(req.params.mode);
  const { webhook } = stripeKeys(mode);
  if (!Buffer.isBuffer(req.body) || !webhook || !stripeSignature(req.body, req.get('Stripe-Signature') ?? '', webhook)) {
    throw new BillingError(400, 'Invalid Stripe signature.');
  }
  let event;
  try { event = JSON.parse(req.body.toString('utf8')); }
  catch { throw new BillingError(400, 'Invalid Stripe event.'); }
  if (event.livemode === (mode === 'live') && ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    const session = event.data?.object;
    const order = getBillingOrders().find((entry) => entry.id === session?.client_reference_id && entry.gateway === 'stripe' && entry.mode === mode);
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
  const { webhook } = paypalKeys(mode);
  const headers = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
  if (!webhook || headers.some((header) => !req.get(header))) throw new BillingError(400, 'Missing PayPal webhook verification data.');
  const access = await paypalToken(mode);
  const verification = await paypalCall<{ verification_status: string }>(mode, access, '/v1/notifications/verify-webhook-signature', {
    method: 'POST', body: JSON.stringify({
      auth_algo: req.get(headers[0]), cert_url: req.get(headers[1]), transmission_id: req.get(headers[2]),
      transmission_sig: req.get(headers[3]), transmission_time: req.get(headers[4]), webhook_id: webhook, webhook_event: req.body,
    }),
  });
  if (verification.verification_status !== 'SUCCESS') throw new BillingError(400, 'Invalid PayPal signature.');
  const type = req.body?.event_type;
  const providerId = type === 'CHECKOUT.ORDER.APPROVED' ? req.body?.resource?.id
    : type === 'PAYMENT.CAPTURE.COMPLETED' ? req.body?.resource?.supplementary_data?.related_ids?.order_id : undefined;
  const order = providerId && getBillingOrders().find((entry) => entry.gateway === 'paypal' && entry.mode === mode && entry.providerId === providerId);
  if (order) await finishBillingOrder(order, providerId, type === 'CHECKOUT.ORDER.APPROVED');
  res.json({ received: true });
}

function mntCallbackOrder(req: Request, gateway: 'qpay' | 'hipay') {
  const mode = parseMode(req.params.mode);
  const order = getBillingOrders().find((entry) => entry.id === req.params.id && entry.gateway === gateway && entry.mode === mode);
  if (!order?.callbackToken || !/^[a-f0-9]{48}$/.test(req.params.token) ||
      !crypto.timingSafeEqual(Buffer.from(order.callbackToken, 'hex'), Buffer.from(req.params.token, 'hex'))) {
    throw new BillingError(404, 'Payment callback not found.');
  }
  return order;
}

export async function mntWebhook(req: Request, res: Response) {
  const gateway = req.params.gateway;
  if (gateway !== 'qpay' && gateway !== 'hipay') throw new BillingError(404, 'Payment callback not found.');
  const order = mntCallbackOrder(req, gateway);
  if (!order.providerId) throw new BillingError(503, 'The invoice is still being saved.');
  if (gateway === 'hipay' && req.query.checkoutId !== undefined && req.query.checkoutId !== order.providerId) {
    throw new BillingError(404, 'Payment callback not found.');
  }
  const receipt = await finishBillingOrder(order);
  if (!receipt.paidAt) throw new BillingError(503, 'The provider has not confirmed payment yet.');
  res.json({ received: true });
}

export function hipayReturn(req: Request, res: Response) {
  const order = mntCallbackOrder(req, 'hipay');
  res.redirect(303, checkoutReturnUrl(order));
}
