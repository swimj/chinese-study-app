import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { openLanguageRelease } from './reader-language-release.ts';
import { writeReleaseFixture } from '../../test/reader-release-fixture.ts';

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'journal-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeReleaseFixture(root);
  return root;
}

test('reads the exact compiled menu and keeps a lex-only form available for segmentation', t => {
  const root = fixture(t);
  const release = openLanguageRelease('v1', root);
  t.after(() => release.close());
  assert.deepEqual(release.identity, { id: 'v1', digest: sha256(readFileSync(join(root, 'releases/v1/manifest.json'))) });
  assert.equal(readFileSync(join(root, 'registry/transitions/seed-to-v1.jsonl')).length, 0);
  const base = release.generated!;
  for (const form of ['回答', '学会', '图书馆']) assert.ok(base.dictionary.hasForm(form));
  assert.equal(base.dictionary.hasForm('回答 '), false);
  assert.deepEqual(base.sensesFor('图书馆'), []);
  assert.deepEqual(base.sensesFor('学会').map(s => s.senseId), ['fixture-master']);
  assert.deepEqual(base.sensesFor('學會').map(s => s.senseId), ['fixture-master', 'fixture-society']);
  assert.deepEqual(base.sensesFor('还').map(s => s.senseId), ['return', 'still', 'also']);
  assert.equal(base.senseById('still')?.pinyin, 'hái');
  assert.equal(base.senseById('stand')?.senseRev, 2);
  assert.equal(base.resolveHistorical('stand'), undefined);
  assert.equal(base.resolveHistorical('fixture-answer'), undefined);
  assert.equal(base.senseById('never-assigned'), undefined);
  assert.equal(base.search('', 2).length, 2);
  assert.ok(base.search('learn how', 3).some(w => w.forms.includes('学会')));
  assert.deepEqual(base.search('学会', 3)[0]?.senses.map(s => s.senseId), ['fixture-master']);
});

test('latest opens the published bundle and verifies its ancestry; a pinned ID still opens the old payload', t => {
  const root = fixture(t);
  writeReleaseFixture(root, { releaseId: 'v2' });
  const original = openLanguageRelease('v1', root);
  const setting = process.env.JOURNAL_LANGUAGE_RELEASE;
  delete process.env.JOURNAL_LANGUAGE_RELEASE;
  t.after(() => { if (setting !== undefined) process.env.JOURNAL_LANGUAGE_RELEASE = setting; });
  const byDefault = openLanguageRelease(undefined, root);
  t.after(() => byDefault.close());
  assert.deepEqual(byDefault.identity, original.identity);
  const latest = openLanguageRelease('latest', root);
  t.after(() => { original.close(); latest.close(); });
  assert.equal(latest.identity.id, 'v2');
  const old = latest.generated!;
  assert.deepEqual(old.resolveHistorical('return'), { state: 'replace', successors: ['fixture-give-back'] });
  assert.deepEqual(old.resolveHistorical('fixture-answer'), { state: 'split', successors: ['fixture-reply', 'fixture-respond'] });
  assert.deepEqual(old.resolveHistorical('also'), { state: 'merge', successors: ['fixture-still-also'] });
  assert.deepEqual(old.resolveHistorical('still'), old.resolveHistorical('also'));
  assert.deepEqual(old.resolveHistorical('fixture-master'), { state: 'retire', successors: [] });
  assert.equal(old.resolveHistorical('never-assigned'), undefined);
  assert.equal(old.senseById('fixture-answer'), undefined);
  assert.equal(original.generated!.senseById('fixture-answer')?.label, 'answer');
  assert.equal(original.generated!.resolveHistorical('fixture-answer'), undefined);
  writeReleaseFixture(root, { releaseId: 'v3' });
  const skipped = openLanguageRelease('latest', root);
  t.after(() => skipped.close());
  assert.deepEqual(skipped.generated!.resolveHistorical('fixture-answer'), {
    state: 'split', successors: ['fixture-reply', 'fixture-respond'],
    laterTransitions: [{ senseId: 'fixture-reply', state: 'retire', successors: [] }],
  });
  assert.equal(skipped.generated!.senseById('fixture-reply'), undefined);
  assert.equal(skipped.generated!.senseById('fixture-respond')?.label, 'respond');
  // The v2 manifest pins its exact parent, even if a parent file still parses.
  appendFileSync(join(root, 'releases/v1/manifest.json'), '\n');
  assert.throws(() => openLanguageRelease('v2', root), /Digest or size mismatch/);
});

