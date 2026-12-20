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

type Interpret = (input: Original, signal: AbortSignal) => Promise<Interpretation>;

// Leave time within the 30-second lease to record the attempt. Cancellation
// is cooperative, so also stop waiting for a caller that ignores the signal.
// Only the winner reaches finish(), including when a late call succeeds.
async function interpretOnce(interpret: Interpret, input: Original) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      resolve(null);
      controller.abort();
    }, 5000);
  });
  try {
    return await Promise.race([timeout, interpret(input, controller.signal)]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function workOnce(pool: Pool, scope: WorkerScope, interpret: Interpret = stub) {
  try {
    const job = await claim(pool, scope);
    if (!job) return false;
    const input = await loadInput(pool, job);
    if (!input) return false;
    const reply = await interpretOnce(interpret, { note: input.note, jpeg: input.jpeg });
    return await finish(pool, job, input.fingerprint, reply);
  } catch (error) {
    if (error instanceof AccessDenied) return false;
    throw error;
  }
}

export async function runWorker(pool: Pool, signal: AbortSignal, interpret: Interpret = stub) {
  let backoff = 250;
  while (!signal.aborted) {
    let scopes: WorkerScope[];
    try {
      scopes = await queue(pool);
      backoff = 250;
    } catch {
      console.warn('Journal worker queue unavailable. Retrying.');
      await delay(backoff, undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
      });
      backoff = Math.min(5000, backoff * 2);
      continue;
    }

    let busy = false;
    for (const scope of scopes) {
      if (signal.aborted) return;
      try {
        if (await workOnce(pool, scope, interpret)) busy = true;
      } catch {
        // Never assume whether a failed commit took effect. A surviving
        // claim will be recovered by the lease rules on a later round.
        console.warn('Journal worker job error. Continuing with the next learner.');
      }
    }
    if (!busy && !signal.aborted) await delay(250);
  }
}
