/**
 * A2U Independent Durable Background Worker Process
 * Runs in container `a2u-worker` alongside `a2u-app` and `a2u-scheduler`.
 * Claims queued jobs atomically from PostgreSQL (`a2u_execution_jobs`) using
 * `FOR UPDATE SKIP LOCKED`, enforces per-workspace concurrency & job leases,
 * executes workflows with timeouts & retries, and drains gracefully on SIGTERM/SIGINT.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  flushPersistenceStore,
  initPersistenceStore,
  isPostgresActive,
  processExecutionQueueBatch,
} from '../serverStore.ts';

const POLL_MS = Math.max(1000, Number(process.env.A2U_WORKER_POLL_MS) || 3000);
const BATCH_LIMIT = Math.max(1, Math.min(20, Number(process.env.A2U_WORKER_BATCH_LIMIT) || 5));
const MAX_PER_WORKSPACE = Math.max(1, Math.min(10, Number(process.env.A2U_WORKER_MAX_PER_WORKSPACE) || 2));
const JOB_TIMEOUT_MS = Math.max(5000, Number(process.env.A2U_WORKER_JOB_TIMEOUT_MS) || 60_000);
const WORKER_ID = `worker_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;

let stopping = false;
let activeBatchPromise: Promise<number> | null = null;

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string, meta?: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'a2u-worker',
      workerId: WORKER_ID,
      level,
      msg,
      ...(meta ?? {}),
    })
  );
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function runLoop() {
  await initPersistenceStore();
  if (!isPostgresActive()) {
    log('ERROR', 'PostgreSQL persistence is not active; worker cannot claim durable jobs.');
    process.exit(1);
  }
  log('INFO', 'A2U durable PostgreSQL worker started', {
    pollMs: POLL_MS,
    batchLimit: BATCH_LIMIT,
    maxPerWorkspace: MAX_PER_WORKSPACE,
    jobTimeoutMs: JOB_TIMEOUT_MS,
  });

  while (!stopping) {
    let processed = 0;
    try {
      activeBatchPromise = processExecutionQueueBatch(WORKER_ID, getGeminiClient, {
        limit: BATCH_LIMIT,
        maxPerWorkspace: MAX_PER_WORKSPACE,
        timeoutMs: JOB_TIMEOUT_MS,
      });
      processed = await activeBatchPromise;
      if (processed > 0) {
        log('INFO', 'Processed execution job batch', { processed });
      }
    } catch (err) {
      log('ERROR', 'Execution queue batch error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      activeBatchPromise = null;
    }

    if (stopping) break;
    // Poll immediately when a full batch was processed; otherwise wait POLL_MS
    const waitMs = processed >= BATCH_LIMIT ? 250 : POLL_MS;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  log('INFO', 'A2U worker exited cleanly');
}

function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log('INFO', `Received ${signal}, draining active A2U worker batch...`);
  Promise.resolve(activeBatchPromise)
    .catch(() => undefined)
    .then(() => flushPersistenceStore())
    .catch(() => undefined)
    .finally(() => process.exit(0));
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

runLoop().catch((err) => {
  log('ERROR', 'Worker fatal error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
