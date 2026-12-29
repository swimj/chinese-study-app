import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { QueuedCard, State } from '../src/journal.ts';
import { catalogue } from '../src/practice/practice.ts';
import { appendEvent } from '../src/storage/record.ts';
import { newSession } from '../src/practice/session.ts';

export function reminder(id: string, decision?: string) {
  return {
    id, kind: 'reminder', purpose: 'remind', source: '', prompt: 'An old newsstand',
    reminder: { pieceId: 'saved', form: '报刊亭', meaning: 'A kiosk selling newspapers.' },
    choices: ['Good reminder', "I've got this"], answer: '', explanation: '',
    ...(decision && { curation: { decision, forms: ['报刊亭'] } }),
  } satisfies QueuedCard;
}

export function reminderDeck(decision?: string) {
  return {
    started: true, mode: 'Daily mix', index: 0, result: null, session: newSession(new Date()),
    cards: [reminder('shown', decision), reminder('queued'), catalogue[0]],
  } satisfies State['practice'];
}

export function recordOldReminder(db: DatabaseSync) {
  const card = reminder(randomUUID());
  const attempt: State['attempts'][number] = {
    id: randomUUID(), card, answer: 'Good reminder', result: { correct: null, feedback: '' },
  };
  appendEvent(db, { id: attempt.id, at: '2026-01-15T12:00:00.000Z', kind: 'reminder',
    surface: 'practice', ref: card.id, text: attempt.answer, context: { ...card.reminder, headline: card.prompt } });
  db.prepare('INSERT INTO practice_attempts(id,body) VALUES(?,?)').run(attempt.id, JSON.stringify(attempt));
  return attempt;
}
