import assert from 'node:assert/strict';
import { checkWriting } from '../../test/card-writing.ts';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { activityStep, createActivity } from '../activity/activity.ts';
import { traceReport } from './curation-history.ts';
import { dailyOpenings, previewSupply } from './curation-supply.ts';
import { collectCuration } from './curation-pool.ts';
import { curationView } from './curation-view.ts';
import { decisions, instructions } from './curation-report.ts';
import type { CurationView } from './curation-view.ts';
import { invalidatePlans } from './curation-worker.ts';
import { diagnostics } from '../server/diagnostics.ts';
import { demoCuration } from '../tools/demo-curation.ts';
import { openJournal, practicePriorities } from '../journal.ts';
import { catalogue, demoTutor } from './practice.ts';
import { readerLedger } from '../reading/reader-ledger.ts';
import { addJudgment, appendEvent, events, upsertTarget } from '../storage/record.ts';
import { newSession } from './session.ts';
import { promptVersions, situations } from '../tutor/situations/index.ts';
import { cleanRecall, preparePair, reviewWriter, scheduledWord } from '../../test/preparation-run.ts';
import { demo, fixture, idle, start, type Backend, type Journal } from '../../test/curation.ts';
import { seedCatalogue, seedQueued } from '../../test/queued.ts';
import type { TurnContext, TutorResult } from '../tutor/tutor.ts';

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
// Distinct targets give each opening its own source and reusable offline recall cue.
const words = Object.entries({
  车站: 'Station', 车票: 'Train ticket', 月台: 'Platform', 车厢: 'Railway carriage', 行李: 'Luggage',
  机场: 'Airport', 航班: 'Flight', 乘客: 'Passenger', 出口: 'Exit', 入口: 'Entrance',
  单程: 'One way', 往返: 'Round trip', 护照: 'Passport', 签证: 'Visa', 酒店: 'Hotel',
  饭店: 'Restaurant', 餐厅: 'Dining room', 菜单: 'Menu', 筷子: 'Chopsticks', 勺子: 'Spoon',
  杯子: 'Cup', 盘子: 'Plate', 毛巾: 'Towel', 牙刷: 'Toothbrush', 牙膏: 'Toothpaste',
  电梯: 'Elevator', 房间: 'Room', 前台: 'Front desk', 走廊: 'Corridor', 地图: 'Map',
});
function seedTargets(db: DatabaseSync, n = 1) {
  const existing = new Set(db.prepare('SELECT form FROM targets').all().map(row => row.form));
  const fresh = words.filter(([form]) => !existing.has(form)).slice(0, n);
  assert.equal(fresh.length, n);
  for (const [form, gloss] of fresh) upsertTarget(db, { form, gloss, origin: 'noticed', at: new Date().toISOString() });
}
function recallWriter(onGenerate: () => Promise<void> = async () => {}) {
  let count = 0;
  const tutor: Backend['tutor'] = async ctx => {
    if (ctx.trigger === 'practice') {
      count++;
      await onGenerate();
    }
    return demoTutor(ctx);
  };
  return { tutor, count: () => count };
}

const draft = '通用 means something works across contexts. 互换 means to swap.';
const repaired = '通用 describes broad use. 这两个词基本上可以互换 says the words can usually replace each other.';
function contrastDraft(explanation: string): TutorResult {
  return { action: { kind: 'practice', title: 'Usage', detail: 'Compare words', exercise: {
    kind: 'recall', prompt: '这张卡在全国各地都能____。', hint: 'be used universally',
    translation: 'This card can be used throughout the country.', answer: '通用', choices: [], accepted: [], explanation,
  } } };
}
function contrastFixture(t: TestContext, rewrite: () => string) {
  const calls: TurnContext[] = [];
  const result = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    const targets = input.candidates.filter(c => c.target);
    const members = targets.map(({ id }) => ({ id, rationale: 'One contrast' }));
    const others = groups.filter(g => !members.some(m => m.id === g.id));
    return [{ ...groups[0], id: members[0].id, members, rank: 1, decision: 'selected', introduction: 'direct',
      objectives: ['contrast'], focus: 'When two expressions are interchangeable',
      taughtAt: targets[0].teaching![0].id }, ...others.map(g => ({ ...g, decision: 'deferred' as const, rank: null }))];
  }, async tutor(ctx) {
    calls.push(ctx);
    return contrastDraft(ctx.preparationRetry ? rewrite() : draft);
  } });
  const at = new Date().toISOString();
  const forms = ['通用', '互换', '基本上可以互换'];
  for (const form of forms) upsertTarget(result.db, { form, origin: 'noticed', at });
  result.db.prepare(`INSERT INTO teaching_events(receipt,kind,at,objective,excerpt,forms_json)
    VALUES ('shown','reply',?,'Compare usage',?,?)`).run(at, '通用 vs 互换. 这两个词基本上可以互换。', JSON.stringify(forms));
  return { ...result, calls };
}

test('the same writer retries the cited contrast and both attempts survive assignment in CLI trace', async t => {
  const { db, j, path, calls, activity } = contrastFixture(t, () => repaired);
  await idle(j);
  assert.deepEqual(calls.map(c => c.trigger), ['practice', 'practice']);
  assert.equal(calls[0].preparationRetry, undefined);
  assert.deepEqual(calls[1].writer, calls[0].writer);
  assert.deepEqual(calls[1].preparationRetry?.rejectedDraft, contrastDraft(draft));
  assert.equal(calls[0].writer?.focus, 'When two expressions are interchangeable');
  assert.match(calls[0].writer!.earlierTeaching!, /基本上可以互换/);
  const row = db.prepare('SELECT decision, status, attempts FROM curation_preparations').get()!;
  const { actions } = activity.report(1);
  assert.deepEqual(actions.map(a => a.label), ['Curate practice · on restart']);
  const jobs = activity.trace(actions[0].id)!.spans.filter(s => s.kind === 'job' && s.reference === row.decision);
  const label = 'Prepare curated practice · direct';
  assert.deepEqual(jobs.map(job => job.label), [label, label]);
  db.prepare("UPDATE activity_spans SET label=label || ' private focus' WHERE label=?").run(label);
  assert.ok(!JSON.stringify(activity.trace(actions[0].id)).includes('private focus'));
  assert.equal(row.status, 'ready');
  const [first, retry] = JSON.parse(String(row.attempts));
  assert.deepEqual([first.activitySpanId, retry.activitySpanId], jobs.map(job => job.id));
  assert.match(first.reason, /selected contrast/);
  assert.equal(calls[1].preparationRetry?.reason, first.reason);
  assert.equal(retry.outcome, 'ready');
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  checkWriting(path, card.id, promptVersions.practiceGen);
  assert.deepEqual(j.get().practice.removalForms, ['通用', '互换', '基本上可以互换']);
  await j.act({ id: randomUUID(), type: 'withdrawAdmission', cardId: card.id, form: '互换' });
  assert.equal(j.get().practice.card, null);
  const story = activity.trace(actions[0].id)!.preparation!;
  assert.equal(story.cards[0].result, 'ready');
  assert.equal(story.cards[0].exercises[0].servings[0].events[0].kind, 'admissionWithdrawn');
  const trace = execFileSync(process.execPath, [fileURLToPath(new URL('../tools/journal-cli.ts', import.meta.url)),
    'trace', '--form', '通用'], { env: { ...process.env, JOURNAL_DB: path, OPENAI_API_KEY: '' }, encoding: 'utf8' });
  assert.match(trace, /Attempt 1 · rejected · exercise · .*selected contrast/);
  assert.match(trace, /Attempt 2 · ready · Validated/);
  assert.match(trace, /assigned · Taken from ready pool/);
});

test('a restart before retry recovers the rejected exercise and reason together', async t => {
  const { db, j, path } = contrastFixture(t, () => repaired);
  await idle(j);
  // Restore the durable state immediately after rejection, before the second call.
  db.exec(`UPDATE curation_preparations SET attempts=json_remove(attempts,'$[1]'),status='selected',card=NULL`);
  const retries: TurnContext[] = [];
  const restarted = openJournal(path, { ...demo, compare: async () => [], async tutor(ctx) {
    retries.push(ctx);
    return contrastDraft(repaired);
  } });
  try {
    await idle(restarted);
    assert.equal(retries.length, 1);
    assert.deepEqual(retries[0].preparationRetry?.rejectedDraft, contrastDraft(draft));
    assert.match(retries[0].preparationRetry!.reason, /selected contrast/);
    assert.equal(db.prepare('SELECT status FROM curation_preparations').get()!.status, 'ready');
    const card = (await start(restarted)).practice.card!;
    const written = checkWriting(path, card.id, promptVersions.practiceGen);
    await restarted.act({ id: 'acknowledge', type: 'answer', cardId: card.id, answer: '通用' });
    checkWriting(path, 'acknowledge', promptVersions.practiceGen, written);
  } finally { restarted.close(); }
});

test('a second miss defers the same decision with both reasons and no substitute', async t => {
  const { db, j, calls, activity } = contrastFixture(t, () => '这两个词基本上可以互换。');
  await idle(j);
  assert.equal(calls.length, 2);
  const row = db.prepare('SELECT status,detail,card FROM curation_preparations').get()!;
  assert.equal(row.status, 'deferred');
  assert.match(String(row.detail), /First attempt failed .*selected contrast.*Retry failed .*selected contrast/);
  const story = activity.trace(activity.report(1).actions[0].id)!.preparation!.cards[0];
  assert.equal(story.result, 'deferred');
  assert.deepEqual(story.attempts.map(a => a.outcome), ['rejected', 'deferred']);
  assert.ok(story.attempts.every(a => a.draft && a.reason));
  assert.equal(row.card, null);
  assert.equal((await start(j)).practice.card, null);
  await idle(j);
  assert.equal(calls.length, 2);
  for (const attempt of db.prepare('SELECT json_array_length(attempts) AS count FROM curation_preparations').all())
    assert.equal(attempt.count, 2);
});

test('a skipped contrast repairs content once and waits without being discarded', async t => {
  const { db, j, calls } = contrastFixture(t, () => repaired);
  await idle(j);
  appendEvent(db, { kind: 'skip', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
    text: '', targets: ['互换'] });
  assert.equal(calls.length, 2);
  const row = db.prepare('SELECT status,card FROM curation_preparations').get()!;
  assert.equal(row.status, 'ready');
  // Even below one day's supply, reaching a held card after practice
  // does not start a second comparison. Checking again is also local.
  seedCatalogue(db);
  await start(j);
  for (const card of catalogue.slice(0, 3)) {
    await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: card.answer });
    await j.act({ type: 'next', id: randomUUID(), cardId: card.id });
  }
  await idle(j);
  assert.equal(j.get().practice.session?.availability, 'later');
  assert.equal((await start(j)).practice.session?.availability, 'later');
  await idle(j);
  assert.equal(calls.length, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
  assert.equal(db.prepare("SELECT card FROM curation_preparations WHERE status='ready'").get()?.card, row.card);
});

test('a queued card skipped today waits until midnight and can then be claimed', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T23:59:00Z') });
  const { db, j } = fixture(t, demo);
  await idle(j);
  await j.act({ type: 'timeZone', timeZone: 'UTC', id: randomUUID() });
  const [first, second] = catalogue;
  seedQueued(db, [first, second]);
  appendEvent(db, { kind: 'skip', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
    text: '', targets: ['透透气'] });
  assert.equal((await start(j)).practice.card?.id, first.id);
  await j.act({ type: 'answer', id: randomUUID(), cardId: first.id, answer: first.answer });
  await j.act({ type: 'next', id: randomUUID(), cardId: first.id });
  await idle(j);
  assert.equal(j.get().practice.session?.availability, 'later');
  t.mock.timers.setTime(Date.now() + 120_000);
  assert.equal(j.get().practice.session?.availability, 'ready');
  assert.equal((await start(j)).practice.card?.id, second.id);
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
});

test('a pending correction holds a covered form until its recall closes', async t => {
  const { db, j, path, calls } = contrastFixture(t, () => repaired);
  await idle(j);
  const original = db.prepare("SELECT card->>'id' AS id FROM curation_preparations WHERE status='ready'").get()!;
  const at = new Date().toISOString();
  const correction = { form: '通用', relatedForms: [], eventId: 'line', line: '都能用。', flawedForm: '能用', note: '' };
  appendEvent(db, { kind: 'lesson', id: 'lesson', ref: 'opener', surface: 'practice', at, text: '',
    context: { correction, recall: { id: 'closer', answer: correction.form, prompt: 'Recall it' } } });
  await j.curate();
  const pass = JSON.parse(traceReport(path, ['--pass', 'latest', '--json'])).passes[0];
  assert.equal(pass.failure, null);
  assert.equal(pass.summary.supply, 1);
  assert.equal(pass.stock.held[0].reason, 'Pending correction');
  appendEvent(db, { kind: 'answer', id: 'answer', ref: 'closer', surface: 'practice', at, text: correction.form,
    context: { correction, kind: 'recall', correct: true } });
  assert.equal((await start(j)).practice.card?.id, original.id);
  assert.equal(calls.length, 2, 'only the original draft and its retry');
});

test('a persistent hold retires an unseen pick with a reason, leaving an available sibling intact', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T12:00Z') });
  const { db, j, path } = fixture(t, demo);
  seedTargets(db, 2);
  await idle(j);
  const [first, second] = db.prepare('SELECT decision FROM curation_preparations ORDER BY rowid').all();
  const row = db.prepare('SELECT status, detail FROM curation_preparations WHERE decision=?');
  const correction = { form: '车站', relatedForms: [], eventId: 'line', line: '我去站。', flawedForm: '站', note: '' };
  appendEvent(db, { kind: 'lesson', id: 'lesson', ref: 'opener', surface: 'practice', at: new Date().toISOString(), text: '',
    context: { correction, recall: { id: 'closer', answer: correction.form, prompt: 'Recall it' } } });
  await j.curate();
  assert.equal(row.get(first.decision)?.status, 'ready');
  t.mock.timers.setTime(Date.now() + 7 * 86_400_000);
  await j.curate();
  assert.equal(row.get(first.decision)?.status, 'invalidated');
  assert.match(String(row.get(first.decision)?.detail), /Still held.*Pending correction/);
  assert.equal(row.get(second.decision)?.status, 'ready');
  assert.match(traceReport(path, ['--form', '车票']), /Off list · 车票 · .*Prepared/);
});

for (const displayed of [true, false]) test('replacing a deck · display confirmed ' + displayed, async t => {
  const { db, j, path } = fixture(t, demo);
  seedTargets(db);
  await idle(j);
  const { card, session } = (await start(j)).practice;
  if (displayed) db.prepare('INSERT INTO practice_presentations(session_id,card_id,at) VALUES (?,?,?)')
    .run(session!.id, card!.id, new Date().toISOString());
  db.exec("UPDATE practice_state SET practice=json_set(practice,'$.cards',json('[]'),'$.index',0)");
  const { input } = collectCuration(db, path, new Date());
  assert.equal(input.candidates[0].eligibility?.open, !displayed);
  await j.curate();
  const trace = traceReport(path, ['--form', '车站']);
  if (displayed) assert.match(trace, /Off list · 车站 · .*Shown/);
  else {
    assert.match(trace, /On list · 车站 · .*Unpractised/);
    assert.match(trace, /Released .*Left the deck unseen/);
    assert.equal(db.prepare("SELECT count(*) n FROM curation_preparations WHERE status='ready'").get()!.n, 1);
  }
});