test('missing or damaged releases fail during open; the seed release opens independently', t => {
  const root = fixture(t);
  for (const id of ['v404', '', '../v1']) assert.throws(() => openLanguageRelease(id, root), /Could not open journal language release/);
  for (const path of ['.cache/v1/releases/v1/lex.sqlite', '.cache/v1/releases/v1/catalog.sqlite', 'registry/v1.json']) {
    const file = join(root, path);
    const original = readFileSync(file);
    const damaged = Buffer.from(original);
    damaged[0] ^= 1;
    writeFileSync(file, damaged);
    assert.throws(() => openLanguageRelease('v1', root), path.endsWith('.sqlite')
      ? /Digest or size mismatch.*fetch_release\.py v1 --repair/ : /Digest or size mismatch/);
    writeFileSync(file, original);
  }
  rmSync(join(root, '.cache/v1/releases/v1/catalog.sqlite'));
  assert.throws(() => openLanguageRelease('latest', root), /catalog\.sqlite.*fetch_release\.py v1 --repair/);
  writeFileSync(join(root, 'releases/index.json'), JSON.stringify({ default: 'v1', latest: 'v404' }));
  assert.throws(() => openLanguageRelease('latest', root), /v404/);
  assert.equal(openLanguageRelease('seed', root).identity.id, 'seed');
});

test('verifies the empty transition file before opening the release', t => {
  const root = fixture(t);
  const path = join(root, 'registry/transitions/seed-to-v1.jsonl');
  appendFileSync(path, '\n');
  assert.throws(() => openLanguageRelease('v1', root), /Digest or size mismatch.*seed-to-v1/);
  rmSync(path);
  assert.throws(() => openLanguageRelease('v1', root), /ENOENT.*seed-to-v1/);
});

test('rejects bad sparse transitions and registry state even when their digests match', t => {
  const root = fixture(t);
  writeReleaseFixture(root, { releaseId: 'v2' });
  const manifestPath = join(root, 'releases/v2/manifest.json');
  type Pin = { path: string; sha256: string };
  const manifest: { idMap: Pin; transitionMap: Pin } = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const mapPath = join(root, manifest.transitionMap.path);
  const map = readFileSync(mapPath, 'utf8');
  const statePath = join(root, manifest.idMap.path);
  const state: { releaseId: string; parent: string; transitionSha256: string; highWater: { word: number; sense: number } } =
    JSON.parse(readFileSync(statePath, 'utf8'));
  const writePinned = (transitions: string, patch: Partial<typeof state> = {}) => {
    writeFileSync(mapPath, transitions);
    manifest.transitionMap.sha256 = sha256(transitions);
    const pinnedState = JSON.stringify({ ...state, transitionSha256: manifest.transitionMap.sha256, ...patch });
    writeFileSync(statePath, pinnedState);
    manifest.idMap.sha256 = sha256(pinnedState);
    writeFileSync(manifestPath, JSON.stringify(manifest));
  };

  appendFileSync(mapPath, '\n');
  assert.throws(() => openLanguageRelease('v2', root), /Digest or size mismatch.*v1-to-v2/);
  writePinned(map.replace('"fromRelease":"v1"', '"fromRelease":"seed"'));
  assert.throws(() => openLanguageRelease('v2', root), /Wrong release in transition map/);
  writePinned(map.replace('"op":"retire"', '"op":"keep"'));
  assert.throws(() => openLanguageRelease('v2', root), /invalid_value/);
  writePinned(map.replace('"op":"retire"', '"op":"replace"'));
  assert.throws(() => openLanguageRelease('v2', root), /Invalid identity transition/);
  writePinned(map + map);
  assert.throws(() => openLanguageRelease('v2', root), /Invalid source identity/);
  writePinned(map, { transitionSha256: sha256('wrong digest') });
  assert.throws(() => openLanguageRelease('v2', root), /Identity registry disagrees with release/);
  writePinned(map, { highWater: { word: 1, sense: state.highWater.sense } });
  assert.throws(() => openLanguageRelease('v2', root), /high-water marks decreased/);
});
