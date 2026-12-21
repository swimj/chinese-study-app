import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openReaderCatalog } from './reader-catalog.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { decisionResponse, stubDecision } from './test/decision-client.ts';
import { skipWithoutV1 } from './test/reader-release-fixture.ts';

test('v1 lookup segments both compounds, checks catalog cards and sends a lex-only tap directly to context', { skip: skipWithoutV1 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-generated-lookup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const setting = process.env.JOURNAL_LANGUAGE_RELEASE;
  delete process.env.JOURNAL_LANGUAGE_RELEASE;
  t.after(() => { if (setting !== undefined) process.env.JOURNAL_LANGUAGE_RELEASE = setting; });
  const release = openLanguageRelease();
  t.after(() => release.close());
  assert.equal(release.identity.id, 'v1');
  const catalog = openReaderCatalog(join(dir, 'journal.sqlite'), release);
  const decision = stubDecision(t, () => decisionResponse({ type: 'choice', choice: 'A',
    probabilities: { A: 1, B: 0, C: 0 } }));
  const reader = createLookupService({
    release, catalogSnapshot: catalog.snapshot, dictionaryPath: join(dir, 'nonexistent-cedict'),
    decisionEnabled: true, contextEnabled: true, async context(arm, input, suggestion) {
      assert.equal(arm, 'context');
      assert.equal(suggestion, '写完');
      assert.equal(input.text, '写完');
      return { provider: 'openai', model: 'gpt-6.2-sol', request: { instructions: 'test' }, raw: {}, elapsedMs: 0,
        answer: { span: '写完', pinyin: 'xiěwán', gloss: 'finish writing', chunks: [] } };
    },
  });
  for (const [text, form, gloss] of [
    ['狗回答说', '回答', 'answer; respond'], ['我学会写数字', '学会', 'learn how to; master'],
  ]) {
    for (const start of [text.indexOf(form), text.indexOf(form) + 1]) {
      const result = await reader.lookup({ kind: 'tap', text, start, end: start + 1 });
      assert.equal(result.route, 'catalog');
      assert.equal(result.answer?.span, form);
      assert.equal(result.answer?.gloss, gloss);
      assert.equal(result.evidence.selectedSenseId, catalog.snapshot().sensesFor(form)[0]?.senseId);
      assert.equal(result.evidence.candidates[0]?.senseRev, 1);
      assert.deepEqual(result.evidence.release, release.identity);
      assert.equal(result.evidence.dictionarySha256, release.generated!.lexDigest);
      assert.equal(result.evidence.catalogSha256, catalog.snapshot().hash);
    }
  }
  const held = await reader.lookup({ kind: 'tap', text: '写完', start: 1, end: 2 });
  assert.deepEqual(held.evidence.steps, ['no-catalog-senses', 'contextual-gloss']);
  assert.equal(held.route, 'context');
  assert.deepEqual(held.evidence.candidates, []);
  assert.equal(decision.mock.callCount(), 4);
});
