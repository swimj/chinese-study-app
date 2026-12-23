import { checkLanguageRelease, database } from '../config.ts';
import { runImport } from './run.ts';

async function run([mode, copy, manifest, learner, flag, confirm, ...extra]: string[]) {
  if ((mode !== 'load' && mode !== 'compare') || !copy || !manifest || !learner ||
      flag !== '--confirm-learner' || !confirm || extra.length) throw new Error('Invalid arguments');
  checkLanguageRelease();
  const pool = await database('importer');
  try {
    return await runImport(pool, { mode, copy, manifest, learner, confirm });
  } finally { await pool.end(); }
}

try {
  console.log(JSON.stringify(await run(process.argv.slice(2)), null, 2));
} catch {
  // SQL and SQLite errors can include text, keys, filenames and credentials.
  console.error(JSON.stringify({ refused: 1 }));
  process.exitCode = 1;
}
