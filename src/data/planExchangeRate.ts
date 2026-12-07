export interface PlanExchangeRate {
  mntPerUsd: number;
  date: string;
}

export function convertPlanPrice(amount: number, currency: 'USD' | 'MNT', rate: number) {
  if (currency === 'USD') {
    return { monthlyPriceUsd: amount, priceMnt: amount > 0 ? Math.max(10, Math.round(amount * rate)) : undefined };
  }
  return { monthlyPriceUsd: amount > 0 ? Math.max(0.01, Math.round(amount / rate * 100) / 100) : 0, priceMnt: amount || undefined };
}
