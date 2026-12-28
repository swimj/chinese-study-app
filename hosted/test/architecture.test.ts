import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('shared learning workflows depend on repository operations, never database drivers or raw statements', () => {
  for (const file of [
    'journal',
    'record',
    'teaching-events',
    'read-checks',
    'curation-worker',
    'curation-history',
    'curation-pool',
    'curation-eligibility',
    'curation-supply',
    'src/activity/activity',
    'practice-requests',
    'src/reading/reader-workflow',
    'card-writing',
    'src/intake/lookup-admission',
    'src/intake/admission',
    'src/reading/reader-lookup-service',
    'practice-recall-shadow',
    'src/activity/preparation-activity',
    'application',
    'target-history',
  ]) {
    const source = readFileSync(new URL('../../' + file + '.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(
      source,
      /node:sqlite|from ['"]pg['"]|\bdb\.(prepare|exec|query|rows)\b|BEGIN IMMEDIATE|\bisUnit\(/,
      file,
    );
  }
});

test('the production application and worker load with the SQLite module disabled', () => {
  const cwd = process.env.JOURNAL_PACKAGE ?? '.';
  const result = spawnSync(
    process.execPath,
    [
      '--no-experimental-sqlite',
      '--input-type=module',
      '-e',
      "import './application.ts'; import './hosted/worker.ts';",
    ],
    { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } },
  );
  assert.equal(result.status, 0, result.stderr);
});