for (const response of ['answer', 'reveal'] as const) test(
  'a grouped contrast keeps the teaching receipt and comparison out of the encounter on ' + response, async t => {
  const focus = 'Restore damaged files';
  const earlierTeaching = '修理 is common for appliances.';
  const encounter = 'Can I say 修理 for damaged data?';
  const forms = ['修复', '修理'];
  const calls: TurnContext[] = [];
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    const groups = await demoCuration(input);
    const targets = input.candidates.filter(c => c.target);
    const members = targets.map(({ id }) => ({ id, rationale: focus }));
    return [{ ...groups[0], id: members[0].id, members, rank: 1, decision: 'selected', introduction: 'direct',
      objectives: ['contrast'], focus, taughtAt: targets[0].teaching![0].id },
      ...groups.filter(g => !members.some(m => m.id === g.id)).map(g => ({ ...g, decision: 'deferred' as const, rank: null }))];
  }, async tutor(ctx) {
    calls.push(ctx);
    if (ctx.trigger === 'practice') return { action: { kind: 'practice', title: 'Data', detail: focus, exercise: {
      kind: 'recall', prompt: '技术员正在____损坏的数据。', hint: 'restore',
      translation: 'The technician is restoring corrupted data.', answer: '修复', choices: [], accepted: [],
      explanation: '修复 works with data. 修理 fits a broken device.',
    } } };
    if (ctx.trigger === 'miss') return { reply: 'Use 修复 for data.', observation: 'Chose a repair verb for data.' };
    if (ctx.trigger === 'reveal') return { reply: 'Picture lost files returning.' };
    return demoTutor(ctx);
  } });
  const at = new Date().toISOString();
  for (const form of forms) upsertTarget(db, { form, origin: 'noticed', at });
  appendEvent(db, { id: 'exchange', kind: 'chat', surface: 'talk', text: encounter, at });
  db.prepare(`INSERT INTO teaching_events(receipt,event_id,kind,at,objective,excerpt,forms_json)
    VALUES ('shown','exchange','reply',?,'Compare usage',?,?)`).run(at, earlierTeaching, JSON.stringify(forms));
  await idle(j);
  const input = situations.practiceGen.buildInput(calls.find(ctx => ctx.trigger === 'practice')!);
  assert.equal(input.focus, focus);
  assert.equal(input.earlierTeaching, earlierTeaching);
  assert.deepEqual(input.compareForms, forms);
  assert.equal(input.encounter, encounter);
  assert.deepEqual(JSON.parse(JSON.stringify(input.target)), { form: '修复' });
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  if (response === 'reveal') {
    await j.act({ type: 'reveal', id: randomUUID(), cardId: card.id });
    await idle(j);
    assert.equal(calls.find(c => c.reveal)?.reveal?.encounter, encounter);
    return;
  }
  await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: '修理' });
  await idle(j);
  assert.equal(j.get().attempts.at(-1)?.card.source, encounter);
  const feedback = calls.find(ctx => ctx.trigger === 'miss')!;
  assert.equal(JSON.parse(feedback.source).source, encounter);
  assert.doesNotMatch(JSON.stringify(feedback), /Restore damaged files|common for appliances/);
  assert.equal(j.get().tutor.find(m => m.kind === 'observation')?.source, encounter);
  const retry = (await j.act({ type: 'next', id: randomUUID(), cardId: card.id })).practice.card!;
  await j.act({ type: 'reveal', id: randomUUID(), cardId: retry.id });
  await idle(j);
  assert.equal(j.get().attempts.at(-1)?.card.source, encounter);
});

test('an older prepared recall grades and reopens without republishing its mixed source', async t => {
  const calls: TurnContext[] = [];
  const { db, j, path, activity } = fixture(t, { ...demo, async tutor(ctx) {
    calls.push(ctx);
    if (ctx.trigger === 'miss') return { reply: 'Try 修复.', observation: 'A repair verb.' };
    return demoTutor(ctx);
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString(), gloss: 'Restore.' });
  await idle(j);
  const mixed = 'Target: 修复\nTeaching intention: private plan';
  db.prepare(`UPDATE curation_preparations SET card=json_set(json_remove(card,'$.sourceIsEncounter'),'$.source',?)
    WHERE status='ready'`).run(mixed);
  const comparison = activity.report(1).actions[0];
  db.prepare("UPDATE activity_spans SET label='Previously queued · Curate practice' WHERE id=?").run(comparison.id);
  const history = activity.trace(comparison.id)!.preparation!;
  assert.equal(history.legacyComparison, true);
  assert.equal(history.cards[0].exercises[0].source, undefined);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: '忘了' });
  await idle(j);
  assert.equal(JSON.parse(calls.find(c => c.trigger === 'miss')!.source).source, '');
  assert.equal(j.get().tutor.find(m => m.kind === 'observation')?.source, '');
  const reopened = openJournal(path, demo);
  try {
    const state = reopened.get();
    assert.equal(state.practice.card?.prompt, card.prompt);
    assert.equal(state.practice.result?.correct, false);
    assert.equal(state.attempts.at(-1)?.card.source, mixed);
  } finally { reopened.close(); }
});

test('a second connection can change evidence during the second draft and invalidate the result', async t => {
  const { db, j, calls } = contrastFixture(t, () => {
    appendEvent(db, { kind: 'admissionWithdrawn', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
      text: '', targets: ['互换'] });
    return repaired;
  });
  await idle(j);
  assert.equal(calls.length, 2);
  const row = db.prepare('SELECT status,card,attempts FROM curation_preparations').get()!;
  assert.equal(row.status, 'invalidated');
  assert.equal(row.card, null);
  assert.match(String(row.attempts), /selected contrast.*Withdrawn form/);
});

test('a retry cannot overwrite a withdrawn selection even when the source evidence is unchanged', async t => {
  const { db, j } = contrastFixture(t, () => {
    invalidatePlans(db, ['通用']);
    return repaired;
  });
  await idle(j);
  const row = db.prepare('SELECT status,detail,card,attempts FROM curation_preparations').get()!;
  assert.equal(row.status, 'invalidated');
  assert.equal(row.detail, 'Withdrawn form');
  assert.equal(row.card, null);
  assert.match(String(row.attempts), /selected contrast.*Withdrawn form/);
});

test('a direct recall retries a rejected cue once with the validator feedback', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T16:00:00Z') });
  const version = promptVersions.practiceGen;
  t.after(() => { promptVersions.practiceGen = version; });
  const calls: TurnContext[] = [];
  const { db, j, path } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'practice' || ctx.practiceWord?.title !== '修复') return demoTutor(ctx);
    calls.push(ctx);
    t.mock.timers.tick(1000);
    promptVersions.practiceGen = calls.length === 1 ? 'practiceGen-v123' : 'practiceGen-v124';
    return { reply: '', action: { kind: 'practice', title: 'Recover', detail: 'Data',
      exercise: { kind: 'recall', prompt: calls.length === 1 ? '修复' : 'Restore corrupted data.',
        choices: [], answer: '修复', accepted: [], explanation: 'Repair.' } } };
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
  await idle(j);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].preparationRetry, undefined);
  assert.equal(calls[0].source, '');
  assert.equal(calls[0].writer?.focus, '修复');
  assert.match(calls[1].preparationRetry!.reason, /A recall cue gives away its answer/);
  assert.equal(calls[1].preparationRetry?.step, 'exercise');
  assert.deepEqual(calls[1].preparationRetry?.rejectedDraft, { reply: '', action: {
    kind: 'practice', title: 'Recover', detail: 'Data', exercise: { kind: 'recall', prompt: '修复',
      choices: [], answer: '修复', accepted: [], explanation: 'Repair.' },
  } });
  assert.equal(db.prepare("SELECT card->>'source' AS source FROM curation_preparations WHERE card->>'answer'='修复'").get()?.source, '');
  t.mock.timers.tick(3000);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  checkWriting(path, card.id, 'practiceGen-v123', '2026-12-13T16:00:02.000Z');
  assert.doesNotMatch(JSON.stringify(calls), /writerVersion|writtenAt/);
});

const word = '透透气';
const badRecall = { reply: '', action: { kind: 'practice', title: 'Private draft', detail: 'Recall', exercise: {
  kind: 'recall', prompt: 'Get distracted.', answer: '分心', choices: [], accepted: [], explanation: 'Losing focus.',
} } } as const satisfies TutorResult;

async function prepareWord(j: Journal) {
  await idle(j);
  await j.act({ type: 'addWord', id: randomUUID(), text: word, context: '图书馆太闷了' });
  await idle(j);
  await j.curate();
  await idle(j);
}

test('a rejected lesson goes only to its writer, then a clean first recall uses the replacement', async t => {
  const calls: TurnContext[] = [];
  const rejected: TutorResult = { beats: [{ id: 'bad', parts: [{ kind: 'note', text: 'Private draft' }] }] };
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.teach || ctx.practiceWord) calls.push(ctx);
    return ctx.teach && calls.length === 1 ? rejected : demoTutor(ctx);
  } });
  await prepareWord(j);
  assert.deepEqual(calls.map(c => c.trigger), ['teach', 'teach', 'practice']);
  assert.deepEqual(calls[1].preparationRetry, {
    step: 'wordLesson', reason: 'Teaching opens with a scene, not a note', rejectedDraft: rejected,
  });
  assert.deepEqual(situations.teach.buildInput(calls[1]).preparationRetry, calls[1].preparationRetry);
  assert.equal(calls[2].preparationRetry, undefined);
  assert.deepEqual(calls[2].taughtWith, ['屋里太闷了，我出去透透气。']);
  assert.doesNotMatch(JSON.stringify(calls[2]), /Private draft/);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'lesson');
  await j.act({ type: 'next', cardId: card.id, id: randomUUID() });
  await idle(j);
  assert.doesNotMatch(JSON.stringify(j.get()), /Private draft/);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT excerpt FROM teaching_events').all()), /Private draft/);
});

test('the original lesson survives a mismatched recall and a restart before its replacement', async t => {
  const calls: TurnContext[] = [];
  const { j, db, path, activity } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.teach || ctx.practiceWord) calls.push(ctx);
    if (ctx.practiceWord && !ctx.preparationRetry) return badRecall;
    // Snapshot the committed rejection before any replacement has returned.
    if (ctx.preparationRetry) db.prepare('VACUUM INTO ?').run(path + '.restart');
    return demoTutor(ctx);
  } });
  await prepareWord(j);
  assert.deepEqual(calls.map(c => c.trigger), ['teach', 'practice', 'practice']);
  const retry = { step: 'firstRecall', reason: 'No matching fresh first recall for the lesson', rejectedDraft: badRecall };
  assert.deepEqual(calls[2], { ...calls[1], preparationRetry: retry });
  assert.deepEqual(situations.practiceGen.buildInput(calls[2]).preparationRetry, retry);
  const verify = (connection: DatabaseSync) => {
    const row = connection.prepare("SELECT status,attempts,card FROM curation_preparations WHERE status='ready'").get()!;
    const [first, second] = JSON.parse(String(row.attempts));
    assert.equal(first.step, retry.step);
    assert.deepEqual(first.rejectedDraft, badRecall);
    assert.equal(first.reason, retry.reason);
    assert.equal(second.outcome, 'ready');
    const { followUp, curation, ...lesson } = JSON.parse(String(row.card));
    assert.deepEqual(lesson, first.acceptedLesson);
    assert.equal(followUp.followUpTo, lesson.id);
    assert.equal(followUp.answer, word);
    assert.doesNotMatch(String(row.card), /Private draft/);
    return lesson.id;
  };
  const id = verify(db);
  const lessonTime = checkWriting(path, id, promptVersions.teach);
  const child = String(db.prepare("SELECT card->>'$.followUp.id' AS id FROM curation_preparations WHERE card->>'$.id'=?").get(id)!.id);
  const recallTime = checkWriting(path, child, promptVersions.practiceGen);
  assert.doesNotMatch(JSON.stringify(calls), /writtenAt|writerVersion/);
  const stories = activity.report(1).actions.flatMap(a => activity.trace(a.id)?.preparation?.cards ?? []);
  const { exercises } = stories.find(c => c.exercises[0]?.kind === 'lesson')!;
  assert.deepEqual(exercises.map(e => [e.writerVersion, e.writtenAt]),
    [[promptVersions.teach, lessonTime], [promptVersions.practiceGen, recallTime]]);
  assert.deepEqual(exercises.map(e => [e.kind, e.expected]), [['lesson', undefined], ['recall', word]]);
  const resumed: TurnContext[] = [];
  const restarted = openJournal(path + '.restart', { ...demo, async tutor(ctx) {
    resumed.push(ctx);
    return demoTutor(ctx);
  } });
  try {
    await idle(restarted);
    assert.deepEqual(resumed, [calls[2]]);
    using copy = new DatabaseSync(path + '.restart', { readOnly: true });
    assert.equal(verify(copy), id);
    checkWriting(path + '.restart', id, promptVersions.teach, lessonTime);
    assert.equal((await start(restarted)).practice.card?.id, id);
    assert.doesNotMatch(JSON.stringify(restarted.get()), /Private draft/);
  } finally { restarted.close(); }
});

test('a second rejection in a different step still spends the same plan retry', async t => {
  const calls: TurnContext[] = [];
  const { j, db, path } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.teach || ctx.practiceWord) calls.push(ctx);
    if (ctx.teach && !ctx.preparationRetry) return { beats: [] };
    if (ctx.practiceWord) return badRecall;
    return demoTutor(ctx);
  } });
  await prepareWord(j);
  assert.deepEqual(calls.map(c => c.trigger), ['teach', 'teach', 'practice']);
  assert.equal(calls[2].preparationRetry, undefined);
  const row = db.prepare("SELECT detail,card FROM curation_preparations WHERE status='deferred'").get()!;
  assert.equal(row.card, null);
  assert.match(String(row.detail), /Teaching needs .*Retry failed .*No matching fresh first recall/);
  const trace = traceReport(path, ['--form', word]);
  assert.match(trace, /rejected · wordLesson · Teaching needs/);
  assert.match(trace, /deferred · firstRecall · No matching fresh first recall/);
});

test('withdrawal between attempts invalidates the saved lesson before a restart can reuse it', async t => {
  const { j, db, path } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.practiceWord && !ctx.preparationRetry) return badRecall;
    if (ctx.preparationRetry) db.prepare('VACUUM INTO ?').run(path + '.withdrawn');
    return demoTutor(ctx);
  } });
  await prepareWord(j);
  using copy = new DatabaseSync(path + '.withdrawn');
  const decision = copy.prepare("SELECT decision FROM curation_preparations WHERE status='selected'").get()!.decision;
  appendEvent(copy, { kind: 'admissionWithdrawn', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
    text: '', targets: [word] });
  const calls: TurnContext[] = [];
  const resumed = openJournal(path + '.withdrawn', { ...demo, async tutor(ctx) {
    calls.push(ctx);
    return demoTutor(ctx);
  } });
  try {
    await idle(resumed);
    const original = copy.prepare('SELECT status,card FROM curation_preparations WHERE decision=?').get(decision)!;
    assert.equal(original.status, 'invalidated');
    assert.equal(original.card, null);
    assert.ok(!calls.some(c => c.preparationRetry));
    assert.notEqual((await start(resumed)).practice.card?.kind, 'lesson');
  } finally { resumed.close(); }
});

test('a repeated cue gets its original exercise back and the demo writer avoids it', async t => {
  const calls: TurnContext[] = [];
  const repeated = { ...badRecall, action: { ...badRecall.action, exercise: {
    ...badRecall.action.exercise, answer: '修复', prompt: 'Restore damaged data.',
  } } };
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (!ctx.practiceWord) return demoTutor(ctx);
    calls.push(ctx);
    return calls.length === 1 ? repeated : demoTutor(ctx);
  } });
  db.prepare('UPDATE practice_state SET pending=?').run(JSON.stringify([{ ...catalogue[1], prompt: repeated.action.exercise.prompt }]));
  upsertTarget(db, { form: '修复', origin: 'noticed', gloss: 'Restore damaged data.', at: new Date().toISOString() });
  await idle(j);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].preparationRetry, {
    step: 'exercise', reason: 'The exercise repeated a previous prompt', rejectedDraft: repeated,
  });
  assert.equal(db.prepare("SELECT status FROM curation_preparations").get()?.status, 'ready');
  const fresh = { ...calls[1], previousPrompts: [] };
  assert.equal(demoTutor({ ...fresh, preparationRetry: undefined }).action?.exercise?.prompt, repeated.action.exercise.prompt);
  assert.equal(demoTutor(fresh).action?.exercise?.prompt, 'From memory: Restore damaged data.');
});

