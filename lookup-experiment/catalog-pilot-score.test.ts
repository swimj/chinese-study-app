import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const pilot = fileURLToPath(new URL('../design/word-catalog-pilot/', import.meta.url));

test('a fresh replay can defer a reviewed subspan or accept a different unreviewed sense on it', t => {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-pilot-score-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const rows = readFileSync(join(pilot, 'extension/run.jsonl'), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  const ordinal = rows.find(r => r.tapId === 'x1219' && r.arm === 'pilot');
  Object.assign(ordinal, { route: 'sol', card: null, cause: 'no' });
  Object.assign(ordinal.decision, { outcome: 'no', acceptedSenseId: null, selectedOption: 'no', probabilities: { yes: 0, no: 1 } });
  const attend = rows.find(r => r.tapId === 'x1412' && r.arm === 'pilot');
  // The review licenses “attend” in 上学. A different catalog card would need its own judgment.
  const card = { senseId: 'P008.w1.s1', pinyin: 'shàng', label: 'above or on top of' };
  attend.card = card;
  Object.assign(attend.decision, { selectedOption: 'A', acceptedSenseId: card.senseId,
    probabilities: Object.fromEntries(Object.keys(attend.decision.probabilities).map(id => [id, id === 'A' ? 1 : 0])) });
  const extension = join(dir, 'extension.jsonl');
  writeFileSync(extension, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

  const score = JSON.parse(execFileSync(process.execPath, [join(pilot, 'score.mjs'),
    '--run', join(pilot, 'run.jsonl'), '--extension-run', extension], { encoding: 'utf8' }));
  const counts = score.counts.natural.pilot;
  assert.equal(counts.invalidAccepted, 2);
  assert.equal(counts.unreviewedAccepted, 1);
  // Deferring the previously reviewed ordinal with its card on the menu
  // adds one unnecessary deferral to the frozen sample's 368.
  assert.equal(counts.unnecessaryOffered, 369);
  assert.deepEqual(counts.acceptedOtherSpan.filter((s: { verdict: string }) => s.verdict === 'unreviewed'),
    [{ id: 'x1412', form: '上', gold: '上学', verdict: 'unreviewed', span: attend.localSpan, card }]);
});
