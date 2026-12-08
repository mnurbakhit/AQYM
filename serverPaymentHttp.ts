export class BillingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function providerJson<T>(url: string, init: RequestInit, failure: string, allowedStatus?: number): Promise<T> {
  try {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (!response.ok && response.status !== allowedStatus) throw new Error('Gateway request failed');
    return await response.json() as T;
  } catch {
    throw new BillingError(502, failure);
  }
}