for (const step of ['refresh', 'correctionLesson'] as const) {
  test(step + ' gets the whole rejected pair when its recall fails', async t => {
    const calls: TurnContext[] = [];
    let rejected: TutorResult | undefined;
    const { j, db, path } = fixture(t, { ...demo, async tutor(ctx) {
      const result = demoTutor(ctx);
      if (!ctx[step] || ctx.writer?.focus !== (step === 'refresh' ? '分心' : '把…看得太绝对')) return result;
      calls.push(ctx);
      if (calls.length === 1) {
        rejected = structuredClone(result);
        rejected[step]!.recall.prompt = 'Private draft';
        rejected[step]!.recall.explanation = '';
        return rejected;
      }
      return result;
    } });
    await idle(j);
    const message = step === 'refresh' ? '我在图书馆老是 get distracted。' : '下乡这个事情并不能看待得那么绝对。';
    await j.act({ type: 'chat', id: randomUUID(), message, source: '' });
    await j.act({ type: 'reflect', id: randomUUID(), source: '' });
    await idle(j);
    await j.curate();
    await idle(j);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].preparationRetry?.step, step);
    assert.deepEqual(calls[1].preparationRetry?.rejectedDraft, rejected);
    assert.match(calls[1].preparationRetry!.reason, /cloze|explanation/i);
    assert.deepEqual(situations[step].buildInput(calls[1]).preparationRetry, calls[1].preparationRetry);
    const card = db.prepare("SELECT card FROM curation_preparations WHERE status='ready' AND attempts->0->>'step'=?").get(step);
    assert.ok(card);
    assert.doesNotMatch(String(card.card), /Private draft/);
    const root = JSON.parse(String(card.card));
    const written = checkWriting(path, root.id, promptVersions[step]);
    checkWriting(path, (root.followUp ?? root.correctionRecall).id, promptVersions[step], written);
  });
}

test('a journal has one comparison across handles, releases SQLite, and rejects a withdrawal during comparison', { timeout: 5000 }, async t => {
  const entered = gate();
  const release = gate();
  let calls = 0;
  const backend: Backend = { ...demo, async compare(input) {
    calls++;
    entered.resolve();
    await release.promise;
    return demoCuration(input);
  } };
  const { path, db, j } = fixture(t, backend);
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
  await entered.promise;
  const other = openJournal(path, backend);
  t.after(() => other.close());
  try {
    await other.curate();
    assert.equal(calls, 1);
    appendEvent(db, { kind: 'admissionWithdrawn', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
      text: '', targets: ['修复'] });
  } finally { release.resolve(); }
  await idle(j);
  assert.equal(db.prepare('SELECT status FROM curation_preparations').get()?.status, 'invalidated');
  assert.equal(db.prepare('SELECT disposition FROM curation_decisions').get()?.disposition, 'selected');
  assert.equal((await start(j)).practice.done, true);
});

test('a new judgment ID alone preserves a selection while the comparison is running', async t => {
  const entered = gate();
  const release = gate();
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    entered.resolve();
    await release.promise;
    return demoCuration(input);
  } });
  const at = new Date().toISOString();
  seedTargets(db);
  appendEvent(db, { id: 'line', kind: 'addWord', surface: 'home', text: '车站', at, context: { intent: 'save' } });
  await entered.promise;
  try {
    addJudgment(db, { id: 'later', eventId: 'line', at, source: 'demo/notice-v3',
      body: { needs: [], uses: [], intended: [] } });
  } finally { release.resolve(); }
  await idle(j);
  const row = db.prepare(`SELECT status FROM curation_preparations
    WHERE plan ->> '$.events[0]' = 'line'`).get();
  assert.equal(row?.status, 'ready');
});

test('withdrawal through a queued exercise immediately retires a matching ready plan', async t => {
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    return { reply: '', action: { kind: 'practice', title: 'Recover', detail: 'Data',
      exercise: { kind: 'recall', prompt: 'Restore a damaged document.', choices: [], answer: '修复', accepted: [], explanation: 'Repair.' } } };
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
  await idle(j);
  const status = () => db.prepare('SELECT status FROM curation_preparations').get()?.status;
  assert.equal(status(), 'ready');
  seedCatalogue(db);
  const card = (await start(j)).practice.card!;
  await j.act({ type: 'withdrawAdmission', id: randomUUID(), form: '修复', cardId: card.id });
  assert.equal(status(), 'invalidated');
});

test('full supply survives prompt change, restart, rollover, quiet, manual and session end without writers', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const writer = recallWriter();
  let comparisons = 0;
  const backend: Backend = { ...demo, tutor: writer.tutor, compare(input) { comparisons++; return demoCuration(input); } };
  const { db, path, j } = fixture(t, backend);
  seedTargets(db, 25);
  await idle(j);
  const stock = () => db.prepare("SELECT * FROM curation_preparations WHERE status='ready' ORDER BY rowid").all();
  const original = stock();
  assert.equal(original.length, 20);
  db.exec("UPDATE curation_worker SET compared='old planning prompt'");
  for (let i = 0; i < 2; i++) {
    const other = openJournal(path, backend);
    await idle(other);
    other.close();
  }
  t.mock.timers.setTime(Date.now() + 86_400_000);
  t.mock.timers.tick(15_000);
  await idle(j);
  seedTargets(db);
  t.mock.timers.tick(12 * 60_000);
  await idle(j);
  seedQueued(db, [catalogue[0]]);
  const { practice } = await start(j);
  assert.equal(practice.card?.id, catalogue[0].id);
  await j.act({ type: 'answer', cardId: practice.card.id, answer: catalogue[0].answer, id: randomUUID() });
  const wrapped = await j.act({ type: 'wrapPractice', sessionId: practice.session!.id, id: randomUUID() });
  assert.ok(wrapped.practice.session?.ended);
  await idle(j);
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
  await j.curate();
  assert.equal(comparisons, 1);
  assert.equal(writer.count(), 20);
  assert.deepEqual(stock(), original);
  const pass = JSON.parse(traceReport(path, ['--pass', 'latest', '--json'])).passes[0];
  assert.equal(pass.trigger, 'manual');
  assert.deepEqual(pass.summary, { daily: 10, target: 20, supply: 20, pending: 0, vacancies: 0,
    kept: 20, held: 0, retired: 0, written: 0, retried: 0, rejected: 0 });
});

for (const picks of [0, 1]) test('a reading position after ' + picks + ' picks cannot repeat a comparison', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const writer = recallWriter();
  let comparisons = 0;
  const backend: Backend = { ...demo, tutor: writer.tutor, async compare(input) {
    comparisons++;
    return (await demoCuration(input)).slice(0, picks);
  } };
  const { db, j, path } = fixture(t, backend);
  seedTargets(db, 5);
  await idle(j);
  assert.equal(comparisons, 1);
  t.mock.timers.tick(15_000);
  t.mock.timers.tick(600_000);
  assert.equal(j.busy(), false, 'publishing selections and writing cards alone did not restart the timer');
  const documentId = j.get().reading.documents[0].id;
  await j.act({ id: randomUUID(), type: 'readingPosition', documentId, paragraphId: j.readingParagraphs(documentId)![1].id });
  t.mock.timers.tick(11 * 60_000);
  await idle(j);
  assert.equal(comparisons, 1, 'after moving through a reading');
  // A journal from before independent review claims is upgraded on open.
  j.close();
  db.exec('ALTER TABLE curation_worker DROP COLUMN review_pid; ALTER TABLE curation_worker DROP COLUMN review_owner');
  const reopened = openJournal(path, backend);
  try { await idle(reopened); } finally { reopened.close(); }
  assert.equal(comparisons, 1, 'after restart');
  assert.equal(writer.count(), picks);
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
});

test('a quiet interval starts again at the last change and fills only two vacancies despite over-selection', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const writer = recallWriter();
  const inputs: CurationView[] = [];
  const { db, j } = fixture(t, { ...demo, tutor: writer.tutor, async compare(input) {
    inputs.push(input);
    const groups = await demoCuration({ ...input, vacancies: 100 });
    return groups.map(group => ({ ...group, focus: group.focus + ' ' + inputs.length }));
  } });
  seedTargets(db, 18);
  await idle(j);
  seedTargets(db, 10);
  t.mock.timers.tick(9 * 60_000);
  seedTargets(db);
  t.mock.timers.tick(9 * 60_000);
  await idle(j);
  assert.equal(inputs.length, 1);
  t.mock.timers.tick(2 * 60_000);
  await idle(j);
  assert.equal(inputs.length, 1, 'quiet checks do not refill above one day');
  await j.curate();
  assert.equal(inputs[1].vacancies, 2);
  assert.deepEqual(inputs[1].candidates.map(c => c.label), words.slice(18, 29).map(([form]) => form));
  assert.equal(writer.count(), 20);
  assert.equal(db.prepare("SELECT count(DISTINCT plan->>'$.members[0].key') n FROM curation_preparations").get()?.n, 20);
});

test('lookup admission belongs to its comparison and the next small change cannot start more model work', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const calls: string[] = [];
  const { db, j, path } = fixture(t, { ...demo, async compare() { calls.push('compare'); return []; },
    async tutor(ctx) {
      calls.push(ctx.trigger);
      if (ctx.trigger === 'admit') return { admission: { decisions: [{ form: '散场', admit: true, reason: 'Useful.' }] } };
      return demoTutor(ctx);
    } });
  const lookup = (documentId: string) => readerLedger(path).record({
    documentId, blockId: 'p', endBlockId: 'p', sourceEnd: 1, startedAt: new Date().toISOString(),
    input: { kind: 'tap', text: '散场以后', start: 0, end: 1 },
    result: { route: 'context', start: 0, end: 2, evidence: {},
      answer: { span: '散场', pinyin: 'sànchǎng', gloss: 'The show ends.' } },
  });
  lookup('one');
  lookup('two');
  await idle(j);
  assert.deepEqual(calls, ['admit', 'compare']);
  assert.equal(db.prepare('SELECT form FROM targets').get()?.form, '散场');
  t.mock.timers.tick(15_000);
  t.mock.timers.tick(600_000);
  assert.equal(j.busy(), false, 'the admission and its new target are in the frozen snapshot');
  lookup('three');
  t.mock.timers.tick(15_000);
  t.mock.timers.tick(600_000);
  await idle(j);
  assert.deepEqual(calls, ['admit', 'compare']);
});

test('wrapping up permits one new comparison even if the previous one chose nothing', async t => {
  let calls = 0;
  const { j, db } = fixture(t, { ...demo, async compare() { calls++; return []; } });
  seedTargets(db);
  await idle(j);
  seedQueued(db, [catalogue[0]]);
  const { practice } = await start(j);
  await j.act({ type: 'answer', id: randomUUID(), cardId: practice.card!.id, answer: catalogue[0].answer });
  await j.act({ type: 'wrapPractice', id: randomUUID(), sessionId: practice.session!.id });
  await idle(j);
  assert.equal(calls, 2);
  assert.equal(db.prepare('SELECT trigger FROM curation_passes ORDER BY seq DESC LIMIT 1').get()?.trigger, 'session end');
});

test('restart recovers a refill after assignments took stock below one day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T14:00:00Z') });
  const inputs: CurationView[] = [];
  const backend: Backend = { ...demo, async compare(input) {
    inputs.push(input);
    return (await demoCuration(input)).slice(0, 10);
  } };
  const { j, db, path } = fixture(t, backend);
  seedTargets(db, 15);
  await idle(j);
  t.mock.timers.tick(60_000);
  const { practice } = await start(j);
  for (let i = 0; i < 2; i++) {
    const cardId = j.get().practice.card!.id;
    await j.act({ type: 'answer', id: randomUUID(), cardId, answer: words[i][0] });
    if (!i) await j.act({ type: 'next', id: randomUUID(), cardId });
  }
  await j.act({ type: 'wrapPractice', id: randomUUID(), sessionId: practice.session!.id });
  j.close(); // Session committed, background check has not taken the claim yet.
  assert.equal(inputs.length, 1);
  const resumed = openJournal(path, backend);
  try {
    await idle(resumed);
    assert.equal(inputs.length, 2);
    assert.equal(inputs[1].vacancies, 5);
    assert.equal(db.prepare("SELECT count(*) n FROM curation_preparations WHERE status='ready'").get()?.n, 13);
  } finally { resumed.close(); }
});

test('restart finishes an interrupted batch with the original activity links, counting pending picks once', async t => {
  const writer = recallWriter();
  const { j, db, path, activity } = fixture(t, { ...demo, tutor: writer.tutor });
  seedTargets(db, 20);
  await idle(j);
  const pass = activity.report(1).actions.find(a => a.label === 'Curate practice · on restart')!;
  db.exec("UPDATE curation_preparations SET status='selected',card=NULL,attempts='[]' WHERE rowid>7");
  const pending = db.prepare("SELECT decision FROM curation_preparations WHERE status='selected'").all();
  assert.equal(pending.length, 13);
  db.prepare("DELETE FROM activity_links WHERE kind='Prepare curated practice' AND reference=?").run(pending[0].decision);
  const resumed = openJournal(path, { ...demo, tutor: writer.tutor, async compare() { throw new Error('No vacancies'); } }, activity);
  try {
    await idle(resumed);
    assert.equal(writer.count(), 33);
    assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
    const jobs = activity.trace(pass.id)!.spans.filter(s => s.label.startsWith('Prepare curated practice · '));
    assert.equal(jobs.length, 32);
    const unknown = activity.report(1).actions.filter(a => a.label.startsWith('Previously queued'));
    assert.deepEqual(unknown.map(a => a.reference), [pending[0].decision]);
  } finally { resumed.close(); }
});

test('activity write failures never stop or repeat a comparison or its card writers', async t => {
  const { tutor, count } = recallWriter();
  let comparisons = 0;
  const { db, j } = fixture(t, { ...demo, tutor, compare(input) { comparisons++; return demoCuration(input); } });
  db.exec(`CREATE TRIGGER reject_link BEFORE INSERT ON activity_links BEGIN SELECT RAISE(ROLLBACK,'no links'); END;
    CREATE TRIGGER reject_finish BEFORE UPDATE OF finishedAt ON activity_spans BEGIN SELECT RAISE(FAIL,'no finish'); END;`);
  seedTargets(db);
  await idle(j);
  assert.equal(comparisons, 1);
  assert.equal(count(), 1);
  assert.equal(db.prepare('SELECT status FROM curation_preparations').get()?.status, 'ready');
});

test('no top-up while practising, including restart and quiet time, then one batch on exhaustion', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const writer = recallWriter();
  let calls = 0;
  const backend: Backend = { ...demo, tutor: writer.tutor, compare(input) { calls++; return demoCuration(input); } };
  const { j, db, path } = fixture(t, backend);
  seedTargets(db, 3);
  await idle(j);
  await start(j);
  seedTargets(db, 20);
  const reopened = openJournal(path, backend);
  await idle(reopened);
  reopened.close();
  t.mock.timers.tick(12 * 60_000);
  await idle(j);
  assert.equal(calls, 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(writer.count(), 3);
    const cardId = j.get().practice.card!.id;
    await j.act({ type: 'answer', cardId, id: randomUUID(), answer: words[i][0] });
    await j.act({ type: 'next', cardId, id: randomUUID() });
    await idle(j);
  }
  assert.equal(j.get().practice.done, true);
  assert.equal(calls, 2);
  assert.equal(writer.count(), 3 + 18);
  assert.match(traceReport(path, ['--pass', 'latest']), /Supply 0 · daily average 8.6 · target 18/);
  assert.equal(j.get().practice.session?.availability, 'ready');
  assert.equal(j.getPractice()!.practice.session?.availability, 'ready');
  assert.ok((await start(j)).practice.card);
  assert.equal(calls, 2);
});

