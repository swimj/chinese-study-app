import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { comparisonRetry, comparisonTiming, groupedSubjects, historyAndSenses, scheduledMistake, stockAndRecovery } from '../../test/practice-list.ts';

for (const run of [comparisonRetry, comparisonTiming, groupedSubjects, historyAndSenses, scheduledMistake, stockAndRecovery]) {
  test('SQLite practice list · ' + run.name, async t => {
    const root = mkdtempSync(join(tmpdir(), 'practice-list-'));
    const path = join(root, 'journal.sqlite');
    let db = new DatabaseSync(path);
    t.after(() => { db.close(); rmSync(root, { recursive: true }); });
    await run({ db, path }, async () => {
      db.close();
      db = new DatabaseSync(path);
      return { db, path };
    }, t);
  });
}
