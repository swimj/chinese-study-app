import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { savedDetails, savedRows } from '../../scenarios/setup/history.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { exercise, first, lesson, word } from '../../scenarios/setup/lesson.mjs';
import { setEnabled } from '../storage/admin.ts';

const tap = { kind: 'tap', text: '他垂着头。', start: 1, end: 2,
  source: { kind: 'practice', cardId: 'fixture', part: 'prompt' } };
const quick = { type: 'noul', noul: 0.98 };
const explanation = { span: '垂', pinyin: 'chuí', gloss: 'lower', chunks: [] };
const growth = { decision: { kind: 'occurrence', reason: 'Already covered.' } };
const lookupModels = { decision: quick, reading_lookup: explanation, reader_catalog_growth: growth };

async function lookupCalls(app, id) {
  const { rows: [record] } = await app.pools.admin.query('select body from journal.lookups where id=$1', [id]);
  return record.body.result.evidence.calls;
}

test('a fast lookup skips a pre-dispatch save slower than the decision deadline', async t => {
  const app = await hostedJournal(t, lookupModels);
  const { documentId } = await app.act({ type: 'importReading', url: 'https://example.org/head', pastedText: tap.text });
  // Catch checkpoints before or during the model span. Let the final save
  // of the finished action and its result proceed at normal speed.
  await app.pools.admin.query(`
    create function slow_save() returns trigger language plpgsql as $$
    begin
      perform pg_sleep(1.4);
      return new;
    end $$;
    create trigger slow_save before insert on journal.activity_spans
    for each row when (new.label in ('Reader lookup','Check lookup in context') and new."finishedAt" is null)
    execute function slow_save()`);
  const start = performance.now();
  const reply = await app.json('/api/reader-lookup', { documentId, blockId: 'p1', kind: 'tap', start: 1, end: 2 });
  const duration = Math.round(performance.now() - start);
  const [decision] = await lookupCalls(app, reply.id);
  t.diagnostic(JSON.stringify({ duration, route: reply.route, decisionMs: decision.elapsedMs, error: decision.error }));
  assert.equal(decision.error, null);
  assert.equal(reply.route, 'catalog');
  assert.equal(app.calls('decision').length, 1);
  assert.equal(app.calls('reading_lookup').length, 0);
  assert.equal(decision.saveMs, 0);
  assert.ok(duration < 1400, 'the learner waited for the slow save');

  const recheckStart = performance.now();
  const recheck = await app.json('/api/reader-lookup', { previousDecisionId: reply.id });
  assert.ok(performance.now() - recheckStart < 1400, 'Check in context waited for the slow save');
  assert.equal(recheck.route, 'context');
  const [context] = await lookupCalls(app, recheck.id);
  assert.equal(context.saveMs, 0);
  const { lookupLatency } = await app.json('/api/operator/activity');
  assert.equal(lookupLatency.stages.decisionSaveMs.count, 1);
  assert.equal(lookupLatency.stages.contextSaveMs.count, 1);
  assert.equal(lookupLatency.stages.contextMs.median, context.elapsedMs);
});

test('an unfinished lookup alone does not trigger periodic saves, but a slow provider still times out', async t => {
  const gate = Promise.withResolvers();
  const app = await hostedJournal(t, { ...lookupModels, decision: () => gate.promise });
  await app.state(); // Let the opening practice check commit before the lookup.
  const pending = app.json('/api/reader-lookup', tap);
  await eventually('decision dispatch', () => app.calls('decision').length);
  await delay(180); // Several 50 ms flush ticks.
  const { rowCount } = await app.pools.admin.query("select from journal.activity_spans where label='Reader decision'");
  const reply = await pending;
  gate.resolve(quick);
  assert.equal(rowCount, 0);
  assert.equal(reply.route, 'context');
  assert.equal(reply.answer.gloss, explanation.gloss);
  const [decision, context] = await lookupCalls(app, reply.id);
  assert.equal(decision.error, 'Decision timed out');
  assert.ok(decision.elapsedMs >= 1190);
  const { lookupLatency: { slowest: [sample] } } = await app.json('/api/operator/activity');
  const { lookup } = await app.json('/api/operator/activity/' + sample.actionId);
  assert.equal(lookup.timings.decisionSaveMs, 0);
  assert.equal(lookup.timings.contextSaveMs, 0);
  assert.equal(lookup.timings.modelMs, decision.elapsedMs + context.elapsedMs);
  assert.deepEqual(sample.timings, lookup.timings);
});

