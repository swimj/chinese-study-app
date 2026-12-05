import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decisionResponse, stubDecision } from '../test/decision-client.ts';
import { createLookupService } from '../reader-lookup-service.ts';
import { decisionCases, decisionCategories, missingSenseCases, type DecisionCase } from './decision-cases.ts';
import { decisionQuestion } from './decision-questions.ts';
import { senseCases } from './sense-cases.ts';

function decisionCase(id: string): DecisionCase {
  const result = decisionCases.find(item => item.id === id);
  assert.ok(result, 'Missing decision fixture ' + id);
  return result;
}

function form({ occurrence }: DecisionCase) {
  return occurrence.text.slice(occurrence.start, occurrence.end);
}

test('decision cases name exact occurrences and supply references the selector can return', () => {
  const fixtures = [...decisionCases, ...missingSenseCases];
  assert.equal(new Set(fixtures.map(item => item.id)).size, fixtures.length);
  for (const item of fixtures) {
    assert.ok(decisionCategories.includes(item.category), item.id);
    const { text, start, end } = item.occurrence;
    assert.ok(Number.isInteger(start) && Number.isInteger(end), item.id);
    assert.ok(start >= 0 && start < end && end <= text.length, item.id);
    assert.doesNotMatch(text, /[【】]/u, item.id);
    assert.match(form(item), /^\p{Script=Han}+$/u, item.id);
    assert.ok(item.candidates.length > 0, item.id);
    const ids = new Set(item.candidates.map(sense => sense.senseId));
    assert.equal(ids.size, item.candidates.length, item.id);
    assert.ok(item.expectedSenseId === null || ids.has(item.expectedSenseId), item.id);
    assert.ok(item.candidates.every(sense => sense.pinyin.trim() && sense.label.trim()), item.id);
    assert.ok(item.senseRationale.trim() && item.unitRationale.trim(), item.id);
  }
});

test('every primary difficulty has at least five cases and both selector outcomes in the main panel', () => {
  for (const category of decisionCategories) {
    const cases = decisionCases.filter(c => c.category === category);
    assert.ok(cases.length >= 5, category);
    assert.ok(cases.some(c => c.expectedSenseId !== null), category);
    assert.ok(cases.some(c => c.expectedSenseId === null), category);
  }
});

test('a genuine noun component keeps its card even when the whole-unit question targets a longer noun', () => {
  const standalone = decisionCase('only-publications-fit');
  const component = decisionCase('only-publications-inside-kiosk');
  assert.equal(form(component), '报刊');
  assert.deepEqual(component.candidates, standalone.candidates);
  for (const c of [standalone, component]) {
    assert.equal(decisionQuestion(c, 'sense').gold, 'decision/报刊/publications');
  }
  assert.equal(decisionQuestion(component, 'unit').gold, 'no');
  assert.equal(decisionQuestion(decisionCase('horse-in-motor'), 'sense').gold, 'none');
});

test('matched contexts for 倒 and 打 give different answers to identical sentence-window requests', () => {
  for (const [a, b] of [['tree-falls', 'soup-poured-out'], ['make-the-call', 'get-the-shot']]) {
    const [first, second] = [a, b].map(id => decisionCase(id));
    assert.notEqual(first.expectedSenseId, second.expectedSenseId);
    assert.deepEqual(first.candidates, second.candidates);
    const request = (c: DecisionCase, window: 'paragraph' | 'sentence') =>
      decisionQuestion(c, 'sense', { window, format: 'inline' }).state;
    assert.deepEqual(request(first, 'sentence'), request(second, 'sentence'));
    assert.notDeepEqual(request(first, 'paragraph'), request(second, 'paragraph'));
  }
});

test('missing-sense pairs restore only the needed option on the same unambiguous unit', () => {
  const fixtures = [...decisionCases, ...missingSenseCases];
  const missing = fixtures.filter(c => c.id.endsWith('-missing'));
  assert.equal(missingSenseCases.length, 8);
  assert.equal(missing.filter(c => missingSenseCases.includes(c)).length, 4);
  for (const cut of missing) {
    const control = fixtures.find(c => c.id === cut.id.replace(/-missing$/, '-restored'));
    assert.ok(control?.expectedSenseId, cut.id);
    assert.ok(cut.expectedUnit);
    assert.deepEqual(decisionQuestion(cut, 'unit'), decisionQuestion(control, 'unit'));
    assert.ok(cut.candidates.length >= 2);
    assert.deepEqual(cut.candidates, control.candidates.filter(s => s.senseId !== control.expectedSenseId));
    const a = decisionQuestion(cut, 'sense'), b = decisionQuestion(control, 'sense');
    assert.equal(a.question, b.question);
    assert.deepEqual(a.state, b.state);
    assert.equal(a.gold, 'none');
    assert.equal(b.gold, control.expectedSenseId);
    assert.ok([a, b].every(q => q.options.at(-1)?.label === 'None fits'));
  }
});

