import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('./execute.mjs',import.meta.url));
function run(code,items=[{json:{n:2}}]) {
 const p=spawnSync(process.execPath,[script],{input:JSON.stringify({code,items}),encoding:'utf8',timeout:5000,maxBuffer:2*1024*1024});
 return {status:p.status,result:JSON.parse(p.stdout)};
}
test('transform',()=>assert.deepEqual(run('return items.map(i=>({json:{n:i.json.n*3}}))').result.items,[{json:{n:6}}]));
test('host globals absent',()=>assert.deepEqual(run('return [typeof process,typeof require,typeof fetch,typeof Deno]').result.items,['undefined','undefined','undefined','undefined']));
test('loop interrupted',()=>assert.equal(run('while(true) {}').status,1));
test('invalid result',()=>assert.equal(run('return 42').status,1));
test('stack exhaustion',()=>assert.equal(run('function f(){f()} f()').status,1));
test('oversized output',()=>assert.equal(run('return ["x".repeat(2000000)]').status,1));
