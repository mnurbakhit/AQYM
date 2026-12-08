import dns from 'node:dns/promises';
import net from 'node:net';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export interface SafeOutboundInit {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface SafeOutboundResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  rawText: string;
}

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  '0.0.0.0',
  '::',
  '::1',
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  const lower = ip.toLowerCase().trim();

  // Handle IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
  }

  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(lower)) {
    if (lower === '::' || lower === '::1') return true;
    const firstHextet = lower.split(':')[0] || '';
    const val = parseInt(firstHextet || '0', 16);
    if (!Number.isNaN(val)) {
      // fc00::/7 Unique Local Addresses (fc00..fdff)
      if ((val & 0xfe00) === 0xfc00) return true;
      // fe80::/10 Link-Local
      if ((val & 0xffc0) === 0xfe80) return true;
      // ff00::/8 Multicast
      if ((val & 0xff00) === 0xff00) return true;
    }
    return false;
  }

  return true;
}

export function isBlockedHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (BLOCKED_EXACT_HOSTS.has(clean)) return true;
  if (clean.endsWith('.local') || clean.endsWith('.internal') || clean.endsWith('.localhost')) {
    return true;
  }
  if (net.isIP(clean)) {
    return isPrivateOrReservedIp(clean);
  }
  // Block numeric IP representations (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(clean)) {
    return true;
  }
  return false;
}

export async function validateOutboundUrl(rawUrl: string, ssrfProtectionEnabled = true): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError('Invalid target URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError('Only http:// and https:// URLs are allowed.');
  }

  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Embedded URL credentials are not allowed.');
  }

  if (!ssrfProtectionEnabled) {
    return parsed;
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new SsrfBlockedError('Target host is blocked by SSRF Protection.');
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!net.isIP(bareHost)) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(bareHost, { all: true, verbatim: true });
    } catch {
      throw new SsrfBlockedError('Could not resolve target hostname safely.');
    }
    if (!records || records.length === 0) {
      throw new SsrfBlockedError('Target hostname resolved no addresses.');
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new SsrfBlockedError('Target hostname resolves to a private or reserved IP blocked by SSRF Protection.');
      }
    }
  }

  return parsed;
}

export async function safeOutboundFetch(
  rawUrl: string,
  init: SafeOutboundInit = {},
  ssrfProtectionEnabled = true,
  maxRedirects = 3
): Promise<SafeOutboundResponse> {
  const method = String(init.method || 'GET').toUpperCase();
  const headers: Record<string, string> = { ...(init.headers || {}) };
  let bodyToSend: string | undefined;
  if (init.body !== undefined && init.body !== null && method !== 'GET' && method !== 'HEAD') {
    if (typeof init.body === 'string') {
      bodyToSend = init.body;
    } else {
      bodyToSend = JSON.stringify(init.body);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }
  }

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (init.signal?.aborted) {
      throw init.signal.reason instanceof Error
        ? init.signal.reason
        : new Error('Outbound request aborted.');
    }
    const validated = await validateOutboundUrl(currentUrl, ssrfProtectionEnabled);
    const timeoutSignal = AbortSignal.timeout(init.timeoutMs ?? 15000);
    const combinedSignal = init.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;
    const response = await fetch(validated.toString(), {
      method,
      headers,
      ...(bodyToSend !== undefined ? { body: bodyToSend } : {}),
      redirect: 'manual',
      signal: combinedSignal,
    });
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get('location')
    ) {
      const nextLoc = response.headers.get('location')!;
      currentUrl = new URL(nextLoc, validated).toString();
      continue;
    }
    const rawText = await response.text();
    const headerMap: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headerMap[key.toLowerCase()] = value;
    });
    return {
      status: response.status,
      statusText: response.statusText,
      headers: headerMap,
      rawText,
    };
  }
  throw new SsrfBlockedError('Too many HTTP redirects.');
}
