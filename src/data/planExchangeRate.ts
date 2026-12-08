export interface PlanExchangeRate {
  mntPerUsd: number;
  date: string;
  source?: string;
  updatedAt?: string;
}

export function convertUsdToMnt(usd: number, rate: number): number {
  if (!Number.isFinite(usd) || usd <= 0 || !Number.isFinite(rate) || rate <= 0) return 0;
  return Math.max(10, Math.round(usd * rate));
}

export function convertMntToUsd(mnt: number, rate: number): number {
  if (!Number.isFinite(mnt) || mnt <= 0 || !Number.isFinite(rate) || rate <= 0) return 0;
  return Math.max(0.01, Math.round((mnt / rate) * 100) / 100);
}

export function convertPlanPrice(amount: number, currency: 'USD' | 'MNT', rate: number) {
  if (currency === 'USD') {
    return { monthlyPriceUsd: amount, priceMnt: amount > 0 ? convertUsdToMnt(amount, rate) : undefined };
  }
  return { monthlyPriceUsd: amount > 0 ? convertMntToUsd(amount, rate) : 0, priceMnt: amount || undefined };
}
