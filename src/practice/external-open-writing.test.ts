import '../../test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { demoTutor } from './practice.ts';
import { eventById } from '../storage/record.ts';
import type { TurnContext } from '../tutor/tutor.ts';
import { capture, fixture, material, settle } from '../../test/external-triage.ts';

test('a writing exercise and its feedback retain the original external source', async t => {
  const calls: TurnContext[] = [];
  const { journal, db } = fixture(t, async ctx => {
    if (ctx.openWriting && ctx.source || ctx.trigger === 'answer') calls.push(ctx);
    return demoTutor(ctx);
  });
  const exerciseSource = capture(material, { difficulty: 'Following the condition and its consequence.' });
  await journal.act(exerciseSource);
  await settle(journal);
  await journal.curate();
  const started = await journal.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  const card = started.practice.card;
  assert.equal(card?.kind, 'open');
  assert.match(card.prompt, /要是雨停了/);
  assert.equal(card.externalNoteId, exerciseSource.id);
  assert.equal(card.readingOrigin, undefined);
  const answerId = randomUUID();
  await journal.act({ type: 'answer', id: answerId, cardId: card.id, answer: '我下班以后才有空。' });
  assert.equal(calls[0].difficulty, exerciseSource.difficulty);
  assert.equal(calls[0].source, material);
  assert.equal(JSON.parse(calls.find(c => c.trigger === 'answer')!.source).source, material);
  assert.equal(journal.get().attempts.at(-1)?.card.source, material);
  assert.deepEqual(eventById(db, answerId)?.targets, []);
  assert.equal(eventById(db, answerId)?.context.externalNoteId, exerciseSource.id);
});
