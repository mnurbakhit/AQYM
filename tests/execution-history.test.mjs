import test from 'node:test';import assert from 'node:assert/strict';
import {newestExecutions,executionTimestamp} from '../src/utils/executionHistory.ts';
test('historical failures are sorted by actual date not clock time',()=>{
 const rows=[{id:'old',workflowId:'w',startedAt:'2026-12-10T05:44:54Z',status:'error'},{id:'new',workflowId:'w',startedAt:'2026-12-11T02:47:13Z',status:'success'},{id:'other',workflowId:'x',startedAt:'2026-12-12T02:00:00Z',status:'success'}];
 assert.deepEqual(newestExecutions(rows,'w').map(x=>x.id),['new','old']);assert.equal(rows[0].id,'old');
 assert.equal(executionTimestamp(rows[0].startedAt),'2026-12-10 05:44:54 UTC');
});
