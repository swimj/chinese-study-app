import { recordOldReminder, reminder, reminderDeck } from '../../test/legacy-reminders.ts';
import { demo, fixture, idle, start, type Journal } from '../../test/curation.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openJournal } from '../../journal.ts';
import { seedFinishedSession } from '../../test/queued.ts';
import { GRADUATION_VERSION } from './lifecycle.ts';
import { catalogue, demoTutor, practiceHistoryByForm } from './practice.ts';
import { addJudgment, appendEvent, events, upsertTarget } from '../storage/record.ts';

const quietForm = '屠龙之技';
const encounter = 'I came across 屠龙之技 in a literary footnote.';

async function dailyMix(j: Journal) {
  await j.curate();
  await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await idle(j);
  return j.get().practice.card;
}

async function freshDailyMix(j: Journal, record: DatabaseSync) {
  seedFinishedSession(record);
  return dailyMix(j);
}

test('a teaching receipt alone never fills an opening', async t => {
  const { j, db: record } = fixture(t, demo);
  await idle(j);
  await j.act({ id: randomUUID(), type: 'capture', text: quietForm, context: encounter });
  await idle(j);
  const reply = j.get().tutor.at(-1)!;
  assert.ok(reply.id && reply.text.includes(quietForm));
  assert.equal(await dailyMix(j), null, 'the unseen explanation is not teaching');
  assert.equal(j.get().practice.done, true);

  const receipt = { kind: 'tutor' as const, id: reply.id };
  assert.equal(j.confirmDisplay([receipt]), 1);
  assert.equal(j.confirmDisplay([receipt]), 0, 'a second display does not create new evidence');
  assert.equal(await freshDailyMix(j, record), null);
  assert.equal(record.prepare('SELECT 1 FROM curation_preparations').get(), undefined);
});

test('a due recall comes first and the newly taught word’s read check preserves its schedule', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-24T12:00:00Z') });
  const form = '值得';
  const { j, db: record } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    if (ctx.practiceWord?.title !== form) return { reply: '', action: null };
    return { reply: '', action: { kind: 'practice', title: 'Recall', detail: 'Review this expression.', exercise: {
      kind: 'recall', prompt: 'Be worth doing.', answer: form, choices: [], accepted: [], explanation: 'Use 值得.',
    } } };
  } });
  await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'UTC' });
  await j.act({ id: randomUUID(), type: 'addWord', text: form });
  await idle(j);
  assert.equal(j.priority().find(row => row.target.form === form)?.purpose, 'teach');

  // A previous lesson and same-day recall leave a scheduled recall for tomorrow.
  const lessonAt = '2026-11-24T12:10:00.000Z';
  const recallAt = '2026-11-24T12:15:00.000Z';
  const earlierRecallId = randomUUID();
  appendEvent(record, { id: randomUUID(), at: lessonAt, kind: 'lesson', surface: 'practice', text: '', targets: [form],
    context: { graduation: { policy: 'B', version: GRADUATION_VERSION } } });
  appendEvent(record, { id: earlierRecallId, at: recallAt, kind: 'answer', surface: 'practice', text: form,
    targets: [form], context: { kind: 'recall', stage: 'first' } });
  addJudgment(record, { id: randomUUID(), at: recallAt, eventId: earlierRecallId, source: 'rule:recall-v1',
    body: { correct: true, targets: [form] } });

  t.mock.timers.setTime(Date.parse('2026-11-25T12:00:00Z'));
  assert.equal(j.priority()[0]?.stage, 'scheduled');
  const recall = await dailyMix(j);
  assert.ok(recall?.kind === 'recall');
  assert.equal(recall.purpose, 'settle');
  const answered = await j.act({ id: randomUUID(), type: 'answer', cardId: recall.id, answer: form });
  assert.equal(answered.practice.result?.correct, true);
  await j.act({ id: randomUUID(), type: 'next', cardId: recall.id });
  await idle(j);

  const nextDue = new Date('2026-11-28T12:00:00Z');
  const priority = j.priority(nextDue);
  assert.equal(priority.find(row => row.target.form === form)?.life?.clean, 1);
  assert.equal(j.priority().find(row => row.target.form === form), undefined);
  assert.equal(await freshDailyMix(j, record), null, 'a clean review alone cannot trigger a read check');
  appendEvent(record, { kind: 'answer', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
    targets: [form], text: "Didn't know", context: { kind: 'read', recognition: 'not_known', meaning: priority[0].target.gloss } });
  const read = await freshDailyMix(j, record);
  assert.ok(read?.kind === 'read');
  assert.equal(read.readCheck?.form, form);
  assert.equal(read.readCheck.context, undefined, 'the lesson has no recorded encounter sentence');
  await j.act({ id: randomUUID(), type: 'reveal', cardId: read.id });
  await j.act({ id: randomUUID(), type: 'answer', cardId: read.id, answer: "Didn't know" });
  await idle(j);
  assert.equal(j.priority().find(row => row.target.form === form), undefined);
  assert.deepEqual(j.priority(nextDue), priority, 'recognition changes neither priority nor lifecycle when the recall is due');
  // A later session can offer a missed word, but a known word rests.
  await j.act({ id: randomUUID(), type: 'next', cardId: read.id });
  const again = await freshDailyMix(j, record);
  assert.ok(again?.kind === 'read');
  await j.act({ id: randomUUID(), type: 'reveal', cardId: again.id });
  await j.act({ id: randomUUID(), type: 'answer', cardId: again.id, answer: 'Knew it' });
  await j.act({ id: randomUUID(), type: 'next', cardId: again.id });
  assert.equal(await freshDailyMix(j, record), null);
  assert.deepEqual(j.priority(nextDue), priority);
});

