/**
 * A2U Independent Workflow Scheduler Process
 * Runs in container `a2u-scheduler` when `A2U_DISABLE_INLINE_SCHEDULER=true` on `a2u-app`.
 * Delegates directly to A2U's real-time server scheduler with structured JSON logging
 * and graceful SIGTERM/SIGINT shutdown.
 */
import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import {
  flushPersistenceStore,
  initPersistenceStore,
  startRealtimeBackgroundScheduler,
} from '../serverStore.ts';

function log(level: 'INFO' | 'WARN' | 'ERROR', msg: string, meta?: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'a2u-scheduler',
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

const keepAlive = setInterval(() => {
  // Keep event loop alive cleanly until SIGTERM/SIGINT
}, 60_000);

async function main() {
  await initPersistenceStore();
  log('INFO', 'A2U independent scheduler started');
  startRealtimeBackgroundScheduler(getGeminiClient);
}

function shutdown(signal: string) {
  log('INFO', `Received ${signal}, flushing DB writes and stopping A2U scheduler...`);
  clearInterval(keepAlive);
  void flushPersistenceStore()
    .catch(() => undefined)
    .finally(() => process.exit(0));
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main().catch((err) => {
  log('ERROR', 'Scheduler startup failed', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
