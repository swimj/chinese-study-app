import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { capture } from '../../test/external-triage.ts';
import { openJournal } from '../journal.ts';
import { collectCuration } from '../practice/curation-pool.ts';
import { demoFriend, demoTutor } from '../practice/practice.ts';
import { openReaderCatalog } from '../reading/reader-catalog.ts';
import { processReaderDecision, type GrowthJudge } from '../reading/reader-growth.ts';
import { startReaderGrowth } from '../reading/reader-growth-queue.ts';
import { readerLedger } from '../reading/reader-ledger.ts';
import { judgments, targets } from '../storage/record.ts';
import type { TurnContext, TutorResult } from '../tutor/tutor.ts';

const addition = { kind: 'add' as const, pinyin: 'bàobèi', label: 'notify for the record', notes: [], reason: 'Reusable.' };
const context = '来访前，请向物业报备。';

function fixture(t: TestContext, judge?: GrowthJudge, respond = (ctx: TurnContext): TutorResult => demoTutor(ctx)) {
  const folder = mkdtempSync(join(tmpdir(), 'word-senses-'));
  const path = join(folder, 'fixture.sqlite');
  const calls: TurnContext[] = [];
  const ledger = readerLedger(path);
  const catalog = openReaderCatalog(path);
  const growth = startReaderGrowth(ledger, catalog, undefined, judge);
  const backend = { mode: 'demo' as const, friend: async (ctx: Parameters<typeof demoFriend>[0]) => demoFriend(ctx),
    tutor: async (ctx: TurnContext) => { calls.push(ctx); return respond(ctx); } };
  const j = openJournal(path, backend, undefined, undefined, undefined, { catalog, growth });
  const db = new DatabaseSync(path);
  let closed = false;
  function close() { if (!closed) j.close(); closed = true; }
  t.after(() => { close(); db.close(); rmSync(folder, { recursive: true, force: true }); });
  async function stash(text: string, context?: string) {
    const id = randomUUID();
    await j.act({ type: 'capture', id, captureKind: 'word', text, context });
    await t.waitFor(() => assert.ok(j.get().wordIntakes.some(i => i.id === id && i.status !== 'pending')));
    return j.get().wordIntakes.find(i => i.id === id)!;
  }
  function seed() {
    for (const [pinyin, label] of [['xíng', 'okay'], ['háng', 'trade']]) {
      catalog.commit({ id: randomUUID(), form: '行', instantMatch: false, expectedHash: catalog.snapshot().hash,
        flagged: () => false, model: null, promptHash: null, choice: { ...addition, pinyin, label } });
    }
    return catalog.snapshot().sensesFor('行');
  }
  return { j, close, path, db, catalog, growth, ledger, calls, backend, stash, seed };
}

test('the tutor chooses among supplied senses once, then a single correction replaces even a prepared lesson', async t => {
  const { j, path, db, catalog, growth, calls, stash, seed } = fixture(t);
  const [okay, trade] = seed();
  const intake = await stash('行');
  const [item] = j.get().saved;
  assert.equal(item.dictionary?.senseId, okay.senseId);
  assert.equal(item.word?.meaning, okay.label);
  assert.match(j.get().tutor.at(-1)!.text, /xíng.*okay/);
  assert.equal(intake.switchTo?.senseId, trade.senseId);
  assert.equal(intake.switchTo?.meaning, trade.label);
  assert.deepEqual(calls.filter(c => c.wordIntake).map(c => c.wordIntake?.senses.map(s => s.senseId)),
    [[okay.senseId, trade.senseId]]);
  assert.equal(growth.busy(), false);
  assert.equal(catalog.receipts().length, 2);
  await j.curate();
  const first = await j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  assert.equal(first.practice.card?.kind, 'lesson');
  assert.equal(calls.find(c => c.teach)?.teach?.gloss, 'okay');
  const action = { type: 'switchWordSense' as const, id: randomUUID(), intakeId: intake.id, senseId: trade.senseId };
  await assert.rejects(j.act({ ...action, id: randomUUID(), senseId: 'invented' }), /choice has changed/);
  await j.act(action);
  const next = await j.act(action);
  assert.equal(next.saved.length, 1);
  assert.equal(next.saved[0].id, item.id);
  assert.equal(next.saved[0].savedAt, item.savedAt);
  assert.equal(next.saved[0].dictionary?.senseId, trade.senseId);
  assert.match(next.saved[0].word!.example, /这行/);
  assert.match(next.tutor.at(-1)!.text, /háng.*trade/);
  assert.equal(next.wordIntakes[0].switchTo, undefined);
  assert.notEqual(next.practice.card?.id, first.practice.card?.id);
  assert.equal(judgments(db, 'admission').length, 1);
  assert.equal(targets(db).find(target => target.form === '行')?.gloss, 'trade');
  const { evidence } = collectCuration(db, path, new Date()).input;
  assert.match(evidence.find(e => e.kind === 'addWord')!.intake!.explanation!, /háng.*trade/);
  await j.curate();
  const corrected = await j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  assert.equal(corrected.practice.card?.kind, 'lesson');
  assert.equal(calls.findLast(c => c.teach)?.teach?.gloss, 'trade');
  assert.equal(catalog.receipts().length, 2);
});

