let apiSessionToken: string | null = null;

export function setApiSessionToken(token: string | null): void {
  apiSessionToken = token;
}

export function hasApiSessionToken(): boolean {
  return Boolean(apiSessionToken);
}

function isHtmlPayload(text: string, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('text/html')) return true;
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

export function extractReadableError(raw: unknown, fallback: string): string {
  if (!raw) return fallback;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (isHtmlPayload(trimmed, '')) {
      return 'The server returned an HTML page instead of JSON. Please wait a moment and try again.';
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const nested = JSON.parse(trimmed) as unknown;
        return extractReadableError(nested, trimmed);
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  if (typeof raw === 'object' && raw !== null) {
    const obj = raw as Record<string, unknown>;
    if (obj.error !== undefined) {
      return extractReadableError(obj.error, fallback);
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return extractReadableError(obj.message, fallback);
    }
  }
  return fallback;
}

export interface SafeFetchOptions {
  retries?: number;
  attachAuth?: boolean;
}

export async function fetchJsonSafe<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {},
  options: SafeFetchOptions = {}
): Promise<{ status: number; data: T }> {
  init.signal?.throwIfAborted();
  const retries = options.retries ?? 2;
  const attachAuth = options.attachAuth ?? true;

  const headers = new Headers(init.headers || {});
  if (url.startsWith('/api/') && !headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'A2U');
  }
  if (attachAuth && apiSessionToken && url.startsWith('/api/') && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${apiSessionToken}`);
  }

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    init.signal?.throwIfAborted();
    try {
      const res = await fetch(url, {
        ...init,
        credentials: init.credentials ?? 'include',
        headers,
      });
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();
      const htmlDetected = isHtmlPayload(rawText, contentType);
      const transientGatewayStatus = res.status === 502 || res.status === 503 || res.status === 504;

      if (htmlDetected) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          continue;
        }
        throw new Error(
          `The server temporarily returned an HTML response (HTTP ${res.status}). Wait a few seconds for the backend service to stabilize and try again.`
        );
      }

      let parsed: unknown = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          if (transientGatewayStatus && attempt < retries) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            continue;
          }
          throw new Error(
            `Unexpected non-JSON response from server (HTTP ${res.status}): ${rawText.slice(0, 140)}`
          );
        }
      } else {
        parsed = {};
      }

      if (!res.ok) {
        // Retry only on transient upstream 502/503/504 without an explicit deterministic API error
        const errMsg = extractReadableError(parsed, `Request failed with HTTP ${res.status}`);
        const isDeterministicClientOrBilling =
          res.status === 400 ||
          res.status === 401 ||
          res.status === 402 ||
          res.status === 403 ||
          res.status === 404 ||
          res.status === 429 ||
          /API key|prepayment|quota|limit|disabled|required|invalid/i.test(errMsg);
        if (transientGatewayStatus && !isDeterministicClientOrBilling && attempt < retries) {
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          continue;
        }
        throw new Error(errMsg);
      }

      return { status: res.status, data: (parsed ?? {}) as T };
    } catch (err) {
      init.signal?.throwIfAborted();
      lastError = err instanceof Error ? err : new Error(String(err));
      const isNetworkOrHtml =
        lastError.message.includes('Failed to fetch') ||
        lastError.message.includes('NetworkError') ||
        lastError.message.includes('HTML response');
      if (isNetworkOrHtml && attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError || new Error('Request failed.');
}