test('retained selector cases keep their occurrence, candidates, and declared sense choice', () => {
  const retained = decisionCases.filter(item => item.provenance.senseLabel === 'retained');
  assert.equal(retained.length, senseCases.length);
  for (const source of senseCases) {
    const item = decisionCase(source.id);
    assert.equal(item.provenance.occurrence, 'sense-cases');
    assert.equal(item.provenance.sourceCaseId, source.id);
    assert.equal(item.provenance.senseLabel, 'retained');
    assert.equal(item.provenance.unitLabel, 'authored');
    assert.deepEqual(item.occurrence, source.occurrence);
    assert.deepEqual(item.candidates, source.candidates);
    assert.equal(item.expectedSenseId, source.expected);
  }
  const first = decisionCase('first-still');
  const second = decisionCase('second-return');
  assert.equal(first.occurrence.text, second.occurrence.text);
  assert.equal(form(first), '还');
  assert.equal(form(second), '还');
  assert.equal(first.occurrence.start, first.occurrence.text.indexOf('还'));
  assert.equal(second.occurrence.start, second.occurrence.text.lastIndexOf('还'));
});

test('matched singleton cases preserve the form and candidate while the passage changes the answers', () => {
  const pairs = [
    ['only-foam-fit', 'missing-bubble', '泡沫', true],
    ['only-droop-fit', 'compound', '垂', false],
    ['degree', 'only-degree-cross-boundary', '有所', false],
    ['only-screwdriver-tool', 'only-screwdriver-drink', '螺丝刀', true],
    ['only-grad-student-fit', 'only-grad-student-cross-boundary', '研究生', false],
    ['only-return-fit', 'only-return-wrong-reading', '还', true],
    ['only-ticket-fit', 'only-ticket-cross-boundary', '车票', false],
  ] as const;

  for (const [positiveId, negativeId, expectedForm, negativeUnit] of pairs) {
    const positive = decisionCase(positiveId);
    const negative = decisionCase(negativeId);
    assert.equal(form(positive), expectedForm, positiveId);
    assert.equal(form(negative), expectedForm, negativeId);
    assert.notEqual(positive.occurrence.text, negative.occurrence.text, negativeId);
    assert.equal(positive.candidates.length, 1, positiveId);
    assert.deepEqual(positive.candidates, negative.candidates, negativeId);
    assert.equal(positive.expectedSenseId, positive.candidates[0].senseId, positiveId);
    assert.equal(positive.expectedUnit, true, positiveId);
    assert.equal(negative.expectedSenseId, null, negativeId);
    assert.equal(negative.expectedUnit, negativeUnit, negativeId);
  }
});

test('the live singleton decision accepts the tool and ticket and defers their matched traps to Sol', async t => {
  const dictionaryPath = fileURLToPath(new URL('./reader-dictionary.sample.u8', import.meta.url));
  for (const id of ['only-screwdriver-tool', 'only-screwdriver-drink', 'only-ticket-fit', 'only-ticket-cross-boundary']) {
    await t.test(id, async t => {
      const item = decisionCase(id);
      const score = item.expectedSenseId ? 0.90 : 0.08;
      const http = stubDecision(t, () => decisionResponse({ type: 'noul', noul: score }));
      const service = createLookupService({ dictionaryPath, contextEnabled: true,
        catalogSnapshot: () => ({ hash: id, forms: decisionCases.map(form),
          sensesFor: spelling => spelling === form(item) ? item.candidates : [] }),
        async context(_arm, input) {
          assert.equal(input.text, item.occurrence.text);
          return { provider: 'openai', model: 'gpt-6.2-sol', elapsedMs: 6, request: { instructions: 'test' }, raw: {},
            answer: { span: form(item), pinyin: 'test', gloss: 'contextual explanation', chunks: [] } };
        },
      });
      const { text, start } = item.occurrence;
      const result = await service.lookup({ kind: 'tap', text, start, end: start + 1 });
      assert.equal(http.mock.callCount(), 1);
      const request = JSON.parse(String(http.mock.calls[0].arguments[1]?.body));
      const evaluated = decisionQuestion(item, 'sense', { window: 'sentence', format: 'inline' });
      assert.deepEqual(request.state, evaluated.state);
      assert.equal(request.questions.selection.instructions, evaluated.question);
      assert.deepEqual(Object.keys(request.questions), ['selection']);
      assert.equal(result.evidence.selectedSenseId, item.expectedSenseId);
      assert.equal(result.route, item.expectedSenseId ? 'catalog' : 'context');
      const [call] = result.evidence.calls;
      assert.equal(call.stage, 'decision');
      assert.equal(call.probabilities?.yes, score);
      assert.equal(call.options[0].senseId, item.candidates[0].senseId);
      if (item.expectedSenseId) {
        assert.deepEqual(result.answer, { span: form(item), pinyin: item.candidates[0].pinyin, gloss: item.candidates[0].label });
      } else {
        assert.equal(call.outcome, 'no');
        assert.equal(result.answer?.gloss, 'contextual explanation');
      }
    });
  }
});
