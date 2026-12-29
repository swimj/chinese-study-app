import { scheduledWord } from './preparation-run.ts';
import { setImmediate as turn } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { collectCuration } from '../src/practice/curation-pool.ts';
import { honorRequests, type Group } from '../src/practice/curation-report.ts';
import { latestComparison, preparationHistory, recordRequest } from '../src/practice/curation-storage.ts';
import { curationView, type CurationView } from '../src/practice/curation-view.ts';
import { invalidatePlans } from '../src/practice/curation-worker.ts';
import { demoCuration } from '../src/tools/demo-curation.ts';
import { openJournal } from '../src/journal.ts';
import type { JournalStorage } from '../src/storage/journal-storage.ts';
import { demoTutor } from '../src/practice/practice.ts';
import { readerLedger } from '../src/reading/reader-ledger.ts';
import { addJudgment, appendEvent, upsertTarget } from '../src/storage/record.ts';
import type { Store } from '../src/storage/unit.ts';
import { demo, idle, start, type Backend } from './curation.ts';

export type Copy = { db: Store; path: JournalStorage };
type Reopen = () => Promise<Copy>;
const at = () => new Date().toISOString();
const snapshot = ({ db, path }: Copy) => collectCuration(db, path, new Date()).input;
const view = (copy: Copy) => curationView(snapshot(copy), { vacancies: 30 });
const ready = (copy: Copy) => preparationHistory(copy.db).filter(p => p.status === 'ready');
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { resolve, promise };
}
function grade(db: Store, form: string, correct: boolean) {
  const eventId = randomUUID();
  appendEvent(db, { id: eventId, kind: 'answer', surface: 'practice', at: at(), text: correct ? form : '不知道',
    targets: [form], context: { kind: 'recall', stage: 'scheduled' } });
  addJudgment(db, { id: randomUUID(), eventId, at: at(), source: 'rule:recall-v1', body: { correct, targets: [form] } });
  return eventId;
}

// The same tests run against a local journal and a rehydrated hosted working set.
export async function comparisonTiming(copy: Copy, reopen: Reopen, t: TestContext) {
  const clock = t.mock.timers;
  clock.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  const inputs: CurationView[] = [];
  const backend: Backend = { ...demo, async compare(input) { inputs.push(input); return []; } };
  let j = openJournal(copy.path, backend);
  const add = (form: string) => upsertTarget(copy.db, { form, origin: 'noticed', at: at() });
  async function restart() {
    j.close();
    copy = await reopen();
    j = openJournal(copy.path, backend);
    await idle(j);
  }
  async function advance(ms: number) {
    clock.tick(ms);
    await idle(j);
  }
  try {
    await j.act({ type: 'timeZone', timeZone: 'America/New_York', id: randomUUID() });
    await idle(j);
    assert.equal(inputs.length, 0);
    add('车票');
    await advance(15_000);
    await advance(600_000);
    assert.equal(inputs.length, 1, 'the empty startup check did not start a wait');
    const first = latestComparison(copy.db)!.id;
    assert.equal((await start(j)).practice.session?.availability, 'empty');
    add('机场');
    await restart();
    assert.equal(j.getPractice()!.practice.session?.availability, 'empty');
    add('出口');
    // Already practised, and due on the next calendar day.
    scheduledWord(copy.db, '窗台', 'windowsill', '2026-12-12');
    const documentId = j.get().reading.documents[0].id;
    for (const { id: paragraphId } of j.readingParagraphs(documentId)!.slice(1, 5)) {
      await j.act({ id: randomUUID(), type: 'readingPosition', documentId, paragraphId });
    }
    await advance(600_000);
    assert.equal(latestComparison(copy.db)!.id, first, 'two new choices plus reading progress');
    assert.equal(inputs.length, 1);
    add('乘客');
    await advance(15_000);
    await advance(585_000);
    assert.equal(inputs.length, 1);
    await advance(15_000);
    assert.equal(inputs.length, 2);
    assert.equal(latestComparison(copy.db)?.trigger, 'quiet');
    assert.deepEqual(inputs[1].candidates.filter(c => c.target).map(c => c.label), ['车票', '机场', '出口', '乘客']);
    for (const form of ['入口', '行李', '护照']) add(form);
    await restart();
    await advance(585_000);
    assert.equal(inputs.length, 2, 'a cold restart observes quiet before comparing new choices');
    await advance(15_000);
    assert.equal(inputs.length, 3);
    clock.setTime(Date.parse('2026-12-13T08:59:30Z'));
    await advance(15_000);
    assert.equal(ready(copy).length, 1, 'calendar rollover still prepares the scheduled review');
    assert.equal(inputs.length, 3);
    await advance(15_000);
    assert.equal(inputs.length, 4, '4 a.m. in the learner’s zone');
    await restart();
    assert.equal(inputs.length, 4);
    clock.setTime(Date.parse('2026-12-14T09:00:00Z'));
    await restart();
    await restart();
    assert.equal(inputs.length, 5, 'one comparison across a missed rollover and two restarts');
  } finally { j.close(); }
}

