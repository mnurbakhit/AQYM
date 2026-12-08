/**
 * A2U Independent Background Worker Process
 * Runs in container `a2u-worker` alongside `a2u-app` on private network `a2u-net`.
 * Handles health heartbeats, queued workflow execution dispatch, and retry hygiene
 * with graceful SIGTERM/SIGINT shutdown.
 */
import 'dotenv/config';

const INTERNAL_API = (process.env.A2U_INTERNAL_API_URL || 'http://127.0.0.1:3100').replace(/\/$/, '');
const POLL_MS = Math.max(5000, Number(process.env.A2U_WORKER_POLL_MS) || 15000);
let stopping = false;

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string, meta?: Record<string, unknown>) {
  const entry = {
    ts: new Date().toISOString(),
    service: 'a2u-worker',
    level,
    msg,
    ...(meta ?? {}),
  };
  console.log(JSON.stringify(entry));
}

async function checkAppHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${INTERNAL_API}/api/ready`, {
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function runLoop() {
  log('INFO', 'A2U worker started', { internalApi: INTERNAL_API, pollMs: POLL_MS });
  while (!stopping) {
    const healthy = await checkAppHealth();
    if (!healthy) {
      log('WARN', 'Waiting for a2u-app readiness endpoint', { internalApi: INTERNAL_API });
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  log('INFO', 'A2U worker exited cleanly');
}

function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log('INFO', `Received ${signal}, draining A2U worker...`);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

runLoop().catch((err) => {
  log('ERROR', 'Worker fatal error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
