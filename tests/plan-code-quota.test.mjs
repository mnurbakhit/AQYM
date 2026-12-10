import test from 'node:test';
import assert from 'node:assert/strict';
import {planCodeAccess} from '../serverPlanCodeQuota.ts';
import {USAGE_PLAN_CATALOG,resolvePlanLimits} from '../src/data/usagePlans.ts';
test('all assigned plans include JS; no separate paid order required',()=>{
 for(const plan of USAGE_PLAN_CATALOG)assert.deepEqual(planCodeAccess({plan:plan.id},{}),{planId:plan.id,dailyLimit:plan.limits.dailyExecutionsLimit});
 const free=USAGE_PLAN_CATALOG[0];
 const legacy={...free,limits:{...free.limits,dailyJavaScriptExecutionsLimit:0,dailyExecutionsLimit:17}};
 assert.equal(planCodeAccess({plan:'free'},{customPlans:[legacy]}).dailyLimit,17);
 assert.equal(planCodeAccess({plan:'free',custom_limits:{dailyJavaScriptExecutionsLimit:3}},{}).dailyLimit,3);
 assert.equal(resolvePlanLimits('free',{dailyJavaScriptExecutionsLimit:3}).dailyJavaScriptExecutionsLimit,3);
 assert.equal(planCodeAccess({plan:'pro',custom_limits:{dailyJavaScriptExecutionsLimit:200000}},{}).dailyLimit,100000);
 assert.equal(planCodeAccess({plan:'removed'},{removedPlanIds:['removed']}).planId,'free');
});