export async function comparisonRetry(copy: Copy, reopen: Reopen, t: TestContext) {
  const clock = t.mock.timers;
  clock.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-12T14:00:00Z') });
  let calls = 0;
  const backend: Backend = { ...demo, async compare() {
    calls++;
    if (calls < 3) throw new Error('Provider unavailable');
    return [];
  } };
  let j = openJournal(copy.path, backend);
  async function restart() {
    j.close();
    copy = await reopen();
    j = openJournal(copy.path, backend);
    await idle(j);
  }
  try {
    upsertTarget(copy.db, { form: '机场', origin: 'noticed', at: at() });
    await idle(j);
    assert.equal((await start(j)).practice.session?.availability, 'failed');
    clock.tick(120_000);
    await restart();
    assert.equal(j.getPractice()!.practice.session?.availability, 'failed');
    clock.tick(165_000);
    await idle(j);
    assert.equal(calls, 1);
    clock.tick(15_000);
    await idle(j);
    assert.equal(calls, 2);
    const attempt = latestComparison(copy.db)!;
    assert.equal(attempt.trigger, 'retry');
    assert.equal(attempt.failure, 'Provider unavailable');
    await restart();
    upsertTarget(copy.db, { form: '出口', origin: 'noticed', at: at() });
    clock.tick(15_000);
    clock.tick(3_600_000);
    await idle(j);
    assert.equal(calls, 2, 'a change and a restart cannot replenish the retry');
    assert.equal(j.get().practice.session?.availability, 'failed');
    await j.curate();
    assert.equal(calls, 3);
    assert.equal(j.get().practice.session?.availability, 'empty');
  } finally { j.close(); }
}

export async function stockAndRecovery(copy: Copy, reopen: Reopen) {
  const inputs: CurationView[] = [];
  let pause = true, reject = false, decline = false;
  const writing = gate(), resume = gate();
  let writes = 0;
  const backend: Backend = { ...demo,
    async compare(input) {
      inputs.push(input);
      return decline ? [] : demoCuration(input);
    },
    async tutor(ctx) {
      if (ctx.trigger === 'practice') {
        writes++;
        if (pause) { writing.resolve(); await resume.promise; }
        if (reject) return { action: null };
      }
      return demoTutor(ctx);
    },
  };
  const first = openJournal(copy.path, backend);
  for (const [form, gloss] of Object.entries({ 车站: 'Station', 车票: 'Ticket', 机场: 'Airport' }))
    upsertTarget(copy.db, { form, gloss, origin: 'noticed', at: at() });
  assert.equal(view(copy).vacancies, 3);
  await writing.promise;
  assert.deepEqual(preparationHistory(copy.db).map(p => p.status), ['selected', 'selected', 'selected']);
  first.close();
  pause = false;
  resume.resolve();
  await turn();
  copy = await reopen();
  const j = openJournal(copy.path, backend);
  try {
    await idle(j);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].vacancies, 3);
    assert.equal(ready(copy).length, 3);
    assert.equal(writes, 4, 'restart resumed the interrupted writer');
    grade(copy.db, '车票', false);
    await Promise.all([j.curate(), j.curate()]);
    assert.equal(inputs.length, 1, 'no comparison while every subject is covered');
    assert.equal(ready(copy).length, 3);
    invalidatePlans(copy.db, ['车票']);
    decline = true;
    await j.curate();
    assert.deepEqual(inputs.at(-1)!.candidates.map(c => [c.label, c.mistake?.kind]), [['车票', 'miss']]);
    assert.equal(view(copy).vacancies, 1, 'passed-over subject is still open');
    decline = false;
    reject = true;
    await j.curate();
    await idle(j);
    assert.equal(writes, 6, 'one rewrite, then wait for another check');
    assert.equal(preparationHistory(copy.db).at(-1)?.status, 'deferred');
    assert.equal(view(copy).vacancies, 1);
    reject = false;
    await Promise.all([j.curate(), j.curate()]);
    assert.equal(ready(copy).length, 3);
    assert.equal(view(copy).vacancies, 0);
    const cards = new Map(ready(copy).map(p => [p.plan.forms[0], p.card]));
    const card = (await start(j)).practice.card!;
    assert.equal(card.id, cards.get('车站'));
    await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '车站' });
    await j.act({ id: randomUUID(), type: 'next', cardId: card.id });
    await idle(j);
    const next = j.get().practice.card!;
    assert.equal(next.id, cards.get('机场'), 'older batch is served before the new number one');
    await j.act({ id: randomUUID(), type: 'skipExercise', cardId: next.id });
    await idle(j);
  } finally { j.close(); }
  copy = await reopen();
  const later = collectCuration(copy.db, copy.path, new Date(Date.now() + 30 * 86_400_000)).input;
  assert.deepEqual(curationView(later).candidates, [], 'answered, skipped and waiting cards stay off the list');
  assert.equal(later.candidates.find(c => c.label === '机场')?.eligibility?.reason, 'Practised');
  appendEvent(copy.db, { kind: 'addWord', surface: 'home', id: randomUUID(), text: '车站', at: at(), context: { intent: 'save' } });
  assert.equal(view(copy).vacancies, 0);
  const eventId = randomUUID();
  appendEvent(copy.db, { kind: 'ask', surface: 'practice', id: eventId, text: 'Practise 车站 again', at: at() });
  recordRequest(copy.db, { eventId, title: '车站', detail: 'Practise 车站 again', forms: ['车站'], encounter: '' });
  assert.deepEqual(view(copy).candidates.map(c => c.learnerRequest), ['Practise 车站 again']);
  const again = openJournal(copy.path, { ...backend, async tutor() {
    return { action: { kind: 'practice', title: '车站', detail: 'Recall it', exercise: {
      kind: 'recall', prompt: 'Where you wait for the train.', answer: '车站', choices: [], accepted: [], explanation: '车站 means station.',
    } } };
  } });
  try {
    await idle(again);
    assert.deepEqual(preparationHistory(copy.db).filter(p => p.plan.members.some(m => m.request)).map(p => [p.status, p.detail]), [['ready', 'Validated']]);
  } finally { again.close(); }
}

