import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_WORKFLOWS } from '../src/data/starterWorkflows.ts';
import { instantiateWorkflow } from '../src/utils/workflowIdentity.ts';
import { createWorkflowSyncTracker } from '../src/utils/workspaceSync.ts';
const a={id:'user-a',name:'A',email:'a@example.invalid'};
const b={id:'user-b',name:'B',email:'b@example.invalid'};
test('starter and template instances are independent inactive drafts',()=>{
  const x=STARTER_WORKFLOWS.map(s=>instantiateWorkflow(s,a));
  const y=STARTER_WORKFLOWS.map(s=>instantiateWorkflow(s,b));
  assert.equal(new Set([...x,...y].map(w=>w.id)).size,x.length+y.length);
  assert.ok([...x,...y].every(w=>/^wf_[0-9a-f-]{36}$/.test(w.id)&&!w.active&&!w.version));
  assert.equal(x[0].createdByUserId,a.id);assert.equal(y[0].createdByUserId,b.id);
  x[0].nodes[0].name='changed';assert.notEqual(y[0].nodes[0].name,'changed');
  assert.notEqual(STARTER_WORKFLOWS[0].nodes[0].name,'changed');
  const hooks=arr=>arr.flatMap(w=>w.nodes.filter(n=>n.type==='webhook').map(n=>n.parameters.hookId));
  assert.equal(new Set([...hooks(x),...hooks(y)]).size,hooks(x).length+hooks(y).length);
});
test('import cannot preserve foreign identity, publication, webhook secret or resource links',()=>{
  const source={...STARTER_WORKFLOWS[0],id:'foreign',version:9,active:true,publishedVersion:3,publishedAt:'yesterday',createdByUserId:a.id,nodes:[
    {id:'hook',type:'webhook',name:'Hook',position:{x:0,y:0},parameters:{hookId:'shared',paymentWebhookSecret:'old'}},
    {id:'sub',type:'sub_workflow',name:'Sub',position:{x:1,y:0},parameters:{targetWorkflowId:'foreign',credentialId:'foreign-cred',connectionId:'foreign-pay'}}
  ]};
  const x=instantiateWorkflow(source,b);assert.notEqual(x.id,source.id);
  assert.equal(x.createdByUserId,b.id);assert.equal(x.active,false);assert.equal(x.version,undefined);assert.equal(x.publishedVersion,undefined);
  assert.notEqual(x.nodes[0].parameters.hookId,'shared');assert.equal(x.nodes[0].parameters.paymentWebhookSecret,undefined);
  assert.deepEqual(x.nodes[1].parameters,{targetWorkflowId:'',credentialId:'',connectionId:''});
  assert.equal(source.nodes[0].parameters.paymentWebhookSecret,'old');
});
test('sync sends only changed records and uses acknowledged own versions',()=>{
  const x={...instantiateWorkflow(STARTER_WORKFLOWS[0],a),version:1};
  const y={...instantiateWorkflow(STARTER_WORKFLOWS[1],a),version:4};
  const t=createWorkflowSyncTracker([x,y]);assert.deepEqual(t.prepare([x,y]),[]);
  const edited={...x,name:'edit 1'};
  const sent=t.prepare([edited,y]);assert.equal(sent.length,1);assert.equal(sent[0].version,1);
  t.acknowledge(sent,[{...edited,version:2},{...y,version:99}]);
  assert.deepEqual(t.prepare([edited,y]),[]);
  assert.equal(t.prepare([{...edited,name:'edit 2'}])[0].version,2);
  assert.equal(t.prepare([{...y,name:'edit y'}])[0].version,4);
});
test('sync rejects ambiguous acknowledgement and never resends a deleted record',()=>{
  const x={...instantiateWorkflow(STARTER_WORKFLOWS[0],a),version:1};
  const t=createWorkflowSyncTracker([x]),edited={...x,name:'edit'};
  assert.throws(()=>t.acknowledge(t.prepare([edited]),[{...edited,version:3}]),/not be confirmed/);
  assert.equal(t.prepare([edited])[0].version,1);
  t.remove(x.id);assert.deepEqual(t.prepare([edited]),[]);
  t.undoRemove(x.id);assert.equal(t.prepare([edited]).length,1);
});
