import { USAGE_PLAN_CATALOG } from './src/data/usagePlans.ts';
import type { UsagePlanDefinition } from './src/data/usagePlans.ts';

export type FreeRecipeAccount = { plan?:string|null; custom_limits?:{dailyExecutionsLimit?:unknown}|null };
type PlanSettings = {customPlans?:UsagePlanDefinition[];removedPlanIds?:string[]};
export type FreeRecipeAccess = {planId:string;dailyLimit:number};

/** Fixed, non-interpreted manual calculations only. A paid-looking account
 * without a verified receipt cannot obtain paid code capacity. */
export function freeRecipeAccess(user:FreeRecipeAccount,settings:PlanSettings):FreeRecipeAccess|null {
  const plans=new Map(USAGE_PLAN_CATALOG.map(p=>[p.id,p]));
  for(const plan of settings.customPlans??[]) plans.set(plan.id,plan);
  for(const id of settings.removedPlanIds??[]) plans.delete(id);
  const free=[...plans.values()].filter(p=>p.monthlyPriceUsd===0);
  const assigned=free.find(p=>p.id===user.plan);
  const plan=assigned??free.find(p=>p.id==='free')??free[0]??USAGE_PLAN_CATALOG[0];
  // Use the existing workflow-run ceiling, not the zero custom-JS entitlement.
  // Honor explicit per-account overrides only for the actual free plan.
  const override=(!user.plan||assigned)?user.custom_limits?.dailyExecutionsLimit:undefined;
  const n=typeof override==='number'&&Number.isSafeInteger(override)&&override>0?override:plan.limits?.dailyExecutionsLimit;
  if(!Number.isSafeInteger(n)||n<=0)return null;
  return {planId:plan.id,dailyLimit:Math.min(n,100000)};
}
