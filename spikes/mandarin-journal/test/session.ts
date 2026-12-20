import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { openJournal } from '../journal.ts';
import { catalogue, demoFriend, demoTutor } from '../practice.ts';
import { newSession, type Purpose, type Session } from '../session.ts';
import type { TurnContext } from '../tutor.ts';

export const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
export type Journal = ReturnType<typeof openJournal>;
export async function settle(j: Journal) {
  for (let i = 0; i < 150 && j.busy(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(j.busy(), false, 'background work should finish');
}
export function sandbox() {
  const folder = mkdtempSync(join(tmpdir(), 'journal-session-'));
  return { path: join(folder, 'journal.db'), done: () => rmSync(folder, { recursive: true, force: true }) };
}
/** The persisted practice fields that session fixtures inspect and change between actions. */
export type Stored = {
  practice: {
    mode: string;
    cards: { id: string; answer: string; targets?: string[]; purpose: Purpose; teaching?: unknown[] }[];
    session: Session;
    wordLapses?: { variants: { prompt: string }[] }[];
  };
  pending: unknown[];
};
export function body(path: string, change?: (b: Stored) => void): Stored {
  const db = new DatabaseSync(path);
  try {
    const row = db.prepare('SELECT practice, pending FROM practice_state WHERE id=1').get()!;
    const parsed: Stored = { practice: JSON.parse(String(row.practice)), pending: JSON.parse(String(row.pending)) };
    if (change) {
      change(parsed);
      db.prepare('UPDATE practice_state SET practice=?, pending=?, revision=revision+1 WHERE id=1')
        .run(JSON.stringify(parsed.practice), JSON.stringify(parsed.pending));
    }
    return parsed;
  } finally {
    db.close();
  }
}

export function wrapPractice(j: Journal) {
  const session = j.get().practice.session;
  assert.ok(session);
  return j.act({ id: randomUUID(), type: 'wrapPractice', sessionId: session.id });
}

/** Move through the fixture using the reference reply for incidental cards. */
export async function finishFixtureCard(j: Journal, path: string) {
  const card = j.get().practice.card!;
  if (card.kind === 'lesson') await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
  else if (card.kind === 'refresh') await j.act({ id: randomUUID(), type: 'refreshChoice', cardId: card.id, choice: 'remembered' });
  else if (card.kind === 'reminder') await answerAndNext(j, "I've got this");
  else if (card.kind === 'read') {
    await j.act({ id: randomUUID(), type: 'reveal', cardId: card.id });
    await answerAndNext(j, 'Knew it');
  } else await answerAndNext(j, body(path).practice.cards.find(c => c.id === card.id)!.answer);
  await settle(j);
}

export async function answerAndNext(j: Journal, answer: string) {
  const card = j.get().practice.card!;
  await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer });
  return j.act({ id: randomUUID(), type: 'next', cardId: card.id });
}

export function legacyLesson(path: string, spacer = catalogue[0]) {
  const lesson = { ...catalogue[0], kind: 'lesson', id: randomUUID(), purpose: 'teach',
    prompt: '透透气', targets: ['透透气'], answer: '透透气', explanation: 'Get some fresh air.' };
  const spacers = [1,2].map(i => ({ ...spacer, id: randomUUID(), prompt: spacer.prompt + ' ' + i }));
  body(path, b => Object.assign(b.practice, { started: true, mode: 'Daily mix', index: 0,
    cards: [lesson, ...spacers], result: null, session: newSession(new Date()) }));
  return lesson;
}
