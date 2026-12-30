import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { schemaStatus } from './config.ts';

const revision = z.string().regex(/^[0-9a-f]{40}$/);
export const commit = revision.safeParse(process.env.JOURNAL_IMAGE_COMMIT).data ?? null;
const started_at = new Date(performance.timeOrigin).toISOString();

const reply = z.strictObject({
  key: z.uuid(),
  commit: revision.nullable(),
  started_at: z.iso.datetime({ precision: 3 }),
});
type Reply = z.infer<typeof reply>;

// Worker side. Never send a status notification through account discovery.
export async function answerStatus(pool: Pool, key?: string) {
  if (z.uuid().safeParse(key).success) {
    await pool.query("select pg_notify('journal_status_reply', $1)", [JSON.stringify({ key, commit, started_at })]);
  }
}

// Web side. Only a fresh, matching reply counts. During a rollout the first
// worker to respond wins, even if another worker is running a newer image.
const pending = new Map<string, (value: Reply) => void>();
export function receiveStatus(payload: string) {
  let value: unknown;
  try { value = JSON.parse(payload); } catch { return; }
  const result = reply.safeParse(value);
  if (result.success) pending.get(result.data.key)?.(result.data);
}

async function probeWorker(pool: Pool) {
  const key = randomUUID();
  let resolve!: (reply: Reply | null) => void;
  const promise = new Promise<Reply | null>(done => { resolve = done; });
  pending.set(key, resolve);
  const timer = setTimeout(resolve, 2000, null);
  try {
    void pool.query("select pg_notify('journal_status', $1)", [key]).catch(() => resolve(null));
    return await promise;
  } finally {
    clearTimeout(timer);
    pending.delete(key);
  }
}

export async function deploymentStatus(pool: Pool, { schema, compatible }: Awaited<ReturnType<typeof schemaStatus>>) {
  const worker = await probeWorker(pool);
  return {
    version: 1,
    healthy: compatible && worker !== null,
    schema,
    components: [
      { name: 'web', commit, healthy: compatible, deployed_at: null, started_at },
      { name: 'worker', commit: worker?.commit ?? null, healthy: worker !== null,
        deployed_at: null, started_at: worker?.started_at ?? null },
    ],
  };
}
