import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createActivity } from '../src/activity/activity.ts';
import { openJournal } from '../src/journal.ts';
import { demoFriend, demoTutor } from '../src/practice/practice.ts';

export type Journal = ReturnType<typeof openJournal>;
export type Backend = NonNullable<Parameters<typeof openJournal>[1]>;
export const demo: Backend = {
  mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => demoTutor(ctx),
};
export const start = (j: Journal) => j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
export async function idle(j: Journal) {
  for (let i = 0; i < 200 && j.busy(); i++) await turn();
  assert.ok(!j.busy(), 'background work finished');
}
export function fixture(t: TestContext, backend: Backend) {
  const root = mkdtempSync(join(tmpdir(), 'journal-worker-'));
  const path = join(root, 'copy.sqlite');
  const activity = createActivity(new DatabaseSync(path));
  const j = openJournal(path, backend, activity);
  const db = new DatabaseSync(path);
  t.after(() => { j.close(); activity.db.close(); db.close(); rmSync(root, { recursive: true }); });
  return { path, j, db, activity };
}
