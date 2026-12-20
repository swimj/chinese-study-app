import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';
import type { Original, Interpretation } from './capture.ts';
import { claim, finish, loadInput } from './storage/jobs.ts';
import { AccessDenied, queue, type WorkerScope } from './storage/transaction.ts';

export async function stub({ note, jpeg }: Original): Promise<Interpretation> {
  return { author: 'journal-stub/v1', result: JSON.stringify({
    note, imageSha256: jpeg && createHash('sha256').update(jpeg).digest('hex'),
  }) };
}

export async function workOnce(pool: Pool, scope: WorkerScope, interpret = stub) {
  try {
    const job = await claim(pool, scope);
    if (!job) return false;
    const input = await loadInput(pool, job);
    if (!input) return false;
    let reply: Interpretation | null;
    try {
      reply = await interpret({ note: input.note, jpeg: input.jpeg });
    } catch {
      reply = null;
    }
    return await finish(pool, job, input.fingerprint, reply);
  } catch (error) {
    if (error instanceof AccessDenied) return false;
    throw error;
  }
}

export async function runWorker(pool: Pool, signal: AbortSignal) {
  while (!signal.aborted) {
    let busy = false;
    for (const scope of await queue(pool)) {
      if (signal.aborted) return;
      if (await workOnce(pool, scope)) busy = true;
    }
    if (!busy) await delay(250);
  }
}
