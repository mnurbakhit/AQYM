import test from 'node:test';
import assert from 'node:assert/strict';
import {freeRecipeAccess} from '../serverFreeRecipeQuota.ts';
import {USAGE_PLAN_CATALOG} from '../src/data/usagePlans.ts';
const free=USAGE_PLAN_CATALOG[0];
test('Free recipe budget follows configured free workflow quota, never an unpaid paid tier',()=>{
 assert.deepEqual(freeRecipeAccess({},{}),{planId:'free',dailyLimit:100});
 assert.deepEqual(freeRecipeAccess({plan:'enterprise'},{}),{planId:'free',dailyLimit:100});
 assert.equal(freeRecipeAccess({plan:'free',custom_limits:{dailyExecutionsLimit:7}},{}).dailyLimit,7);
 assert.equal(freeRecipeAccess({plan:'enterprise',custom_limits:{dailyExecutionsLimit:90000}},{}).dailyLimit,100);
 assert.equal(freeRecipeAccess({}, {customPlans:[{...free,limits:{...free.limits,dailyExecutionsLimit:13}}]}).dailyLimit,13);
 assert.equal(freeRecipeAccess({}, {customPlans:[{...free,limits:{...free.limits,dailyExecutionsLimit:0}}]}),null);
 assert.equal(freeRecipeAccess({custom_limits:{dailyExecutionsLimit:200000}},{}).dailyLimit,100000);
});
