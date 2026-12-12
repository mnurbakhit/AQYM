import { safeOutboundFetch } from './serverSsrf.ts';

export class BillingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function normalizeHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) out[k] = v;
  } else if (typeof (headers as Headers).forEach === 'function') {
    (headers as Headers).forEach((v, k) => {
      out[k] = v;
    });
  } else {
    for (const [k, v] of Object.entries(headers as Record<string, string>)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  return out;
}

export async function providerJson<T>(url: string, init: RequestInit, failure: string, allowedStatus?: number): Promise<T> {
  try {
    const response = await safeOutboundFetch(
      url,
      {
        method: init.method || 'GET',
        headers: normalizeHeaders(init.headers),
        body: typeof init.body === 'string' ? init.body : undefined,
        timeoutMs: 12000,
      },
      true,
      0
    );
    const ok = response.status >= 200 && response.status < 300;
    if (!ok && response.status !== allowedStatus) throw new Error('Gateway request failed');
    return JSON.parse(response.rawText) as T;
  } catch {
    throw new BillingError(502, failure);
  }
}
