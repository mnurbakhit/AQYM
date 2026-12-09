import type { BillingOrder } from './src/data/billing.ts';
import { paidJavaScriptLimit } from './src/data/usagePlans.ts';

export type PaidOrderRow = { id: string; user_id: string; mode: string; status: string; plan_id: string | null; amount_minor: number | null; paid_at: string | Date | null; code_revoked_at?: string | Date | null; data: BillingOrder };
export type PaidCodeEntitlement = { orderId:string; planId:string; dailyLimit:number; expiresAt:string };

/** Only platform-owned, verified live paid receipts can grant code access. Never trust effective user.plan. */
export function paidCodeEntitlement(rows: PaidOrderRow[], userId: string, now = Date.now()): PaidCodeEntitlement | null {
  for (const row of rows) {
    const order = row.data;
    if (!order || row.user_id!==userId || order.userId!==userId || row.id!==order.id ||
      row.mode!=='live' || order.mode!=='live' || row.status!=='paid' || row.code_revoked_at ||
      !row.paid_at || !order.paidAt || typeof order.paymentId!=='string' || !order.paymentId.trim() ||
      order.connectionId || !['stripe','paypal','qpay','hipay'].includes(order.gateway) ||
      !order.plan || !order.plan.limits || row.plan_id!==order.plan.id || order.plan.id==='free' ||
      !(order.plan.monthlyPriceUsd>0) || !Number.isSafeInteger(row.amount_minor) ||
      (row.amount_minor ?? 0)<=0 || row.amount_minor!==order.amountCents) continue;
    const start=Date.parse(order.accessStartsAt||''), end=Date.parse(order.accessExpiresAt||'');
    const paid=Date.parse(order.paidAt), persisted=Date.parse(String(row.paid_at instanceof Date?row.paid_at.toISOString():row.paid_at));
    if (!Number.isFinite(paid)||!Number.isFinite(persisted)||paid>now||persisted>now||!(start<=now&&end>now)) continue;
    return {orderId:row.id,planId:order.plan.id,dailyLimit:paidJavaScriptLimit(order.plan),expiresAt:new Date(end).toISOString()};
  }
  return null;
}