for (const interruption of ['killed', 'displaced']) {
  test('a worker ' + interruption + ' during a decision leaves one lookup and one replayable answer', async t => {
    const gate = Promise.withResolvers();
    const app = await hostedJournal(t, { ...lookupModels, decision() {
      return app.calls('decision').length === 1 ? gate.promise : { type: 'noul', noul: 0.1 };
    } });
    const headers = { 'x-journal-request': crypto.randomUUID() };
    const lookup = () => app.json('/api/reader-lookup', tap, 200, headers);
    const pending = lookup();
    await eventually('first decision', () => app.calls('decision').length);
    if (interruption === 'killed') await app.restart('worker');
    else await app.pools.admin.query(`
      update journal.settings set claim=gen_random_uuid(), claim_until=clock_timestamp() where learner_id=$1`, [app.ids.A]);
    gate.resolve(quick);
    const reply = await pending; // No browser resend.
    assert.equal(reply.route, 'context', 'only the new owner can publish');
    assert.deepEqual(await lookup(), reply);
    assert.equal(app.calls('decision').length, 2);
    const { rows } = await app.pools.admin.query(`
      select l.id, r.result from journal.lookups l full join journal.lookup_receipts r using (learner_id)`);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, reply.id);
    assert.deepEqual(JSON.parse(rows[0].result), reply);
  });
}

test('disabling the learner during a decision fences the result and its receipt', async t => {
  const gate = Promise.withResolvers();
  const app = await hostedJournal(t, { ...lookupModels, decision: () => gate.promise });
  const pending = app.request('/api/reader-lookup', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(tap) });
  await eventually('decision dispatch', () => app.calls('decision').length);
  await setEnabled(app.pools.migrator, app.ids.A, false);
  gate.resolve(quick);
  assert.equal((await pending).status, 403);
  const { rows } = await app.pools.admin.query(`
    select status from journal.requests where path='/api/reader-lookup'`);
  assert.deepEqual(rows, [{ status: null }]);
  assert.equal((await app.pools.admin.query('select from journal.lookups')).rowCount, 0);
  assert.equal((await app.pools.admin.query('select from journal.lookup_receipts')).rowCount, 0);
});

test('an overlapping lookup never exempts Tutor, promised saves or its own dictionary growth', async t => {
  const gate = Promise.withResolvers();
  const turn = { type: 'tutor', id: crypto.randomUUID(), message: 'Save 分心.', surface: 'home',
    source: '', expectedLastTurnId: null };
  const app = await hostedJournal(t, {
    ...lookupModels, reading_lookup: () => gate.promise,
    async tutor() {
      const { rowCount } = await app.pools.admin.query(`
        select from journal.activity_spans a join journal.activity_spans m on m."actionId"=a.id
        where a.reference=$1 and m.kind='model' and m."finishedAt" is null`, [turn.id]);
      assert.equal(rowCount, 1);
      return { reply: 'Saved it.', action: { kind: 'stash', title: word.title, detail: word.meaning } };
    },
    async admission() {
      const { rowCount } = await app.pools.admin.query(`
        select from journal.tutor_action_confirmations where id=$1 and pending is not null`, [turn.id]);
      assert.equal(rowCount, 1);
      return { admission: { decisions: [{ form: word.title, admit: false, reason: 'Enough for now.' }] } };
    },
    async reader_catalog_growth() {
      const { rowCount } = await app.pools.admin.query(`
        select from journal.lookups l join journal.activity_spans m using (learner_id)
        where m.reference='reader_catalog_growth' and m."finishedAt" is null`);
      assert.equal(rowCount, 1);
      return growth;
    },
  });
  const pending = app.json('/api/reader-lookup', { ...tap, end: 3, kind: 'selection' });
  await eventually('context explanation', () => app.calls('reading_lookup').length);
  const result = await app.act(turn);
  assert.equal(savedRows(result)[0].text, word.title);
  gate.resolve({ ...explanation, span: '垂着' });
  assert.equal((await pending).route, 'context');
  await eventually('growth completed', async () =>
    (await app.pools.admin.query('select from journal.catalog_receipts')).rowCount);
  assert.equal(app.calls('reader_catalog_growth').length, 1);
  assert.equal(app.calls('admission').length, 1);
});