test('a bare repeat names and offers the other sense without a call, while new context can mean another save', async t => {
  const { j, seed, calls, stash } = fixture(t);
  const [okay, trade] = seed();
  const first = await stash('行', '我们明天去，行吗？');
  assert.equal(first.switchTo, undefined);
  const repeat = await stash('行');
  assert.deepEqual(repeat.savedIds, first.savedIds);
  assert.equal(repeat.switchTo?.senseId, trade.senseId);
  assert.match(j.get().tutor.at(-1)!.text, /xíng.*okay/);
  assert.equal(calls.filter(c => c.wordIntake).length, 1);
  const other = await stash('行', '她在这行干了十年。');
  assert.notDeepEqual(other.savedIds, first.savedIds);
  assert.deepEqual(j.get().saved.map(i => i.dictionary?.senseId), [okay.senseId, trade.senseId]);
  assert.equal(j.priority().find(r => r.target.form === '行')?.target.senseId, trade.senseId);
});

test('a popup adding a missing meaning during Stash growth causes a fresh comparison and one practice subject', async t => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const menus: number[] = [];
  const { j, path, db, catalog, ledger, stash } = fixture(t, async (row, candidates) => {
    assert.equal(row.input.kind, 'stash');
    assert.ok('context' in row.input && row.input.context === context);
    menus.push(candidates.length);
    await gate;
    return candidates.length ? { kind: 'link', senseId: candidates[0].senseId, reason: 'Same use.' } : addition;
  });
  await stash('报备', context);
  await t.waitFor(() => assert.equal(menus.length, 1));
  assert.equal(j.get().saved[0].dictionary?.pending, true);
  assert.match(j.get().tutor.at(-1)!.text, /Notify/);
  const start = context.indexOf('报备');
  const id = ledger.record({ documentId: 'notice', blockId: 'p1', endBlockId: 'p1', sourceEnd: start + 2,
    startedAt: new Date().toISOString(), input: { kind: 'selection', text: context, start, end: start + 2 },
    result: { start, end: start + 2, route: 'context', evidence: {},
      answer: { span: '报备', pinyin: 'bào bèi', gloss: 'tell the manager ahead of time' } } });
  const popup = await processReaderDecision(openReaderCatalog(path), ledger.get(id)!, { judge: async () => addition });
  release();
  await t.waitFor(() => assert.equal(j.get().saved[0].dictionary?.pending, undefined));
  assert.deepEqual(menus, [0, 1]);
  assert.equal(catalog.snapshot().sensesFor('报备').length, 1);
  assert.equal(j.get().saved[0].dictionary?.senseId, popup?.senseId);
  assert.equal(j.get().saved[0].word?.meaning, addition.label);
  const { candidates } = collectCuration(db, path, new Date()).input;
  assert.equal(candidates.filter(c => c.label === '报备').length, 1);
});

test('restart retries a failed check and replays a published receipt without judging or saving twice', async t => {
  let attempts = 0;
  const { j, close, path, catalog, ledger, growth, backend, stash } = fixture(t, async () => {
    attempts++;
    throw new Error('offline');
  });
  const intake = await stash('报备', context);
  await t.waitFor(() => assert.equal(attempts, 1));
  assert.ok(growth.busy());
  assert.equal(j.get().saved[0].dictionary?.pending, true);
  close();
  let calls = 0;
  const reopen = () => openJournal(path, backend, undefined, undefined, undefined, {
    catalog: openReaderCatalog(path), growth: startReaderGrowth(ledger, openReaderCatalog(path), undefined, async () => {
      calls++;
      return addition;
    }),
  });
  const stopped = reopen();
  stopped.close();
  await t.waitFor(() => assert.equal(catalog.receipts().length, 1));
  const recovered = reopen();
  t.after(() => recovered.close());
  await t.waitFor(() => assert.equal(recovered.get().saved[0].dictionary?.pending, undefined));
  assert.equal(calls, 1);
  assert.deepEqual(recovered.get().saved.map(s => s.id), intake.savedIds);
  assert.equal(recovered.get().saved[0].dictionary?.senseId, catalog.receipts()[0].senseId);
  assert.equal(catalog.snapshot().sensesFor('报备').length, 1);
});

