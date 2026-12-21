import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createActivity } from './activity.ts';
import { createReaderCatalog } from './reader-catalog.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { LookupModelError, type Trace } from './reader-model.ts';
import { decisionResponse, stubDecision } from './test/decision-client.ts';
import type { LookupInput } from './reader-dictionary.ts';

const dictionaryPath = fileURLToPath(new URL('./lookup-experiment/reader-dictionary.sample.u8', import.meta.url));
const offline = { dictionaryPath, decisionEnabled: false, contextEnabled: false };
function target(kind: LookupInput['kind'], marked: string): LookupInput {
  const [before, focus, after] = marked.split(/[【】]/);
  return { kind, text: before + focus + after, start: before.length, end: before.length + focus.length };
}
const contextTrace: Trace = { provider: 'openai', model: 'gpt-6.2-sol', request: { instructions: 'context instructions' },
  raw: { usage: { input_tokens: 60, output_tokens: 15 } }, elapsedMs: 127 };

test('the offline fixture provides an occurrence-specific practice recheck without model calls', async () => {
  const input = target('tap', '“我＿＿在【这】儿等人。”');
  const source = { kind: 'practice' as const, cardId: 'card', part: 'prompt' };
  const fixture = createLookupService({ ...offline, fixturePracticeExamples: true });
  const initial = await fixture.lookup(input, source);
  assert.equal(initial.answer?.span, '这儿');
  assert.equal(initial.canCheckContext, true);
  const checked = await fixture.lookup(input, source, { checkInContext: true });
  assert.equal(checked.route, 'context');
  assert.match(checked.answer!.gloss, /speaker is waiting/);
  assert.deepEqual(checked.evidence.calls, []);
  assert.equal((await fixture.lookup(target('selection', '【这儿】有鸟。'), source)).route, 'unavailable');
  assert.equal((await fixture.lookup(input, { documentId: 'doc', blockId: 'p1' })).route, 'unavailable');
  assert.equal((await createLookupService(offline).lookup(input, source)).route, 'unavailable');
});

test('one clear dictionary card gets the singleton check; both acceptance and deferral retain its probability', async t => {
  let yes: number;
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: yes }));
  const reader = createLookupService({ dictionaryPath, contextEnabled: true, async context(_arm, input) {
    assert.equal(input.text, '酒保调了一杯螺丝刀。');
    return { ...contextTrace, answer: { span: '螺丝刀', pinyin: 'luósīdāo', gloss: 'a screwdriver cocktail', chunks: [] } };
  } });
  for (const [marked, score, outcome] of [
    ['箱里有螺【丝】刀。', 0.87, 'accepted'],
    ['酒保调了一杯螺【丝】刀。', 0.06, 'no'],
    ['酒保调了一杯螺【丝】刀。', 0.84, 'below-threshold'],
  ] as const) {
    yes = score;
    const lookup = await reader.lookup(target('tap', marked));
    const [call] = lookup.evidence.calls;
    assert.equal(call.stage, 'decision');
    assert.equal(call.questionType, 'singleton');
    assert.equal(call.source, 'dictionary');
    assert.match(call.candidate!, /screwdriver/);
    assert.equal(call.threshold, 0.85);
    assert.equal(call.probabilities?.yes, score);
    assert.equal(call.outcome, outcome);
    assert.equal(call.acceptedSenseId, null);
    assert.deepEqual(lookup.evidence.candidates, []);
    assert.equal(lookup.evidence.selectedSenseId, null);
    assert.equal(lookup.route, outcome === 'accepted' ? 'dictionary' : 'context');
    assert.equal(lookup.answer?.gloss, outcome === 'accepted' ? 'screwdriver' : 'a screwdriver cocktail');
    assert.equal(lookup.evidence.dictionarySha256.length, 64);
  }
  assert.equal(http.mock.callCount(), 3);
});

