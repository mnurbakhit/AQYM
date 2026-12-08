import { getQuickJS } from 'quickjs-emscripten';
const MAX = 1024 * 1024;
let raw = '';
try {
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (Buffer.byteLength(raw) > MAX + 65536) throw new Error('Input too large');
  }
  const input = JSON.parse(raw);
  if (typeof input.code !== 'string' || !Array.isArray(input.items)) throw new Error('Invalid request');
  const engine = await getQuickJS();
  const rt = engine.newRuntime();
  rt.setMemoryLimit(32 * 1024 * 1024);
  rt.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + 1800;
  rt.setInterruptHandler(() => Date.now() > deadline);
  const vm = rt.newContext();
  try {
    const items = JSON.stringify(input.items);
    const source = 'JSON.stringify((function(items, $input, $now) { "use strict";\n' +
      input.code + '\n})(' + items + ', {all: () => ' + items + ', first: () => (' + items + ')[0], item: (' + items + ')[0]}, ' +
      JSON.stringify(new Date().toISOString()) + '))';
    const result = vm.evalCode(source, 'workflow.js');
    if (result.error) {
      result.error.dispose();
      throw new Error('JavaScript execution failed or exceeded limits');
    }
    let output;
    try {
      output = vm.getString(result.value);
      if (Buffer.byteLength(output) > MAX) throw new Error('Output too large');
    } finally { result.value.dispose(); }
    const parsed = JSON.parse(output);
    if (!Array.isArray(parsed)) throw new Error('Code must return an array');
    process.stdout.write(JSON.stringify({items:parsed}));
  } finally { vm.dispose(); rt.dispose(); }
} catch {
  process.stdout.write(JSON.stringify({error:'Execution rejected, failed, or exceeded limits'}));
  process.exitCode = 1;
}
