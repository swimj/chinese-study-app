// Operator checkout only. Convert the verified local release once per
// database. A repeated migration verifies the same immutable version.
import type { Pool } from 'pg';
import { compiledLanguage } from '../src/reading/reader-language-release.ts';
import { hostedManifest, loadEntries, verifyEntries } from './language.ts';
import { transaction } from './storage/transaction.ts';

export async function installLanguage(pool: Pool) {
  const { manifest, identity } = hostedManifest();
  const entries = compiledLanguage(manifest);
  verifyEntries(entries);
  await transaction(pool, async db => {
    await db.query('set local role journal_owner');
    await db.query('lock table dictionary.senses, dictionary.forms in share row exclusive mode');
    const { rowCount } = await db.query('select from dictionary.forms where release_digest=$1 limit 1', [identity.digest]);
    if (!rowCount) {
      // One statement for each index, without a round trip per definition.
      await db.query(`insert into dictionary.senses
        select $1, "senseId", "senseRev", "wordId", "wordRev", pinyin, label, notes
        from jsonb_to_recordset($2) as s("senseId" text, "senseRev" integer, "wordId" text,
            "wordRev" integer, pinyin text, label text, notes text[])`, [identity.digest, JSON.stringify(entries.senses)]);
      await db.query(`insert into dictionary.forms
        select $1, form, ids from jsonb_to_recordset($2) as f(form text, ids text[])`,
        [identity.digest, JSON.stringify(entries.forms)]);
    }
    await loadEntries(db);
  });
}