test('checking during and after a failed refill never requests another batch', async t => {
  const entered = gate(), release = gate();
  let comparisons = 0;
  const writer = recallWriter();
  const { j, db } = fixture(t, { ...demo, tutor: writer.tutor, async compare(input) {
    if (++comparisons === 1) return demoCuration(input);
    entered.resolve();
    await release.promise;
    throw new Error('Provider unavailable');
  } });
  seedTargets(db);
  await idle(j);
  const cardId = (await start(j)).practice.card!.id;
  seedTargets(db); // Leave an open subject for the failing comparison.
  await j.act({ type: 'answer', id: randomUUID(), cardId, answer: '车站' });
  const end = await j.act({ type: 'next', id: randomUUID(), cardId });
  assert.equal(end.practice.session?.availability, 'checking');
  await entered.promise;
  try {
    assert.equal(j.get().practice.session?.availability, 'preparing');
    assert.equal((await start(j)).practice.session?.availability, 'preparing');
  } finally { release.resolve(); }
  await idle(j);
  for (let i = 0; i < 2; i++) {
    assert.equal(j.get().practice.session?.availability, 'failed');
    assert.equal(j.getPractice()!.practice.session?.availability, 'failed');
    assert.equal((await start(j)).practice.session?.availability, 'failed');
    await idle(j);
  }
  assert.equal(comparisons, 2);
  assert.equal(writer.count(), 1);
});

test('opening and rechecking an empty Daily mix leaves the worker idle', async t => {
  const { j, db } = fixture(t, demo);
  await idle(j);
  for (let i = 0; i < 2; i++) {
    const { practice } = await start(j);
    assert.equal(practice.session?.finished, 0);
    assert.equal(practice.session?.availability, 'empty');
    await idle(j);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
});

test('a failed comparison retains every valid card and waits for another check', async t => {
  const writer = recallWriter();
  let calls = 0;
  const { j, db, activity } = fixture(t, { ...demo, tutor: writer.tutor, async compare(input) {
    if (++calls > 1) throw new Error('Provider unavailable');
    return demoCuration(input);
  } });
  seedTargets(db, 4);
  await idle(j);
  const before = db.prepare('SELECT * FROM curation_preparations').all();
  seedTargets(db);
  await j.curate();
  await idle(j);
  assert.equal(calls, 2);
  assert.equal(db.prepare('SELECT failure FROM curation_passes ORDER BY seq DESC LIMIT 1').get()?.failure, 'Provider unavailable');
  const failed = activity.report(1).actions.find(a => a.label === 'Curate practice · started manually')!;
  assert.equal(activity.trace(failed.id)?.action.outcome, 'error');
  assert.partialDeepStrictEqual(activity.trace(failed.id)?.preparation, { failure: 'Provider unavailable', cards: [] });
  assert.deepEqual(db.prepare('SELECT * FROM curation_preparations').all(), before);
});

test('a second local handle can finish the retry after the failed owner closes', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  let calls = 0;
  const backend: Backend = { ...demo, async compare() {
    if (++calls === 2) throw new Error('Connection failed');
    return [];
  } };
  const { j, db, path } = fixture(t, backend);
  seedTargets(db);
  await idle(j);
  const other = openJournal(path, backend);
  try {
    await idle(other);
    await other.curate();
  } finally { other.close(); }
  assert.equal(calls, 2);
  t.mock.timers.tick(300_000);
  await idle(j);
  assert.equal(calls, 3);
  assert.equal(db.prepare("SELECT count(*) n FROM curation_passes WHERE trigger='retry'").get()?.n, 1);
});

test('closing during a comparison leaves no failure or retry and releases the tutor claim', async t => {
  const entered = gate(), release = gate();
  const { j, db, path, activity } = fixture(t, { ...demo, async compare() {
    entered.resolve();
    await release.promise;
    throw new Error('Disconnected after close');
  } });
  seedTargets(db);
  await entered.promise;
  j.close();
  release.resolve();
  await turn();
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 0);
  assert.ok(!activity.report(1).actions.some(a => 'outcome' in a && a.outcome === 'error'));
  const resumed = openJournal(path, demo);
  try {
    await idle(resumed);
    assert.equal(db.prepare('SELECT trigger FROM curation_passes').get()?.trigger, 'restart');
    assert.equal(db.prepare('SELECT status FROM curation_preparations').get()?.status, 'ready');
  } finally { resumed.close(); }
});

test('a saved standalone revision is deferred on restart without generating a substitute', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T14:00:00Z') });
  const { db, j, path } = contrastFixture(t, () => repaired);
  await idle(j);
  // Restart on a new practice day so comparison is due. If it fails, the saved pick still reaches preparation.
  t.mock.timers.tick(86_400_000);
  db.exec(`UPDATE curation_worker SET compared='older prompt';
    UPDATE curation_preparations SET status='selected', card=NULL, attempts='[]',
      plan=json_set(plan, '$.group.introduction', 'revision', '$.group.value', 'high')`);
  const calls: TurnContext[] = [];
  seedTargets(db);
  const resumed = openJournal(path, {
    ...demo,
    async compare() { throw new Error('Comparison unavailable'); },
    async tutor(ctx) {
      calls.push(ctx);
      return demoTutor(ctx);
    },
  });
  try {
    await idle(resumed);
    assert.equal(db.prepare('SELECT failure FROM curation_passes ORDER BY seq DESC LIMIT 1').get()!.failure,
      'Comparison unavailable');
    assert.equal(calls.length, 0);
    const gap = db.prepare('SELECT status,detail,card,json_array_length(attempts) AS count FROM curation_preparations').get()!;
    assert.equal(gap.status, 'deferred');
    assert.match(String(gap.detail), /revision/);
    assert.equal(gap.count, 1);
    assert.equal(gap.card, null);
    const result = await start(resumed);
    assert.ok(result.practice.done);
    assert.equal(result.practice.card, null);
  } finally { resumed.close(); }
});

test('opening an older journal keeps its cards and history but does not write the old ranking', async t => {
  const writer = recallWriter();
  const { db, j, path } = fixture(t, { ...demo, tutor: writer.tutor });
  seedTargets(db, 20);
  await idle(j);
  db.exec(`ALTER TABLE curation_worker DROP COLUMN review_pid;
    ALTER TABLE curation_worker DROP COLUMN review_owner;
    ALTER TABLE curation_preparations DROP COLUMN retired_in;
    UPDATE curation_preparations SET status='selected',card=NULL,attempts='[]' WHERE rowid>10;
    UPDATE curation_preparations SET status='reserve' WHERE rowid=1`);
  const original = db.prepare('SELECT decision,card FROM curation_preparations WHERE card IS NOT NULL').all();
  const history = db.prepare('SELECT * FROM curation_decisions').all();
  const other = openJournal(path, { ...demo, tutor: writer.tutor });
  try {
    await idle(other);
    assert.equal(writer.count(), 20);
    assert.deepEqual(db.prepare("SELECT decision,card FROM curation_preparations WHERE status='ready'").all(), original);
    assert.deepEqual(db.prepare('SELECT * FROM curation_decisions').all(), history);
    assert.equal(db.prepare("SELECT count(*) n FROM curation_preparations WHERE status='deferred'").get()?.n, 10);
  } finally { other.close(); }
});

test('the last usable preparation stays available during a slow addition and after a provider failure', async t => {
  const entered = gate();
  const release = gate();
  let replace = false;
  const { tutor } = recallWriter(async () => {
    if (replace) {
      entered.resolve();
      await release.promise;
      throw new Error('Provider unavailable');
    }
  });
  const { db, j } = fixture(t, { ...demo, tutor, async compare(input) {
    const groups = await demoCuration(input);
    if (replace) for (const group of groups) group.focus += ' with a new situation';
    return groups;
  } });
  seedTargets(db, 3);
  await idle(j);
  const original = db.prepare("SELECT card->>'id' AS id FROM curation_preparations WHERE status='ready' ORDER BY rowid").all();
  seedTargets(db);
  replace = true;
  const work = j.curate();
  try {
    await entered.promise;
    assert.equal((await start(j)).practice.card!.id, original[0].id);
  } finally { release.resolve(); }
  await work;
  assert.ok(db.prepare("SELECT 1 FROM curation_preparations WHERE status='deferred' AND detail LIKE '%Provider unavailable%'").get());
  const cardId = j.get().practice.card!.id;
  await j.act({ type: 'answer', cardId, id: randomUUID(), answer: '车站' });
  const next = await j.act({ type: 'next', id: randomUUID(), cardId });
  assert.equal(next.practice.card!.id, original[1].id);
});

test('first upgrade discards unseen mechanical picks while keeping the visible card and a personal request', async t => {
  const root = mkdtempSync(join(tmpdir(), 'journal-cutover-'));
  const path = join(root, 'copy.sqlite');
  t.after(() => rmSync(root, { recursive: true }));
  openJournal(path, demo).close();
  using db = new DatabaseSync(path);
  db.exec('DROP TABLE curation_worker');
  const old = { ...catalogue[1], purpose: 'review', id: 'prior-pick' };
  const request = { ...catalogue[1], id: 'asked-for-it' };
  const session = newSession(new Date());
  const practice = { started: true, mode: 'Daily mix', session: { ...session, shownAt: session.startedAt },
    cards: [catalogue[0], old, catalogue[2]], index: 0, result: null };
  db.prepare('UPDATE practice_state SET practice=?,pending=?').run(JSON.stringify(practice),
    JSON.stringify([{ ...old, id: 'parked-pick' }, request]));
  const j = openJournal(path, demo);
  try {
    await idle(j);
    assert.equal(db.prepare('SELECT count(*) AS n FROM events').get()!.n, 0);
    const cardId = j.get().practice.card!.id;
    assert.equal(cardId, catalogue[0].id);
    await j.act({ type: 'answer', id: randomUUID(), answer: catalogue[0].answer, cardId });
    const next = (await j.act({ type: 'next', id: randomUUID(), cardId })).practice.card!;
    assert.equal(next.id, request.id);
    await j.act({ type: 'answer', id: randomUUID(), answer: request.answer, cardId: next.id });
    assert.equal((await j.act({ type: 'next', id: randomUUID(), cardId: next.id })).practice.done, true);
    assert.deepEqual(db.prepare('SELECT card FROM curation_servings ORDER BY rowid').all().map(row => row.card), [cardId, next.id]);
  } finally { j.close(); }
});

const ask = (message: string, source = '') => ({ id: randomUUID(), type: 'tutor' as const, surface: 'home', source, message });
const requestRows = (db: DatabaseSync) => db.prepare(`SELECT r.event,r.title,r.encounter,p.status,p.card,p.plan,p.attempts
  FROM practice_requests r LEFT JOIN curation_preparations p ON p.decision=r.decision ORDER BY r.rowid`).all();

test('a targetless contrast loses its rank until a request joins the same lookup and learner line', async t => {
  const focus = 'Distinguish 级别 from 档次';
  const rationale = 'The learner is comparing two kinds of level.';
  const line = '这家酒店是什么级别？';
  const inputs: CurationView[] = [];
  const writers: TurnContext[] = [];
  const { db, path, j, activity } = fixture(t, { ...demo, async compare(input) {
    inputs.push(input);
    const lookup = input.candidates.find(c => c.lookups)!;
    const targets = input.candidates.filter(c => c.target);
    const write = (c: typeof lookup) => ({ members: [c.id], introduction: 'direct', taughtAt: null,
      focus: c.label, rationale: 'Recall this word.', objectives: ['production'] });
    const members = input.candidates.filter(c => c === lookup || c.learnerRequest || c.observation?.line === line);
    return decisions(input, { additions: [...targets.slice(1).map(write), { introduction: 'direct', taughtAt: null, focus,
      rationale, objectives: ['contrast'], members: members.map(c => c.id) }, ...targets.slice(0, 1).map(write)] });
  }, async tutor(ctx) {
    if (ctx.trigger === 'practice') writers.push(ctx);
    return demoTutor(ctx);
  } });
  const at = new Date().toISOString();
  readerLedger(path).record({ documentId: 'doc', blockId: 'p', endBlockId: 'p', sourceEnd: 2,
    input: { kind: 'tap', text: '档次', start: 0, end: 1 }, startedAt: at,
    result: { route: 'context', start: 0, end: 2, answer: { span: '档次', pinyin: 'dàngcì', gloss: 'tier' }, evidence: {} } });
  appendEvent(db, { kind: 'chat', surface: 'talk', text: line, id: 'line', at });
  seedTargets(db, 2);
  await idle(j);

  const reason = 'A direct contrast needs an eligible practice target in the group';
  const story = activity.trace(activity.report(1).actions[0].id)!.preparation!;
  assert.deepEqual(story.others, [{ decision: 'deferred', focus, rationale, reason }]);
  assert.equal(story.cards[0].rationale, 'Recall this word.');
  const trace = traceReport(path, ['--form', '档次']);
  assert.match(trace, /deferred · 档次/);
  assert.ok(trace.includes('Cannot prepare · ' + reason));
  const deferred = JSON.parse(traceReport(path, ['--form', '档次', '--json'])).passes[0].decisions
    .find((d: { group: { focus: string } }) => d.group.focus === focus);
  assert.equal(deferred.preparation, null);
  assert.equal(deferred.group.rank, null);
  assert.equal(deferred.group.decision, 'deferred');
  assert.equal(deferred.group.infeasibilityReason, reason);
  assert.equal(deferred.group.rationale, rationale);
  assert.deepEqual(deferred.group.objectives, ['contrast']);
  assert.equal(deferred.group.members[1].rationale, rationale);
  assert.equal(db.prepare("SELECT rank FROM curation_decisions WHERE disposition='deferred'").get()!.rank, null);
  const ordered = db.prepare(`SELECT d.rank, d.body_json ->> '$.focus' AS focus, p.status FROM curation_decisions d
    JOIN curation_preparations p ON p.decision=d.id ORDER BY d.rank`).all();
  assert.deepEqual(ordered.map(r => [r.rank, r.focus, r.status]), [[1, '车票', 'ready'], [2, '车站', 'ready']]);
  assert.deepEqual(writers.map(ctx => ctx.writer?.focus), ordered.map(r => r.focus));
  assert.deepEqual(db.prepare('SELECT form FROM targets ORDER BY id').all().map(row => row.form), ['车站', '车票']);

  await j.act(ask('Can I practise 级别 vs 档次?'));
  await idle(j);
  const previous = inputs[1].candidates.filter(c => c.lookups || c.observation?.line === line);
  assert.equal(previous.length, 2);
  for (const { prior } of previous) {
    assert.equal(prior?.decision, 'deferred');
    assert.equal(prior?.focus, focus);
    assert.equal(prior?.rationale, rationale);
    assert.equal(prior?.infeasibilityReason, reason);
  }
  const [request] = requestRows(db);
  assert.equal(request.status, 'ready');
  const { group } = JSON.parse(String(request.plan));
  assert.equal(group.members.length, 3);
  assert.equal(group.decision, 'selected');
  assert.equal(group.rank, 1);
  assert.equal(group.infeasibilityReason, undefined);
  assert.deepEqual(JSON.parse(String(request.card)).choices, ['级别', '档次']);
  assert.deepEqual(db.prepare('SELECT form FROM targets ORDER BY id').all().map(row => row.form), ['车站', '车票']);
});

