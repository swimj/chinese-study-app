import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { activeWithdrawals, EXPLICIT_SOURCE, legacyAdmissionEvent, legacySaves, type AdmissionBody, type AdmissionRequest } from './src/intake/admission.ts';
import { rejudgeAdmissions } from './admission-rerun.ts';
import { lookupReviews, retiredAdmissionForms } from './src/intake/lookup-admission.ts';
import { priorityReport } from './priority-report.ts';
import { readerLedger } from './src/reading/reader-ledger.ts';
import { admittedOf, engine, openJournal } from './journal.ts';
import {
  addJudgment, appendEvent, events, judgments, setMeta, targets, upsertTarget,
} from './src/storage/record.ts';

const early = '2026-10-01T00:00:00.000Z';
const cutoff = '2026-11-01T00:00:00.000Z';
const late = '2026-11-24T00:00:00.000Z';

function sample() {
  const directory = mkdtempSync(join(tmpdir(), 'journal-rejudge-'));
  const path = join(directory, 'journal.sqlite');
  openJournal(path, { ...engine, mode: 'demo' }).close();
  const db = new DatabaseSync(path);
  try {
    db.exec("DELETE FROM record_meta WHERE key='legacy_admission_ids'");
    setMeta(db, 'admit_from', cutoff);
    const saved = [{
      id: 'piece-legacy', kind: 'Word', title: '花架子', detail: 'an empty show', source: 'a book review',
      word: { pinyin: 'huājiàzi', meaning: 'an empty show', example: '这只是个花架子。', translation: 'It is only for show.' },
    }];
    const intakes = [{
      id: 'converted', status: 'ready', text: '哪一个？', requestId: 'after-clarifying',
      context: 'a book review', savedIds: ['piece-legacy'],
      history: [{ question: 'Which expression?', suggestions: ['花架子'], reply: '花架子' }],
    }];
    const tutor = [{
      role: 'assistant', text: 'Ready for vocabulary practice: 花架子.',
      wordIntakeId: 'converted', wordRequestId: 'after-clarifying',
    }];
    db.prepare("UPDATE journal SET body=json_set(body, '$.saved', json(?), '$.wordIntakes', json(?), '$.tutor', json(?)) WHERE id=1")
      .run(JSON.stringify(saved), JSON.stringify(intakes), JSON.stringify(tutor));
    appendEvent(db, { id: 'history-word-converted', at: null, kind: 'addWord', surface: 'home', text: '哪一个？' });
    upsertTarget(db, { form: '花架子', origin: 'saved', at: early });
    upsertTarget(db, { form: '古色古香', origin: 'saved', at: early, gloss: 'with an antique charm' });
    appendEvent(db, {
      id: 'old-lesson', at: late, kind: 'lesson', surface: 'practice', text: '', targets: ['花架子'],
      context: { graduation: { policy: 'A', version: 'graduation-v1' }, sentences: ['这只是个花架子。'] },
    });
    upsertTarget(db, { form: '旧书摊', origin: 'imported', at: early });
    appendEvent(db, {
      id: 'old-miss', at: late, kind: 'answer', surface: 'practice', text: '红烧肉',
      context: { kind: 'recall', reference: '回锅肉', correct: false },
    });
    for (const { id, form, rule } of [
      { id: 'dish', form: '回锅肉', rule: true },
      { id: 'idiom', form: '放鸽子', rule: true },
      { id: 'other-support', form: '放鸽子', rule: false },
      { id: 'failed', form: '毛遂自荐', rule: true },
    ]) {
      appendEvent(db, { id, at: late, kind: 'addWord', surface: 'home', text: id, context: { sent: 'sent ' + id } });
      upsertTarget(db, { form, origin: 'saved', at: late });
      addJudgment(db, {
        id: 'old-' + id, eventId: id, at: late, source: rule ? EXPLICIT_SOURCE : 'model:test/admit-v1',
        body: { decisions: [{ form, admit: true, reason: 'original' }], ...(rule ? { explicit: true } : {}) },
      });
    }
  } finally {
    db.close();
  }
  return { path, cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

function lookup(path: string, form: string, sentence: string, documentId: string) {
  const start = sentence.indexOf(form);
  assert.notEqual(start, -1);
  const end = start + form.length;
  return readerLedger(path).record({
    documentId, blockId: 'opening', endBlockId: 'opening', sourceEnd: end, startedAt: late,
    input: { kind: 'selection', text: sentence, start, end }, trigger: 'gesture',
    result: { route: 'contextual', start, end, answer: { span: form, gloss: 'test meaning', pinyin: '' }, evidence: {} },
  });
}

function state(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const admitted = admittedOf(db), judgmentList = judgments(db), targetList = targets(db);
    const retired = retiredAdmissionForms(judgmentList, legacySaves(db, targetList), lookupReviews(db), admitted, activeWithdrawals(events(db)));
    return { admitted, retired, events: events(db), judgments: judgmentList, targets: targetList };
  } finally {
    db.close();
  }
}

test('dry run projects net removals, and apply appends decisions against rule and legacy history', async (t) => {
  const { path, cleanup } = sample();
  t.after(cleanup);
  const before = state(path);
  const bytes = readFileSync(path);
  const seen: AdmissionRequest[] = [];
  let admitDish = false;
  const backend: typeof engine = {
    ...engine, mode: 'demo',
    tutor: async (ctx) => {
      const request = ctx.admission!;
      seen.push(request);
      if (request.sent === 'sent failed') throw new Error('test provider unavailable');
      return { admission: { decisions: request.forms.map(({ form }) => ({
        form, admit: admitDish && form === '回锅肉',
        reason: admitDish && form === '回锅肉' ? 'Worth producing' : 'Recognition is enough for ' + form,
      })) } };
    },
  };

  const dry = await rejudgeAdmissions(path, { backend });
  assert.equal(dry.reviewed, 5);
  assert.equal(dry.written, 0);
  assert.deepEqual(dry.removed.map(({ form }) => form).sort(), ['古色古香', '回锅肉', '花架子'].sort());
  assert.deepEqual(Object.fromEntries(dry.removed.map(r => [r.form, r.practiceEvents])), { 古色古香: 0, 回锅肉: 1, 花架子: 1 });
  assert.ok(dry.removed.every(({ form, reasons }) => reasons[0] === 'Recognition is enough for ' + form));
  assert.deepEqual(dry.failures, [{ eventId: 'failed', forms: ['毛遂自荐'], reason: 'test provider unavailable' }]);
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(state(path), before);
  const original = seen.find((request) => request.forms[0].form === '花架子')!;
  assert.equal(original.sent, '哪一个？');
  assert.equal(original.explicit, null, 'an old piece alone does not establish a deliberate save');
  assert.equal(original.context, 'a book review');
  assert.deepEqual(original.replies, ['花架子']);
  assert.match(original.explanation, /an empty show/);
  assert.doesNotMatch(original.explanation, /vocabulary practice/);
  assert.equal(original.forms[0].encounters.otherIntake, false, 'the converted intake is the original evidence');
  const duplicated = seen.find((request) => request.forms[0].form === '放鸽子')!;
  assert.equal(duplicated.explicit, true);
  assert.equal(duplicated.forms[0].encounters.otherIntake, true);
  const orphan = seen.find((request) => request.forms[0].form === '古色古香')!;
  assert.equal(orphan.forms[0].gloss, 'with an antique charm');

  const applied = await rejudgeAdmissions(path, { apply: true, backend });
  assert.deepEqual(applied, { ...dry, written: 5 });
  const after = state(path);
  assert.deepEqual([...after.admitted.keys()].sort(), ['放鸽子', '毛遂自荐'].sort());
  assert.deepEqual(after.events.slice(0, before.events.length), before.events);
  assert.deepEqual(after.judgments.slice(0, before.judgments.length), before.judgments);
  assert.deepEqual(after.targets, before.targets);
  assert.deepEqual(before.retired, new Set());
  assert.deepEqual(after.retired, new Set(['古色古香', '花架子', '回锅肉']), 'prior practice, legacy grants, and duplicate encounters');
  assert.deepEqual(after.events.find(e => e.kind === 'lesson')!.context.graduation, { policy: 'A', version: 'graduation-v1' });
  const legacy = before.targets.find(({ form }) => form === '花架子')!;
  const legacyEvent = after.events.find(({ id }) => id === legacyAdmissionEvent(legacy))!;
  assert.equal(legacyEvent.context.originalEventId, 'history-word-converted');
  assert.ok(after.judgments.some((record) => record.eventId === legacyEvent.id));
  assert.ok(after.judgments.some((record) => record.eventId === 'dish' && record.id !== 'old-dish'));

  admitDish = true;
  const repeat = await rejudgeAdmissions(path, { apply: true, backend });
  assert.equal(repeat.written, 5);
  assert.deepEqual(repeat.removed, []);
  assert.deepEqual(repeat.gained.map(({ form }) => form), ['回锅肉']);
  const afterRepeat = state(path);
  assert.deepEqual(afterRepeat.events, after.events, 'legacy events are reused');
  assert.equal(afterRepeat.judgments.length, after.judgments.length + 5);
  assert.ok(afterRepeat.admitted.has('回锅肉'), 'a subsequent judgment on the same historical rule counts');
  assert.deepEqual(afterRepeat.retired, new Set(['古色古香', '花架子']));
});

test('apply rejects a stale plan before appending anything', async (t) => {
  const { path, cleanup } = sample();
  t.after(cleanup);
  const before = state(path);
  let changed = false;
  const backend: typeof engine = {
    ...engine, mode: 'demo',
    tutor: async ({ admission }) => {
      if (!changed) {
        const db = new DatabaseSync(path);
        try {
          db.prepare('UPDATE journal SET revision=revision+1 WHERE id=1').run();
        } finally {
          db.close();
        }
        changed = true;
      }
      return { admission: { decisions: admission!.forms.map(({ form }) => ({ form, admit: false, reason: 'Recognition is enough' })) } };
    },
  };
  await assert.rejects(rejudgeAdmissions(path, { apply: true, backend }), /journal changed during review/);
  assert.deepEqual(state(path), before);
});

test('a v2 deliberate save reuses its original request with current encounter evidence', async (t) => {
  const { path, cleanup } = sample();
  t.after(cleanup);
  const form = '丢三落四';
  const sentence = '我也经常丢三落四。';
  lookup(path, form, sentence, 'memoir');
  const db = new DatabaseSync(path);
  try {
    for (const { id, word, explicit, failed } of [
      { id: 'deliberate-denied', word: form, explicit: true, failed: false },
      { id: 'deliberate-failed', word: '张冠李戴', explicit: true, failed: true },
      { id: 'asked', word: '昙花一现', explicit: false, failed: false },
    ]) {
      appendEvent(db, { id, at: late, kind: 'addWord', surface: 'home', text: word });
      upsertTarget(db, { form: word, origin: 'saved', at: late });
      const request = {
        explicit, sent: 'original-' + id, context: 'an office conversation', replies: ['for work'],
        explanation: 'A prepared explanation',
        forms: [{
          form: word, pinyin: 'original pronunciation', gloss: 'original gloss', example: 'original example',
          encounters: { otherIntake: false, selectedInReading: false },
        }],
      };
      addJudgment(db, {
        id: 'v2-' + id, eventId: id, at: late, source: 'model:test/admit-v2',
        body: {
          explicit, request,
          decisions: failed ? [] : [{ form: word, admit: false, reason: 'Earlier denial' }],
          ...(failed ? { failed: 'Earlier failure' } : {}),
        },
      });
    }
    appendEvent(db, { id: 'repeated', at: late, kind: 'chat', surface: 'chat', text: '我做事总是丢三落四。' });
  } finally {
    db.close();
  }
  const calls: AdmissionRequest[] = [];
  const backend: typeof engine = {
    ...engine, mode: 'demo',
    tutor: async ({ admission }) => {
      calls.push(admission!);
      const decisions = admission!.forms.map(({ form }) => ({ form, admit: true, reason: 'Worth practicing' }));
      return { admission: { decisions } };
    },
  };
  const dry = await rejudgeAdmissions(path, { backend });
  assert.equal(dry.reviewed, 7, 'three rule events, two legacy anchors, and two deliberate v2 events');
  const reviewed = calls.find((request) => request.sent === 'original-deliberate-denied')!;
  assert.equal(reviewed.context, 'an office conversation');
  assert.equal(reviewed.explanation, 'A prepared explanation');
  assert.deepEqual(reviewed.replies, ['for work']);
  assert.equal(reviewed.forms[0].example, 'original example');
  const [reading] = reviewed.forms[0].encounters.lookups!;
  assert.equal(reading.count, 1);
  assert.equal(reading.sentence, sentence);
  assert.equal(reviewed.forms[0].encounters.learnerChat, '我做事总是丢三落四。');
  assert.ok(calls.some((request) => request.sent === 'original-deliberate-failed'));
  assert.ok(!calls.some((request) => request.sent === 'original-asked'));
  assert.deepEqual(new Map(dry.gained.map(({ form, reason }) => [form, reason])), new Map([
    ['丢三落四', 'Worth practicing'], ['张冠李戴', 'Worth practicing'],
  ]));
  assert.ok(!state(path).admitted.has(form));

  const applied = await rejudgeAdmissions(path, { apply: true, backend });
  assert.equal(applied.written, 7);
  const settled = state(path);
  assert.ok(settled.admitted.has(form));
  assert.ok(settled.admitted.has('张冠李戴'));
  assert.ok(!settled.admitted.has('昙花一现'));
  const repeat = await rejudgeAdmissions(path, { backend });
  assert.equal(repeat.reviewed, 7, 'prior reruns of rule and legacy grants do not add duplicate candidates');
  assert.deepEqual(repeat.gained, []);
});

test('review uses current lookup evidence for an ask and can admit a lookup without creating an event', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'journal-review-lookups-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'journal.sqlite');
  openJournal(path, { ...engine, mode: 'demo' }).close();
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const asked = '花架子';
  const fromReading = '内耗';
  appendEvent(db, { id: 'ask', at: late, kind: 'addWord', surface: 'home', text: asked });
  upsertTarget(db, { form: asked, origin: 'saved', at: late });
  addJudgment(db, {
    id: 'original', eventId: 'ask', at: late, source: 'model:test/admit-v2',
    body: { request: {
      sent: asked, forms: [{ form: asked, gloss: 'empty show', pinyin: '', example: '' }],
      replies: [], explanation: '', explicit: false,
    }, decisions: [{ form: asked, admit: false, reason: 'Only one encounter.' }] },
  });
  const originalEvents = events(db);
  const ledger = readerLedger(path);
  const lookupId = lookup(path, asked, '规划成了花架子。', 'column');
  lookup(path, fromReading, '怎样减少内耗？', 'essay');
  lookup(path, fromReading, '内耗让人疲惫。', 'column');
  const originalRows = [...ledger.rows()];
  const backend: typeof engine = {
    ...engine, mode: 'demo',
    tutor: async ({ admission }) => ({ admission: { decisions: admission!.forms.map(({ form, encounters }) => ({
      form, admit: !!encounters.lookups?.length, reason: encounters.lookups?.length ? 'Met while reading.' : 'Recognition only.',
    })) } }),
  };
  const dry = await rejudgeAdmissions(path, { backend });
  assert.equal(dry.reviewed, 2);
  assert.deepEqual(dry.gained.map(item => item.form).sort(), [asked, fromReading].sort());
  assert.deepEqual(dry.lookupDecisions, [{
    form: fromReading, acceptedSenseId: null, lookupCount: 2, readingCount: 2, admit: true, reason: 'Met while reading.',
  }]);
  assert.equal(lookupReviews(db).length, 0);
  const apply = await rejudgeAdmissions(path, { backend, apply: true });
  assert.deepEqual(apply, { ...dry, written: 2 });
  assert.equal(judgments(db).length, 2, 'the ask has its new event judgment');
  assert.equal(lookupReviews(db).length, 1, 'the looked-up word has a separate review');
  assert.deepEqual(events(db), originalEvents);
  assert.deepEqual([...ledger.rows()], originalRows);

  ledger.flag(lookupId);
  const again = await rejudgeAdmissions(path, { backend, apply: true });
  assert.deepEqual(again.removed, [{ form: asked, reasons: ['Recognition only.'], practiceEvents: 0 }]);
  assert.deepEqual(again.gained, []);
  assert.deepEqual(again.lookupDecisions, dry.lookupDecisions, 'the report shows the unchanged lookup judgment');
  assert.deepEqual(state(path).retired, new Set([asked]));
  const declineLookup: typeof engine = {
    ...backend, tutor: async ({ admission }) => ({ admission: { decisions: admission!.forms.map(({ form }) => ({
      form, admit: false, reason: 'Recognition only.',
    })) } }),
  };
  const removed = await rejudgeAdmissions(path, { backend: declineLookup, apply: true });
  assert.deepEqual(removed.removed, [{ form: fromReading, reasons: ['Recognition only.'], practiceEvents: 0 }]);
  assert.deepEqual(state(path).retired, new Set([asked, fromReading]), 'a former lookup grant retires the spelling too');
  await rejudgeAdmissions(path, { backend, apply: true });
  assert.deepEqual(state(path).retired, new Set([asked]));
  assert.deepEqual(events(db), originalEvents);
});

