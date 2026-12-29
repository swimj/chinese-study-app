import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { openJournal } from '../src/journal.ts';
import { demoFriend, demoTutor } from '../src/practice/practice.ts';

export type Journal = ReturnType<typeof openJournal>;
type Capture = Parameters<Journal['act']>[0] & { type: 'externalLearningMoment' };
type Backend = NonNullable<Parameters<typeof openJournal>[1]>;

const demo: Backend = {
  mode: 'demo',
  tutor: async ctx => demoTutor(ctx),
  friend: async ctx => demoFriend(ctx),
};

export const material = 'I know all the words but lose track of which branch of a conditional applies.';
export const plainNote = 'Please remember that I like handwritten notes.';

export function capture(learnerQuote: string, extra: Partial<Capture> = {}): Capture {
  return {
    type: 'externalLearningMoment',
    id: randomUUID(),
    title: 'A moment from tutoring',
    forms: [],
    learnerQuote,
    difficulty: 'A point the learner wanted to revisit.',
    explicitSave: false,
    ...extra,
  };
}

export function fixture(t: TestContext, tutor: Backend['tutor'] = demo.tutor) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-external-triage-'));
  const path = join(dir, 'journal.db');
  const backend = { ...demo, tutor };
  let journal = openJournal(path, backend);
  const db = new DatabaseSync(path);
  t.after(() => {
    journal.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get journal() { return journal; },
    db,
    reopen() {
      journal.close();
      journal = openJournal(path, backend);
    },
  };
}

export async function settle(journal: Journal) {
  for (let attempt = 0; attempt < 150 && journal.busy(); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(journal.busy(), false, 'journal workers finished');
}

export function outcome(journal: Journal, noteId: string) {
  const note = journal.get().saved.find(piece => piece.id === noteId);
  assert.equal(note?.kind, 'Note');
  return note.triage;
}