for (const [introduction, objective] of [
  ['direct', 'production'], ['refresh', 'production'], ['direct', 'recognition'],
] as const) {
  test('the schedule reserves production while recognition keeps its timing check · ' + introduction + ' ' + objective, async t => {
    let compared: CurationView | undefined;
    const { j, db } = fixture(t, { ...demo, async compare(input) {
      compared = input;
      return (await demoCuration(input)).map(g => ({ ...g, decision: 'selected', rank: 1, introduction, objectives: [objective] }));
    } });
    const at = new Date().toISOString();
    const targets = ['修复'];
    upsertTarget(db, { form: targets[0], origin: 'noticed', at, gloss: 'restore' });
    appendEvent(db, { kind: 'lesson', id: 'lesson', surface: 'practice', text: '', at, targets,
      context: { graduation: { policy: 'A', version: 'graduation-v1' }, sentences: ['修复文件。'] } });
    appendEvent(db, { kind: 'answer', id: 'answer', surface: 'practice', text: targets[0], at, targets,
      context: { kind: 'recall' } });
    addJudgment(db, { id: 'grade', eventId: 'answer', at, source: 'rule:recall-v1', body: { correct: true, targets } });
    if (objective === 'recognition') appendEvent(db, { kind: 'answer', id: 'known', surface: 'practice', text: '', at, targets,
      context: { kind: 'read', recognition: 'known', meaning: 'restore' } });
    // A new mistake reopens the subject without removing the schedule or read cooldown.
    appendEvent(db, { kind: 'answer', id: 'miss', surface: 'practice', text: '', at, targets,
      context: { kind: 'recall', correct: false } });
    await idle(j);
    const timing = compared?.candidates.find(c => c.label === targets[0])?.practice;
    assert.ok(timing?.recallScheduled);
    assert.ok(!('due' in timing) && !('stage' in timing) && !timing.refresh);
    if (objective === 'production') {
      assert.equal(db.prepare('SELECT count(*) AS n FROM curation_preparations').get()!.n, 0);
      return;
    }
    const row = db.prepare(`SELECT d.disposition,d.rank,p.status,p.detail FROM curation_decisions d
      JOIN curation_preparations p ON p.decision=d.id`).get()!;
    assert.equal(row.disposition, 'selected');
    assert.equal(row.rank, 1);
    assert.equal(row.status, 'deferred');
    assert.equal(row.detail, 'Recognition check is cooling down');
  });
}

test('a refresh without a usable encounter is deferred before preparation', async t => {
  const { j, db } = fixture(t, demo);
  const at = new Date().toISOString();
  const targets = ['挪'];
  upsertTarget(db, { form: targets[0], origin: 'noticed', at });
  appendEvent(db, { kind: 'answer', id: 'miss', surface: 'practice', text: '', at, targets, context: { kind: 'recall' } });
  addJudgment(db, { id: 'grade', eventId: 'miss', at, source: 'rule:recall-v1', body: { correct: false, targets } });
  await idle(j);
  const row = db.prepare("SELECT disposition,body_json ->> '$.infeasibilityReason' AS reason FROM curation_decisions").get()!;
  assert.equal(row.disposition, 'deferred');
  assert.equal(row.reason, 'No recorded encounter for this refresh');
  assert.equal(db.prepare('SELECT count(*) n FROM curation_preparations').get()!.n, 0);
});

test('Tutor, unguided Home and margin requests reach the same writer without established targets', async t => {
  const writers: TurnContext[] = [];
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger === 'practice') writers.push(ctx);
    return demoTutor(ctx);
  } });
  await idle(j);
  const word = ask('Please give me practice on 挪 in this sense.', '把椅子挪一下。');
  const reply = await j.act(word);
  assert.match(reply.tutor.at(-1)!.text, /noted.*later practice/);
  assert.deepEqual(reply.pending, []);
  await j.act(word);
  await j.act({ type: 'capture', captureKind: 'question', id: 'pattern', text: 'Can I practise 被认为是?' });
  const quote = '这家酒店是什么档次？';
  const { chat: [line] } = await j.act({ id: 'chat', type: 'chat', message: quote, source: '' });
  await j.act({ type: 'annotationPost', askTutor: true, id: 'margin', message: 'Can I practise 级别 vs 档次?',
    anchor: { surface: 'chat', ownerId: 'first', startId: line.id!, endId: line.id!, startOffset: 0, endOffset: quote.length, quote } });
  await idle(j);
  assert.deepEqual(requestRows(db).map(r => r.event), [word.id, 'pattern', 'margin']);
  assert.equal(writers.filter(ctx => ctx.learnerRequests).length, 3);
  const rows = requestRows(db);
  assert.deepEqual(rows.map(r => r.status), ['ready', 'ready', 'ready']);
  const [move, pattern, comparison] = rows.map(r => JSON.parse(String(r.card)));
  assert.equal(move.answer, '挪');
  assert.equal(move.source, word.source);
  assert.equal(pattern.answer, '被认为是');
  assert.deepEqual(comparison.choices, ['级别', '档次']);
  assert.ok(comparison.source.includes(quote));
  const calls = writers.filter(ctx => ctx.learnerRequests);
  assert.equal(calls.length, 3);
  const input = situations.practiceGen.buildInput(calls[0]);
  assert.equal(input.encounter, word.source);
  assert.equal(input.focus, '挪');
  assert.equal(calls[0].learnerRequests![0].message, word.message);
  assert.deepEqual(calls[2].compareForms, ['级别', '档次']);
  assert.equal(db.prepare('SELECT count(*) n FROM targets').get()!.n, 0);
});

test('a comparison retries a list of answers once and serves one expression in one gap', async t => {
  const calls: TurnContext[] = [];
  const action = { kind: 'practice' as const, title: 'Degree or size?', detail: 'Distinguish symptoms from size.' };
  const forms = ['轻微', '微小'];
  const exercise = { kind: 'recall' as const, choices: [], accepted: [],
    explanation: '轻微 describes how mild a symptom is. 微小 describes tiny size.' };
  const rejected = { reply: '', action: { ...action, exercise: {
    ...exercise, prompt: 'Mild nausea; a tiny crack.', answer: '轻微的恶心感；微小的裂纹',
  } } };
  const { j } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger === 'ask') return { reply: 'Noted.', action: { ...action, forms } };
    if (ctx.trigger !== 'practice') return demoTutor(ctx);
    calls.push(ctx);
    if (!ctx.preparationRetry) return rejected;
    return { reply: '', action: { ...action, exercise: {
      ...exercise, prompt: '症状很____，不影响睡觉。', hint: 'mild', answer: '轻微',
      translation: 'The symptoms are mild and don’t interfere with sleep.',
    } } };
  } });
  await idle(j);
  await j.act(ask('Can I practise 轻微 vs 微小?'));
  await idle(j);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].compareForms, forms);
  assert.match(calls[1].preparationRetry!.reason, /one expression/);
  assert.deepEqual(calls[1].preparationRetry!.rejectedDraft, rejected);
  const card = (await start(j)).practice.card!;
  assert.equal(card.kind, 'recall');
  assert.equal(card.prompt, '症状很____，不影响睡觉。');
  const result = await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: '轻微' });
  assert.equal(result.practice.result?.correct, true);
});

test('an omitted or grouped request still gets a preparation', async t => {
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    const request = input.candidates.find(c => c.learnerRequest);
    if (!request) return demoCuration(input);
    const target = input.candidates.find(c => c.target)!;
    const fallback = decisions(input, { additions: [] });
    assert.equal(fallback[0].id, request.id);
    assert.equal(fallback[0].introduction, 'direct');
    return decisions(input, { additions: [{ members: [target.id, request.id], focus: 'Use 挪', objectives: ['production'],
      rationale: 'Request and target agree', introduction: 'lesson', taughtAt: null }] });
  } });
  await idle(j);
  upsertTarget(db, { form: '挪', origin: 'noticed', at: new Date().toISOString() });
  await j.act(ask('Queue practice for 挪.'));
  await idle(j);
  await j.curate();
  await j.curate();
  assert.equal(requestRows(db)[0].status, 'ready');
  assert.equal(db.prepare('SELECT count(*) n FROM curation_preparations').get()!.n, 1);
  assert.equal(JSON.parse(String(requestRows(db)[0].plan)).members.length, 2);
  const [attempt] = JSON.parse(String(requestRows(db)[0].attempts));
  const job = db.prepare("SELECT reference FROM activity_spans WHERE kind='job' AND id=?").get(attempt.activitySpanId);
  assert.equal(job?.reference, JSON.parse(String(requestRows(db)[0].plan)).id);
});

test('lookup distinguishes a request, a waiting card, an active card and no match across restart and rollover', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  let writers = 0;
  const backend: Backend = { ...demo, async tutor(ctx) {
    if (ctx.learnerRequests) writers++;
    return demoTutor(ctx);
  } };
  const { db, j, path } = fixture(t, backend);
  await idle(j);
  const question = 'Is there already an exercise for 烛芯剪?';
  const status = async (journal: Journal) => (await journal.act(ask(question))).tutor.at(-1)!.text;
  assert.match(await status(j), /don’t see/);
  await j.act(ask('What does 烛芯剪 mean?'));
  assert.equal(requestRows(db).length, 0);
  const action = ask('Queue practice for 烛芯剪.');
  await j.act(action);
  assert.match(await status(j), /still to prepare.*烛芯剪/);
  await idle(j);
  j.close();
  const restarted = openJournal(path, backend);
  t.after(() => restarted.close());
  await idle(restarted);
  assert.match(await status(restarted), /Waiting for later.*烛芯剪/);
  const card = JSON.parse(String(requestRows(db)[0].card));
  await restarted.act(action);
  await restarted.curate();
  t.mock.timers.setTime(Date.now() + 86400000);
  t.mock.timers.tick(15_000);
  await idle(restarted);
  assert.equal((await start(restarted)).practice.card?.id, card.id);
  assert.match(await status(restarted), /current session.*烛芯剪/);
  await restarted.act({ type: 'answer', id: 'answer', cardId: card.id, answer: '烛芯剪' });
  await restarted.act({ type: 'next', id: 'next', cardId: card.id });
  await restarted.curate();
  assert.match(await status(restarted), /don’t see/);
  assert.deepEqual(requestRows(db).map(r => r.status), ['assigned']);
  assert.equal(writers, 1);
});

test('requested practice follows owed recall and outranks a ready review and a higher-ranked tutor pick', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const { db, j } = fixture(t, { ...demo, async compare(input) {
    const groups = (await demoCuration(input)).filter(g => g.focus !== '窗台');
    let rank = 0;
    return groups.reverse().map(g => g.rank ? { ...g, rank: ++rank } : g);
  } });
  await idle(j);
  await j.act(ask('Queue practice for 被认为是.'));
  scheduledWord(db, '窗台', 'windowsill');
  const at = new Date().toISOString();
  upsertTarget(db, { form: '烛芯剪', origin: 'noticed', at });
  upsertTarget(db, { form: '有所', origin: 'noticed', at });
  const first = { id: 'owed', purpose: 'settle', stage: 'first', targets: ['有所'], source: '',
    kind: 'recall', choices: [], answer: '有所', prompt: '气温____上升。', hint: 'somewhat', translation: 'Temperatures rose somewhat.', explanation: 'Some change.' };
  appendEvent(db, { kind: 'lesson', id: 'lesson', ref: 'lesson-card', surface: 'practice', text: '', at, targets: ['有所'],
    context: { graduation: { policy: 'A', version: 'graduation-v1' }, sentences: ['情况有所改善。'], firstRecall: first } });
  await idle(j);
  await j.curate();
  assert.equal(db.prepare("SELECT count(*) n FROM curation_preparations WHERE status='ready'").get()!.n, 3);
  assert.equal(reviewRows(db)[0].status, 'ready');
  assert.equal(JSON.parse(String(requestRows(db)[0].plan)).group.rank, 2);
  assert.equal((await start(j)).practice.card?.id, first.id);
  await j.act({ type: 'answer', id: 'answer', cardId: first.id, answer: first.answer });
  const next = await j.act({ type: 'next', id: 'next', cardId: first.id });
  assert.equal(next.practice.card?.id, JSON.parse(String(requestRows(db)[0].card)).id);
});

test('a request rejected twice names the failure once and never returns for another pass', async t => {
  const attempts: TurnContext[] = [];
  const { db, j, path } = fixture(t, { ...demo, async tutor(ctx) {
    if (!ctx.learnerRequests) return demoTutor(ctx);
    attempts.push(ctx);
    return { action: null };
  } });
  await idle(j);
  await j.act(ask('Queue practice for 级别 vs 档次.'));
  await j.curate();
  await j.curate();
  assert.equal(attempts.length, 2);
  assert.match(attempts[1].preparationRetry!.reason, /No usable exercise/);
  const restarted = openJournal(path, demo);
  try {
    await idle(restarted);
    assert.equal(restarted.get().activity.filter(a => /Couldn’t prepare.*级别.*档次/.test(a.text)).length, 1);
    assert.deepEqual(requestRows(db).map(r => r.status), ['failed']);
    assert.equal(db.prepare('SELECT count(*) n FROM curation_preparations').get()!.n, 1);
  } finally { restarted.close(); }
});

test('all requests get an attempt and a failed comparison leaves them open', async t => {
  let offline = true;
  const { j, db } = fixture(t, { ...demo, async compare(input) {
    if (offline) throw new Error('Unavailable');
    return demoCuration(input);
  } });
  await idle(j);
  for (const form of ['责任分配', '毫不相关', '毫无关系', '让人觉得', '被认为是', '有所', '烛芯剪', '只是', '散场'])
    await j.act(ask('Queue practice for ' + form));
  await idle(j);
  await j.curate();
  assert.equal(requestRows(db).filter(row => row.status === null).length, 9);
  offline = false;
  await j.curate();
  assert.equal(requestRows(db).filter(row => row.status === 'ready').length, 9);
});

for (const stock of [0, 20]) test('a fresh request bypasses the retry limit with ' + stock + ' cards', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  let calls = 0;
  const backend: Backend = { ...demo, async compare(input) {
    calls++;
    if (calls === 2 || calls === 3) throw new Error('Offline');
    return stock && calls === 1 ? demoCuration(input) : [];
  } };
  const { j, db, path } = fixture(t, backend);
  seedTargets(db, stock || 1);
  await idle(j);
  assert.equal(db.prepare("SELECT count(*) n FROM curation_preparations WHERE status='ready'").get()?.n, stock);
  await j.act(ask('Queue practice for 挪.'));
  await idle(j);
  assert.equal(calls, 2, 'the first request runs immediately');
  j.close();
  const resumed = openJournal(path, backend);
  try {
    await idle(resumed);
    assert.equal(calls, 2);
    t.mock.timers.tick(300_000);
    await idle(resumed);
    assert.equal(calls, 3);
    seedTargets(db);
    t.mock.timers.tick(15_000);
    t.mock.timers.tick(600_000);
    await idle(resumed);
    assert.equal(calls, 3);
    assert.equal(requestRows(db)[0].status, null);
    await resumed.act(ask('Queue practice for 被认为是.'));
    await idle(resumed);
    assert.equal(calls, 4, 'immediate after a failed comparison');
    assert.deepEqual(requestRows(db).map(r => r.status), ['ready', 'ready']);
  } finally { resumed.close(); }
});

test('a withdrawn expression remains excluded even when requested in a comparison', async t => {
  const { j, db } = fixture(t, demo);
  await idle(j);
  appendEvent(db, { id: 'remove', kind: 'admissionWithdrawn', surface: 'practice', at: new Date().toISOString(),
    text: '', targets: ['档次'] });
  await j.act(ask('Give me something on 级别 vs 档次'));
  await j.curate();
  assert.equal(requestRows(db)[0].status, 'failed');
  assert.equal((await start(j)).practice.card, null);
});