test('a menu uses the exact pointed occurrence and displays the stored card at the cutoff', async t => {
  const probabilities = { A: 0.85, B: 0.1, C: 0.03, D: 0.02 };
  const http = stubDecision(t, () => decisionResponse({ type: 'choice', choice: 'A', probabilities, confidence: 0.45 }));
  const input = target('selection', '外面下雨了。借的伞还没【还】。明天再去。');
  const lookup = await createLookupService({ dictionaryPath, contextEnabled: false }).lookup(input);
  assert.equal(http.mock.callCount(), 1);
  const [url, init] = http.mock.calls[0].arguments;
  assert.equal(url, 'https://openrouter.ai/api/alpha/decisions');
  const request = JSON.parse(String(init?.body));
  assert.equal(request.model, 'liquid/d1-ultra');
  assert.deepEqual(Object.keys(request.questions), ['selection']);
  assert.equal(request.questions.selection.criteria.D, 'None fits');
  assert.deepEqual(request.state, { passage: '借的伞还没**还**。' });
  assert.equal(lookup.evidence.policyVersion, 5);
  assert.equal(lookup.route, 'catalog');
  assert.equal(lookup.evidence.latency.route, 'Decision → Catalog');
  assert.deepEqual(lookup.answer, { span: '还', pinyin: 'huán', gloss: 'give something back' });
  assert.equal(lookup.start, input.start);
  assert.equal(lookup.evidence.candidates.length, 3);
  assert.equal(lookup.evidence.selectedSenseId, 'return');
  const [call] = lookup.evidence.calls;
  assert.equal(call.stage, 'decision');
  assert.equal(call.questionType, 'menu');
  assert.equal(call.effectiveWindow, 'sentence');
  assert.equal(call.effectiveFormat, 'inline');
  assert.deepEqual(call.probabilities, probabilities);
  assert.deepEqual(call.options.map(o => o.senseId), ['return', 'still', 'also', null]);
  assert.equal(call.selectedOption, 'A');
  assert.equal(call.acceptedSenseId, 'return');
  assert.equal(call.outcome, 'accepted');
  assert.equal(call.threshold, 0.85);
  assert.equal(call.promptSha256.length, 64);
  assert.equal(call.upstreamProvider, 'Test upstream');
  assert.deepEqual(call.providerTiming, { 'Upstream generation': 17.5 });
  assert.equal(call.costUsd, 0.0001);
  assert.ok(!('request' in call) && !('raw' in call));
  assert.ok(!JSON.stringify(call).includes(request.questions.selection.instructions));
});

test('a selected catalog form crossing a sentence split records the paragraph it used', async t => {
  const input = target('selection', '请看黑板。圆周率约为【3.14】。继续计算。');
  const catalog = createReaderCatalog([{ wordId: 'pi', forms: ['3.14'], pinyin: 'sān diǎn yī sì',
    senses: [{ senseId: 'pi-rounded', label: 'three point one four' }] }]);
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 1 }));
  const lookup = await createLookupService({ dictionaryPath, catalogSnapshot: () => catalog }).lookup(input);
  const { state } = JSON.parse(String(http.mock.calls[0].arguments[1]?.body));
  assert.equal(state.passage, '请看黑板。圆周率约为**3.14**。继续计算。');
  const [call] = lookup.evidence.calls;
  assert.equal(call.stage, 'decision');
  assert.equal(call.effectiveWindow, 'paragraph');
  assert.equal(call.effectiveFormat, 'inline');
});

