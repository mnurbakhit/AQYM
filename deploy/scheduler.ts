/**
 * A2U Independent Workflow Scheduler Process
 * Runs in container `a2u-scheduler` when `A2U_DISABLE_INLINE_SCHEDULER=true` on `a2u-app`.
 * Uses PostgreSQL row-level locking (`FOR UPDATE SKIP LOCKED`) in `a2u_schedules`
 * to enqueue scheduled and verified payment runs idempotently into `a2u_execution_jobs`.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  flushPersistenceStore,
  initPersistenceStore,
  isPostgresActive,
  runSchedulerTickNow,
} from '../serverStore.ts';

const TICK_MS = Math.max(2000, Number(process.env.A2U_SCHEDULER_TICK_MS) || 5000);
const SCHEDULER_ID = `sched_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;

let stopping = false;
let activeTickPromise: Promise<number> | null = null;

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string, meta?: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'a2u-scheduler',
      schedulerId: SCHEDULER_ID,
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
    log('ERROR', 'PostgreSQL persistence is not active; scheduler cannot acquire locks.');
    process.exit(1);
  }
  log('INFO', 'A2U independent PostgreSQL scheduler started', {
    tickMs: TICK_MS,
    inlineWorkerDisabled: process.env.A2U_DISABLE_INLINE_WORKER === 'true',
  });

  while (!stopping) {
    try {
      activeTickPromise = runSchedulerTickNow(getGeminiClient, SCHEDULER_ID);
      const enqueued = await activeTickPromise;
      if (enqueued > 0) {
        log('INFO', 'Enqueued scheduled workflow jobs', { enqueued });
      }
    } catch (err) {
      log('ERROR', 'Scheduler tick failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      activeTickPromise = null;
    }

    if (stopping) break;
    await new Promise((resolve) => setTimeout(resolve, TICK_MS));
  }

  log('INFO', 'A2U scheduler exited cleanly');
}

function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log('INFO', `Received ${signal}, draining active scheduler tick...`);
  Promise.resolve(activeTickPromise)
    .catch(() => undefined)
    .then(() => flushPersistenceStore())
    .catch(() => undefined)
    .finally(() => process.exit(0));
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

runLoop().catch((err) => {
  log('ERROR', 'Scheduler startup failed', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
