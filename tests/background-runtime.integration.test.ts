import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw Error('Disposable database required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw Error('Refuse non-test database');
const {getPool,closePool}=await import('../src/db/index.ts');
const {ensureMigrationsApplied}=await import('../src/db/migrations.ts');
const {registerUser,saveSingleWorkflow,updatePlatformSettings,runSchedulerTickNow,processExecutionQueueBatch}=await import('../serverStore.ts');
test('maintenance blocks dispatch; independent scheduler and worker persist one execution',async()=>{
 await ensureMigrationsApplied();
 const pool=getPool();
 try{
  // Shared CI database contains fixtures from earlier regression tests; disable only disposable schedules.
  await pool.query('UPDATE a2u_schedules SET active=false');
  const r=await registerUser('Background Test','bg-'+crypto.randomUUID()+'@example.invalid','TestPassword-1234!');
  assert.ok('user' in r);
  const id='wf_'+crypto.randomUUID();
  await saveSingleWorkflow(r.user.id,{id,name:'Background regression',description:'test',active:true,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),nodes:[{id:'timer',name:'Schedule',type:'schedule',position:{x:0,y:0},parameters:{intervalValue:1,intervalUnit:'minutes'}}],edges:[]});
  await updatePlatformSettings('ci-admin@example.invalid',{maintenanceMode:true,realtimeSchedulerEnabled:true});
  assert.equal(await runSchedulerTickNow(()=>null,'ci-scheduler'),0);
  assert.equal(await processExecutionQueueBatch('ci-worker',()=>null),0);
  await updatePlatformSettings('ci-admin@example.invalid',{maintenanceMode:false});
  assert.equal(await runSchedulerTickNow(()=>null,'ci-scheduler'),1);
  assert.equal(await runSchedulerTickNow(()=>null,'ci-scheduler-2'),0);
  // Force another due interval while the first job is still outstanding.
  await pool.query('UPDATE a2u_schedules SET next_run_at=NOW() WHERE workflow_id=$1',[id]);
  const parallel=await Promise.all([runSchedulerTickNow(()=>null,'ci-parallel-a'),runSchedulerTickNow(()=>null,'ci-parallel-b')]);
  assert.deepEqual(parallel,[0,0]);
  const pending=await pool.query("SELECT count(*)::int AS count FROM a2u_execution_jobs WHERE workflow_id=$1 AND status IN ('queued','running')",[id]);
  assert.equal(pending.rows[0].count,1);
  assert.equal(await processExecutionQueueBatch('ci-worker',()=>null),1);
  assert.equal(await processExecutionQueueBatch('ci-worker-2',()=>null),0);
  const rows=await pool.query('SELECT status,execution_id FROM a2u_execution_jobs WHERE workflow_id=$1',[id]);
  assert.equal(rows.rowCount,1);assert.equal(rows.rows[0].status,'completed');
  const record=await pool.query('SELECT status,workspace_user_id FROM a2u_executions WHERE id=$1',[rows.rows[0].execution_id]);
  assert.equal(record.rows[0].status,'success');assert.equal(record.rows[0].workspace_user_id,r.user.id);
  // Free plan must not enqueue again immediately even if the stored interval is 15s.
  await pool.query("UPDATE a2u_schedules SET interval_ms=15000,next_run_at=NOW() WHERE workflow_id=$1",[id]);
  assert.equal(await runSchedulerTickNow(()=>null,'ci-plan-floor'),0);
  const floor=await pool.query('SELECT EXTRACT(EPOCH FROM (next_run_at-last_run_at))::int AS seconds FROM a2u_schedules WHERE workflow_id=$1',[id]);
  assert.ok(floor.rows[0].seconds>=300);

 }finally{await closePool()}
});