test('the replay applies its window to the resolved decision span and sends the original tap to Sol', async t => {
  const input = target('tap', '他昨天收拾了车库。他找不到螺【丝】刀，东西太多了。');
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.05 }));
  const reader = createLookupService({ dictionaryPath, decisionPresentation: { window: 'clause', format: 'inline' },
    contextEnabled: true, async context(_arm, received, suggestion) {
      assert.deepEqual(received, input);
      assert.equal(suggestion, '螺丝刀');
      return { ...contextTrace, answer: { span: '螺丝刀', pinyin: 'luósīdāo', gloss: 'screwdriver', chunks: [] } };
    } });
  const lookup = await reader.lookup(input);
  const { state } = JSON.parse(String(http.mock.calls[0].arguments[1]?.body));
  assert.ok(Object.values(state).includes('他找不到**螺丝刀**，'));
  const [decision] = lookup.evidence.calls;
  assert.equal(decision.stage, 'decision');
  assert.equal(decision.effectiveWindow, 'clause');
  assert.equal(decision.effectiveFormat, 'inline');
  assert.equal(decision.outcome, 'no');
  assert.equal(lookup.route, 'context');
});

test('a deferred menu leads to one Sol call depending on the recorded decision attempt', async t => {
  const input = target('tap', '先还有两把，后来【还】剩一把。');
  const cases = [
    { outcome: 'none-fits', scores: { A: 0.01, B: 0.02, C: 0.01, D: 0.96 }, winner: 'D' },
    { outcome: 'below-threshold', scores: { A: 0.04, B: 0.8499, C: 0.01, D: 0.1001 }, winner: 'B' },
    { outcome: 'error', error: 'HTTP 404', status: 404 },
    { outcome: 'error', error: 'HTTP 429', status: 429 },
    { outcome: 'error', error: 'Decision timed out' },
  ] as const;
  for (const item of cases) await t.test('error' in item ? item.error : item.outcome, async t => {
    const timeout = t.mock.method(AbortSignal, 'timeout');
    const http = stubDecision(t, () => {
      if ('scores' in item) return decisionResponse({ type: 'choice', choice: item.winner, probabilities: item.scores });
      if ('status' in item) return Response.json({ error: 'private provider trace' }, { status: item.status });
      throw new DOMException('private transport error', 'TimeoutError');
    });
    const reader = createLookupService({ dictionaryPath, contextEnabled: true, async context(arm, received, suggestion) {
      assert.equal(arm, 'context');
      assert.deepEqual(received, input);
      assert.equal(suggestion, '还');
      return { ...contextTrace, answer: { span: '还', pinyin: 'hái', gloss: 'still (remaining)', chunks: [] } };
    } });
    const activity = createActivity(new DatabaseSync(':memory:'));
    t.after(() => activity.db.close());
    const answer = await activity.action('Reader lookup', 'tap', () => reader.lookup(input));
    assert.equal(http.mock.callCount(), 1);
    assert.equal(timeout.mock.calls[0].arguments[0], 1_200);
    assert.equal(http.mock.calls[0].arguments[1]?.signal, timeout.mock.calls[0].result);
    const [decision, fallback] = activity.trace(activity.report(1).actions[0].id)!.spans;
    assert.equal(decision.kind, 'model');
    assert.equal(decision.reference, 'reader_decision');
    assert.equal(decision.outcome, 'error' in item ? item.error : item.outcome);
    assert.deepEqual(fallback.dependsOn, [decision.id]);
    assert.equal(answer.route, 'context');
    assert.equal(answer.evidence.latency.route, 'Decision ' + item.outcome.replaceAll('-', ' ') + ' → Sol');
    assert.equal(answer.start, input.start);
    assert.equal(answer.end, input.end);
    assert.deepEqual(answer.evidence.calls.map(call => call.stage), ['decision', 'context']);
    const [decisionCall, contextCall] = answer.evidence.calls;
    assert.equal(decisionCall.stage, 'decision');
    assert.equal(decisionCall.outcome, item.outcome);
    assert.deepEqual(decisionCall.probabilities, 'scores' in item ? item.scores : null);
    assert.equal(decisionCall.error, 'error' in item ? item.error : null);
    assert.ok(!JSON.stringify(answer.evidence).includes('private'));
    assert.equal(contextCall.outcome, 'answered');
    assert.equal(contextCall.elapsedMs, 127);
    assert.equal(contextCall.upstreamProvider, null);
    assert.deepEqual(contextCall.providerTiming, {});
    assert.equal(answer.evidence.selectedSenseId, null);
  });
});

