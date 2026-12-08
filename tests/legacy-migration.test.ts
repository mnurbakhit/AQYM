import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
if(process.env.A2U_TEST_DATABASE!=='disposable'||!process.env.DATABASE_URL)throw new Error('Disposable database required');
const url=new URL(process.env.DATABASE_URL);
if(url.hostname!=='127.0.0.1'||url.pathname!=='/a2u_test'||process.env.SQL_HOST)throw new Error('Refuse non-test database');
const schema='a2u_legacy_test';
process.env.A2U_DB_SCHEMA=schema;
process.env.A2U_MIGRATE_LEGACY_PG='true';
const basePool=new pg.Pool({connectionString:process.env.DATABASE_URL});
const {ensureMigrationsApplied,getMigrationStatus}=await import('../src/db/migrations.ts');
const {getPool,closePool}=await import('../src/db/index.ts');
const {registerUser}=await import('../serverStore.ts');
const {decryptSecret}=await import('../serverCrypto.ts');
test('exact legacy seven-table shape upgrades without losing user/workflow/credential/settings',async()=>{
 const c=await basePool.connect();
 try{
   await c.query('CREATE SCHEMA '+schema);
   await c.query('SET search_path TO '+schema);
   await c.query(`
CREATE TABLE a2u_users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,role TEXT NOT NULL,status TEXT NOT NULL,data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE a2u_workspaces(user_id TEXT PRIMARY KEY,workflows JSONB NOT NULL DEFAULT '[]',credentials JSONB NOT NULL DEFAULT '[]',executions JSONB NOT NULL DEFAULT '[]',logs JSONB NOT NULL DEFAULT '[]',last_schedule_run_at JSONB NOT NULL DEFAULT '{}',usage JSONB NOT NULL DEFAULT '{}',updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE a2u_support_tickets(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,status TEXT NOT NULL,data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE a2u_billing_orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,mode TEXT NOT NULL,data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE a2u_payment_connections(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,data JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE a2u_audit_logs(id TEXT PRIMARY KEY,timestamp TIMESTAMPTZ NOT NULL,actor_email TEXT NOT NULL,action TEXT NOT NULL,data JSONB NOT NULL);
CREATE TABLE a2u_kv_state(key TEXT PRIMARY KEY,value JSONB NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
`);
   await c.query("INSERT INTO a2u_users(id,email,role,status,data) VALUES('legacy-user','legacy@example.invalid','member','active',$1::jsonb)",[JSON.stringify({name:'Legacy',passwordHash:'fixture-hash',salt:'fixture-salt',preferredLocale:'en'})]);
   await c.query("INSERT INTO a2u_workspaces(user_id,workflows,credentials,executions,logs) VALUES('legacy-user',$1::jsonb,$2::jsonb,$3::jsonb,$4::jsonb)",[
      JSON.stringify([{id:'legacy-wf',name:'Legacy flow',active:false,nodes:[{id:'n1',type:'manual_trigger',name:'Start',position:{x:0,y:0}}],edges:[]}]),
      JSON.stringify([{id:'legacy-cred',name:'Credential',type:'bearer_token',value:'fixture-secret'}]),
      JSON.stringify([{id:'legacy-ex',workflowId:'legacy-wf',workflowName:'Legacy flow',status:'success',mode:'manual',nodeResults:{},executionOrder:[]}]),
      JSON.stringify([{id:'legacy-log',executionId:'legacy-ex',message:'preserved'}])]);
   await c.query("INSERT INTO a2u_kv_state(key,value) VALUES('platform_settings',$1::jsonb),('billing_settings','{}'),('translation_cache','{}')",[JSON.stringify({registrationEnabled:true,defaultLanguage:'en'})]);
   await c.query("INSERT INTO a2u_support_tickets VALUES('legacy-ticket','legacy-user','open',$1::jsonb,NOW())",[JSON.stringify({id:'legacy-ticket',ownerId:'legacy-user',subject:'Help',messages:[{id:'legacy-message',text:'Hello',author:'Legacy'}]})]);
   await c.query("INSERT INTO a2u_payment_connections VALUES('legacy-payment','legacy-user',$1::jsonb,NOW())",[JSON.stringify({name:'Legacy payment',gateway:'stripe',mode:'test',values:{test:'fixture'}})]);
 } finally { c.release();await basePool.end(); }
 try{
   await ensureMigrationsApplied();delete process.env.A2U_MIGRATE_LEGACY_PG;
   assert.equal((await getMigrationStatus()).latestVersion,6);
   const db=getPool();
   const user=(await db.query("SELECT name,password_hash,salt,preferred_locale FROM a2u_users WHERE id='legacy-user'")).rows[0];
   assert.deepEqual(user,{name:'Legacy',password_hash:'fixture-hash',salt:'fixture-salt',preferred_locale:'en'});
   assert.equal((await db.query("SELECT name FROM a2u_workflows WHERE id='legacy-wf'")).rows[0].name,'Legacy flow');
   assert.equal((await db.query("SELECT count(*)::int n FROM a2u_workflow_nodes WHERE workflow_id='legacy-wf'")).rows[0].n,1);
   const enc=(await db.query("SELECT encrypted_data FROM a2u_credentials WHERE id='legacy-cred'")).rows[0].encrypted_data;
   assert.equal(JSON.parse(decryptSecret(enc,'a2u:cred:legacy-user:legacy-cred')).value,'fixture-secret');
   assert.equal((await db.query("SELECT logs FROM a2u_executions WHERE id='legacy-ex'")).rows[0].logs[0].message,'preserved');
   assert.equal((await db.query("SELECT data FROM a2u_platform_settings WHERE id='default'")).rows[0].data.defaultLanguage,'en');
   assert.equal((await db.query("SELECT body FROM a2u_support_messages WHERE id='legacy-message'")).rows[0].body,'Hello');
   assert.equal((await db.query("SELECT owner_id FROM a2u_payment_connections WHERE id='legacy-payment'")).rows[0].owner_id,'legacy-user');
   const account=await registerUser('New Account','new@example.invalid','TestPassword-1234!');
   assert.ok('user' in account);
   assert.equal((await db.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema=$1 AND table_name LIKE 'a2u_pre_v4_backup_%'",[schema])).rows[0].n,7);
 } finally { await closePool(); }
});
