import { isPublicPaymentOrigin } from './src/data/billing.ts';
import type { BillingOrder, PaymentMode } from './src/data/billing.ts';
import { BillingError, providerJson } from './serverPaymentHttp.ts';

const QPAY_ORIGIN = { test: 'https://merchant-sandbox.qpay.mn', live: 'https://merchant.qpay.mn' };
const HIPAY_TEST_ORIGIN = 'https://test.hipay.mn';

const serverValue = (key: string) => process.env[key]?.trim();
const qpaySettings = (mode: PaymentMode, read = serverValue) => {
  const prefix = `QPAY_${mode.toUpperCase()}`;
  return {
    client: read(`${prefix}_CLIENT_ID`),
    secret: read(`${prefix}_CLIENT_SECRET`),
    invoiceCode: read(`${prefix}_INVOICE_CODE`),
  };
};

export function parseHipayLiveOrigin(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (url.hostname === 'hipay.mn' || url.hostname.endsWith('.hipay.mn')) &&
        url.origin !== HIPAY_TEST_ORIGIN && url.pathname === '/' && !url.port && !url.username && !url.password && !url.search && !url.hash) {
      return url.origin;
    }
  } catch { /* live origin needs to be supplied by the merchant */ }
  return undefined;
}

function hipaySettings(mode: PaymentMode, read = serverValue) {
  const prefix = `HIPAY_${mode.toUpperCase()}`;
  return {
    client: read(`${prefix}_CLIENT_ID`),
    secret: read(`${prefix}_CLIENT_SECRET`),
    origin: mode === 'test' ? HIPAY_TEST_ORIGIN : parseHipayLiveOrigin(read('HIPAY_LIVE_ORIGIN') ?? ''),
  };
}

export function mntCredentialsReady(gateway: 'qpay' | 'hipay', mode: PaymentMode): boolean {
  if (gateway === 'qpay') {
    const keys = qpaySettings(mode);
    return Boolean(keys.client && keys.secret && keys.invoiceCode);
  }
  const keys = hipaySettings(mode);
  return Boolean(keys.client && keys.secret && keys.origin);
}

async function qpayToken(mode: PaymentMode, read = serverValue) {
  const { client, secret } = qpaySettings(mode, read);
  if (!client || !secret) throw new BillingError(503, 'QPay credentials are unavailable for this checkout.');
  const token = await providerJson<{ access_token?: string }>(`${QPAY_ORIGIN[mode]}/v2/auth/token`, {
    method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${client}:${secret}`).toString('base64')}`, 'Content-Type': 'application/json' },
  }, `Could not authenticate QPay in ${mode === 'test' ? 'Test' : 'Live'} mode. Check the credentials for that mode in Payment connections.`);
  if (!token.access_token) throw new BillingError(502, 'QPay returned no access token.');
  return token.access_token;
}

function qpayRequest<T>(mode: PaymentMode, token: string, path: string, body: unknown) {
  return providerJson<T>(QPAY_ORIGIN[mode] + path, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, 'QPay could not process this request. Try again.');
}

interface HipayRow {
  checkoutId?: string;
  description?: string;
  amount?: unknown;
  currency?: string;
  status?: string;
  paymentId?: string;
}

async function hipayRequest(order: BillingOrder, read: typeof serverValue, onRequest: (origin: string, client: string) => { url: string; body?: object }) {
  const { origin, client, secret } = hipaySettings(order.mode, read);
  if (!origin || !client || !secret) throw new BillingError(503, 'Hipay credentials or origin are unavailable for this checkout.');
  const request = onRequest(origin, client);
  const data = await providerJson<HipayRow[]>(request.url, {
    method: request.body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: request.body && JSON.stringify(request.body),
  }, 'Hipay could not process this request. Try again.');
  if (!Array.isArray(data) || data.length !== 1 || !data[0] || typeof data[0] !== 'object') {
    throw new BillingError(502, 'Unexpected Hipay response.');
  }
  return { row: data[0], origin };
}

function qpayImage(value: unknown) {
  if (typeof value !== 'string' || value.length > 200000 || !/^iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(value)) return undefined;
  return value;
}

function qpayShortUrl(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.origin === 'https://s.qpay.mn' && !url.username && !url.password) return url.href;
  } catch { /* a QR is sufficient when the short link is unavailable */ }
  return undefined;
}

