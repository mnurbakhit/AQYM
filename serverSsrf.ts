import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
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
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface SafeOutboundResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  rawText: string;
}

export interface ValidatedOutboundTarget {
  url: URL;
  pinnedAddress?: string;
  pinnedFamily?: 4 | 6;
}

const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
  'x-auth-token',
  'x-shopify-access-token',
]);

const BLOCKED_EXACT_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  '0.0.0.0',
  '::',
  '::1',
]);

function parseIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0].toLowerCase().trim();
  if (!withoutZone) return null;

  let working = withoutZone;
  const lastColon = working.lastIndexOf(':');
  const tail = lastColon >= 0 ? working.slice(lastColon + 1) : '';
  let ipv4Words: [number, number] | null = null;
  if (tail.includes('.')) {
    if (!net.isIPv4(tail)) return null;
    const octets = tail.split('.').map(Number);
    ipv4Words = [((octets[0] << 8) | octets[1]) >>> 0, ((octets[2] << 8) | octets[3]) >>> 0];
    working = `${working.slice(0, lastColon)}:0:0`;
    if (working.startsWith('::0:0')) {
      working = `::${working.slice(5)}`;
    }
  }

  const doubleColonIndex = working.indexOf('::');
  if (doubleColonIndex !== -1 && working.indexOf('::', doubleColonIndex + 2) !== -1) {
    return null;
  }

  let groups: number[] = [];
  if (doubleColonIndex !== -1) {
    const leftRaw = working.slice(0, doubleColonIndex);
    const rightRaw = working.slice(doubleColonIndex + 2);
    const left = leftRaw ? leftRaw.split(':') : [];
    const right = rightRaw ? rightRaw.split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    const parts = [...left, ...new Array<string>(missing).fill('0'), ...right];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
  } else {
    const parts = working.split(':');
    if (parts.length !== 8) return null;
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
  }

  if (groups.length !== 8) return null;
  if (ipv4Words) {
    groups[6] = ipv4Words[0];
    groups[7] = ipv4Words[1];
  }
  return groups;
}

function wordsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const lower = ip.toLowerCase().trim();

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
    const groups = parseIpv6Groups(lower);
    if (!groups) return true;
    const isAllZeroPrefix6 = groups.slice(0, 6).every((g) => g === 0);
    // :: and ::1
    if (isAllZeroPrefix6 && (groups[7] === 0 || groups[7] === 1) && groups[6] === 0) return true;
    // IPv4-compatible ::a.b.c.d
    if (isAllZeroPrefix6) {
      return isPrivateOrReservedIp(wordsToIpv4(groups[6], groups[7]));
    }
    // IPv4-mapped ::ffff:a.b.c.d / ::ffff:7f00:1 / 0:0:0:0:0:ffff:...
    if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
      return isPrivateOrReservedIp(wordsToIpv4(groups[6], groups[7]));
    }
    // NAT64 64:ff9b::/96
    if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
      return isPrivateOrReservedIp(wordsToIpv4(groups[6], groups[7]));
    }
    // 6to4 2002::/16 embedding IPv4
    if (groups[0] === 0x2002) {
      return isPrivateOrReservedIp(wordsToIpv4(groups[1], groups[2]));
    }
    // fc00::/7 Unique Local Addresses (fc00..fdff)
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 Link-Local
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 Deprecated Site-Local
    if ((groups[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 Multicast
    if ((groups[0] & 0xff00) === 0xff00) return true;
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

export async function resolveValidatedTarget(
  rawUrl: string,
  ssrfProtectionEnabled = true
): Promise<ValidatedOutboundTarget> {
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
    return { url: parsed };
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new SsrfBlockedError('Target host is blocked by SSRF Protection.');
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  const ipFamily = net.isIP(bareHost);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new SsrfBlockedError('Target host is blocked by SSRF Protection.');
    }
    return { url: parsed, pinnedAddress: bareHost, pinnedFamily: ipFamily };
  }

  let records: Array<{ address: string; family?: number }>;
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
  const chosen = records[0];
  const chosenFamily = net.isIP(chosen.address) === 6 ? 6 : 4;
  return {
    url: parsed,
    pinnedAddress: chosen.address,
    pinnedFamily: chosenFamily,
  };
}

export async function validateOutboundUrl(rawUrl: string, ssrfProtectionEnabled = true): Promise<URL> {
  const target = await resolveValidatedTarget(rawUrl, ssrfProtectionEnabled);
  return target.url;
}

function stripCrossOriginHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(k.toLowerCase())) {
      next[k] = v;
    }
  }
  return next;
}

function deleteHeadersCaseInsensitive(headers: Record<string, string>, keysToRemove: string[]): void {
  const removeSet = new Set(keysToRemove.map((k) => k.toLowerCase()));
  for (const key of Object.keys(headers)) {
    if (removeSet.has(key.toLowerCase())) {
      delete headers[key];
    }
  }
}

