import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';
import type { Original, Interpretation } from './capture.ts';
import { claim, finish, loadGrowth, loadInput, loadReply, reserveCall } from './storage/jobs.ts';
import { AccessDenied, queue, type WorkerScope } from './storage/transaction.ts';
import { stage } from './stages.ts';
import type { Reply, ReplyInput } from './storage/reply-worker.ts';
import type { replyProvider, Measurement } from './provider.ts';
import { grow } from './reader.ts';

export async function stub({ note, jpeg }: Original): Promise<Interpretation> {
  return { author: 'journal-stub/v1', result: JSON.stringify({
    note, imageSha256: jpeg && createHash('sha256').update(jpeg).digest('hex'),
  }) };
}

export async function replyStub(input: ReplyInput): Promise<Reply> {
  return { reply: input.kind === 'quick' ? '嗯，我在听。你接着说。' :
    'Test reply · I can discuss this piece. Saving and practice are unavailable here.', action: null };
}

type Respond = (input: ReplyInput, signal: AbortSignal) => Promise<Reply>;
type Replies = Respond | Exclude<ReturnType<typeof replyProvider>, string>;
type Interpret = (input: Original, signal: AbortSignal) => Promise<Interpretation>;

// Leave time within the 30-second lease to record the attempt. Cancellation
// is cooperative, so also stop waiting for a caller that ignores the signal.
// Only the winner reaches finish(), including when a late call succeeds.
async function callOnce<T>(call: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      resolve(null);
      controller.abort();
    }, 5000);
  });
  try {
    return await Promise.race([timeout, call(controller.signal)]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function workOnce(pool: Pool, scope: WorkerScope, interpret: Interpret = stub, respond?: Replies, stop?: AbortSignal) {
  try {
    const repliesOn = typeof respond === 'function' || (respond?.enabled() ?? false);
    const job = await claim(pool, scope, repliesOn);
    if (!job) return false;
    if (job.kind === 'reply') {
      await stage('reply.claimed', scope.learnerId);
      const row = await loadReply(pool, job);
      if (!row) return false;
      await stage('reply.dispatch', scope.learnerId, row.input);
      if (!respond) throw new Error('Claimed reply while off');
      let reply: Reply | null;
      let measurement: Measurement | undefined;
      if (typeof respond === 'function') {
        reply = await callOnce(signal => respond(row.input, signal));
      } else {
        const { model, send } = respond.prepare(row.input);
        if (stop?.aborted || !respond.enabled() || !await reserveCall(pool, job, model)) return false;
        if (stop?.aborted || !respond.enabled()) return false;
        ({ answer: reply, measurement } = await send());
      }
      await stage('reply.replied', scope.learnerId);
      const published = await finish(pool, job, row.fingerprint, reply, measurement);
      await stage(published ? 'reply.committed' : 'reply.discarded', scope.learnerId);
      return published;
    }
    if (job.kind === 'grow') {
      await stage('grow.claimed', scope.learnerId);
      const row = await loadGrowth(pool, job);
      if (!row) return false;
      const { fingerprint, ...input } = row;
      await stage('grow.dispatch', scope.learnerId, input);
      const label = grow(input);
      await stage('grow.reply', scope.learnerId);
      const published = await finish(pool, job, fingerprint, label);
      await stage(published ? 'grow.committed' : 'grow.discarded', scope.learnerId);
      return published;
    }
    const input = await loadInput(pool, job);
    if (!input) return false;
    await stage('interpret.dispatch', scope.learnerId, { note: input.note, jpeg: input.jpeg });
    const reply = await callOnce(signal => interpret({ note: input.note, jpeg: input.jpeg }, signal));
    return await finish(pool, job, input.fingerprint, reply);
  } catch (error) {
    if (error instanceof AccessDenied) return false;
    throw error;
  }
}

export async function runWorker(pool: Pool, signal: AbortSignal, interpret: Interpret = stub, respond?: Replies) {
  // Keep polling and heartbeating while slow calls run. Never start two
  // concurrent tasks for one learner here. The database fences other workers.
  const active = new Map<string, Promise<void>>();
  let last = '';
  let backoff = 250;
  let nextHeartbeat = 0;
  while (!signal.aborted) {
    let scopes: WorkerScope[];
    try {
      scopes = await queue(pool);
      if (performance.now() >= nextHeartbeat) {
        await pool.query('select journal.worker_polled()');
        nextHeartbeat = performance.now() + 15_000;
      }
      backoff = 250;
    } catch {
      console.warn('Journal worker queue unavailable. Retrying.');
      await delay(backoff, undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
      });
      backoff = Math.min(5000, backoff * 2);
      continue;
    }

    const start = scopes.findIndex(s => s.learnerId > last);
    for (let i = 0; i < scopes.length && !signal.aborted; i++) {
      const scope = scopes[(Math.max(0, start) + i) % scopes.length];
      if (active.has(scope.learnerId)) continue;
      if (active.size >= 4) {
        await Promise.race([...active.values(), delay(250)]);
        if (active.size >= 4 || signal.aborted) break;
      }
      last = scope.learnerId;
      const task = workOnce(pool, scope, interpret, respond, signal)
        .then(() => {}, () => {
          // On uncertain commits leave recovery to the lease rules.
          console.warn('Journal worker job error. Continuing with the next learner.');
        })
        .finally(() => active.delete(scope.learnerId));
      active.set(scope.learnerId, task);
    }
    if (!signal.aborted) await delay(250);
  }
  await Promise.all(active.values());
}
