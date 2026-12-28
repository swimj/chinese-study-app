import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectCuration } from './curation-pool.ts';
import { decisions, instructions } from './curation-report.ts';
import { openJournal } from '../../journal.ts';
import { catalogue, demoTutor } from './practice.ts';
import { awaitingPreparation, recordRequest } from './practice-requests.ts';
import { appendEvent, events, upsertTarget } from '../storage/record.ts';
import { newSession } from './session.ts';
import { instructionsFor } from '../tutor/situations/index.ts';
import { demo, fixture, idle, start } from '../../test/curation.ts';
import { sandbox } from '../../test/session.ts';
import type { TurnContext } from '../tutor/tutor.ts';

const open = catalogue[3];
const ask = (form: string) => ({ id: form, type: 'tutor' as const, surface: 'home', source: '', message: 'Queue practice for ' + form + '.' });

test('material stays evidence without an everyday candidate, a writer or a substitute drill', async t => {
  let compared = false;
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    compared = true;
    assert.ok(input.candidates.every(c => c.material?.source !== ''));
    const line = input.candidates.find(c => c.observation)!;
    assert.ok(line.material?.source);
    return decisions(input, { additions: [{ members: [line.id], objectives: ['production'], introduction: 'direct',
      focus: 'Discuss the weekend', rationale: 'A new conversation', taughtAt: null }] });
  } });
  appendEvent(db, { id: 'weekend', at: new Date().toISOString(), text: '周末去散步。', kind: 'chat', surface: 'talk' });
  await idle(j);
  assert.ok(compared);
  assert.equal(db.prepare('SELECT failure FROM curation_passes').get()?.failure, null);
  assert.equal(db.prepare('SELECT 1 FROM curation_preparations').get(), undefined);
  assert.doesNotMatch(instructions, /open writing|everyday question/i);
  const writer = instructionsFor('practiceGen');
  assert.doesNotMatch(writer, /requestedOpenFormat|• open|choose express/);
  assert.match(writer, /about one line/);
  assert.match(writer, /blank one complete part/);
});

test('restart removes open stock, the current card, queued and parked writing without a learner event', async t => {
  const { j, db, path } = fixture(t, demo);
  await j.act(ask('有所'));
  await idle(j);
  const row = db.prepare("SELECT decision FROM curation_preparations WHERE status='ready'").get()!;
  j.close();
  const session = newSession(new Date());
  session.shownAt = '2020-01-01T00:00:00.000Z';
  const cards = [open, { ...open, id: 'later' }, catalogue[0]];
  const stored = JSON.stringify({ ...open, id: 'stock', purpose: 'requested' });
  db.prepare('UPDATE curation_preparations SET card=? WHERE decision=?').run(stored, row.decision);
  db.prepare('UPDATE practice_state SET practice=?,pending=?').run(
    JSON.stringify({ started: true, cards, session, index: 0, mode: 'Daily mix', result: null }),
    JSON.stringify([{ ...open, id: 'parked' }]));
  const before = events(db);
  const resumed = openJournal(path, demo);
  t.after(() => resumed.close());
  const current = resumed.get().practice;
  assert.equal(current.card?.id, catalogue[0].id);
  assert.equal(current.session?.finished, 0);
  assert.deepEqual(events(db), before);
  assert.deepEqual(resumed.get().attempts, []);
  const state = db.prepare('SELECT practice,pending FROM practice_state').get()!;
  assert.equal(state.pending, '[]');
  assert.notEqual(JSON.parse(String(state.practice)).session.shownAt, session.shownAt);
  const old = db.prepare('SELECT status,card FROM curation_preparations WHERE decision=?').get(row.decision)!;
  assert.equal(old.status, 'invalidated');
  assert.equal(old.card, stored);
  await idle(resumed);
  assert.equal(db.prepare("SELECT card->>'kind' k FROM practice_requests JOIN curation_preparations USING(decision)").get()?.k, 'recall');
});

test('an empty mix can refill, and even a late publication from an older connection stays retired', async t => {
  const { db, j, path } = fixture(t, demo);
  await idle(j);
  j.close();
  db.prepare('UPDATE practice_state SET practice=?').run(JSON.stringify({
    started: true, mode: 'Daily mix', cards: [open], session: newSession(new Date()), index: 0, result: null,
  }));
  const resumed = openJournal(path, demo);
  t.after(() => resumed.close());
  await idle(resumed);
  assert.equal(resumed.get().practice.session?.availability, 'empty');
  assert.deepEqual(events(db), []);
  upsertTarget(db, { form: '车票', gloss: 'Ticket', origin: 'noticed', at: new Date().toISOString() });
  await resumed.curate();
  db.prepare("UPDATE curation_preparations SET status='ready', card=?").run(JSON.stringify(open));
  assert.equal(db.prepare('SELECT status FROM curation_preparations').get()?.status, 'invalidated');
  await resumed.curate();
  assert.equal((await start(resumed)).practice.card?.kind, 'recall');
});