function amountMatches(value: unknown, order: BillingOrder) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value))) return false;
  return Number(value) === order.amountCents / 100;
}

export async function createMntCheckout(order: BillingOrder, read = serverValue) {
  const callback = `${order.origin}/api/billing/webhooks/${order.gateway}/${order.mode}/${order.id}/${order.callbackToken}`;
  const canReceiveCallback = isPublicPaymentOrigin(order.origin);
  const description = order.description ?? `AQYM plan payment ${order.id.replaceAll('-', '')}`;
  if (order.gateway === 'qpay') {
    const { invoiceCode } = qpaySettings(order.mode, read);
    if (!invoiceCode) throw new BillingError(503, 'QPay invoice code is unavailable.');
    const token = await qpayToken(order.mode, read);
    const invoice = await qpayRequest<{ invoice_id?: string; qr_image?: string; qPay_shortUrl?: string }>(order.mode, token, '/v2/invoice', {
      invoice_code: invoiceCode, sender_invoice_no: order.id.replaceAll('-', ''),
      invoice_receiver_code: order.userId.replace(/[^A-Za-z0-9]/g, ''), invoice_description: description,
      amount: order.amountCents / 100, enable_expiry: true, allow_partial: false, allow_exceed: false,
      ...(canReceiveCallback ? { callback_url: callback } : {}),
    });
    const qrImage = qpayImage(invoice.qr_image);
    const checkoutUrl = qpayShortUrl(invoice.qPay_shortUrl);
    if (!invoice.invoice_id || (!qrImage && !checkoutUrl)) throw new BillingError(502, 'QPay did not return a payable invoice.');
    return { providerId: invoice.invoice_id, qrImage, checkoutUrl };
  }
  const returning = `${order.origin}/api/billing/return/hipay/${order.mode}/${order.id}/${order.callbackToken}`;
  const { row, origin } = await hipayRequest(order, read, (gatewayOrigin, client) => ({
    url: `${gatewayOrigin}/checkout`, body: { entityId: client, amount: order.amountCents / 100,
      redirect_uri: returning, ...(canReceiveCallback ? { webhook_url: callback } : {}), txndesc: description, qrData: false },
  }));
  if (row.description !== 'SUCCESS' || !row.checkoutId || !/^[A-Za-z0-9_-]{1,48}$/.test(row.checkoutId)) {
    throw new BillingError(502, 'Hipay did not create a payable invoice.');
  }
  const url = new URL('/payment/', origin);
  url.searchParams.set('checkoutId', row.checkoutId);
  return { providerId: row.checkoutId, checkoutUrl: url.href };
}

export async function verifyMntPayment(order: BillingOrder, providerId: string, read = serverValue): Promise<string | undefined> {
  if (order.currency !== 'MNT' || order.providerId !== providerId) throw new BillingError(409, 'Payment does not match this invoice.');
  if (order.gateway === 'qpay') {
    const token = await qpayToken(order.mode, read);
    const result = await qpayRequest<{ rows?: { payment_id?: string; payment_status?: string; payment_currency?: string; payment_amount?: unknown }[] }>(order.mode, token, '/v2/payment/check', {
      object_type: 'INVOICE', object_id: providerId, offset: { page_number: 1, page_limit: 20 },
    });
    const paid = Array.isArray(result.rows) ? result.rows.filter((row) => row?.payment_status === 'PAID') : [];
    if (!paid.length) return undefined;
    if (paid.length !== 1 || paid[0].payment_currency !== 'MNT' || !amountMatches(paid[0].payment_amount, order) || !paid[0].payment_id) {
      throw new BillingError(409, 'QPay payment amount or currency does not match this invoice.');
    }
    return paid[0].payment_id;
  }
  const { row } = await hipayRequest(order, read, (origin, client) => ({
    url: `${origin}/checkout/get/${encodeURIComponent(providerId)}?${new URLSearchParams({ entityId: client })}`,
  }));
  if (row.status?.toLowerCase().split(' ')[0] !== 'paid') return undefined;
  if (row.description !== 'SUCCESS' || !row.paymentId || (row.currency !== undefined && row.currency !== 'MNT') || !amountMatches(row.amount, order)) {
    throw new BillingError(409, 'Hipay payment amount does not match this invoice.');
  }
  return row.paymentId;
}