test('a requested pattern reaches practice with just its first connector missing', async t => {
  const form = '之所以…是因为…';
  const prompt = '我们____改坐火车，是因为航班取消了。';
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger === 'ask') return { reply: 'Noted.', action: {
      kind: 'practice', title: form, detail: 'Explain a decision.', forms: [form],
    } };
    if (!ctx.learnerRequests) return demoTutor(ctx);
    return { action: { kind: 'practice', title: 'Travel', detail: 'Explain a decision.',
      exercise: { kind: 'recall', prompt, hint: 'The reason we…', choices: [], answer: '之所以', accepted: [],
        translation: 'We switched to the train because our flight was cancelled.',
        explanation: '之所以 introduces the decision.' } } };
  } });
  await idle(j);
  await j.act(ask('Can I practise ' + form + '?'));
  await idle(j);
  assert.equal(requestRows(db)[0].status, 'ready');
  assert.equal((await start(j)).practice.card?.prompt, prompt);
});

test('a writer cannot switch the requested word and gets the rejected draft to repair', async t => {
  const calls: TurnContext[] = [];
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (!ctx.learnerRequests) return demoTutor(ctx);
    calls.push(ctx);
    return ctx.preparationRetry ? demoTutor(ctx) : { action: {
      kind: 'practice', title: 'Different word', detail: 'A different point',
      exercise: { kind: 'recall', prompt: 'Go out for air.', answer: '透透气', choices: [], accepted: [], explanation: 'Take a break.' },
    } };
  } });
  await idle(j);
  await j.act(ask('Queue practice for 烛芯剪.'));
  await j.curate();
  assert.equal(calls.length, 2);
  assert.match(calls[1].preparationRetry!.reason, /requested expression/);
  assert.match(JSON.stringify(calls[1].preparationRetry!.rejectedDraft), /透透气/);
  assert.equal(JSON.parse(String(requestRows(db)[0].card)).answer, '烛芯剪');
});

test('a full supply bypasses reading admission and an explicit request gets the only new writer and first opening', async t => {
  const writer = recallWriter();
  let admissions = 0;
  const inputs: CurationView[] = [];
  const backend: Backend = { ...demo, async compare(input) {
    inputs.push(input);
    return demoCuration(input);
  }, async tutor(ctx) {
    if (ctx.trigger === 'admit') admissions++;
    return ctx.learnerRequests || ctx.trigger !== 'practice' ? demoTutor(ctx) : writer.tutor(ctx);
  } };
  const { db, j, path } = fixture(t, backend);
  seedTargets(db, 23);
  await idle(j);
  const stock = () => db.prepare("SELECT decision,card FROM curation_preparations WHERE status='ready' ORDER BY rowid").all();
  const original = stock();
  assert.equal(original.length, 20);
  for (const documentId of ['one', 'two']) readerLedger(path).record({
    documentId, blockId: 'p', endBlockId: 'p', sourceEnd: 1, startedAt: new Date().toISOString(),
    input: { kind: 'tap', text: '散场以后', start: 0, end: 1 },
    result: { route: 'context', start: 0, end: 2, evidence: {},
      answer: { span: '散场', pinyin: 'sànchǎng', gloss: 'The show ends.' } },
  });
  const other = openJournal(path, backend);
  await idle(other);
  other.close();
  await j.curate();
  assert.equal(admissions, 0);
  assert.equal(inputs.length, 1);
  await j.act(ask('Queue practice for 挪.'));
  await idle(j);
  assert.equal(admissions, 1);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[1].vacancies, 0);
  assert.ok(inputs[1].candidates.every(c => !words.slice(0, 20).some(([form]) => c.label === form)));
  assert.equal(writer.count(), 20);
  const [request] = requestRows(db);
  assert.equal(request.status, 'ready');
  assert.equal((await start(j)).practice.card!.id, JSON.parse(String(request.card)).id);
  assert.deepEqual(stock(), original);
});

test('a failed batch uses one retry per card and waits for an independent check', async t => {
  let calls = 0;
  const { db, j, path } = fixture(t, { ...demo, async tutor() { calls++; return { action: null }; } });
  seedTargets(db, 3);
  await idle(j);
  assert.equal(calls, 6);
  assert.equal((await start(j)).practice.session?.availability, 'failed');
  assert.equal((await start(j)).practice.session?.availability, 'failed');
  await idle(j);
  assert.equal(calls, 6);
  assert.equal(db.prepare('SELECT count(*) n FROM curation_passes').get()?.n, 1);
  assert.match(traceReport(path, ['--pass', 'latest']), /written 0 · retried 3 · rejected 3/);
  await j.curate();
  assert.equal(calls, 12);
});

test('a flag retires its source alone, and a changed target sense retires the original decision during writing', async t => {
  const entered = gate(), release = gate();
  const { db, j, path } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.practiceWord?.title === '修复') {
      entered.resolve();
      await release.promise;
    }
    return demoTutor(ctx);
  } });
  upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString(), gloss: 'restore' });
  seedTargets(db, 2);
  for (const form of ['车站', '车票']) appendEvent(db, { id: randomUUID(), kind: 'addWord', surface: 'home',
    text: form, at: new Date().toISOString(), context: { intent: 'save' } });
  await entered.promise;
  db.exec("UPDATE targets SET gloss='repair a machine' WHERE form='修复'");
  release.resolve();
  await idle(j);
  const first = db.prepare("SELECT status,detail FROM curation_preparations WHERE plan->>'$.forms[0]'='修复'").get()!;
  assert.equal(first.status, 'invalidated');
  assert.equal(first.detail, 'Target sense changed');
  const [source, other] = db.prepare(`SELECT decision,card,plan->>'$.events[0]' AS event FROM curation_preparations
    WHERE status='ready' AND plan->>'$.events[0]' IS NOT NULL`).all();
  appendEvent(db, { id: randomUUID(), kind: 'flag', surface: 'practice', ref: String(source.event), text: '', at: new Date().toISOString() });
  await j.curate();
  assert.equal(db.prepare('SELECT status FROM curation_preparations WHERE decision=?').get(source.decision)?.status, 'invalidated');
  assert.equal(db.prepare("SELECT card FROM curation_preparations WHERE decision=? AND status='ready'").get(other.decision)?.card, other.card);
  assert.match(traceReport(path, ['--pass', 'latest']), /Retired .*Flagged evidence/);
});

const reviewRows = (db: DatabaseSync) => db.prepare(`SELECT p.status, p.card, p.attempts, p.plan FROM curation_preparations p
  JOIN curation_decisions d ON d.id=p.decision JOIN curation_passes c ON c.id=d.pass WHERE c.trigger='schedule' ORDER BY p.rowid`).all();

test('one manual check owns both reviews, their calls and spend, independently of tutor work', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const { db, j, activity, path } = fixture(t, { ...demo, compare: demoCuration, async tutor(ctx) {
    if (!['窗台', '楼梯'].includes(ctx.practiceWord?.title ?? '')) return demoTutor(ctx);
    return activityStep('model', 'Write review', async span => {
      span.usage({ usage: { cost: 0.125 } });
      return demoTutor(ctx);
    }, { provider: 'openrouter' });
  } });
  seedTargets(db);
  await idle(j);
  const checks = () => activity.report(1).actions.filter(a => a.label.startsWith('Scheduled reviews'));
  assert.deepEqual(checks(), []);
  seedTargets(db);
  scheduledWord(db, '窗台', 'windowsill');
  scheduledWord(db, '楼梯', 'stairs');
  await j.curate();
  assert.deepEqual(checks().map(a => a.label), ['Scheduled reviews · started manually']);
  const [check] = checks();
  assert.equal(check.kind, 'action');
  assert.equal(check.phase, 'background');
  const trace = activity.trace(check.id)!;
  const jobs = trace.spans.filter(s => s.kind === 'job');
  const reviews = reviewRows(db);
  assert.deepEqual(reviews.map(r => r.status), ['ready', 'ready']);
  assert.deepEqual(jobs.map(s => s.reference), reviews.map(r => JSON.parse(String(r.plan)).id));
  assert.deepEqual(jobs.map(s => s.id), reviews.map(r => JSON.parse(String(r.attempts))[0].activitySpanId));
  assert.deepEqual(trace.spans.filter(s => s.kind === 'model').map(s => s.parentId), jobs.map(s => s.id));
  assert.equal(check.callCount, 2);
  assert.equal(check.knownUsd, 0.25);
  const { summary, actions } = activity.report(1);
  assert.equal(summary.calls, 2);
  assert.equal(summary.knownUsd, 0.25);
  assert.ok(!actions.some(a => a.label.startsWith('Previously queued')));
  assert.match(traceReport(path, ['--pass', check.reference!]), /schedule · started manually/);
  assert.partialDeepStrictEqual(diagnostics(path, '/api/diagnostics/supply').body, {
    scheduledReviews: [{ trigger: 'schedule', reviewCause: 'started manually', written: 2 }],
  });
  assert.equal(JSON.parse(traceReport(path, ['--pass', 'latest', '--json'])).passes[0].trigger, 'manual');
  await j.curate();
  assert.equal(checks().length, 1, 'no new action without a new selection');
});

test('restart queues the check before a simultaneous manual run, then session end queues its own', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const { db, j, activity } = fixture(t, demo);
  seedTargets(db, 2);
  scheduledWord(db, '窗台', 'windowsill');
  await j.curate();
  const causes = () => db.prepare("SELECT review_cause FROM curation_passes WHERE trigger='schedule' ORDER BY seq")
    .all().map(row => row.review_cause);
  assert.deepEqual(causes(), ['restart']);
  const { practice } = await start(j);
  await idle(j);
  scheduledWord(db, '楼梯', 'stairs');
  await j.act({ id: randomUUID(), type: 'wrapPractice', sessionId: practice.session!.id });
  await idle(j);
  assert.deepEqual(causes(), ['restart'], 'the visible review is still open');
  await j.act({ id: randomUUID(), type: 'skipExercise', cardId: practice.card!.id });
  await idle(j);
  assert.deepEqual(causes(), ['restart', 'session end']);
  assert.deepEqual(activity.report(1).actions.filter(a => a.label.startsWith('Scheduled reviews')).map(a => a.label),
    ['Scheduled reviews · after a session', 'Scheduled reviews · on restart']);
});

for (const interrupted of ['selection', 'rejection']) {
  test('restart after ' + interrupted + ' keeps the original check even when another selects first', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
    const backend: Backend = { ...demo, compare: demoCuration, async tutor(ctx) {
      if (interrupted === 'rejection' && ctx.practiceWord?.title === '窗台' && !ctx.preparationRetry) return { action: null };
      return demoTutor(ctx);
    } };
    const { db, j, path, activity } = fixture(t, backend);
    seedTargets(db);
    await idle(j);
    scheduledWord(db, '窗台', 'windowsill');
    await j.curate();
    j.close();
    const original = activity.report(1).actions.find(a => a.label === 'Scheduled reviews · started manually')!;
    // Restore the committed boundary, including the crash window before activity linking.
    const first = JSON.parse(String(reviewRows(db)[0].attempts))[0];
    const keep = interrupted === 'rejection';
    db.prepare("UPDATE curation_preparations SET status='selected',card=NULL,attempts=? WHERE decision=?")
      .run(JSON.stringify(keep ? [first] : []), JSON.parse(String(reviewRows(db)[0].plan)).id);
    db.prepare('DELETE FROM activity_spans WHERE actionId=? AND id NOT IN (?,?)')
      .run(original.id, keep ? original.id : '', keep ? first.activitySpanId : '');
    if (!keep) db.prepare('DELETE FROM activity_links WHERE spanId=?').run(original.id);
    scheduledWord(db, '楼梯', 'stairs');
    const resumed = openJournal(path, backend, activity);
    t.after(() => resumed.close());
    assert.equal(activity.trace(original.id)?.action.label, original.label, 'recovered before rechecking eligibility');
    await idle(resumed);
    const checks = activity.report(1).actions.filter(a => a.label.startsWith('Scheduled reviews'));
    assert.deepEqual(checks.map(a => a.label).sort(), ['Scheduled reviews · on restart', 'Scheduled reviews · started manually']);
    assert.deepEqual(reviewRows(db).map(row => row.status), ['ready', 'ready']);
    const attempts = JSON.parse(String(reviewRows(db)[0].attempts));
    assert.deepEqual(attempts.map((a: { outcome: string }) => a.outcome), keep ? ['rejected', 'ready'] : ['ready']);
    if (keep) assert.deepEqual(attempts[0], first);
    const jobs = activity.trace(original.id)!.spans.filter(s => s.kind === 'job');
    assert.deepEqual(attempts.map((a: { activitySpanId: string }) => a.activitySpanId), jobs.map(job => job.id));
    assert.equal(jobs.length, keep ? 2 : 1);
    assert.equal(activity.trace(checks.find(a => a.id !== original.id)!.id)!.spans.filter(s => s.kind === 'job').length, 1);
  });
}

test('opening a pre-trigger journal leaves its passes, attempts, links and ledger intact', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const { db, j, path, activity } = fixture(t, { ...demo, compare: async () => [] });
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  j.close();
  db.exec(`ALTER TABLE curation_passes DROP COLUMN review_cause;
    UPDATE curation_preparations SET attempts=json_remove(attempts,'$[0].activitySpanId');
    UPDATE activity_spans SET label='Previously queued · Prepare curated practice'
      WHERE kind='action' AND label LIKE 'Scheduled reviews%'`);
  const id = String(db.prepare("SELECT id FROM curation_passes WHERE trigger='schedule'").get()!.id);
  const snapshot = () => ['curation_passes','curation_preparations','activity_spans','activity_links']
    .map(table => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
  const before = snapshot();
  assert.partialDeepStrictEqual(diagnostics(path, '/api/diagnostics/supply').body, {
    scheduledReviews: [{ trigger: 'schedule', reviewCause: 'Trigger not recorded' }],
  });
  assert.match(traceReport(path, ['--pass', id]), /schedule · Trigger not recorded/);
  const reopened = openJournal(path, demo, activity);
  reopened.close();
  const after = snapshot();
  for (const pass of after[0]) {
    assert.equal(pass.review_cause, null);
    delete pass.review_cause;
  }
  assert.deepEqual(after, before);
  assert.match(traceReport(path, ['--pass', id]), /schedule · Trigger not recorded/);
  const decision = JSON.parse(String(reviewRows(db)[0].plan)).id;
  db.prepare("UPDATE activity_spans SET reference=? WHERE id=?").run(decision, id);
  const story = activity.trace(id)!.preparation!;
  assert.equal(story.trigger, 'Trigger not recorded');
  assert.equal(story.single, true);
  assert.equal(story.cards[0].attempts[0].uncertain, true);
});

test('a failed activity link leaves the scheduled writer under its check', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const { db, j, activity } = fixture(t, { ...demo, compare: async () => [] });
  db.exec("CREATE TRIGGER fail_link BEFORE INSERT ON activity_links BEGIN SELECT RAISE(ROLLBACK,'no links'); END;");
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  const { actions } = activity.report(1);
  assert.ok(!actions.some(a => a.label.startsWith('Previously queued')));
  const checks = actions.filter(a => a.label === 'Scheduled reviews · on restart');
  assert.equal(checks.length, 1);
  const [review] = reviewRows(db);
  assert.equal(review.status, 'ready');
  assert.equal(activity.trace(checks[0].id)!.spans[0].id, JSON.parse(String(review.attempts))[0].activitySpanId);
});

test('failed activity inserts cannot roll back scheduled selections or stop preparation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const { db, j, activity } = fixture(t, { ...demo, compare: async () => [] });
  db.exec("CREATE TRIGGER fail_activity BEFORE INSERT ON activity_spans BEGIN SELECT RAISE(ROLLBACK,'no activity'); END;");
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  assert.deepEqual(reviewRows(db).map(r => r.status), ['ready']);
  assert.equal(JSON.parse(String(reviewRows(db)[0].attempts))[0].activitySpanId, undefined);
  assert.deepEqual(activity.report(1).actions, []);
});

