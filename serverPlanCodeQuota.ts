import {USAGE_PLAN_CATALOG,resolvePlanLimits,planJavaScriptLimit} from './src/data/usagePlans.ts';
import type {PlanLimits,UsagePlanDefinition} from './src/types/workflow.ts';
import {paidCodeEntitlement,type PaidOrderRow} from './serverPaidCodeEntitlement.ts';
export type PlanCodeAccount={plan?:string|null;custom_limits?:Partial<PlanLimits>|null};
export type PlanCodeSettings={customPlans?:UsagePlanDefinition[];removedPlanIds?:string[]};
export type PlanCodeAccess={planId:string;dailyLimit:number;expiresAt?:string};
/** Code is included in every assigned plan, not a separate purchase.
 * A currently valid paid receipt supplies purchased capacity; revoked, expired
 * and test receipts cannot elevate it. Admin-assigned tiers are authoritative.
 */
export function planCodeAccess(user:PlanCodeAccount,settings:PlanCodeSettings,orders:PaidOrderRow[]=[],userId='',now=Date.now()):PlanCodeAccess|null{
 const paid=paidCodeEntitlement(orders,userId,now);
 if(paid)return {planId:paid.planId,dailyLimit:paid.dailyLimit,expiresAt:paid.expiresAt};
 const plans=new Map(USAGE_PLAN_CATALOG.map(p=>[p.id,p]));
 for(const plan of settings.customPlans??[])plans.set(plan.id,plan);
 for(const id of settings.removedPlanIds??[])plans.delete(id);
 const plan=[...plans.values()].find(p=>p.id===user.plan)??[...plans.values()].find(p=>p.id==='free'&&p.monthlyPriceUsd===0)??[...plans.values()].find(p=>p.monthlyPriceUsd===0)??USAGE_PLAN_CATALOG[0];
 const limits=resolvePlanLimits(plan.id,user.custom_limits??undefined,[plan]);
 const dailyLimit=planJavaScriptLimit(limits);
 return dailyLimit>0?{planId:plan.id,dailyLimit}:null;
}