test('grading sees the committed answer and both shadow deadlines start after the slow claim save', async t => {
  const id = crypto.randomUUID();
  const prompt = '他垂着头听课，很容易____。';
  const app = await hostedJournal(t, {
    ...lesson(), ...lookupModels,
    exercise: exercise({ ...first, prompt, translation: 'He listens with his head down and gets distracted easily.' }),
    async feedback() {
      const { rowCount } = await app.pools.admin.query(`
        select from journal.practice_session p join journal.receipts r using (learner_id)
        where r.id=$1 and p.body->'pendingRecall'->>'id'=$1`, [id]);
      assert.equal(rowCount, 1);
      return { reply: '走神 works.', callback: null, observation: null, landed: null, ambiguous_cue: null,
        valid_alternative: { answer: '走神', reason: 'Also expresses distraction.' }, retry: null };
    },
  });
  await app.act({ type: 'capture', captureKind: 'word', text: word.title });
  await eventually('word ready', async () => savedRows(await app.state()).length);
  await app.restart();
  await app.prepared();
  const { practice } = await app.act({ type: 'practice', mode: 'Daily mix' });
  const { practice: { card } } = await app.act({ type: 'next', cardId: practice.card.id });
  assert.equal(card.kind, 'recall');
  const lookup = await app.json('/api/reader-lookup', { ...tap, text: prompt, source: { ...tap.source, cardId: card.id },
    practiceVisit: { sessionId: practice.session.id } });
  assert.equal(lookup.route, 'catalog');
  assert.equal((await lookupCalls(app, lookup.id))[0].saveMs, 0);
  const { actions } = await app.json('/api/operator/activity/session/' + practice.session.id);
  assert.ok(actions.some(row => row.label === 'Practice lookup'));
  await app.pools.admin.query(`
    create function slow_claim() returns trigger language plpgsql as $$
    begin
      perform pg_sleep(1.4);
      return new;
    end $$;
    create trigger slow_claim before insert on journal.activity_recall_shadows
    for each row when (new.binary is null and new."fourWay" is null) execute function slow_claim()`);
  const answer = { type: 'answer', id, cardId: card.id, shownAt: card.shownAt, answer: '走神', translationOpened: false };
  assert.equal((await app.act(answer)).practice.result.correct, true);
  const row = await eventually('both shadow results committed', async () =>
    (await app.pools.admin.query(`
      select "binary", "fourWay" from journal.activity_recall_shadows where "answerId"=$1
        and "binary" is not null and "fourWay" is not null`, [id])).rows[0]);
  for (const result of [JSON.parse(row.binary), JSON.parse(row.fourWay)]) {
    assert.equal(result.error, null);
    assert.ok(result.saveMs >= 1200);
    assert.ok(result.elapsedMs < 1200);
  }
  await app.restart('worker');
  await app.act(answer);
  for (const kind of ['feedback', 'shadow-binary', 'shadow-graded']) assert.equal(app.calls(kind).length, 1, kind);
});

// History exposes the displayed word. Verify its durable dictionary link
// and original save time in the same learner's synthetic record.
async function storedWord(app, learner = 'A') {
  const { rows } = await app.pools.admin.query(
    'select id, body from journal.saved_items where learner_id=$1', [app.ids[learner]]);
  assert.equal(rows.length, 1);
  return { id: rows[0].id, ...rows[0].body };
}