test('a passage-only judgment keeps the explanation without teaching a new dictionary sense', async t => {
  const { j, catalog, stash } = fixture(t, async () => ({ kind: 'occurrence', reason: 'Only in the quotation.' }));
  await stash('报备', context);
  await t.waitFor(() => assert.equal(j.get().saved[0].dictionary?.pending, undefined));
  assert.equal(j.get().saved[0].dictionary?.senseId, null);
  assert.match(j.get().saved[0].dictionary!.explanation, /Notify/);
  assert.equal(catalog.snapshot().sensesFor('报备').length, 0);
});

test('another spelling’s ID cannot be selected or offered, even before admission', async t => {
  let option = false;
  const { j, db, seed, stash, catalog } = fixture(t, undefined, ctx => {
    const result = demoTutor(ctx);
    if (result.wordDecision?.kind === 'ready') {
      const word = result.wordDecision.words[0];
      const id = catalog.snapshot().sensesFor('有所')[0].senseId;
      if (option) word.alternative!.senseId = id;
      else word.sense = id;
    }
    return result;
  });
  seed();
  assert.equal((await stash('行')).status, 'failed');
  option = true;
  assert.equal((await stash('行')).status, 'failed');
  assert.equal(j.get().saved.length, 0);
  assert.equal(judgments(db, 'admission').length, 0);
});

test('ChatGPT notes reaching intake see the learner’s existing senses', async t => {
  const { j, catalog, calls, seed } = fixture(t);
  const [, trade] = seed();
  await j.act(capture('Please save 行 in 她在这行干了十年。', { forms: ['行'], explicitSave: true }));
  await t.waitFor(() => assert.ok(j.get().wordIntakes.some(i => i.externalNoteId && i.status === 'ready')));
  assert.equal(j.get().saved.find(item => item.kind === 'Word')?.dictionary?.senseId, trade.senseId);
  assert.equal(calls.filter(c => c.wordIntake).length, 1);
  assert.equal(catalog.receipts().length, 2);
});

test('an uncertain reading waits for the learner and resolves against the supplied senses on the next turn', async t => {
  const { j, catalog, calls, stash } = fixture(t, undefined, ctx => {
    const request = ctx.wordIntake;
    if (!request) return demoTutor(ctx);
    if (!request.history.length) return { wordDecision: {
      kind: 'clarify', question: 'Do you mean hái (still) or huán (give back)?', suggestions: ['still', 'give back'],
    } };
    const sense = request.senses.find(s => s.pinyin === 'huán')!;
    return { wordDecision: { kind: 'ready', explanation: 'You’re giving back a book.', saveRequested: false, words: [{
      title: '还', pinyin: 'huán', meaning: 'return', example: '我来还书。', translation: 'I came to return a book.',
      sense: sense.senseId, alternative: null, reuseId: null,
    }] } };
  });
  const intake = await stash('还');
  assert.equal(intake.status, 'clarify');
  assert.equal(j.get().saved.length, 0);
  assert.equal(calls.filter(c => c.trigger === 'admit').length, 0);
  await j.act({ type: 'clarifyWord', id: randomUUID(), intakeId: intake.id, reply: '我来还书。' });
  await t.waitFor(() => assert.equal(j.get().saved[0]?.dictionary?.senseId, 'return'));
  assert.equal(j.get().saved[0].word?.meaning, 'give something back');
  assert.equal(catalog.receipts().length, 0);
});

test('a word saved before sense links keeps its wording, identity and lesson on reopening and reuse', async t => {
  const { close, path, db, catalog, ledger, backend, stash, calls } = fixture(t);
  const first = await stash('报备', context);
  close();
  // Simulate a stored word with only the previous release’s fields.
  db.prepare("UPDATE journal SET body=json_remove(body, '$.saved[0].dictionary') WHERE id=1").run();
  catalog.commit({ id: randomUUID(), form: '报备', instantMatch: false, expectedHash: catalog.snapshot().hash,
    flagged: () => false, model: null, promptHash: null, choice: addition });
  const reopened = openJournal(path, backend, undefined, undefined, undefined, {
    catalog, growth: startReaderGrowth(ledger, catalog),
  });
  t.after(() => reopened.close());
  const prior = reopened.get().saved[0];
  const saved = await reopened.act({ type: 'addWord', id: randomUUID(), text: '报备' });
  assert.deepEqual(saved.wordIntakes.at(-1)?.savedIds, first.savedIds);
  assert.deepEqual(saved.saved, [prior]);
  assert.equal(prior.dictionary, undefined);
  assert.equal(calls.filter(c => c.wordIntake).length, 1);
  await reopened.curate();
  const state = await reopened.act({ type: 'practice', mode: 'Daily mix', id: randomUUID() });
  assert.equal(state.practice.card?.kind, 'lesson');
  assert.equal(calls.findLast(c => c.teach)?.teach?.gloss, prior.word?.meaning);
  assert.notEqual(prior.word?.meaning, addition.label);
});