test('midnight with full supply prepares a bounded mix independently, survives restart and measures only tutor picks', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-11T23:59:50Z') });
  const writer = recallWriter();
  const forms = ['窗台', '门口', '阳台', '卧室', '厨房', '楼梯'];
  const calls: string[] = [];
  let comparisons = 0;
  const backend: Backend = { ...demo, compare(input) { comparisons++; return demoCuration(input); },
    async tutor(ctx) {
      if (ctx.trigger === 'practice' && ctx.practiceWord && forms.includes(ctx.practiceWord.title)) {
        calls.push(ctx.practiceWord.title);
        return demoTutor(ctx);
      }
      return writer.tutor(ctx);
    } };
  const { j, db, path, activity } = fixture(t, backend);
  seedTargets(db, 23);
  await j.act({ id: randomUUID(), type: 'timeZone', timeZone: 'UTC' });
  await idle(j);
  forms.forEach((form, i) => scheduledWord(db, form, ['windowsill', 'doorway', 'balcony', 'bedroom', 'kitchen', 'stairs'][i]));
  await idle(j);
  assert.equal(writer.count(), 20);
  assert.deepEqual(reviewRows(db), []);
  t.mock.timers.tick(15_000);
  await idle(j);
  assert.deepEqual(calls, forms.slice(0, 2));
  const first = JSON.parse(String(reviewRows(db)[0].card));
  j.close();
  const resumed = openJournal(path, backend, activity);
  t.after(() => resumed.close());
  await idle(resumed);
  assert.equal(comparisons, 1);
  assert.deepEqual(calls, forms.slice(0, 2));
  assert.equal((await start(resumed)).practice.card?.id, first.id);
  assert.equal(dailyOpenings(db, 'UTC'), 10);
  assert.equal(previewSupply(db, 'UTC').prepared, 20);
  for (const answer of [forms[0], '车站', forms[1], '车票']) {
    const cardId = resumed.get().practice.card!.id;
    const result = await resumed.act({ type: 'answer', cardId, id: randomUUID(), answer });
    assert.equal(result.practice.result?.correct, true);
    await resumed.act({ type: 'next', cardId, id: randomUUID() });
    await idle(resumed);
  }
  const report = JSON.parse(traceReport(path, ['--session', 'latest', '--json']));
  assert.deepEqual(report.cards.map((c: { reason: string }) => c.reason),
    ['Review schedule', 'Prepared opening', 'Review schedule', 'Prepared opening', 'Review schedule']);
  assert.match(traceReport(path, ['--form', forms[0]]), /Review schedule · scheduled due 2026-12-12/);
  assert.equal(comparisons, 1);
  assert.equal(writer.count(), 20);
  assert.equal(dailyOpenings(db, 'UTC'), 8.4);
  assert.equal(previewSupply(db, 'UTC').prepared, 18);
  assert.deepEqual(calls, forms.slice(0, 4));
  const labels = activity.report(1).actions.map(a => a.label);
  assert.ok(labels.includes('Scheduled reviews · at the start of a new calendar day'));
  assert.ok(labels.includes('Scheduled reviews · moving through practice'));
});

test('a due-only sitting stops at the limit and the comparison cannot nominate a duplicate', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const inputs: CurationView[] = [];
  const { j, db } = fixture(t, { ...demo, async compare(input) {
    inputs.push(input);
    return input.candidates.filter(c => c.target).map(({ id }, i) => ({
      id, decision: 'selected', rank: i + 1, introduction: 'direct', objectives: ['production'],
      focus: 'Repeat', members: [{ id, rationale: 'Repeat' }], rationale: 'Repeat', taughtAt: null,
    }));
  } });
  scheduledWord(db, '楼梯', 'stairs');
  scheduledWord(db, '窗台', 'windowsill', '2026-12-10');
  await idle(j);
  assert.deepEqual(inputs, [], 'a due date alone never pays for a comparison');
  assert.equal(db.prepare('SELECT count(*) n FROM curation_preparations').get()!.n, 1);
  const card = (await start(j)).practice.card!;
  assert.equal(card.prompt, 'windowsill.');
  await j.act({ type: 'answer', cardId: card.id, id: randomUUID(), answer: '窗台' });
  await j.act({ type: 'next', cardId: card.id, id: randomUUID() });
  await idle(j);
  assert.ok(j.get().practice.done);
  assert.equal(reviewRows(db).length, 1);
  assert.equal(previewSupply(db, 'UTC').vacancies, 20);
  assert.equal(dailyOpenings(db, 'UTC'), 10);
});

test('serving bypasses a slow review writer, then a new grade retires the stale review', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const entered = gate(), release = gate();
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.practiceWord?.title !== '窗台') return demoTutor(ctx);
    entered.resolve();
    await release.promise;
    return demoTutor(ctx);
  } });
  seedTargets(db, 2);
  await idle(j);
  scheduledWord(db, '窗台', 'windowsill');
  const pending = j.curate();
  await entered.promise;
  try {
    assert.equal(previewSupply(db, 'UTC').vacancies, 18);
    assert.equal((await start(j)).practice.card?.prompt, 'Station.');
    cleanRecall(db, '窗台', new Date().toISOString());
  } finally { release.resolve(); }
  await pending;
  assert.deepEqual(reviewRows(db).map(row => row.status), ['invalidated']);
});

test('failed scheduled writing gets one content retry and waits for another check', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const calls: TurnContext[] = [];
  const { j, db } = fixture(t, { ...demo, compare: async () => [], async tutor(ctx) {
    calls.push(ctx);
    return calls.length <= 2 ? { action: null } : demoTutor(ctx);
  } });
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].preparationRetry);
  assert.deepEqual(reviewRows(db).map(row => row.status), ['deferred']);
  await j.curate();
  assert.equal(calls.length, 3);
  assert.deepEqual(reviewRows(db).map(row => row.status), ['deferred', 'ready']);
});

test('wrap-up keeps a scheduled review assigned through restart and credits it once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const backend: Backend = { ...demo, compare: async () => [] };
  const { j, db, path } = fixture(t, backend);
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  const { practice } = await start(j);
  const card = practice.card!;
  assert.equal(card.purpose, 'settle');
  const startMs = Date.now();
  t.mock.timers.tick(12_000);
  j.recordPracticeTime({ sessionId: practice.session!.id, startMs, endMs: Date.now() });
  const wrap = await j.act({ id: randomUUID(), type: 'wrapPractice', sessionId: practice.session!.id });
  assert.deepEqual(wrap.practice.card, card);
  assert.deepEqual(reviewRows(db).map(r => r.status), ['assigned']);
  await idle(j);
  j.close();

  const resumed = openJournal(path, backend);
  t.after(() => resumed.close());
  await idle(resumed);
  const restored = await start(resumed);
  assert.deepEqual(restored.practice.card, card);
  assert.ok(restored.practice.session?.wrappingUp);
  assert.deepEqual(reviewRows(db).map(r => r.status), ['assigned']);
  t.mock.timers.tick(3_000);
  resumed.recordPracticeTime({ sessionId: practice.session!.id, startMs: Date.now() - 3000, endMs: Date.now() });
  const answer = { id: randomUUID(), type: 'answer', cardId: card.id, answer: '窗台' } as const;
  assert.ok((await resumed.act(answer)).practice.result?.correct);
  await resumed.act(answer);
  const end = await resumed.act({ id: randomUUID(), type: 'next', cardId: card.id });
  assert.ok(end.practice.session?.ended);
  assert.equal(end.practice.daily.spentSeconds, 15);
  assert.equal(end.attempts.filter(a => a.card.id === card.id).length, 1);
  await idle(resumed);
  assert.equal((await start(resumed)).practice.card, null);
  assert.equal(db.prepare('SELECT count(*) n FROM curation_servings WHERE card=?').get(card.id)?.n, 1);
  assert.deepEqual(reviewRows(db).map(r => r.status), ['assigned']);
});

test('a prepared check-up survives a skip for today and restart with its original card', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T16:00:00Z') });
  const backend: Backend = { ...demo, compare: async () => [] };
  const { j, db, path } = fixture(t, backend);
  scheduledWord(db, '窗台', 'windowsill');
  cleanRecall(db, '窗台', '2026-12-12T12:00:00.000Z');
  await idle(j);
  const card = JSON.parse(String(reviewRows(db)[0].card));
  assert.equal(card.stage, 'checkup');
  appendEvent(db, { id: randomUUID(), at: new Date().toISOString(), kind: 'skip', surface: 'practice', targets: ['窗台'], text: '' });
  assert.ok((await start(j)).practice.done);
  await idle(j);
  j.close();
  t.mock.timers.setTime(Date.now() + 86_400_000);
  const resumed = openJournal(path, backend);
  t.after(() => resumed.close());
  await idle(resumed);
  assert.equal((await start(resumed)).practice.card?.id, card.id);
  assert.equal(reviewRows(db).length, 1);
});

for (const withdrawn of [false, true]) test(
  'a blocked comparison allows a scheduled review to be ' + (withdrawn ? 'withdrawn' : 'served'), async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const entered = gate(), release = gate();
  const { j, db } = fixture(t, { ...demo, async compare() {
    entered.resolve();
    await release.promise;
    return [];
  } });
  scheduledWord(db, '窗台', 'windowsill');
  seedTargets(db);
  await entered.promise;
  try {
    assert.equal(reviewRows(db)[0].status, 'ready');
    if (!withdrawn) {
      assert.equal((await start(j)).practice.card?.prompt, 'windowsill.');
      assert.equal(reviewRows(db)[0].status, 'assigned');
    } else {
      appendEvent(db, { id: randomUUID(), at: new Date().toISOString(), kind: 'admissionWithdrawn',
        surface: 'practice', targets: ['窗台'], text: '' });
      assert.ok((await start(j)).practice.done);
      assert.equal(reviewRows(db)[0].status, 'invalidated');
    }
  } finally { release.resolve(); }
  await idle(j);
});

test('a failed schedule check cannot report a tutor failure or hide a real one', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-11T23:59:50Z') });
  let failComparison = false;
  const { j, db } = fixture(t, { ...demo, async compare() {
    if (failComparison) throw new Error('Comparison failed');
    return [];
  }, async tutor() { return { action: null }; } });
  await j.act({ type: 'timeZone', timeZone: 'UTC', id: randomUUID() });
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  assert.equal((await start(j)).practice.session?.availability, 'empty');
  t.mock.timers.tick(15_000);
  await idle(j);
  assert.equal(reviewRows(db)[0].status, 'deferred');
  assert.equal(j.get().practice.session?.availability, 'empty');
  assert.equal(j.getPractice()!.practice.session?.availability, 'empty');
  failComparison = true;
  seedTargets(db);
  await j.curate();
  assert.equal(j.get().practice.session?.availability, 'failed');
  // Another local pass after a failed comparison must preserve that result.
  scheduledWord(db, '楼梯', 'stairs');
  await j.act({ type: 'timeZone', timeZone: 'Europe/Paris', id: randomUUID() });
  await idle(j);
  assert.equal(db.prepare('SELECT trigger FROM curation_passes ORDER BY seq DESC LIMIT 1').get()!.trigger, 'schedule');
  assert.equal(j.get().practice.session?.availability, 'failed');
});

for (const status of ['held', 'writing', 'failed'] as const) {
  test('exhaustion refills tutor picks independently of scheduled reviews · ' + status, { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-11T23:59:50Z') });
    const entered = gate(), release = gate();
    let comparisons = 0;
    const { j, db } = fixture(t, { ...demo, async compare(input) {
      comparisons++;
      // Keep the scheduled expression out of the discretionary batch, even as a read check.
      return (await demoCuration(input)).filter(g => g.focus !== '窗台');
    }, async tutor(ctx) {
      if (ctx.practiceWord?.title !== '窗台') return demoTutor(ctx);
      entered.resolve();
      if (status === 'writing') await release.promise;
      if (status === 'failed') return { action: null };
      return demoTutor(ctx);
    } });
    seedTargets(db);
    await j.act({ type: 'timeZone', timeZone: 'UTC', id: randomUUID() });
    await idle(j);
    const cardId = (await start(j)).practice.card!.id;
    scheduledWord(db, '窗台', 'windowsill');
    seedTargets(db, 3);
    t.mock.timers.tick(15_000);
    await entered.promise;
    try {
      if (status !== 'writing') await idle(j);
      if (status === 'failed') assert.equal(reviewRows(db)[0].status, 'deferred');
      if (status === 'held') {
        appendEvent(db, { kind: 'skip', id: randomUUID(), at: new Date().toISOString(), surface: 'practice',
          text: '', targets: ['窗台'] });
      }
      assert.equal(comparisons, 1);
      await j.act({ type: 'answer', id: randomUUID(), cardId, answer: '车站' });
      const end = await j.act({ type: 'next', id: randomUUID(), cardId });
      assert.equal(end.practice.session?.availability, 'checking');
      for (let i = 0; i < 100 && j.get().practice.session?.availability !== 'ready'; i++) await turn();
      assert.equal(comparisons, 2);
      assert.equal(j.getPractice()!.practice.session?.availability, 'ready');
      assert.equal((await start(j)).practice.card?.prompt, 'Train ticket.');
    } finally { release.resolve(); }
    await idle(j);
    if (status !== 'failed') assert.equal(reviewRows(db).length, 1);
    assert.equal(comparisons, 2);
  });
}

test('a review writer alone never advertises a tutor batch, even on another handle', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-11T23:59:50Z') });
  const entered = gate(), release = gate();
  let writers = 0;
  const backend: Backend = { ...demo, compare: async () => [], async tutor(ctx) {
    if (!ctx.practiceWord) return demoTutor(ctx);
    writers++;
    entered.resolve();
    await release.promise;
    return demoTutor(ctx);
  } };
  const { j, path, db } = fixture(t, backend);
  await j.act({ type: 'timeZone', timeZone: 'UTC', id: randomUUID() });
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  const other = openJournal(path, backend);
  t.after(() => other.close());
  await idle(other);
  const [first] = catalogue;
  seedQueued(db, [first]);
  await start(j);
  await j.act({ type: 'answer', id: randomUUID(), cardId: first.id, answer: first.answer });
  await j.act({ type: 'next', id: randomUUID(), cardId: first.id });
  await idle(j);
  assert.equal(j.get().practice.session?.finished, 1);
  t.mock.timers.tick(15_000);
  try {
    assert.equal(j.get().practice.session?.availability, 'empty');
    await entered.promise;
    for (const handle of [j, other]) {
      assert.equal(handle.get().practice.session?.availability, 'empty');
      assert.equal(handle.getPractice()!.practice.session?.availability, 'empty');
    }
  } finally { release.resolve(); }
  await idle(j);
  await idle(other);
  assert.equal(writers, 1);
  assert.equal(other.get().practice.session?.availability, 'ready');
  assert.equal((await start(other)).practice.card?.prompt, 'windowsill.');
});

