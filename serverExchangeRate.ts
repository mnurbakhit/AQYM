import type { PlanExchangeRate } from './src/data/planExchangeRate.ts';
import { BillingError } from './serverPaymentHttp.ts';

let cached: { rate: PlanExchangeRate; expires: number } | undefined;
let pending: Promise<PlanExchangeRate> | undefined;

export function getPlanExchangeRate(): Promise<PlanExchangeRate> {
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.rate);
  pending ??= fetch('https://www.mongolbank.mn/api/v1/currencyrate?currency=USD', {
    signal: AbortSignal.timeout(6000), redirect: 'error',
  }).then(async (response) => {
    if (!response.ok) throw new Error('Rate unavailable.');
    const { success, result } = await response.json();
    const mntPerUsd = Number(String(result?.USD ?? '').replaceAll(',', ''));
    const date = result?.RATE_DATE;
    if (!success || !Number.isFinite(mntPerUsd) || mntPerUsd <= 0 || typeof date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        Math.abs(Date.now() - Date.parse(date)) > 7 * 86400000) throw new Error('Invalid or stale exchange rate.');
    const rate = { mntPerUsd, date };
    cached = { rate, expires: Date.now() + 300000 };
    return rate;
  }).catch(() => {
    throw new BillingError(503, 'Монголбанкны ханш авах боломжгүй байна. Түр хүлээгээд дахин оролдоно уу.');
  }).finally(() => { pending = undefined; });
  return pending;
}
