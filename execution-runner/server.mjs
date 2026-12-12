import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const token = process.env.A2U_ISOLATED_JS_RUNNER_TOKEN || '';
const mode=process.env.A2U_RUNNER_MODE;
const paid=mode==='paid-isolated';
if(token.length<32||(!paid&&mode!=='trusted-staging'))throw Error('Explicit runner mode and strong token required');
function paidTls(){
  if(process.env.A2U_RUNNER_DEDICATED_HOST_APPROVED!=='true'||process.getuid?.()===0)throw Error('Dedicated non-root runner required');
  // Refuse unlimited or missing cgroup v2 limits. Namespace must expose the container's own cgroup.
  const read=name=>fs.readFileSync('/sys/fs/cgroup/'+name,'utf8').trim();
  const memory=Number(read('memory.max')),pids=Number(read('pids.max'));
  const [quota,period]=read('cpu.max').split(' ').map(Number);
  if(!Number.isFinite(memory)||memory<=0||memory>536870912||!Number.isFinite(pids)||pids<=0||pids>64||
     !Number.isFinite(quota)||!Number.isFinite(period)||quota<=0||period<=0||quota/period>2||read('memory.swap.max')!=='0')throw Error('Bounded cgroup v2 CPU/memory/swap/PID limits required');
  return {ca:fs.readFileSync(process.env.RUNNER_CLIENT_CA_FILE),cert:fs.readFileSync(process.env.RUNNER_TLS_CERT_FILE),key:fs.readFileSync(process.env.RUNNER_TLS_KEY_FILE),requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.3'};
}
const tlsOptions=paid?paidTls():null;
const MAX = 1024 * 1024;
const CODE_MAX = 32768;
const TIMEOUT = 2500;
let active = 0;
let stopping = false;
function json(res, status, body) {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status, {'content-type':'application/json','cache-control':'no-store'});
  res.end(JSON.stringify(body));
}
function authorized(req) {
  const supplied = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer ' + token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
function execute(payload, res) {
  const child = spawn(process.execPath, ['--max-old-space-size=96', fileURLToPath(new URL('./execute.mjs', import.meta.url))], {
    env: {PATH:'/usr/bin:/bin',LANG:'C.UTF-8'}, stdio:['pipe','pipe','ignore']
  });
  let output = '';
  let done = false;
  let failure = null;
  const abort = (reason) => { failure ||= reason; child.kill('SIGKILL'); };
  const timer = setTimeout(() => abort('Execution timeout'), TIMEOUT);
  const finish = () => {
    if (done) return false;
    done = true; clearTimeout(timer); active--; return true;
  };
  res.on('close', () => { if (!done) abort('Client disconnected'); });
  child.stdout.on('data', chunk => {
    if (failure) return;
    output += chunk;
    if (Buffer.byteLength(output) > MAX + 4096) abort('Output too large');
  });
  child.stdin.on('error', () => abort('Execution input failed'));
  child.on('error', () => { if (finish()) json(res,503,{error:'Runner unavailable'}); });
  child.on('close', code => {
    if (!finish()) return;
    if (failure || code !== 0) return json(res,422,{error:failure || 'Execution failed'});
    try {
      const result = JSON.parse(output);
      if (!Array.isArray(result.items)) throw new Error();
      json(res,200,{items:result.items});
    } catch { json(res,422,{error:'Invalid execution result'}); }
  });
  child.stdin.end(payload);
}
const handle = async (req,res) => {
  if(paid&&!req.socket.authorized){req.destroy();return;}
  if (!authorized(req)) { req.resume(); return json(res,401,{error:'Unauthorized'}); }
  if (req.method === 'GET' && req.url === '/health') return json(res,200,{ok:true,mode,active});
  if (req.method !== 'POST' || req.url !== '/execute') { req.resume(); return json(res,404,{error:'Not found'}); }
  if (stopping) { req.resume(); return json(res,503,{error:'Runner stopping'}); }
  if (active >= 2) { req.resume(); return json(res,429,{error:'Runner busy'}); }
  active++;
  let handedOff = false;
  const bodyTimer=setTimeout(()=>req.destroy(),2000);
  try {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res,415,{error:'JSON required'});
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX) { json(res,413,{error:'Input too large'}); req.destroy(); return; }
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof body.code !== 'string' || Buffer.byteLength(body.code) > CODE_MAX || !Array.isArray(body.items)) return json(res,400,{error:'Invalid code or items'});
    if(req.destroyed && !req.complete || res.destroyed)return;
    handedOff = true;
    execute(JSON.stringify({code:body.code,items:body.items}),res);
  } catch { json(res,400,{error:'Invalid request'}); }
  finally { clearTimeout(bodyTimer); if (!handedOff) active--; }
};
const server=paid?https.createServer({...tlsOptions,maxHeaderSize:8192},handle):http.createServer({maxHeaderSize:8192},handle);
server.requestTimeout = 5000;
server.headersTimeout = 3000;
server.maxConnections = 32;
server.listen(Number(process.env.PORT || 3200), process.env.RUNNER_HOST || '127.0.0.1');

// PID 1 must explicitly handle termination. Existing bounded jobs may finish.
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 10000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
