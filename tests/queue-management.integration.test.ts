import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw Error('Disposable database required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw Error('Refuse non-test database');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied}=await import('../src/db/migrations.ts');
const {registerUser,saveSingleWorkflow,updatePlatformSettings,runSchedulerTickNow,processExecutionQueueBatch}=await import('../serverStore.ts');

test('queue metadata is owner-only; cancellation is atomic and retains idempotency',async()=>{
 await ensureMigrationsApplied();
 const pool=getPool();
 try{
  const {enqueueExecutionJob,listWorkspaceQueue,cancelWorkspaceQueuedJob,claimExecutionJobs}=await import('../serverQueue.ts');
  const make=async()=>{const r=await registerUser('Queue Test','queue-'+crypto.randomUUID()+'@example.invalid','TestPassword-1234!');assert.ok('user' in r);return r.user.id;};
  const a=await make(),b=await make();
  const wf='wf_'+crypto.randomUUID(),key='ci:'+crypto.randomUUID();
  const first=await enqueueExecutionJob({workspaceUserId:a,workflowId:wf,mode:'webhook',idempotencyKey:key,payload:{secret:'private-payload-marker'}});
  assert.ok(first.jobId);
  const own=await listWorkspaceQueue(a,wf);assert.equal(own.length,1);assert.equal(own[0].cancellable,true);
  assert.ok(!JSON.stringify(own).includes('private-payload-marker'));assert.ok(!JSON.stringify(own).includes(key));
  assert.deepEqual(await listWorkspaceQueue(b,wf),[]);
  assert.equal(await cancelWorkspaceQueuedJob(b,first.jobId),'not_found');
  assert.equal(await cancelWorkspaceQueuedJob(a,first.jobId),'cancelled');
  assert.equal(await cancelWorkspaceQueuedJob(a,first.jobId),'cancelled');
  assert.equal((await listWorkspaceQueue(a,wf))[0].status,'cancelled');
  assert.equal((await enqueueExecutionJob({workspaceUserId:a,workflowId:wf,mode:'webhook',idempotencyKey:key})).enqueued,false);
  const next=await enqueueExecutionJob({workspaceUserId:a,workflowId:wf,mode:'manual'});
  assert.ok(next.jobId);
  // Set the new job as oldest due fixture to make claim deterministic without altering other tenants.
  await pool.query("UPDATE a2u_execution_jobs SET run_after='2000-01-01' WHERE id=$1",[next.jobId]);
  const [cancelled,claimed]=await Promise.all([cancelWorkspaceQueuedJob(a,next.jobId),claimExecutionJobs('ci-race-worker',1,2,90)]);
  const didClaim=claimed.some(j=>j.id===next.jobId);
  assert.equal(didClaim,cancelled==='not_cancellable');
  assert.equal(claimed.some(j=>j.id===first.jobId),false);
  if(didClaim)assert.equal(await cancelWorkspaceQueuedJob(a,next.jobId),'not_cancellable');
  await pool.query("DELETE FROM a2u_users WHERE id=ANY($1::text[])",[[a,b]]);
 }finally{await closePool();}
});