test('unknown exact snippets preserve the deliberate selection in the strong path', async t => {
  const http = stubDecision(t, () => { throw new Error('Unexpected call'); });
  const input = target('selection', '我们研【究生】命的起源。');
  const answer = await createLookupService({ dictionaryPath, contextEnabled: true,
    async context(_arm, received) {
      assert.equal(received.kind, 'selection');
      return { ...contextTrace, answer: {
        span: '究生', pinyin: 'jiū shēng', gloss: 'The selection straddles 研究 and 生命.', chunks: [],
      } };
    },
  }).lookup(input);
  assert.equal(answer.route, 'context');
  assert.equal(answer.evidence.latency.route, 'No senses → Sol');
  assert.equal(http.mock.callCount(), 0);
  assert.deepEqual([answer.start, answer.end], [input.start, input.end]);
});

test('offline and failed lookups distinguish curated occurrence fallback from uncovered text', async () => {
  const reader = createLookupService(offline);
  const source = { documentId: 'after-the-show', blockId: 'street' };
  const input = target('tap', '听着【听】着，也跟着唱了起来。');
  assert.equal((await reader.lookup(input)).answer, null);
  const authored = await reader.lookup(input, source);
  assert.equal(authored.route, 'authored');
  assert.equal(authored.evidence.latency.route, 'No senses → Context offline → Authored fallback');
  assert.equal(authored.answer?.span, '听着听着');
  const character = await reader.lookup(target('selection', '听着【听】着，也跟着唱了起来。'), source);
  assert.equal(character.answer?.span, '听');
  assert.equal(character.start, 2);
  const failed = await createLookupService({ ...offline, contextEnabled: true, async context() {
    throw new LookupModelError('openai lookup returned HTTP 429', contextTrace);
  } }).lookup(target('selection', '晚风吹过【树梢】。'));
  assert.equal(failed.route, 'unavailable');
  assert.equal(failed.evidence.latency.route, 'No senses → Sol error → Unavailable');
  assert.equal(failed.evidence.calls[0].error, 'openai lookup returned HTTP 429');
});

test('a second look bypasses quick answers and reanchors a different span to the same tap', async t => {
  const http = stubDecision(t, () => { throw new Error('Unexpected call'); });
  const input = target('tap', '报刊亭里有一张【车】票。');
  let receivedSuggestion: string | undefined;
  const reader = createLookupService({ ...offline, decisionEnabled: true, contextEnabled: true,
    async context(_arm, received, suggestion) {
      assert.deepEqual(received, input);
      receivedSuggestion = suggestion;
      return { ...contextTrace, answer: { span: '车票', pinyin: 'chēpiào', gloss: 'a ticket for the ride', chunks: [] } };
    },
  });
  // The quick decision's span can differ from the current lexer's proposal.
  const result = await reader.lookup(input, undefined, { checkInContext: true, suggestedSpan: { start: input.start, end: input.end } });
  assert.equal(http.mock.callCount(), 0);
  assert.equal(receivedSuggestion, '车');
  assert.equal(result.evidence.localSpan?.form, '车票');
  assert.equal(result.evidence.contextSuggestion?.form, '车');
  assert.equal(result.route, 'context');
  assert.equal(result.start, input.start);
  assert.equal(result.end, input.end + 1);
  assert.deepEqual(result.evidence.calls.map(c => c.stage), ['context']);
  assert.equal(result.evidence.latency.route, 'Check in context → Sol');
});