export async function historyAndSenses(copy: Copy, reopen: Reopen) {
  const j = openJournal(copy.path, { ...demo, compare: async () => [] });
  await idle(j);
  j.close();
  const { db } = copy;
  for (const form of ['轻微', '微小', '车票', '车站', '出口', '又']) {
    upsertTarget(db, { form, origin: 'noticed', at: at() });
    grade(db, form, true);
  }
  assert.equal(view(copy).vacancies, 0);
  const base = { surface: 'practice' as const, at: at(), text: '' };
  const flagged = grade(db, '出口', false);
  appendEvent(db, { ...base, kind: 'flag', id: randomUUID(), ref: flagged });
  grade(db, '车票', false);
  appendEvent(db, { ...base, id: randomUUID(), kind: 'answer', targets: ['车站'], context: { kind: 'recall', outcome: 'revealed' } });
  appendEvent(db, { ...base, id: 'slip', kind: 'reflect', surface: 'talk', text: '昨天再下雨了。' });
  addJudgment(db, { id: randomUUID(), eventId: 'slip', source: 'demo/notice-v3', at: at(),
    body: { uses: [{ form: '又', quality: 'flawed' }], needs: [], intended: [] } });
  assert.deepEqual(view(copy).candidates.map(c => [c.label, c.mistake?.kind]).sort(),
    [['车票', 'miss'], ['车站', 'revealed'], ['又', 'slip']].sort());
  grade(db, '车票', true);
  assert.ok(!view(copy).candidates.some(c => c.label === '车票'));
  appendEvent(db, { ...base, kind: 'answer', id: randomUUID(), targets: ['轻微'],
    context: { kind: 'choice', correct: true, reference: '轻微', choices: ['轻微', '微小'] } });
  appendEvent(db, { ...base, kind: 'ask', id: randomUUID(), text: 'What is the difference?' });
  const question = view(copy).candidates.find(c => c.sources.includes('ask'))!;
  const pair: Group = { id: question.id, members: [{ id: question.id, rationale: 'new angle' }],
    decision: 'selected', rank: 1, focus: 'A new context', rationale: 'another focus', taughtAt: null,
    introduction: 'contrastLesson', objectives: ['contrast'], pair: ['微小', '轻微'] };
  assert.deepEqual(honorRequests(view(copy), [pair], snapshot(copy).practisedPairs), []);
  grade(db, '轻微', false);
  const missed = view(copy).candidates.find(c => c.label === '轻微')!;
  pair.members = [{ id: missed.id, rationale: 'the missed word' }];
  assert.equal(honorRequests(view(copy), [pair], snapshot(copy).practisedPairs).length, 1);
  const ledger = readerLedger(copy.path);
  for (const [pinyin, gloss] of [['háng', 'a line of work'], ['xíng', 'acceptable']]) {
    for (const n of [1, 2]) ledger.record({ documentId: pinyin + n, blockId: 'p', endBlockId: 'p', sourceEnd: 1,
      input: { kind: 'tap', text: '行', start: 0, end: 1 }, startedAt: at(),
      result: { route: 'context', start: 0, end: 1, answer: { span: '行', pinyin, gloss }, evidence: {} } });
  }
  appendEvent(db, { ...base, id: randomUUID(), kind: 'answer', targets: ['行'],
    context: { kind: 'read', meaning: 'acceptable', pinyin: 'xíng', recognition: 'known' } });
  appendEvent(db, { ...base, id: randomUUID(), kind: 'answer', targets: ['行'],
    context: { kind: 'read', meaning: 'a line of work', pinyin: 'háng', recognition: 'not_known' } });
  appendEvent(db, { ...base, id: randomUUID(), kind: 'admissionWithdrawn', targets: ['又'] });
  const expected = view(copy).candidates.map(c => c.label).sort();
  assert.ok(!expected.includes('又'));
  copy = await reopen();
  assert.deepEqual(view(copy).candidates.map(c => c.label).sort(), expected);
  const senses = view(copy).candidates.filter(c => c.label === '行');
  assert.deepEqual(senses.map(c => [c.readCheck?.pinyin, c.mistake?.kind]), [['háng', 'didn’t know']]);
}

