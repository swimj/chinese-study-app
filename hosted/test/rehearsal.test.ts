import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { sealedJournal } from './sealed.ts';

test('private socket rehearsal copies a stopped week and verifies twice while disabled', async t => {
  const week = await sealedJournal('v1', { legacyPictures: true });
  t.after(week.cleanup);
  const set = join(dirname(week.copy), 'stopped');
  mkdirSync(set, { mode: 0o700 });
  const copy = join(set, 'copy'), manifest = join(set, 'manifest.json');
  cpSync(week.copy, copy, { recursive: true });
  const zone = 'America/New_York';
  const command = (bin: string, ...args: string[]) => {
    const result = spawnSync(bin, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const source = (...args: string[]) => command(process.execPath, 'hosted/source/cli.ts', args[0], copy, manifest, ...args.slice(1));
  const session = (...args: string[]) => command('bash', 'hosted/rehearse.sh', ...args);
  const dir = session('create', zone);
  try {
    const status = { postgres: 17, socketOnly: true, disabled: true, operator: true, synthetic: false };
    assert.deepEqual(JSON.parse(session('status', dir)), status);
    source('seal', '1'.repeat(40), zone, 'v1');
    const report = JSON.parse(source('check'));
    const result = session('verify', dir, set);
    assert.ok(!result.includes(week.text) && !result.includes('PRIVATE_SYNTHETIC') && !result.includes(set));
    const verification = JSON.parse(result);
    assert.deepEqual(verification.inventory, report);
    assert.equal(verification.dueWorkMatches, true);
    assert.equal(verification.inventoriesMatch, true);
    assert.equal(verification.disabled, true);
    assert.deepEqual(verification.steps.map(({ mode, result }: { mode: string; result: string }) => [mode, result]),
      [['load', 'imported'], ['compare', 'verified only'], ['load', 'verified only']]);
    const summary = JSON.parse(session('verify', dir, set, '--summary'));
    assert.equal(summary.inventory, undefined);
    assert.equal(summary.due, undefined);
    assert.ok(summary.unknown.includes('eventTimes'));
    assert.ok(summary.outstanding.includes('pendingAnswers'));
    assert.ok(summary.automaticPictures.includes('items'));
    assert.deepEqual(JSON.parse(source('check')), report);
    assert.deepEqual(JSON.parse(session('status', dir)), status);
    assert.deepEqual(readdirSync(join(dir, 'scratch')), []);
    const damaged = join(dirname(set), 'damaged');
    cpSync(set, damaged, { recursive: true });
    writeFileSync(join(damaged, 'copy', 'PRIVATE_SYNTHETIC'), 'unknown');
    const refusal = spawnSync('bash', ['hosted/rehearse.sh', 'verify', dir, damaged], { encoding: 'utf8' });
    assert.equal(refusal.status, 1);
    assert.equal(refusal.stdout, '');
    assert.deepEqual(JSON.parse(refusal.stderr), { refused: 'Unaccounted file in copy directory' });
  } finally {
    session('destroy', dir);
  }
  assert.equal(existsSync(dir), false);
  assert.ok(existsSync(manifest));
});
