import { DatabaseSync } from 'node:sqlite';
import { catalogue } from '../practice.ts';

/** Supply the familiar examples explicitly to tests of grading, timing and retries. */
export function seedCatalogue(target: DatabaseSync | string) {
  const db = typeof target === 'string' ? new DatabaseSync(target, { timeout: 5000 }) : target;
  try {
    db.prepare('UPDATE practice_state SET pending=?, revision=revision+1 WHERE id=1')
      .run(JSON.stringify(catalogue.slice(0, 3)));
  } finally {
    if (typeof target === 'string') db.close();
  }
}
