import {ensureMigrationsApplied,getMigrationStatus} from './src/db/migrations.ts';
import {getPool,closePool} from './src/db/index.ts';
const role=process.env.A2U_DB_USER||'a2u_app';
if(!/^[a-z_][a-z0-9_]{0,62}$/.test(role)||role==='a2u_db_admin')throw new Error('Invalid runtime role');
try{
  await ensureMigrationsApplied();
  const status=await getMigrationStatus();
  if(!status.ready)throw new Error('Migration not ready');
  const pool=getPool();
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`);
    await client.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO "${role}"`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE ON a2u_schema_migrations FROM "${role}"`);
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO "${role}"`);
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO "${role}"`);
    await client.query('COMMIT');
  }catch(err){await client.query('ROLLBACK');throw err;}finally{client.release();}
  console.log('Dedicated A2U schema ready; runtime role granted without DDL or superuser privileges.');
}finally{await closePool();}
