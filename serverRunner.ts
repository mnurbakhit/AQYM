// Trusted-staging runner bridge. Never accept a destination or token from request payloads.
let active = 0;
export function runnerConfigured(): boolean {
  return process.env.A2U_JS_RUNNER_ENABLED === 'true' &&
    process.env.A2U_RUNNER_MODE === 'trusted-staging' &&
    Boolean(process.env.A2U_ISOLATED_JS_RUNNER_URL?.trim()) &&
    (process.env.A2U_ISOLATED_JS_RUNNER_TOKEN?.trim().length ?? 0) >= 32;
}
export async function executeTrustedCode(code: unknown, items: unknown, signal?: AbortSignal): Promise<unknown[]> {
  if (!runnerConfigured()) throw new Error('JavaScript runner is disabled.');
  if (typeof code !== 'string' || Buffer.byteLength(code) > 32768 || !Array.isArray(items)) throw new Error('Invalid code or items.');
  const url = new URL(process.env.A2U_ISOLATED_JS_RUNNER_URL!);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/execute' ||
      !(url.protocol === 'https:' || url.href === 'http://a2u-runner:3200/execute')) {
    throw new Error('Invalid administrator-configured runner endpoint.');
  }
  const payload = JSON.stringify({code,items});
  if (Buffer.byteLength(payload) > 1024*1024) throw new Error('Runner input limit exceeded.');
  if (active >= 2) throw new Error('Runner busy.');
  active++;
  try {
    const timeout = AbortSignal.timeout(3500);
    const response = await fetch(url,{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.A2U_ISOLATED_JS_RUNNER_TOKEN!.trim()},
      body:payload,signal:signal?AbortSignal.any([timeout,signal]):timeout});
    if (!response.ok || !response.body) throw new Error('Runner execution failed.');
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1024*1024+4096) { await reader.cancel(); throw new Error('Runner output limit exceeded.'); }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Array.isArray(result.items)) throw new Error('Invalid runner output.');
    return result.items;
  } finally { active--; }
}