test('upgrade retires unanswered reminders once and preserves an earlier linked response', async t => {
  const { j, db, path } = fixture(t, demo);
  for (const [form, gloss] of Object.entries({ 车票: 'Ticket', 机场: 'Airport', 出口: 'Exit' }))
    upsertTarget(db, { form, gloss, origin: 'noticed', at: new Date().toISOString() });
  await idle(j);
  j.close();
  const rows = db.prepare("SELECT decision FROM curation_preparations WHERE status='ready'").all();
  assert.equal(rows.length, 3);
  const [shown, ready, writing] = rows.map(row => String(row.decision));
  const old = recordOldReminder(db);
  const before = events(db);
  const rejected = JSON.stringify([{ outcome: 'rejected', reason: 'Incomplete', reminderDraft: { headline: 'Earlier' } }]);
  db.prepare("UPDATE curation_preparations SET status='assigned', card=? WHERE decision=?")
    .run(JSON.stringify(reminder('shown', shown)), shown);
  db.prepare('UPDATE curation_preparations SET card=? WHERE decision=?')
    .run(JSON.stringify(reminder('ready', ready)), ready);
  db.prepare(`UPDATE curation_preparations SET status='selected',card=NULL,attempts=?,
    plan=json_set(plan,'$.group.introduction','reminder') WHERE decision=?`).run(rejected, writing);
  db.prepare('UPDATE practice_state SET practice=?, pending=?').run(
    JSON.stringify(reminderDeck(shown)), JSON.stringify([reminder('parked')]));

  const check = async () => {
    const resumed = openJournal(path, { ...demo, compare: async () => [] });
    try {
      await idle(resumed);
      const view = resumed.get();
      assert.equal(view.practice.card?.id, catalogue[0].id);
      assert.equal(view.practice.session?.finished, 0);
      assert.equal(view.practice.session?.ready, 0);
      await assert.rejects(resumed.act({ id: randomUUID(), type: 'answer', answer: 'Good reminder', cardId: 'shown' }),
        /This exercise changed/);
      assert.deepEqual(events(db), before);
      assert.deepEqual(view.attempts.map(a => a.id), [old.id]);
      assert.deepEqual(resumed.getAttempt(old.id)?.attempt.card.reminder, old.card.reminder);
      assert.equal(resumed.getAttempt(old.id)?.attempt.answer, old.answer);
      assert.deepEqual(practiceHistoryByForm(events(db)).get('报刊亭')?.map(e => e.id), [old.id]);
      const state = db.prepare('SELECT practice,pending,revision FROM practice_state').get()!;
      assert.equal(state.pending, '[]');
      assert.deepEqual(JSON.parse(String(state.practice)).cards, [catalogue[0]]);
      const stock = db.prepare('SELECT decision,status,at,attempts FROM curation_preparations').all();
      assert.deepEqual(stock.map(row => row.status), Array(3).fill('invalidated'));
      assert.equal(stock.find(row => row.decision === writing)?.attempts, rejected);
      return { state, stock };
    } finally { resumed.close(); }
  };
  const first = await check();
  assert.deepEqual(await check(), first);
  // An older process finishing its model call cannot publish through its own connection.
  db.prepare("UPDATE curation_preparations SET status='ready',card=? WHERE decision=?")
    .run(JSON.stringify(reminder('late')), writing);
  assert.equal(db.prepare("SELECT 1 FROM curation_preparations WHERE status='ready'").get(), undefined);
});

test('a request bound to a retired reminder returns for an exercise without a failure notice', async t => {
  const { j, db, path } = fixture(t, demo);
  await j.act({ type: 'tutor', id: randomUUID(), surface: 'home', source: '', message: 'Queue practice for 有所.' });
  await idle(j);
  j.close();
  const { decision } = db.prepare('SELECT decision FROM practice_requests').get()!;
  db.prepare('UPDATE curation_preparations SET card=? WHERE decision=?').run(JSON.stringify(reminder('old')), decision);
  const resumed = openJournal(path, demo);
  t.after(() => resumed.close());
  await idle(resumed);
  assert.equal((await start(resumed)).practice.card?.kind, 'recall');
  assert.notEqual(db.prepare('SELECT decision FROM practice_requests').get()?.decision, decision);
  assert.ok(!resumed.get().activity.some(a => a.text.includes('Couldn’t prepare')));
});