export async function scheduledMistake(copy: Copy, reopen: Reopen) {
  const j = openJournal(copy.path, demo);
  try {
    scheduledWord(copy.db, '窗台', 'windowsill', new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10));
    await idle(j);
    assert.equal(view(copy).vacancies, 0);
    const card = (await start(j)).practice.card!;
    assert.equal(card.purpose, 'settle');
    const wrong = await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '门口' });
    assert.equal(wrong.practice.result?.correct, false);
    await idle(j);
    assert.deepEqual(view(copy).candidates.map(c => c.mistake?.kind), ['miss']);
  } finally { j.close(); }
  copy = await reopen();
  assert.deepEqual(view(copy).candidates.map(c => c.label), ['窗台']);
  grade(copy.db, '窗台', true);
  assert.equal(view(copy).vacancies, 0);
}

export async function groupedSubjects(copy: Copy, reopen: Reopen) {
  const j = openJournal(copy.path, { ...demo,
    async compare(input) {
      const [head] = await demoCuration(input);
      return [{ ...head, introduction: 'direct', decision: 'selected', rank: 1, objectives: ['contrast'],
        focus: 'Contrast a mild symptom and a minute difference',
        members: input.candidates.map(c => ({ id: c.id, rationale: 'One distinction' })) }];
    },
    async tutor() {
      return { action: { kind: 'practice', title: 'Severity', detail: 'Which adjective?', exercise: {
        kind: 'recall', prompt: '他只有____的感冒症状。', hint: 'mild in severity',
        translation: 'He has only mild cold symptoms.', answer: '轻微', choices: [], accepted: [],
        explanation: '轻微 describes mild symptoms. 微小 describes a tiny difference.',
      } } };
    },
  });
  try {
    for (const [form, gloss] of Object.entries({ 轻微: 'mild', 微小: 'tiny' }))
      upsertTarget(copy.db, { form, gloss, origin: 'noticed', at: at() });
    appendEvent(copy.db, { kind: 'ask', id: randomUUID(), surface: 'home', at: at(), text: 'How do I describe mild symptoms?' });
    appendEvent(copy.db, { kind: 'chat', id: randomUUID(), surface: 'chat', at: at(), text: '症状很轻微。' });
    await idle(j);
    assert.equal(ready(copy)[0].plan.members.length, 4);
    assert.equal(view(copy).vacancies, 0);
    const card = (await start(j)).practice.card!;
    const reply = await j.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '轻微' });
    assert.equal(reply.practice.result?.correct, true);
    await idle(j);
  } finally { j.close(); }
  copy = await reopen();
  assert.deepEqual(view(copy).candidates, [], 'both words, the question and the observation stay closed');
  grade(copy.db, '微小', false);
  assert.deepEqual(view(copy).candidates.map(c => c.label), ['微小']);
}