test('a strong model can revise an agreed tap boundary after the menu defers', async t => {
  stubDecision(t, () => decisionResponse({ type: 'choice', choice: 'C', probabilities: { A: 0, B: 0, C: 1 } }));
  const input = target('tap', '这是一种泡【沫】材料。');
  const reader = createLookupService({ ...offline, decisionEnabled: true, contextEnabled: true,
    async context(_arm, received, suggestion) {
      assert.deepEqual(received, input);
      assert.equal(suggestion, '泡沫');
      return { ...contextTrace, answer: { span: '泡沫材料', pinyin: 'pàomò cáiliào', gloss: 'foam material', chunks: [] } };
    },
  });
  const result = await reader.lookup(input);
  assert.equal(result.answer?.span, '泡沫材料');
  assert.equal(result.start, input.start - 1);
  assert.equal(result.end, input.end + 2);
});

test('rechecks preserve deliberate selections and never substitute an authored example on failure', async () => {
  const input = target('selection', '听着【听】着，也跟着唱了起来。');
  const source = { documentId: 'after-the-show', blockId: 'street' };
  const reader = createLookupService({ ...offline, contextEnabled: true,
    async context(_arm, received, suggestion) {
      assert.deepEqual(received, input);
      assert.equal(suggestion, undefined);
      throw new LookupModelError('openai lookup returned HTTP 503', contextTrace);
    },
  });
  const result = await reader.lookup(input, source, { checkInContext: true });
  assert.equal(result.route, 'unavailable');
  assert.equal(result.answer, null);
  assert.deepEqual(result.evidence.steps, ['check-in-context', 'context-error']);
  assert.equal(result.evidence.latency.route, 'Check in context → Sol error → Unavailable');
  const offlineResult = await createLookupService(offline).lookup(input, source, { checkInContext: true });
  assert.equal(offlineResult.route, 'unavailable');
  assert.deepEqual(offlineResult.evidence.steps, ['check-in-context', 'context-offline']);
  assert.equal(offlineResult.evidence.latency.route, 'Check in context → Context offline → Unavailable');
});

test('fresh catalog-only forms join tap segmentation and exact selection without inventing a dictionary gloss', async t => {
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 1 }));
  let catalog = createReaderCatalog([]);
  const reader = createLookupService({ ...offline, catalogSnapshot: () => catalog, decisionEnabled: true,
  });
  const tap = target('tap', '深蓝，【乍】一看像黑的。');
  const before = await reader.lookup(tap);
  assert.equal(before.route, 'unavailable');
  assert.equal(http.mock.callCount(), 0);
  catalog = createReaderCatalog([{ wordId: 'expression', forms: ['乍一看'], pinyin: 'zhà yī kàn',
    senses: [{ senseId: 'glance', label: 'at first glance' }] }]);
  for (const gesture of [tap, target('selection', '深蓝，【乍一看】像黑的。')]) {
    const result = await reader.lookup(gesture);
    assert.equal(result.route, 'catalog');
    assert.equal(result.answer?.span, '乍一看');
    assert.equal(result.evidence.selectedSenseId, 'glance');
    assert.equal(result.evidence.localReason, 'catalog-form');
    assert.notEqual(result.evidence.catalogSha256, before.evidence.catalogSha256);
  }
});

test('catalog stage includes snapshot, reindex and sense reads while the dictionary timer excludes them', async t => {
  let clock = 0;
  t.mock.method(performance, 'now', () => clock++);
  const reader = createLookupService({ ...offline, catalogSnapshot() {
    clock += 20;
    return {
      hash: 'steady-catalog',
      forms: {
        * [Symbol.iterator]() {
          clock += 30;
          yield '螺丝刀';
        },
      },
      sensesFor() {
        clock += 40;
        return [];
      },
    };
  } });
  const input = target('tap', '箱里有螺【丝】刀。');
  for (const catalogMs of [92, 62]) {
    const result = await reader.lookup(input);
    assert.deepEqual(result.evidence.latency, { route: 'Decision offline → Context offline → Unavailable', dictionaryMs: 1, catalogMs });
  }
});