test('an interrupted requested draft retries with focused forms only, even if the writer returns open again', async t => {
  const { db, j, path } = fixture(t, demo);
  for (const word of ['有所', '被认为是']) await j.act(ask(word));
  await idle(j);
  j.close();
  db.prepare("UPDATE curation_preparations SET status='selected',card=NULL,attempts=?").run(JSON.stringify([{
    kind: 'open', step: 'exercise', reason: 'Repeat', outcome: 'rejected', rejectedDraft: { action: { exercise: open } },
  }]));
  const calls: TurnContext[] = [];
  const resumed = openJournal(path, { ...demo, async tutor(ctx) {
    if (ctx.trigger === 'practice') {
      calls.push(ctx);
      if (ctx.learnerRequests?.[0].title === '有所') return { action: { kind: 'practice', title: 'Talk', detail: 'Talk', exercise: { ...open, kind: 'open', format: 'express', accepted: [] } } };
    }
    return demoTutor(ctx);
  } });
  t.after(() => resumed.close());
  await idle(resumed);
  assert.deepEqual(calls.map(c => c.exerciseForms), [['recall', 'choice'], ['recall', 'choice']]);
  assert.ok(calls.every(c => !c.preparationRetry && !c.openWriting));
  assert.deepEqual(db.prepare(`SELECT status FROM curation_preparations ORDER BY status`).all().map(r => r.status), ['failed', 'ready']);
  assert.equal((await start(resumed)).practice.card?.kind, 'recall');
});

test('a saved request without a focused exercise reaches the existing failure path', async t => {
  const { db, j } = fixture(t, demo);
  const detail = 'Let me write about anything I did last week.';
  appendEvent(db, { id: 'old', kind: 'ask', at: new Date().toISOString(), surface: 'home', text: detail });
  recordRequest(db, { eventId: 'old', title: 'Free writing', detail, forms: [], encounter: '' });
  await idle(j);
  assert.deepEqual(awaitingPreparation(db), []);
  const row = db.prepare('SELECT status, card FROM practice_requests JOIN curation_preparations USING(decision)').get()!;
  assert.equal(row.status, 'failed');
  assert.equal(row.card, null);
  assert.ok(j.get().activity.some(item => item.text.includes('Couldn’t prepare the practice you requested')));
});

test('past writing keeps feedback, notice and comparison evidence, preferences and a reserved revision', async t => {
  const box = sandbox();
  t.after(box.done);
  execFileSync(process.execPath, [fileURLToPath(new URL('../../test/writing-history.ts', import.meta.url)), box.path]);
  using db = new DatabaseSync(box.path);
  const cards = db.prepare("SELECT card FROM curation_preparations WHERE status='ready'").all();
  assert.ok(cards.some(row => JSON.parse(String(row.card)).everydayQuestion));
  // Older versions could close after recording the submission but before feedback.
  db.exec(`UPDATE practice_attempts SET body=json_set(body,'$.pendingFeedback',json('{"onRetry":false}'),
    '$.result.feedback','') WHERE id='answer-1'`);
  // Leave one answer for the notice worker to process after the switch.
  db.exec("DELETE FROM judgments WHERE event_id='answer-0' AND source LIKE 'demo:notice-%'");
  const noticed: string[] = [];
  const feedback: string[] = [];
  const j = openJournal(box.path, { ...demo, async tutor(ctx) {
    if (ctx.trigger === 'notice' && ctx.notice) noticed.push(ctx.notice.text);
    if (ctx.trigger === 'answer') feedback.push(ctx.message);
    return demoTutor(ctx);
  } });
  try {
    await idle(j);
    const attempts = j.get().attempts;
    assert.deepEqual(attempts.map(a => a.card.format), ['question', 'revise', 'express']);
    assert.deepEqual(feedback, [attempts[1].answer]);
    assert.ok(noticed.includes(attempts[0].answer));
    assert.ok(attempts[0].topicPreference);
    for (const attempt of attempts) {
      assert.ok(j.getAttempt(attempt.id)?.attempt.result.feedback);
      assert.equal(attempt.canDownplayTopic, undefined);
    }
    const { input } = collectCuration(db, box.path, new Date());
    for (const attempt of attempts) assert.ok(input.candidates.some(c => c.observation?.line === attempt.answer));
    assert.equal(db.prepare("SELECT 1 FROM curation_preparations WHERE status='ready' AND card->>'kind'='open'").get(), undefined);
    const current = j.get().practice;
    assert.equal(current.card?.id, attempts[2].card.id);
    assert.equal(current.result?.landed, true);
    const next = await j.act({ id: 'continue', type: 'next', cardId: attempts[2].card.id });
    assert.equal(next.practice.card?.kind, 'revision');
    const done = await j.act({ id: 'fix', type: 'answer', cardId: next.practice.card.id, answer: '我可以明天再交吗？' });
    assert.equal(done.practice.result?.correct, true);
  } finally { j.close(); }
});