async function performHttpRequest(
  target: ValidatedOutboundTarget,
  opts: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
    maxBytes: number;
    signal?: AbortSignal;
  }
): Promise<SafeOutboundResponse> {
  const { url, pinnedAddress, pinnedFamily } = target;
  const isHttps = url.protocol === 'https:';
  const bareHost = url.hostname.replace(/^\[|\]$/g, '');
  const reqHeaders: Record<string, string> = { ...opts.headers };

  if (opts.body !== undefined && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')) {
    reqHeaders['Content-Length'] = String(Buffer.byteLength(opts.body));
  }

  const lookupFn = pinnedAddress && pinnedFamily
    ? ((
        _hostname: string,
        optionsOrCb: unknown,
        maybeCb?: unknown
      ) => {
        const cb = (typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb) as (
          err: NodeJS.ErrnoException | null,
          address: string | Array<{ address: string; family: number }>,
          family?: number
        ) => void;
        const wantsAll = typeof optionsOrCb === 'object' && optionsOrCb !== null && Boolean((optionsOrCb as { all?: boolean }).all);
        if (wantsAll) {
          cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
        } else {
          cb(null, pinnedAddress, pinnedFamily);
        }
      })
    : undefined;

  return new Promise<SafeOutboundResponse>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const finishOk = (res: SafeOutboundResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const requestOptions: http.RequestOptions & https.RequestOptions = {
      protocol: url.protocol,
      hostname: bareHost,
      port: url.port ? Number(url.port) : isHttps ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: opts.method,
      headers: reqHeaders,
      ...(lookupFn ? { lookup: lookupFn as unknown as net.LookupFunction } : {}),
      ...(isHttps && !net.isIP(bareHost) ? { servername: bareHost } : {}),
    };

    const transport = isHttps ? https : http;
    const req = transport.request(requestOptions, (res) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > opts.maxBytes) {
          req.destroy();
          res.destroy();
          finishErr(new SsrfBlockedError('Upstream response exceeded maximum allowed size.'));
          return;
        }
        chunks.push(buf);
      });

      res.on('end', () => {
        if (settled) return;
        const headerMap: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          headerMap[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
        }
        finishOk({
          status: res.statusCode ?? 0,
          statusText: res.statusMessage ?? '',
          headers: headerMap,
          rawText: Buffer.concat(chunks).toString('utf8'),
        });
      });

      res.on('error', (err) => finishErr(err));
    });

    const onAbort = () => {
      const reason =
        opts.signal?.reason instanceof Error
          ? opts.signal.reason
          : new Error('Outbound request aborted.');
      req.destroy(reason);
      finishErr(reason);
    };

    const cleanup = () => {
      opts.signal?.removeEventListener('abort', onAbort);
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    req.setTimeout(opts.timeoutMs, () => {
      const timeoutErr = new Error(`Outbound request timed out after ${opts.timeoutMs}ms.`);
      req.destroy(timeoutErr);
      finishErr(timeoutErr);
    });

    req.on('error', (err) => finishErr(err));

    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

export async function safeOutboundFetch(
  rawUrl: string,
  init: SafeOutboundInit = {},
  ssrfProtectionEnabled = true,
  maxRedirects = 3
): Promise<SafeOutboundResponse> {
  let currentMethod = String(init.method || 'GET').toUpperCase();
  let currentHeaders: Record<string, string> = { ...(init.headers || {}) };
  let bodyToSend: string | undefined;
  if (init.body !== undefined && init.body !== null && currentMethod !== 'GET' && currentMethod !== 'HEAD') {
    if (typeof init.body === 'string') {
      bodyToSend = init.body;
    } else {
      bodyToSend = JSON.stringify(init.body);
      if (!Object.keys(currentHeaders).some((k) => k.toLowerCase() === 'content-type')) {
        currentHeaders['Content-Type'] = 'application/json';
      }
    }
  }

  const maxBytes =
    typeof init.maxBytes === 'number' && Number.isFinite(init.maxBytes) && init.maxBytes > 0
      ? Math.round(init.maxBytes)
      : DEFAULT_MAX_RESPONSE_BYTES;
  const timeoutMs = init.timeoutMs ?? 15000;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (init.signal?.aborted) {
      throw init.signal.reason instanceof Error
        ? init.signal.reason
        : new Error('Outbound request aborted.');
    }

    const target = await resolveValidatedTarget(currentUrl, ssrfProtectionEnabled);
    const response = await performHttpRequest(target, {
      method: currentMethod,
      headers: currentHeaders,
      body: bodyToSend,
      timeoutMs,
      maxBytes,
      signal: init.signal,
    });

    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers['location']
    ) {
      if (hop >= maxRedirects) {
        throw new SsrfBlockedError('Too many HTTP redirects.');
      }
      const nextUrl = new URL(response.headers['location'], target.url);
      if (nextUrl.origin !== target.url.origin) {
        currentHeaders = stripCrossOriginHeaders(currentHeaders);
      }
      if ([301, 302, 303].includes(response.status) && currentMethod !== 'GET' && currentMethod !== 'HEAD') {
        currentMethod = 'GET';
        bodyToSend = undefined;
        deleteHeadersCaseInsensitive(currentHeaders, ['content-type', 'content-length']);
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return response;
  }

  throw new SsrfBlockedError('Too many HTTP redirects.');
}