test('Stash survives a worker restart and shares a new sense only with this learner’s popup and intake', async t => {
  const gate = Promise.withResolvers();
  const title = '绕路';
  const context = '今天绕路回家。';
  const add = { decision: { kind: 'add', pinyin: 'rào lù', label: 'take a detour', notes: [], reason: 'Reusable.' } };
  const app = await hostedJournal(t, {
    wordDecision({ wordIntake }) {
      const sense = wordIntake.senses[0]?.senseId ?? (wordIntake.context ? 'new' : 'occurrence');
      return { wordDecision: { kind: 'ready', explanation: 'You took the long way home.', saveRequested: true,
        words: [{ title, pinyin: 'ràolù', meaning: 'go the long way', example: context, translation: 'We took a detour home today.',
          sense, alternative: null, reuseId: null }] } };
    },
    admission: { admission: { decisions: [{ form: title, admit: false, reason: 'Already familiar.' }] } },
    reader_catalog_growth() { return app.calls('reader_catalog_growth').length === 1 ? gate.promise : add; },
    decision: quick,
  });
  const request = { type: 'capture', id: crypto.randomUUID(), captureKind: 'word', text: title, context };
  await app.act(request);
  await eventually('a growth proposal', () => app.calls('reader_catalog_growth').length);
  const pending = await app.state();
  const original = await storedWord(app);
  assert.equal(original.dictionary.pending, true);
  assert.equal(pending.history.pendingWord, original.id);
  assert.match(pending.tutor.at(-1).text, /long way home/);
  assert.equal(app.calls('reader_catalog_growth')[0].input.context, context);
  await app.restart('worker');
  gate.resolve(add);
  await eventually('recovered link', async () => (await storedWord(app)).dictionary.senseId);
  const state = await app.act(request);
  const senseId = (await storedWord(app)).dictionary.senseId;
  const pieces = await savedDetails(app, state);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].id, original.id);
  assert.equal(pieces[0].meaning, add.decision.label);
  const progress = await app.json('/api/history?' + new URLSearchParams({
    progress: pending.history.revision, turns: pending.tutor.length, words: 1, open: savedRows(pending)[0].key,
  }));
  assert.equal(progress.pendingWord, undefined);
  assert.equal(progress.detail.words[0].meaning, add.decision.label);
  assert.equal(app.calls('wordDecision').length, 1);
  assert.equal(app.calls('admission').length, 1);
  assert.equal(app.calls('reader_catalog_growth').length, 2);

  const { documentId } = await app.act({ type: 'importReading', url: 'https://example.org/route', pastedText: '我们绕路去学校。' });
  const popup = await app.json('/api/reader-lookup', { documentId, blockId: 'p1', kind: 'selection', start: 2, end: 4 });
  assert.equal(popup.route, 'catalog');
  assert.equal(popup.answer.gloss, add.decision.label);
  await app.act({ ...request, id: crypto.randomUUID(), context: '明天也要绕路。' });
  await eventually('new sentence ready', async () => (await app.state()).wordIntakes[1]?.status === 'ready');
  assert.deepEqual(app.calls('wordDecision')[1].input.wordIntake.senses.map(s => s.senseId), [senseId]);
  assert.equal((await savedDetails(app, await app.state())).length, 1);
  assert.equal((await app.json('/api/operator/activity')).catalog.learnedSenses, 1);
  const other = await app.account('B');
  await other.act({ type: 'capture', captureKind: 'word', text: title });
  await eventually('other learner’s answer', async () => (await other.state()).wordIntakes[0]?.status === 'ready');
  assert.deepEqual(app.calls('wordDecision')[2].input.wordIntake.senses, []);
  assert.equal((await storedWord(app, 'B')).dictionary.senseId, null);
  assert.equal(app.calls('reader_catalog_growth').length, 2);
});

test('a correction to the other v1 reading of 行 survives restart and replays as one save', async t => {
  const app = await hostedJournal(t, {}, undefined, { models: 'off', release: 'v1' });
  const id = crypto.randomUUID();
  await app.act({ type: 'capture', captureKind: 'word', text: '行', id });
  await eventually('v1 choice', async () => (await app.state()).wordIntakes.find(i => i.id === id)?.switchTo);
  const first = await app.state();
  const intake = first.wordIntakes.find(i => i.id === id);
  const word = await storedWord(app);
  const [piece] = await savedDetails(app, first);
  assert.equal(piece.id, word.id);
  assert.equal(piece.offer.id, intake.id);
  assert.equal(piece.offer.switchTo.senseId, intake.switchTo.senseId);
  assert.equal(word.word.pinyin, 'xíng');
  assert.equal(intake.switchTo.pinyin, 'háng');
  const change = { type: 'switchWordSense', intakeId: id, senseId: intake.switchTo.senseId, id: crypto.randomUUID() };
  await app.act(change);
  await app.restart();
  const after = await app.act(change);
  const corrected = await storedWord(app);
  assert.equal(corrected.id, word.id);
  const [updated] = await savedDetails(app, after);
  assert.equal(updated.id, word.id);
  assert.equal(updated.offer, undefined);
  assert.equal(updated.pinyin, 'háng');
  assert.equal(corrected.savedAt, word.savedAt);
  assert.equal(corrected.dictionary.senseId, change.senseId);
  assert.equal(corrected.word.meaning, intake.switchTo.meaning);
  assert.equal(corrected.word.pinyin, 'háng');
  assert.equal(after.wordIntakes.find(i => i.id === id).switchTo, undefined);
  assert.equal((await app.json('/api/operator/activity')).catalog.learnedSenses, 0);
});
