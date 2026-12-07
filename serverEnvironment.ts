import crypto from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { BillingError } from './serverPaymentHttp.ts';

const envFile = path.resolve('.env');

// Callers validate and allowlist keys and values before persisting them.
export function saveServerEnvironment(updates: ReadonlyMap<string, string>) {
  const tempFile = `${envFile}.${crypto.randomUUID()}.tmp`;
  try {
    const existing = fs.lstatSync(envFile, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw new Error('Unsupported environment file');
    const previous = existing ? fs.readFileSync(envFile, 'utf8') : '';
    const newline = previous.includes('\r\n') ? '\r\n' : '\n';
    let next = previous;
    for (const [key, value] of updates) {
      // Keep the rest of the environment file verbatim, including comments and multiline values.
      const assignment = new RegExp(
        `^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*(?:=|:[ \\t]+)[ \\t]*(?:"(?:\\\\"|[^"])*"|'(?:\\\\'|[^'])*'|\`(?:\\\\\`|[^\`])*\`|[^#\\r\\n]*)[ \\t]*`, 'gm'
      );
      const line = `${key}=${value}`;
      if (assignment.test(next)) next = next.replace(assignment, () => line + ' ');
      else next += `${next && !next.endsWith('\n') ? newline : ''}${line}${newline}`;
    }
    const parsed = dotenv.parse(next);
    const previousValues = dotenv.parse(previous);
    if ([...updates].some(([key, value]) => parsed[key] !== value) ||
        Object.entries(previousValues).some(([key, value]) => !updates.has(key) && parsed[key] !== value)) {
      throw new Error('Could not preserve environment settings');
    }
    fs.writeFileSync(tempFile, next, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(tempFile, envFile);
  } catch {
    try { fs.unlinkSync(tempFile); } catch { /* missing or already renamed */ }
    throw new BillingError(503, 'Could not update the server .env file. Check that the AQYM server can write to it.');
  }

  for (const [key, value] of updates) process.env[key] = value;
}
