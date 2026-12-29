// Journal housekeeping: where things are, snapshots, copies and the fixture.
import { existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { answerEvidenceReport } from './answer-evidence-report.ts';
import { traceReport } from './src/practice/curation-history.ts';
import { curationReport } from './src/practice/curation-report.ts';
import { dictionaryReport } from './src/reading/reader-catalog-report.ts';
import { glossReport } from './src/reading/reader-gloss-report.ts';
import { readerDecisionOutcomes } from './src/reading/reader-decision-report.ts';
import { openReaderCatalog } from './src/reading/reader-catalog.ts';
import { openLanguageRelease } from './src/reading/reader-language-release.ts';
import { readerLedger } from './src/reading/reader-ledger.ts';
import { buildFixture } from './fixture.ts';
import { backupDir, copyDatabase, copyPath, fixturePath, isPrimaryCheckout, journalHome, livePath, snapshot } from './src/storage/storage.ts';

const checkout = dirname(fileURLToPath(import.meta.url));
const [command, ...args] = process.argv.slice(2);
const force = args.includes('--force');

// Decision reports can use a sidecar-only copy. Check each input independently.
function usesLiveEvidence(db: string) {
  const live = new Set([livePath(), livePath({})]);
  if (live.has(db)) return true;
  for (const suffix of ['', '.lookups', '.catalog.json']) {
    const input = statSync(db + suffix, { throwIfNoEntry: false });
    if (!input) continue;
    for (const path of live) {
      const source = statSync(path + suffix, { throwIfNoEntry: false });
      if (source && input.dev === source.dev && input.ino === source.ino) return true;
    }
  }
  return false;
}

async function main() {
  if (['trace', 'curate', 'glosses', 'lookups', 'dictionary', 'answer-evidence', 'decision-outcomes'].includes(command)) {
    const profile = process.env.JOURNAL_PROFILE || 'fixture';
    const paths: Record<string,string> = { fixture: fixturePath(checkout), copy: copyPath(checkout), live: livePath() };
    const db = process.env.JOURNAL_DB || paths[profile];
    if (!db) throw new Error('Unknown JOURNAL_PROFILE.');
    if (command === 'trace') {
      console.log(traceReport(db, args));
      return;
    }
    if (command === 'curate') {
      console.log(await curationReport(db, args));
      return;
    }
    if (command === 'glosses') {
      console.log(await glossReport(db, args));
      return;
    }
    if (command === 'decision-outcomes') {
      if (usesLiveEvidence(db)) {
        throw new Error('Use a copy of the live journal with its lookup and catalog sidecars.');
      }
      console.log(readerDecisionOutcomes(db, args));
      return;
    }
    if (db === livePath() && !isPrimaryCheckout(checkout)) throw new Error('Read live journal evidence from the primary checkout.');
    if (command === 'dictionary') {
      const release = openLanguageRelease();
      try {
        console.log(dictionaryReport(db, args, openReaderCatalog(db, release)));
      } finally {
        release.close();
      }
    } else if (command === 'answer-evidence') {
      const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
      console.log(answerEvidenceReport(db, values.json));
    } else for (const row of readerLedger(db).rows()) console.log(JSON.stringify(row));
    return;
  }
  if (command === 'where') {
    console.log(`Journal home     ${journalHome()}
Live journal     ${livePath()}${existsSync(livePath()) ? '' : '  (not created yet)'}
Live backups     ${backupDir()}
This checkout    ${checkout}${isPrimaryCheckout(checkout) ? '  (primary: may open the live journal)' : '  (worktree: fixture or copy only)'}
Fixture          ${fixturePath(checkout)}${existsSync(fixturePath(checkout)) ? '' : '  (built on first start)'}
Live copy        ${copyPath(checkout)}${existsSync(copyPath(checkout)) ? '' : '  (none)'}`);
    return;
  }
  if (command === 'backup') {
    const made = await snapshot(livePath(), backupDir());
    console.log(made ? 'Saved ' + made : 'No live journal to back up yet.');
    return;
  }
  if (command === 'copy-live') {
    if (!existsSync(livePath())) throw new Error('No live journal at ' + livePath());
    if (existsSync(copyPath(checkout)) && !force) throw new Error('A copy already exists at ' + copyPath(checkout) + '. Pass --force to replace it.');
    await copyDatabase(livePath(), copyPath(checkout));
    console.log('Copied the live journal to ' + copyPath(checkout) + '. Run `npm run start:copy`.');
    return;
  }
  if (command === 'fixture') {
    await buildFixture(fixturePath(checkout));
    console.log('Rebuilt ' + fixturePath(checkout));
    return;
  }
  throw new Error('Usage: journal-cli.ts where | lookups | trace (--session ID | --pass ID | --form FORM | --target FORM | --report FILE) [--json] | curate --dry-run [--api] [--details] [--out FILE] | glosses [--api] [--limit N] [--out FILE] | decision-outcomes [--samples N | --band LOW-HIGH [--since YYYY-MM-DD] [--counts-only]] | answer-evidence [--json] | dictionary [--changes] [--json] [word] | backup | copy-live [--force] | fixture');
}
main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
