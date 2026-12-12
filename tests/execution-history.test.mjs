import test from 'node:test';import assert from 'node:assert/strict';
import {newestExecutions,executionTimestamp,laterSuccessfulNodeRun,isJavaScriptRuntimePolicyError} from '../src/utils/executionHistory.ts';
test('historical failures are sorted by actual date not clock time',()=>{
 const rows=[{id:'old',workflowId:'w',startedAt:'2026-12-10T05:44:54Z',status:'error'},{id:'new',workflowId:'w',startedAt:'2026-12-11T02:47:13Z',status:'success'},{id:'other',workflowId:'x',startedAt:'2026-12-12T02:00:00Z',status:'success'}];
 assert.deepEqual(newestExecutions(rows,'w').map(x=>x.id),['new','old']);assert.equal(rows[0].id,'old');
 assert.equal(executionTimestamp(rows[0].startedAt),'2026-12-10 05:44:54 UTC');
});

test('later recovery requires same workflow, mode, exact node and strictly newer timestamp',()=>{
 const old={id:'old',workflowId:'w',mode:'manual',startedAt:'2026-12-10T05:44:54Z',status:'error',nodeResults:{code:{status:'error'}}};
 const success={...old,id:'new',startedAt:'2026-12-11T02:47:13Z',status:'success',nodeResults:{code:{status:'success'}}};
 const others=[{...success,id:'foreign',workflowId:'x'},{...success,id:'schedule',mode:'schedule'},{...success,id:'skipped',nodeResults:{code:{status:'skipped'}}},{...success,id:'missing',nodeResults:{}},{...success,id:'same-time',startedAt:old.startedAt},{...success,id:'bad-date',startedAt:'invalid'}];
 assert.equal(laterSuccessfulNodeRun([old,...others],old,'code'),undefined);
 assert.equal(laterSuccessfulNodeRun([old,...others,success],old,'code')?.id,'new');
 assert.equal(old.status,'error');assert.equal(old.nodeResults.code.status,'error');
});
test('legacy runtime errors are not code errors and arbitrary error text remains untouched',()=>{
 for(const msg of ['An active verified paid Usage Plan is required for custom JavaScript execution. The built-in Invoice Aging Report manual test is available within your plan quota.','Dedicated JavaScript Runner is not configured. The built-in Invoice Aging Report manual test is available within your plan quota.','Format Heartbeat Check: Dedicated JavaScript Runner is not configured.','JavaScript Code nodes are currently disabled by the Super Admin.','JavaScript execution is not granted to this workspace. Contact the Super Admin'])assert.equal(isJavaScriptRuntimePolicyError(msg),true);
 assert.equal(isJavaScriptRuntimePolicyError('TypeError: items.map is not a function'),false);
 assert.equal(isJavaScriptRuntimePolicyError(undefined),false);
});