test('missing decision key and alternate context model are visible in the lookup route', async t => {
  const previous = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  t.after(() => { if (previous !== undefined) process.env.OPENROUTER_API_KEY = previous; });
  const http = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected call'); });
  const reader = createLookupService({ dictionaryPath, contextEnabled: true,
    async context() {
      return { ...contextTrace, model: 'alternate-context-model',
        answer: { span: '还', pinyin: 'huán', gloss: 'return', chunks: [] } };
    },
  });
  const result = await reader.lookup(target('selection', '借的伞还没【还】。'));
  assert.equal(http.mock.callCount(), 0);
  assert.equal(result.evidence.latency.route, 'Decision offline → alternate-context-model');
  assert.deepEqual(result.evidence.calls.map(c => c.stage), ['context']);
});

test('an exact catalog selection inside a compound reaches one decision even when tap segmentation finds the compound', async t => {
  const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.15 }));
  const input = target('selection', '他已病【垂】危。');
  const lookup = await createLookupService({ dictionaryPath, contextEnabled: true, async context(_arm, received) {
    assert.deepEqual(received, input);
    return { ...contextTrace, answer: { span: '垂', pinyin: 'chuí', gloss: 'on the verge, in 垂危', chunks: [] } };
  } }).lookup(input);
  assert.equal(http.mock.callCount(), 1);
  assert.equal(lookup.route, 'context');
  assert.equal(JSON.parse(String(http.mock.calls[0].arguments[1]?.body)).state.passage, '他已病**垂**危。');
  assert.equal(lookup.evidence.calls[0].outcome, 'no');
});

test('an ambiguous dictionary-only entry skips the decision', async t => {
  const http = stubDecision(t, () => { throw new Error('Unexpected call'); });
  const lookup = await createLookupService({ dictionaryPath, contextEnabled: false })
    .lookup(target('selection', '还在【研究】呢。'));
  assert.equal(http.mock.callCount(), 0);
  assert.deepEqual(lookup.evidence.candidates, []);
  assert.equal(lookup.evidence.localReason, 'multiple-or-missing-glosses');
  assert.equal(lookup.route, 'unavailable');
});

test('a deferred catalog card with Sol off is unavailable even in a passage with an authored example', async t => {
  stubDecision(t, () => decisionResponse({ type: 'noul', noul: 0.80 }));
  const result = await createLookupService({ dictionaryPath, contextEnabled: false }).lookup(
    target('tap', '河边的报【刊】亭。'), { documentId: 'riverside-kiosk', blockId: 'opening' });
  assert.equal(result.route, 'unavailable');
  assert.equal(result.answer, null);
  assert.deepEqual(result.evidence.steps, ['decision-below-threshold', 'context-offline']);
});

test('a bounded practice tap cannot expand into a dictionary or fixture match across its boundary', async () => {
  const reader = createLookupService({ ...offline, fixturePracticeExamples: true });
  const source = { kind: 'practice' as const, cardId: 'card', part: 'prompt' };
  const dictionaryTap = target('tap', '我买了车【票】。');
  const unrestricted = await reader.lookup(dictionaryTap, source);
  assert.equal(unrestricted.evidence.localSpan?.form, '车票');
  const dictionaryBounds = { start: dictionaryTap.start, end: dictionaryTap.text.length };
  const restricted = await reader.lookup(dictionaryTap, { ...source, bounds: dictionaryBounds });
  assert.equal(restricted.start, dictionaryTap.start);
  assert.equal(restricted.end, dictionaryTap.end);

  const fixtureTap = target('tap', '我＿＿在【这】儿等人。');
  const fixtureBounds = { start: 0, end: fixtureTap.end };
  const fixture = await reader.lookup(fixtureTap, { ...source, bounds: fixtureBounds });
  assert.equal(fixture.answer, null);
  assert.deepEqual([fixture.start, fixture.end], [fixtureTap.start, fixtureTap.end]);
});
