import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { BillingOrder, BillingSettings, Gateway, GatewayStatus, PaymentMode } from './src/data/billing.ts';
import {
  billingReceipt, getBillingOrders, getBillingSettings, getUsagePlans,
  persistBillingOrder, settleBillingOrder, updateBillingSettings,
} from './serverStore.ts';
import type { PublicUser } from './serverStore.ts';

export class BillingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const gateways: Gateway[] = ['stripe', 'paypal'];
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

function gatewayStatus(settings: BillingSettings, gateway: Gateway): GatewayStatus {
  const config = settings[gateway];
  const stripe = stripeKeys(config.mode);
  const paypal = paypalKeys(config.mode);
  const credentialsReady = gateway === 'stripe' ? Boolean(stripe.secret) : Boolean(paypal.client && paypal.secret);
  const webhookReady = gateway === 'stripe' ? stripe.webhook.startsWith('whsec_') : Boolean(paypal.webhook);
  const originReady = config.mode === 'test' || settings.siteOrigin.startsWith('https://');
  return { gateway, ...config, credentialsReady, webhookReady, ready: config.enabled && credentialsReady && originReady && (config.mode === 'test' || webhookReady) };
}

export function billingOffers() {
  const settings = getBillingSettings();
  return {
    plans: getUsagePlans(),
    gateways: gateways.map((gateway) => gatewayStatus(settings, gateway)).filter(({ ready }) => ready)
      .map(({ gateway, mode }) => ({ gateway, mode })),
  };
}

export function billingConfiguration() {
  const settings = getBillingSettings();
  return { settings, gateways: gateways.map((gateway) => gatewayStatus(settings, gateway)) };
}

export function saveBillingConfiguration(actor: PublicUser, input: unknown) {
  const value = input as Partial<BillingSettings> | undefined;
  let origin: URL;
  try { origin = new URL(value?.siteOrigin ?? ''); }
  catch { throw new BillingError(400, 'Enter the AQYM site origin, such as https://aqym.example.com.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
      !(origin.protocol === 'https:' || (origin.protocol === 'http:' && local))) {
    throw new BillingError(400, 'Use an HTTPS site origin or an HTTP loopback origin for local testing.');
  }
  const stripe = value?.stripe;
  const paypal = value?.paypal;
  if (!stripe || !paypal || [stripe, paypal].some((entry) => typeof entry.enabled !== 'boolean' || !['test', 'live'].includes(entry.mode))) {
    throw new BillingError(400, 'Choose a valid mode for each gateway.');
  }
  if ((stripe.enabled && stripe.mode === 'live' || paypal.enabled && paypal.mode === 'live') && (origin.protocol !== 'https:' || local)) {
    throw new BillingError(400, 'Live checkout requires a public HTTPS AQYM origin.');
  }
  if (!updateBillingSettings(actor, {
    siteOrigin: origin.origin,
    stripe: { enabled: stripe.enabled, mode: stripe.mode },
    paypal: { enabled: paypal.enabled, mode: paypal.mode },
  })) throw new BillingError(503, 'Could not save gateway settings.');
  return billingConfiguration();
}

async function providerJson<T>(url: string, init: RequestInit, failure: string, allowedStatus?: number): Promise<T> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
    if (!response.ok && response.status !== allowedStatus) throw new Error('Gateway request failed');
    return await response.json() as T;
  } catch {
    throw new BillingError(502, failure);
  }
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

async function createHostedCheckout(order: BillingOrder) {
  const success = `${order.origin}/?checkout=${order.id}#plans`;
  const cancel = `${order.origin}/?checkout=${order.id}&cancelled=1#plans`;
  if (order.gateway === 'stripe') {
    const data = new URLSearchParams({ mode: 'payment', success_url: success, cancel_url: cancel,
      client_reference_id: order.id, 'metadata[checkout_id]': order.id,
      'payment_method_types[0]': 'card', 'adaptive_pricing[enabled]': 'false',
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(order.amountCents),
      'line_items[0][price_data][product_data][name]': `${order.plan.name} · 30 days of AQYM access`,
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
    body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ custom_id: order.id, description: `${order.plan.name} · 30 days of AQYM access`,
      amount: { currency_code: 'USD', value: (order.amountCents / 100).toFixed(2) } }],
      payment_source: { paypal: { experience_context: { user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', return_url: success, cancel_url: cancel } } },
    }),
  });
  if (!result.id) throw new BillingError(502, 'PayPal did not return an order ID.');
  return { providerId: result.id, checkoutUrl: providerUrl(result.links?.find(({ rel }) => rel === 'payer-action' || rel === 'approve')?.href, order.gateway) };
}

export async function startBillingCheckout(user: PublicUser, planId: unknown, gateway: unknown) {
  if (user.role === 'super_admin') throw new BillingError(403, 'Super Admin already has unlimited access.');
  if (gateway !== 'stripe' && gateway !== 'paypal') throw new BillingError(400, 'Choose a payment gateway.');
  const plan = getUsagePlans().find(({ id }) => id === planId);
  const amountCents = Math.round((plan?.monthlyPriceUsd ?? 0) * 100);
  if (!plan || !Number.isSafeInteger(amountCents) || amountCents <= 0) throw new BillingError(400, 'Select a paid plan.');
  const settings = getBillingSettings();
  const status = gatewayStatus(settings, gateway);
  if (!status.ready) throw new BillingError(503, 'This payment gateway is unavailable.');
  const key = `account:${user.id}`;
  if (inflight.has(key)) throw new BillingError(409, 'Checkout is being prepared. Try again shortly.');
  inflight.add(key);
  try {
    const orders = getBillingOrders(user.id);
    const existing = orders.find((order) => !order.paidAt && order.mode === status.mode &&
      order.plan.id === plan.id && order.gateway === gateway && order.amountCents === amountCents && Date.now() - Date.parse(order.createdAt) < 30 * 60000);
    if (existing?.checkoutUrl) return { id: existing.id, url: existing.checkoutUrl };
    if (!existing && orders.filter((order) => Date.now() - Date.parse(order.createdAt) < 3600000).length >= 8) {
      throw new BillingError(429, 'Too many checkouts started recently. Review your checkout history before trying again.');
    }
    const order: BillingOrder = existing ?? { id: crypto.randomUUID(), userId: user.id, gateway, mode: status.mode,
      plan, amountCents, origin: settings.siteOrigin, createdAt: new Date().toISOString() };
    if (!existing && !persistBillingOrder(order)) throw new BillingError(503, 'Could not save checkout. Try again.');
    const hosted = await createHostedCheckout(order);
    if (!persistBillingOrder({ ...order, ...hosted })) throw new BillingError(503, 'Could not save the checkout link. Try again.');
    return { id: order.id, url: hosted.checkoutUrl };
  } finally { inflight.delete(key); }
}

async function verifyPayment(order: BillingOrder, providerId: string, capture: boolean): Promise<string | undefined> {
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

export function billingHistory(user: PublicUser) {
  return getBillingOrders(user.id).slice().reverse().slice(0, 25).map(billingReceipt);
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