test('flagging a lookup during review invalidates the plan before either kind of judgment is written', async t => {
  const { path, cleanup } = sample();
  t.after(cleanup);
  lookup(path, '内耗', '这是一种内耗。', 'daily');
  const id = lookup(path, '内耗', '内耗让人疲惫。', 'weekly');
  const before = state(path);
  const backend: typeof engine = {
    ...engine, mode: 'demo',
    tutor: async ({ admission }) => {
      readerLedger(path).flag(id);
      return { admission: { decisions: admission!.forms.map(({ form }) => ({ form, admit: true, reason: 'Worth practicing.' })) } };
    },
  };
  await assert.rejects(rejudgeAdmissions(path, { backend, apply: true }), /journal changed during review/);
  assert.deepEqual(state(path), before);
  const db = new DatabaseSync(path, { readOnly: true });
  try { assert.deepEqual(lookupReviews(db), []); } finally { db.close(); }
});

test('a learner withdrawal overrides intake and lookup grants through a rejudge and reports their history', async t => {
  const { path, cleanup } = sample();
  t.after(cleanup);
  const form = '回锅肉', component = '锅';
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const backend: typeof engine = {
    ...engine, mode: 'demo',
    tutor: async ({ admission }) => ({ admission: { decisions: admission!.forms.map(({ form }) => ({
      form, admit: true, reason: 'Worth practising.',
    })) } }),
  };
  for (const doc of ['menu', 'story']) {
    lookup(path, form, '我喜欢回锅肉。', doc);
    lookup(path, component, '锅里有什么？', doc);
  }
  for (const text of [form, '先试试'])
    appendEvent(db, { id: 'withdraw-' + text, at: late, kind: 'admissionWithdrawn', surface: 'practice',
      text: '', targets: [text], context: { cardId: 'lesson', attemptId: null } });
  // One encounter named two words. Reviewing the sibling still produces an
  // affirmative model judgment for the removed spelling.
  addJudgment(db, { id: 'multi', eventId: 'dish', at: late, source: EXPLICIT_SOURCE,
    body: { explicit: true, decisions: [form, component].map(form => ({ form, admit: true, reason: 'Original save.' })) } });
  const before = state(path);
  assert.deepEqual(before.retired, new Set([form, '先试试']), 'also retires a starter with no prior admission');
  const result = await rejudgeAdmissions(path, { backend, apply: true });
  assert.deepEqual(result.learnerRemoved, [form, '先试试'].sort());
  assert.equal(result.gained.some(row => row.form === form), false);
  assert.deepEqual(result.lookupDecisions.map(d => d.form), [component]);
  assert.equal(state(path).admitted.has(form), false);
  assert.equal(state(path).admitted.has(component), true);
  assert.deepEqual(events(db).slice(0, before.events.length), before.events);
  assert.deepEqual(judgments(db).slice(0, before.judgments.length), before.judgments);
  assert.ok(judgments(db).slice(before.judgments.length).some(j => j.eventId === 'dish' &&
    (j.body as AdmissionBody).decisions.some(d => d.admit && d.form === form)));

  const report = priorityReport(path);
  assert.match(report.text, /回锅肉 · removed in practice · 1 answer\n    Answer · "红烧肉" · incorrect/);
  assert.match(report.text, /demo\/admit-v3 · admit · Worth practising/);
  assert.equal(report.retired.find(r => r.form === form)?.reason, 'removed in practice');

  appendEvent(db, { id: 'undo-dish', at: late, kind: 'admissionWithdrawalUndone', ref: 'withdraw-' + form,
    surface: 'practice', text: '', targets: [form] });
  assert.ok(state(path).admitted.has(form));
  assert.deepEqual(state(path).retired, new Set(['先试试']));
});
