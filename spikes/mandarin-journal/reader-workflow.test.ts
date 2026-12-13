import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decisionResponse, stubDecision } from './test/decision-client.ts';
import { readerLedger } from './reader-ledger.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { LookupModelError } from './reader-model.ts';
import { readerWorkflow } from './reader-workflow.ts';

test('second look replays the recorded occurrence, preserves failed attempts and flags the strong answer', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-recheck-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledger = readerLedger(join(dir, 'fixture.sqlite'));
  const passage = { id: 'first', text: '我买了车票。' };
  const queue: string[] = [];
  const trace = { provider: 'openai' as const, model: 'mock', elapsedMs: 7, request: { instructions: 'test' }, raw: {} };
  let fail = true;
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.95 }));
  const service = createLookupService({
    dictionaryPath: fileURLToPath(new URL('./lookup-experiment/reader-dictionary.sample.u8', import.meta.url)),
    contextEnabled: true,
    async context(_arm, input) {
      assert.deepEqual(input, { kind: 'tap', text: passage.text, start: 3, end: 4 });
      if (fail) throw new LookupModelError('mock failure', trace);
      return { ...trace, answer: { span: '车票', gloss: 'ticket for this ride', pinyin: 'chēpiào', chunks: [] } };
    },
  });
  const flow = readerWorkflow(ledger, service, () => [passage], id => queue.push(id));
  const lookup = async (payload: unknown) => flow.prepareLookup(payload).run();
  const quick = await lookup({ documentId: 'doc', blockId: 'first', kind: 'tap', start: 3, end: 4 });
  assert.equal(quick.route, 'dictionary');
  assert.equal(http.mock.callCount(), 1);
  assert.equal(quick.canCheckContext, true);
  assert.throws(() => flow.prepareFlag(quick.id), /Only a contextual/);
  await assert.rejects(lookup({ previousDecisionId: randomUUID() }), /not found/);
  await assert.rejects(lookup({ previousDecisionId: quick.id, start: 2 }));
  await assert.rejects(lookup({ previousDecisionId: quick.id }), /retry/);
  fail = false;
  const result = await lookup({ previousDecisionId: quick.id });
  assert.equal(result.route, 'context');
  assert.equal(http.mock.callCount(), 1);
  assert.equal(result.canCheckContext, false);
  const row = ledger.get(result.id)!;
  assert.deepEqual(queue.length, 3);
  assert.equal(ledger.get(queue[1])?.result.answer, null);
  assert.equal(row.previousDecisionId, quick.id);
  assert.equal(row.trigger, 'check_in_context');
  assert.deepEqual(row.revision, { spanChanged: false, readingChanged: quick.answer?.pinyin !== result.answer?.pinyin, glossChanged: true });
  assert.deepEqual(row.input, ledger.get(quick.id)?.input);
  assert.equal(ledger.get(quick.id)?.feedback, null);
  await assert.rejects(lookup({ previousDecisionId: result.id }), /Only a quick answer/);
  assert.equal(flow.prepareFlag(result.id).run().flagged, true);
  assert.equal(ledger.get(result.id)?.feedback?.type, 'marked_wrong');
  passage.text = '我放了车票。';
  await assert.rejects(lookup({ previousDecisionId: quick.id }), /passage has changed/);
});

test('practice accepts a selection within one visible part, and rejects mixed sources and invalid offsets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-range-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledger = readerLedger(join(dir, 'fixture.sqlite'));
  const service = createLookupService({ contextEnabled: false, decisionEnabled: false });
  const flow = readerWorkflow(ledger, service, () => assert.fail('unexpected reading request'), () => {});
  const request = { source: { kind: 'practice', cardId: 'lesson', part: 'beat' },
    text: '🙂我买了车票。', kind: 'selection', start: 5, end: 7 };
  const lookup = async (payload: unknown) => flow.prepareLookup(payload).run();
  await assert.rejects(lookup({ ...request, documentId: 'doc', blockId: 'p' }));
  await assert.rejects(lookup({ ...request, source: { ...request.source, part: '' } }));
  await assert.rejects(lookup({ ...request, start: 0, end: 1 }), /Invalid lookup range/);
  await assert.rejects(lookup({ ...request, end: 300 }), /Invalid lookup range/);
  assert.equal([...ledger.rows()].length, 0);
  const selected = await lookup(request);
  const row = ledger.get(selected.id);
  assert.ok(row && 'source' in row);
  assert.deepEqual(row.source, request.source);
  assert.deepEqual(row.input, { kind: 'selection', text: request.text, start: 5, end: 7 });
});

test('a guarded practice prompt keeps its eligible range and full sentence when checked again', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-guarded-range-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledger = readerLedger(join(dir, 'fixture.sqlite'));
  const text = '🙂车票难买。';
  const source = { kind: 'practice', cardId: 'refresh', part: 'prompt', bounds: { start: 2, end: 4 } };
  const request = { source, kind: 'tap', text, start: 2, end: 3 };
  stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.95 }));
  const service = createLookupService({ decisionEnabled: true, contextEnabled: true, async context(_arm, input, suggestion) {
    assert.equal(input.text, text);
    assert.equal(suggestion, '车票');
    return { provider: 'openai', model: 'mock', elapsedMs: 7, request: { instructions: 'test' }, raw: {},
      answer: { span: '车票难买', pinyin: 'chēpiào nán mǎi', gloss: 'tickets are hard to buy', chunks: [] } };
  } });
  const flow = readerWorkflow(ledger, service, () => assert.fail('unexpected reading request'), () => {});
  const lookup = async (payload: unknown) => flow.prepareLookup(payload).run();

  await assert.rejects(lookup({ ...request, start: 4, end: 5 }), /Invalid lookup range/);
  await assert.rejects(lookup({ ...request, kind: 'selection', end: 5 }), /Invalid lookup range/);
  await assert.rejects(lookup({ ...request, source: { ...source, bounds: { start: 1, end: 4 } } }), /Invalid lookup range/);
  await assert.rejects(lookup({ ...request, source: { ...source, part: 'note' } }));
  assert.equal([...ledger.rows()].length, 0);

  const quick = await lookup(request);
  assert.equal(quick.answer?.span, '车票');
  assert.deepEqual([quick.start, quick.end], [2, 4]);
  const row = ledger.get(quick.id);
  assert.ok(row && 'source' in row);
  assert.deepEqual(row.source, source);
  assert.equal(row.input.text, text);

  const selected = await lookup({ ...request, kind: 'selection', end: 4 });
  assert.equal(selected.answer?.span, '车票');

  await assert.rejects(lookup({ previousDecisionId: quick.id }), /retry/);
  const failed = [...ledger.rows()].find(decision => decision.previousDecisionId === quick.id);
  assert.equal(failed?.result.answer, null);
  assert.equal(failed?.result.route, 'unavailable');
  assert.deepEqual([failed?.result.start, failed?.result.end], [2, 3]);

  const revealed = await lookup({ ...request, source: { kind: 'practice', cardId: 'refresh', part: 'prompt' } });
  const contextual = await lookup({ previousDecisionId: revealed.id });
  assert.equal(contextual.answer?.span, '车票难买');
});
