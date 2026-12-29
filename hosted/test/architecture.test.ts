import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('shared learning workflows depend on repository operations, never database drivers or raw statements', () => {
  for (const file of [
    'src/journal',
    'src/storage/record',
    'src/practice/teaching-events',
    'src/practice/read-checks',
    'src/practice/curation-worker',
    'src/practice/curation-history',
    'src/practice/curation-pool',
    'src/practice/curation-eligibility',
    'src/practice/curation-supply',
    'src/activity/activity',
    'src/practice/practice-requests',
    'src/reading/reader-workflow',
    'src/practice/card-writing',
    'src/intake/lookup-admission',
    'src/intake/admission',
    'src/reading/reader-lookup-service',
    'src/practice/practice-recall-shadow',
    'src/activity/preparation-activity',
    'src/server/application',
    'src/practice/target-history',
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
      "import './src/server/application.ts'; import './hosted/worker.ts';",
    ],
    { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } },
  );
  assert.equal(result.status, 0, result.stderr);
});