test('preparation detail keeps both writer verdicts, isolates each serving and never starts work', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T16:00:00Z') });
  const { j, db, activity, path } = fixture(t, { ...demo, tutor: reviewWriter });
  await preparePair(db, j);
  await idle(j);
  const report = activity.report(1);
  const action = report.actions.find(a => a.label.startsWith('Scheduled reviews'))!;
  assert.equal(action.callCount, 3);
  assert.doesNotMatch(JSON.stringify(report), /stairs|windowsill|楼梯|窗台/);
  const read = () => activity.trace(action.id)!;
  const changes = () => activity.db.prepare('SELECT total_changes() AS n').get()!.n;
  const before = changes();
  const trace = read();
  assert.equal(changes(), before);
  assert.equal(j.busy(), false);
  assert.equal(trace.action.knownUsd, action.knownUsd);
  assert.equal(trace.action.callCount, action.callCount);
  const [first, second] = trace.preparation!.cards;
  assert.match(first.rationale, /due 2026-12-12/);
  assert.deepEqual(first.attempts.map(a => a.outcome), ['ready']);
  assert.deepEqual(second.attempts.map(a => a.outcome), ['rejected', 'ready']);
  assert.equal(second.attempts[0].reason, 'The exercise repeated a previous prompt');
  assert.match(JSON.stringify(second.attempts[0].draft), /stairs\./);
  assert.equal(trace.spans.find(s => s.parentId === second.attempts[0].jobId)?.outcome, 'ok');
  assert.equal(second.exercises[0].prompt, 'From memory: stairs.');
  assert.equal(second.exercises[0].expected, '楼梯');
  assert.deepEqual(first.exercises[0].servings, []);
  seedQueued(db, []);
  t.mock.timers.tick(1000);
  const card = (await start(j)).practice.card!;
  assert.equal(card.prompt, first.exercises[0].prompt);
  const servings = () => read().preparation!.cards[0].exercises[0].servings;
  assert.deepEqual(servings(), [{ assigned: '2026-12-13T16:00:01.000Z', shown: null, events: [], reason: 'Review schedule' }]);
  const session = String(db.prepare('SELECT session FROM curation_servings').get()!.session);
  t.mock.timers.tick(1000);
  j.confirmDisplay([{ kind: 'card', id: card.id, session }]);
  assert.equal(servings()[0].shown, '2026-12-13T16:00:02.000Z');
  t.mock.timers.tick(1000);
  await j.act({ type: 'answer', id: randomUUID(), cardId: card.id, answer: 'PRIVATE RESPONSE' });
  await idle(j);
  assert.deepEqual(servings()[0].events, [{ kind: 'answer', at: '2026-12-13T16:00:03.000Z' }]);
  assert.doesNotMatch(JSON.stringify(read()), /PRIVATE RESPONSE|correct|feedback/);
  // History can contain a second, unshown assignment of this card in a retired session.
  db.prepare(`INSERT INTO curation_servings
    SELECT 'old-review',card,0,?,decision,'Past mistakes',detail FROM curation_servings WHERE card=?`)
    .run(new Date().toISOString(), card.id);
  checkWriting(path, card.id, promptVersions.practiceGen, '2026-12-13T16:00:00.000Z');
  assert.equal(servings()[1].reason, 'Past mistakes');
  assert.equal(servings()[1].shown, null);
  assert.deepEqual(servings()[1].events, []);
  invalidatePlans(db, ['楼梯']);
  const updated = read().preparation!.cards;
  assert.deepEqual(updated.map(c => c.result), ['ready', 'ready']);
  assert.equal(updated[1].status, 'invalidated');
  assert.deepEqual(updated[1].attempts, second.attempts);
  assert.deepEqual(updated[1].exercises, second.exercises);
});

test('a lost retry or missing link cannot turn a rejected draft into a successful attempt', async t => {
  const { j, db, activity } = fixture(t, { ...demo, tutor: reviewWriter });
  await preparePair(db, j);
  await idle(j);
  const action = activity.report(1).actions.find(a => a.label.startsWith('Scheduled reviews'))!;
  const read = () => activity.trace(action.id)!.preparation!.cards[1];
  const [rejected, retry] = read().attempts;
  db.prepare("UPDATE activity_spans SET outcome='interrupted',finishedAt=NULL WHERE id=?").run(retry.jobId!);
  db.exec(`UPDATE curation_preparations SET status='selected',card=NULL,
    attempts=json_remove(attempts,'$[1]','$[0].activitySpanId') WHERE json_array_length(attempts)=2`);
  assert.equal(read().result, 'incomplete');
  assert.deepEqual(read().attempts, [{ ...rejected, uncertain: true }]);
  assert.deepEqual(read().unmatched, [retry.jobId]);
  db.exec("UPDATE curation_preparations SET attempts=json_set(attempts,'$[0].activitySpanId','missing') WHERE status='selected'");
  assert.equal(read().attempts[0].jobId, undefined);
  db.exec("UPDATE curation_preparations SET attempts='[]' WHERE status='ready'");
  assert.equal(activity.trace(action.id)!.preparation!.cards[0].result, 'ready');
});

test('Skip exercise leaves a scheduled review due and supplies only weak exercise-fit evidence', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const backend: Backend = { ...demo, compare: async () => [], async tutor(ctx) {
    const result = demoTutor(ctx);
    if (ctx.trigger === 'practice' && result.action?.exercise && ctx.previousPrompts?.includes('windowsill.'))
      result.action.exercise.prompt = 'The ledge below a window.';
    return result;
  } };
  const { j, db, path } = fixture(t, backend);
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  const state = () => practicePriorities(db).states().find(row => row.target.form === '窗台');
  const before = state();
  assert.equal(before?.stage, 'scheduled');
  const original = (await start(j)).practice.card!;
  const end = await j.actPractice({ type: 'skipExercise', id: randomUUID(), cardId: original.id });
  assert.equal(end.practice.done, true);
  await idle(j);
  assert.deepEqual(state(), before);
  assert.equal((await start(j)).practice.card, null);
  const snapshot = () => curationView(collectCuration(db, path, new Date()).input);
  const view = snapshot();
  assert.deepEqual(view.recentSkips, [{ at: new Date().toISOString(), exercise: 'recall', prompt: original.prompt, forms: ['窗台'] }]);
  assert.match(instructions, /recentSkips as weak evidence/);
  assert.ok(!view.evidence.some(event => event.kind === 'skip'));
  assert.ok(view.excluded.includes('窗台'));
  j.close();
  t.mock.timers.tick(86_400_000);
  const resumed = openJournal(path, backend);
  t.after(() => resumed.close());
  await idle(resumed);
  assert.ok(!snapshot().excluded.includes('窗台'));
  assert.equal(state()?.stage, 'scheduled');
  const fresh = (await start(resumed)).practice.card!;
  assert.notEqual(fresh.id, original.id);
  assert.equal(fresh.prompt, 'The ledge below a window.');
  assert.deepEqual(state()?.life, before?.life);
  t.mock.timers.tick(14 * 86_400_000);
  assert.equal(snapshot().recentSkips, undefined);
});

test('skipping the only exercise requests one refill with the skip in the planner input', async t => {
  const comparisons: CurationView[] = [];
  const { j, db } = fixture(t, { ...demo, tutor: recallWriter().tutor, compare(input) {
    comparisons.push(input);
    return demoCuration(input);
  } });
  seedTargets(db);
  await idle(j);
  const card = (await start(j)).practice.card!;
  seedTargets(db, 2);
  const action = { type: 'skipExercise', id: randomUUID(), cardId: card.id } as const;
  const end = await j.actPractice(action);
  assert.equal(end.practice.done, true);
  assert.equal(end.practice.session?.finished, 0);
  await idle(j);
  await j.actPractice(action);
  await idle(j);
  assert.equal(comparisons.length, 2);
  assert.equal(comparisons[1].recentSkips?.[0].prompt, card.prompt);
  assert.equal(j.get().practice.session?.availability, 'ready');
});

test('legacy writing evidence follows exact accepted runs, including a retained lesson, without repairing stored cards', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-01T12:00:00Z') });
  const { j, db, path } = fixture(t, { ...demo, async tutor(ctx) {
    if (!ctx.teach && !ctx.practiceWord) return demoTutor(ctx);
    const label = ctx.teach ? 'teach-v1' : ctx.preparationRetry ? 'practiceGen-v4' : 'practiceGen-v3';
    return activityStep('run', label, async () => {
      t.mock.timers.tick(1000);
      return ctx.practiceWord && !ctx.preparationRetry ? badRecall : demoTutor(ctx);
    });
  } });
  await prepareWord(j);
  db.exec(`UPDATE curation_preparations SET card=json_remove(card,'$.writing','$.followUp.writing'),
    attempts=json_remove(attempts,'$[0].acceptedLesson.writing')`);
  const row = db.prepare("SELECT card,attempts FROM curation_preparations WHERE status='ready'").get()!;
  const { id, followUp } = JSON.parse(String(row.card));
  checkWriting(path, id, 'teach-v1', '2026-11-01T12:00:01.000Z');
  checkWriting(path, followUp.id, 'practiceGen-v4', '2026-11-01T12:00:03.000Z');
  assert.deepEqual(db.prepare("SELECT card,attempts FROM curation_preparations WHERE status='ready'").get(), row);

  // The nearby successful run for the rejected recall is never a substitute.
  db.exec(`UPDATE curation_preparations SET attempts=json_remove(attempts,'$[1].activitySpanId')`);
  checkWriting(path, followUp.id, 'not recorded', '2026-11-01T12:00:03.000Z');
  db.exec("UPDATE curation_preparations SET attempts='[]'");
  checkWriting(path, followUp.id, 'not recorded', 'not recorded');
});

const twice = '明晚能帮我顶一下班吗？明晚能帮我顶一下班吗？不帮就是不够朋友。这是在____。';
const list = '注册、备案';

test('a list in a recall draft goes back to the same writer once', async t => {
  const calls: TurnContext[] = [];
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    const reply = demoTutor(ctx);
    if (ctx.trigger === 'practice' && reply.action?.exercise) {
      calls.push(ctx);
      if (!ctx.preparationRetry) reply.action.exercise.answer = list;
    }
    return reply;
  } });
  seedTargets(db);
  await idle(j);
  assert.equal(calls.length, 2);
  assert.match(calls[1].preparationRetry!.reason, /one expression/);
  assert.equal(db.prepare("SELECT status FROM curation_preparations").get()?.status, 'ready');
});

test('one deal passes several broken preparations without recording practice or dropping a usable older cue', async t => {
  const { db, j } = fixture(t, demo);
  seedTargets(db, 4);
  await idle(j);
  const ids = db.prepare("SELECT decision FROM curation_preparations WHERE status='ready' ORDER BY rowid").all();
  assert.equal(ids.length, 4);
  const change = db.prepare('UPDATE curation_preparations SET card=json_patch(card,?) WHERE decision=?');
  for (const [i, patch] of [{ answer: list }, { prompt: twice }, { accepted: [list] },
    { prompt: 'A ticket. 这张____。', hint: null, translation: null }].entries())
    change.run(JSON.stringify(patch), ids[i].decision);
  const before = practicePriorities(db).states();
  const view = await start(j);
  assert.equal(view.practice.card?.prompt, 'A ticket. 这张____。');
  assert.deepEqual(view.attempts, []);
  assert.deepEqual(practicePriorities(db).states(), before);
  assert.deepEqual(events(db), []);
  assert.deepEqual(db.prepare("SELECT status FROM curation_preparations ORDER BY rowid").all().map(row => row.status),
    ['invalidated', 'invalidated', 'invalidated', 'assigned']);
});

test('a waiting review with a copied passage is replaced at the same due date on restart', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-12T16:00:00Z') });
  const backend = { ...demo, compare: async () => [] };
  const { db, j, path } = fixture(t, backend);
  scheduledWord(db, '窗台', 'windowsill');
  await idle(j);
  const before = practicePriorities(db).states();
  const old = JSON.parse(String(reviewRows(db)[0].card));
  j.close();
  db.prepare("UPDATE curation_preparations SET card=json_set(card,'$.prompt',?)").run(twice);
  const resumed = openJournal(path, backend);
  t.after(() => resumed.close());
  await idle(resumed);
  assert.deepEqual(reviewRows(db).map(r => r.status), ['invalidated', 'ready']);
  const view = await start(resumed);
  assert.notEqual(view.practice.card?.id, old.id);
  assert.equal(view.practice.card?.id, JSON.parse(String(reviewRows(db)[1].card)).id);
  assert.deepEqual(view.attempts, []);
  assert.deepEqual(practicePriorities(db).states(), before);
});

test('an invalid first recall on a completed lesson still gets a new first recall', async t => {
  const { db, j } = fixture(t, { ...demo, compare: async () => [] });
  const at = new Date().toISOString();
  const firstRecall = { kind: 'recall', id: 'old', prompt: twice, answer: '有所', choices: [], targets: ['有所'], source: '' };
  upsertTarget(db, { form: '有所', origin: 'noticed', at, gloss: 'somewhat' });
  appendEvent(db, { kind: 'lesson', id: 'lesson', ref: 'lesson-card', surface: 'practice', text: '', at, targets: ['有所'],
    context: { graduation: { policy: 'A', version: 'graduation-v1' }, sentences: ['情况有所改善。'], firstRecall } });
  await idle(j);
  await start(j);
  await idle(j);
  const view = j.get();
  assert.equal(view.practice.card?.purpose, 'settle');
  assert.equal(db.prepare("SELECT practice->>'$.cards[0].stage' AS stage FROM practice_state").get()?.stage, 'first');
  assert.notEqual(view.practice.card?.id, firstRecall.id);
  assert.deepEqual(view.attempts, []);
});

test('a learner can finish the current card while broken cards behind it disappear', async t => {
  const { db, j, path } = fixture(t, demo);
  const recall = { kind: 'recall' as const, prompt: 'Register.', answer: '注册', explanation: 'Register.', choices: [] };
  seedQueued(db, [recall, { ...recall, id: 'later' }, { ...recall, id: 'good', prompt: 'To file.', answer: '备案' }]);
  const current = (await start(j)).practice.card!;
  j.close();
  db.prepare("UPDATE practice_state SET practice=json_set(practice,'$.cards[0].prompt',?,'$.cards[1].answer',?)").run(twice, list);
  const resumed = openJournal(path, demo);
  t.after(() => resumed.close());
  assert.equal(resumed.get().practice.card?.prompt, twice);
  const answer = await resumed.act({ type: 'answer', id: randomUUID(), cardId: current.id, answer: '注册' });
  assert.equal(answer.practice.result?.correct, true);
  const after = await resumed.act({ type: 'next', id: randomUUID(), cardId: current.id });
  assert.equal(after.practice.card?.id, 'good');
  assert.equal(after.attempts.length, 1);
});

test('a waiting lesson with a broken paired recall stays available for fresh preparation', async t => {
  const { db, j } = fixture(t, demo);
  await prepareWord(j);
  const old = db.prepare("SELECT decision FROM curation_preparations WHERE card->>'kind'='lesson'").get()!;
  db.prepare("UPDATE curation_preparations SET card=json_set(card,'$.followUp.prompt',?) WHERE decision=?").run(twice, old.decision);
  await j.curate();
  assert.equal(db.prepare('SELECT status FROM curation_preparations WHERE decision=?').get(old.decision)?.status, 'invalidated');
  assert.equal((await start(j)).practice.card?.kind, 'lesson');
  assert.deepEqual(j.get().attempts, []);
});

test('rejecting a waiting requested exercise releases the request for another card', async t => {
  const { j, db } = fixture(t, demo);
  await idle(j);
  await j.act(ask('Queue practice for 被认为是.'));
  await idle(j);
  const old = JSON.parse(String(requestRows(db)[0].card));
  db.prepare("UPDATE curation_preparations SET card=json_set(card,'$.answer',?) WHERE card->>'id'=?").run(list, old.id);
  await j.curate();
  const [fresh] = requestRows(db);
  assert.equal(fresh.status, 'ready');
  assert.notEqual(JSON.parse(String(fresh.card)).id, old.id);
});

test('a copied recall on a completed correction lesson is still owed and closes on its new answer', async t => {
  const { db, j } = fixture(t, { ...demo, compare: async () => [] });
  const correction = { form: '又', relatedForms: [], eventId: 'chat', line: '昨天再下雨了。', flawedForm: '再', note: 'Past repetition.' };
  appendEvent(db, { kind: 'lesson', id: 'lesson', ref: 'opener', surface: 'practice', at: new Date().toISOString(), text: '',
    context: { correction, recall: { id: 'closer', answer: correction.form, prompt: twice } } });
  await idle(j);
  await start(j);
  await idle(j);
  const replacement = j.get().practice.card!;
  assert.equal(replacement.kind, 'recall');
  assert.notEqual(replacement.prompt, twice);
  const result = await j.act({ id: randomUUID(), type: 'answer', cardId: replacement.id, answer: correction.form });
  assert.equal(result.practice.result?.correct, true);
  await j.act({ id: randomUUID(), type: 'next', cardId: replacement.id });
  await idle(j);
  assert.equal(j.get().practice.card, null);
});
