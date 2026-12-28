// Characterize the current gap with a scripted curator and exercise writer.
// A future contextual check should distinguish these equally long answers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { traceReport } from './curation-history.ts';
import { decisions } from './curation-report.ts';
import { diagnostics } from '../server/diagnostics.ts';
import { appendEvent, upsertTarget } from '../storage/record.ts';
import { demo, fixture, idle, start } from '../../test/curation.ts';

const form = '从外看';
const gloss = 'looking from the outside';
const line = '从外看，这座楼像个车站。';
for (const draft of [
  { prompt: '这家店____，里面却很漂亮。', answer: '从外看很普通', hint: 'looks ordinary from outside',
    translation: 'This shop looks ordinary from outside but is beautiful inside.', explanation: '从外看 introduces the outside view.' },
  { prompt: '这扇门修过，____。', answer: '从外看不出来', hint: 'you can’t tell from outside',
    translation: 'This door has been repaired, but you can’t tell from outside.', explanation: '看不出来 means you cannot tell.' },
]) {
  test('a curated recall currently accepts the character match in ' + draft.answer, async t => {
    const focus = 'Describe how something looks from the outside.';
    const { db, j, path } = fixture(t, { ...demo, async compare(input) {
      const members = input.candidates.filter(c => c.target || c.observation?.line === line).map(c => c.id);
      return decisions(input, { additions: [{ members, focus, introduction: 'direct', objectives: ['production'],
        taughtAt: null, rationale: 'Use the expression in a fresh setting.' }] });
    }, async tutor(ctx) {
      if (ctx.trigger !== 'practice') return demo.tutor(ctx);
      assert.equal(ctx.practiceWord?.title, form);
      assert.equal(ctx.practiceWord.meaning, gloss);
      assert.equal(ctx.writer?.focus, focus);
      assert.equal(ctx.source, line);
      return { action: { kind: 'practice', title: 'Outside view', detail: focus,
        exercise: { kind: 'recall', ...draft, accepted: [], choices: [] } } };
    } });
    const at = new Date().toISOString();
    upsertTarget(db, { form, gloss, kind: 'expression', origin: 'noticed', at });
    appendEvent(db, { id: 'line', at, kind: 'answer', surface: 'practice', text: line, context: { kind: 'open' } });
    await idle(j);
    const card = (await start(j)).practice.card!;
    assert.equal(card.prompt, draft.prompt);
    assert.partialDeepStrictEqual(diagnostics(path, '/api/diagnostics/card?id=' + card.id).body, {
      card: { targets: [form], expectedAnswer: draft.answer, sourceKinds: ['target', 'noticed', 'observation'] },
    });
    const { cards, passes } = JSON.parse(traceReport(path, ['--form', form, '--json']));
    const serving = cards.find((row: { card: string }) => row.card === card.id);
    const pass = passes.find((row: { id: string }) => row.id === serving.pass);
    const decision = pass.decisions.find((row: { id: string }) => row.id === serving.decision);
    assert.equal(decision.group.focus, focus);
    assert.equal(decision.preparation.card.answer, draft.answer);
    assert.deepEqual(decision.preparation.card.targets, [form]);
    assert.equal(serving.detail.actual.answer, draft.answer);
  });
}
