import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { assess } from '../recovery/status.ts';

const now = Date.UTC(2026, 11, 20);
const key = 'daily/' + (now/1000 - 123) + '-22222222-2222-4222-8222-222222222222-' + 'a'.repeat(32);
const data = { Key: key + '.age', Size: 4321 };
const marker = { Key: key + '.ok', Size: 0 };
const listed = JSON.stringify({ Contents: [marker, data] });
const segment = '000000010000000000000015';
const repo = [{
  name: 'main', status: { code: 0 }, archive: [{ max: segment }],
  backup: ['full','diff'].map((type, i) => ({
    type, timestamp: { stop: now/1000 - (i ? 900 : 86400) }, error: false,
  })),
}];
const sample = ['disk 10000000 4000000', 'worker 12.34', 'job empty', 'full ok', 'gap no', 'pending 0',
  'wal ' + segment + ' 62.1 ok', 'repo ' + JSON.stringify(repo)].join('\n');

test('only a recent backed-up repository with matching WAL and fresh service checks passes', () => {
  const report = assess(sample, 'ok', now, listed);
  assert.equal(report.offsiteAgeSeconds, 123);
  assert.equal(report.offsiteBytes, 4321);
  assert.equal(report.healthy, true);
  assert.equal(report.archiveDelaySeconds, 63);
  assert.equal(report.lastGoodBackup, '2026-12-19T23:45:00.000Z');
  assert.equal(report.oldestWaitingSeconds, null);
  for (const [before, after, field] of [
    ['full ok', 'full failed', 'backup'], ['"error":false', '"error":true', 'backup'],
    ['62.1 ok', '301 ok', 'archive'], ['62.1 ok', '62.1 failed', 'archive'],
    ['pending 0', 'pending 301.5', 'archive'],
    ['gap no', 'gap yes', 'archive'], [segment, segment.slice(0,-1) + '6', 'archive'],
    ['4000000','1500000','storage'], ['worker 12.34','worker 61','worker'],
    ['job empty','job 303','jobs'],
  ] as const) {
    const failed = assess(sample.replace(before, after), 'ok', now);
    assert.equal(failed.healthy, false);
    assert.equal(failed.checks[field], 'attention');
  }
  assert.equal(assess(sample, 'attention', now).healthy, false);
  assert.equal(assess(sample, 'ok', now + 27*3600_000).checks.backup, 'attention');
});

test('missing and malformed provider readings are unknown, raw errors never escape', () => {
  const unknown = assess('token SECRET\nrepo {secret}\nworker private-note', 'unknown', now);
  assert.ok(!unknown.healthy && Object.values(unknown.checks).every(s => s === 'unknown'));
  assert.doesNotMatch(JSON.stringify(unknown), /token|secret|private-note/i);
  const partial = assess(sample.replace('repo ', 'unavailable '), 'ok', now);
  assert.equal(partial.checks.archive, 'unknown');
  assert.equal(partial.checks.worker, 'ok');
  assert.equal(partial.checks.backup, 'unknown');
  assert.equal(partial.archiveDelaySeconds, 'unknown');
});

test('status CLI fails closed without Railway or a configured public origin', () => {
  const result = spawnSync(process.execPath, ['hosted/recovery/cli.ts','status'], {
    encoding: 'utf8', env: { PATH: '', RAILWAY_TOKEN: 'SECRET_TEST_TOKEN' },
  });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /SECRET_TEST_TOKEN/);
  assert.deepEqual(JSON.parse(result.stdout), assess('', 'unknown'));
});

test('status requires a recent completed daily upload and suppresses names and errors', () => {
  for (const objects of ['', 'SECRET', '{}', JSON.stringify({ Contents: [data] }),
    JSON.stringify({ Contents: [marker] }), listed.replace('4321','0'), listed.replaceAll('daily/','SECRET/'),
    listed.replaceAll(String(now/1000-123),String(now/1000+5))]) {
    const report = assess(sample,'ok',now,objects);
    assert.equal(report.healthy, false);
    assert.equal(report.checks.offsite, 'unknown');
    assert.doesNotMatch(JSON.stringify(report), /SECRET|daily/);
  }
  const stale = assess(sample,'ok',now,listed.replaceAll(String(now/1000-123),String(now/1000-27*3600)));
  assert.equal(stale.healthy, false);
  assert.equal(stale.checks.offsite, 'attention');
  assert.equal(stale.offsiteBytes, 4321);
  assert.equal(stale.offsiteAgeSeconds, 27*3600);
});
