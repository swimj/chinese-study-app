import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openReaderCatalog } from './reader-catalog.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { decisionResponse, stubDecision } from './test/decision-client.ts';
import { writeReleaseFixture } from './test/reader-release-fixture.ts';

test('generated lookup segments both compounds, checks catalog cards and sends a lex-only tap directly to context', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-generated-lookup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assets = join(dir, 'assets');
  writeReleaseFixture(assets);
  const release = openLanguageRelease('v1', assets);
  t.after(() => release.close());
  const catalog = openReaderCatalog(join(dir, 'journal.sqlite'), release);
  const decision = stubDecision(t, () => decisionResponse({ type: 'noul', noul: 1 }));
  const reader = createLookupService({
    release, catalogSnapshot: catalog.snapshot, dictionaryPath: join(dir, 'nonexistent-cedict'),
    decisionEnabled: true, contextEnabled: true, async context(arm, input, suggestion) {
      assert.equal(arm, 'strong');
      assert.equal(suggestion, '图书馆');
      assert.equal(input.text, '图书馆');
      return { provider: 'openai', model: 'gpt-6.2-sol', request: { instructions: 'test' }, raw: {}, elapsedMs: 0,
        answer: { span: '图书馆', pinyin: 'túshūguǎn', gloss: 'library', chunks: [] } };
    },
  });
  for (const [text, form, senseId] of [
    ['狗回答说', '回答', 'fixture-answer'], ['我学会写数字', '学会', 'fixture-master'],
  ]) {
    for (const start of [text.indexOf(form), text.indexOf(form) + 1]) {
      const result = await reader.lookup({ kind: 'tap', text, start, end: start + 1 });
      assert.equal(result.route, 'catalog');
      assert.equal(result.answer?.span, form);
      assert.equal(result.evidence.selectedSenseId, senseId);
      assert.equal(result.evidence.candidates[0]?.senseRev, 1);
      assert.deepEqual(result.evidence.release, release.identity);
      assert.equal(result.evidence.dictionarySha256, release.generated!.lexDigest);
      assert.equal(result.evidence.catalogSha256, catalog.snapshot().hash);
    }
  }
  const held = await reader.lookup({ kind: 'tap', text: '图书馆', start: 1, end: 2 });
  assert.deepEqual(held.evidence.steps, ['no-catalog-senses', 'contextual-gloss']);
  assert.equal(held.route, 'context');
  assert.deepEqual(held.evidence.candidates, []);
  assert.equal(decision.mock.callCount(), 4);
});
