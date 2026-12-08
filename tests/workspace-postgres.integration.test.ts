import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw new Error('Disposable database required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw new Error('Tests refuse non-test database');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied}=await import('../src/db/migrations.ts');
const {registerUser,ensureStarterWorkspace,saveSingleWorkflow,syncUserWorkspace,getOrCreateWorkspace}=await import('../serverStore.ts');
const {repoDeleteWorkflowExplicit}=await import('../serverPostgres.ts');
const {STARTER_WORKFLOWS}=await import('../src/data/starterWorkflows.ts');
test('legacy starter IDs, two new workspaces, concurrent bootstrap, stale writes and ownership',async()=>{
 await ensureMigrationsApplied();
 try{
  const make=async()=>{const r=await registerUser('Workspace Test','workspace-'+crypto.randomUUID()+'@example.invalid','DisposablePassword-123!');assert.ok('user' in r);return r.user;};
  const a=await make(),b=await make(),c=await make();
  // Reproduce the deployed legacy account with the original globally fixed starter IDs.
  await saveSingleWorkflow(a.id,{...STARTER_WORKFLOWS[0],active:false});
  const old=await ensureStarterWorkspace(a.id);assert.equal(old.workflows.length,1);
  assert.equal(old.workflows[0].id,STARTER_WORKFLOWS[0].id);
  const [b1,b2,c1]=await Promise.all([ensureStarterWorkspace(b.id),ensureStarterWorkspace(b.id),ensureStarterWorkspace(c.id)]);
  const ids=(w:typeof b1)=>w.workflows.map(x=>x.id).sort();
  assert.deepEqual(ids(b1),ids(b2));assert.equal(b1.workflows.length,STARTER_WORKFLOWS.length);
  assert.equal(new Set([...ids(old),...ids(b1),...ids(c1)]).size,1+b1.workflows.length+c1.workflows.length);
  assert.ok(b1.workflows.every(w=>w.createdByUserId===b.id&&w.active===false&&w.version===1));
  const victim=old.workflows[0],mine=b1.workflows[0];
  await assert.rejects(saveSingleWorkflow(b.id,{...victim,name:'forbidden'},victim.version),/another workspace/);
  await assert.rejects(syncUserWorkspace(b.id,{workflows:[{...victim,name:'forbidden'}]}),/another workspace/);
  const saved=await saveSingleWorkflow(b.id,{...mine,name:'saved'},mine.version);
  assert.equal(saved.version,2);
  await assert.rejects(saveSingleWorkflow(b.id,{...mine,name:'stale'},mine.version),/updated elsewhere/);
  await assert.rejects(saveSingleWorkflow(b.id,{...mine,name:'unversioned'}),/updated elsewhere/);
  assert.equal(await repoDeleteWorkflowExplicit(b.id,victim.id),false);
  assert.equal(await repoDeleteWorkflowExplicit(b.id,mine.id),true);
  await assert.rejects(saveSingleWorkflow(b.id,{...saved,name:'resurrection'},saved.version),/deleted/);
  const own=(await getOrCreateWorkspace(b.id)).workflows[0];
  const record={id:'ex_'+crypto.randomUUID(),workflowId:victim.id,workflowName:victim.name,mode:'manual' as const,status:'success' as const,startedAt:new Date().toISOString(),durationMs:1,nodeResults:{},executionOrder:[]};
  await syncUserWorkspace(b.id,{executions:[record]});
  assert.equal((await getPool().query('SELECT id FROM a2u_executions WHERE id=$1',[record.id])).rowCount,0);
  // Race the same execution id from two owners; exactly one can insert steps.
  const step={nodeId:'n',nodeName:'Node',nodeType:'code',status:'success' as const,startedAt:new Date().toISOString(),durationMs:1,inputItems:[],outputByHandle:{main:[{json:{owner:'a'}}]}};
  await Promise.all([
   syncUserWorkspace(a.id,{executions:[{...record,nodeResults:{n:step}}]}),
   syncUserWorkspace(b.id,{executions:[{...record,workflowId:own.id,workflowName:own.name,nodeResults:{n:{...step,outputByHandle:{main:[{json:{owner:'b'}}]}}}}]})
  ]);
  const rows=await getPool().query('SELECT e.workspace_user_id owner,s.workspace_user_id step_owner FROM a2u_executions e JOIN a2u_execution_steps s ON s.execution_id=e.id WHERE e.id=$1',[record.id]);
  assert.equal(rows.rowCount,1);assert.equal(rows.rows[0].owner,rows.rows[0].step_owner);
  assert.equal((await getOrCreateWorkspace(a.id)).workflows[0].name,victim.name);
 }finally{await closePool()}
});
