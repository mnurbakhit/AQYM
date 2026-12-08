import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PlanExchangeRate } from './src/data/planExchangeRate.ts';
import { BillingError } from './serverPaymentHttp.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RATE_CACHE_FILE = path.resolve(__dirname, '.flowcraft-data', 'exchange-rate.json');

const CACHE_TTL_MS = 300_000; // 5 minutes
const BG_REFRESH_MS = 600_000; // 10 minutes continuous background refresh

let cached: { rate: PlanExchangeRate; expires: number } | undefined;
let pending: Promise<PlanExchangeRate> | undefined;
let bgTimer: ReturnType<typeof setInterval> | undefined;

function readPersistedRate(): PlanExchangeRate | undefined {
  try {
    if (!fs.existsSync(RATE_CACHE_FILE)) return undefined;
    const raw = JSON.parse(fs.readFileSync(RATE_CACHE_FILE, 'utf8')) as Partial<PlanExchangeRate>;
    if (
      typeof raw.mntPerUsd === 'number' &&
      Number.isFinite(raw.mntPerUsd) &&
      raw.mntPerUsd >= 100 &&
      raw.mntPerUsd <= 100000 &&
      typeof raw.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
    ) {
      return {
        mntPerUsd: raw.mntPerUsd,
        date: raw.date,
        source: typeof raw.source === 'string' ? raw.source : 'Cached FX',
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      };
    }
  } catch {
    // Ignore unreadable FX cache file
  }
  return undefined;
}

function persistRate(rate: PlanExchangeRate): void {
  try {
    const dir = path.dirname(RATE_CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(RATE_CACHE_FILE, JSON.stringify(rate, null, 2), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Non-fatal if cache write fails
  }
}

async function fetchMongolBankRate(): Promise<PlanExchangeRate> {
  const response = await fetch('https://www.mongolbank.mn/api/v1/currencyrate?currency=USD', {
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('MongolBank rate unavailable.');
  const { success, result } = await response.json();
  const mntPerUsd = Number(String(result?.USD ?? '').replaceAll(',', ''));
  const date = result?.RATE_DATE;
  if (
    !success ||
    !Number.isFinite(mntPerUsd) ||
    mntPerUsd < 100 ||
    mntPerUsd > 100000 ||
    typeof date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    Math.abs(Date.now() - Date.parse(date)) > 14 * 86400000
  ) {
    throw new Error('Invalid or stale MongolBank exchange rate.');
  }
  return {
    mntPerUsd: Math.round(mntPerUsd * 100) / 100,
    date,
    source: 'MongolBank',
    updatedAt: new Date().toISOString(),
  };
}

async function fetchFallbackFxRate(): Promise<PlanExchangeRate> {
  const response = await fetch('https://open.er-api.com/v6/latest/USD', {
    signal: AbortSignal.timeout(6000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Fallback FX unavailable.');
  const payload = (await response.json()) as { result?: string; rates?: Record<string, number> };
  const mnt = Number(payload?.rates?.MNT);
  if (payload?.result !== 'success' || !Number.isFinite(mnt) || mnt < 100 || mnt > 100000) {
    throw new Error('Invalid fallback MNT rate.');
  }
  return {
    mntPerUsd: Math.round(mnt * 100) / 100,
    date: new Date().toISOString().slice(0, 10),
    source: 'Open ER API',
    updatedAt: new Date().toISOString(),
  };
}

async function refreshRateNow(): Promise<PlanExchangeRate> {
  try {
    const rate = await fetchMongolBankRate();
    cached = { rate, expires: Date.now() + CACHE_TTL_MS };
    persistRate(rate);
    return rate;
  } catch {
    try {
      const fallback = await fetchFallbackFxRate();
      cached = { rate: fallback, expires: Date.now() + CACHE_TTL_MS };
      persistRate(fallback);
      return fallback;
    } catch {
      const stored = cached?.rate ?? readPersistedRate();
      if (stored) {
        cached = { rate: stored, expires: Date.now() + 60_000 };
        return stored;
      }
      throw new BillingError(503, 'USD/MNT ханш татах боломжгүй байна. Түр хүлээгээд дахин оролдоно уу.');
    }
  }
}

export function getCachedExchangeRateSync(): PlanExchangeRate | undefined {
  if (cached?.rate) return cached.rate;
  const persisted = readPersistedRate();
  if (persisted) {
    cached = { rate: persisted, expires: Date.now() + 60_000 };
    return persisted;
  }
  return undefined;
}

export function getPlanExchangeRate(forceRefresh = false): Promise<PlanExchangeRate> {
  if (!forceRefresh && cached && cached.expires > Date.now()) {
    return Promise.resolve(cached.rate);
  }
  pending ??= refreshRateNow().finally(() => {
    pending = undefined;
  });
  return pending;
}

export function startAutoExchangeRateRefresh(): void {
  if (bgTimer) return;
  void getPlanExchangeRate(true).catch(() => {
    // Retries automatically on next interval
  });
  bgTimer = setInterval(() => {
    void getPlanExchangeRate(true).catch(() => {
      // Non-fatal background refresh
    });
  }, BG_REFRESH_MS);
}
