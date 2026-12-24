// Local and offline release adapter. Hosted workers read from PostgreSQL.
import { join } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import type { ReaderSense, WordEntry } from './reader-catalog.ts';
import type { Dictionary } from './reader-dictionary.ts';
import { checkedBytes, defaultRoot, describeRelease, installedRelease, openSeedRelease, searchWords,
  type LanguageRelease, type Manifest } from './reader-language.ts';
export type { HistoricalSense, LanguageRelease, SenseTransition } from './reader-language.ts';

function openDatabase(root: string, release: Manifest, name: 'lex.sqlite' | 'catalog.sqlite', source: string) {
  const id = release.releaseId;
  const path = join(root, '.cache', id, 'releases', id, name);
  try {
    checkedBytes(path, release.binaries[name]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${detail}. Fetch ${id} from spikes/mandarin-journal with ` +
      `python3 language-assets/tools/fetch_release.py ${id} --repair`, { cause: error });
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const metadata = Object.fromEntries(db.prepare('SELECT key, value FROM metadata').all().map(row => [String(row.key), row.value]));
    if (metadata.schemaVersion !== '1' || metadata.releaseId !== release.releaseId || metadata.sourceSha256 !== source ||
        (name === 'lex.sqlite' && Number(metadata.maximumLength) !== release.lexCut.maximumLength)) {
      throw new Error('Incompatible release metadata in ' + path);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

const senseColumns = 'w.wordId, w.rev AS wordRev, w.pinyin, s.senseId, s.rev AS senseRev, s.label, s.notesJson';
const menuTables = 'FROM form_senses f JOIN senses s ON s.senseId=f.senseId JOIN words w ON w.wordId=s.wordId';
function readerSense(row: Record<string, SQLOutputValue>): ReaderSense {
  return { wordId: String(row.wordId), pinyin: String(row.pinyin), senseId: String(row.senseId), label: String(row.label),
    wordRev: Number(row.wordRev), senseRev: Number(row.senseRev), notes: JSON.parse(String(row.notesJson)) as string[] };
}

function generatedBase(lex: DatabaseSync, catalog: DatabaseSync, manifest: Manifest, history: ReturnType<typeof describeRelease>['history']) {
  const hasForm = lex.prepare('SELECT 1 FROM forms WHERE form=?');
  const byForm = catalog.prepare(`SELECT ${senseColumns} ${menuTables} WHERE f.form=? ORDER BY f.menuOrder`);
  const byId = catalog.prepare(`SELECT ${senseColumns} FROM senses s JOIN words w ON w.wordId=s.wordId WHERE s.senseId=?`);
  const firstForms = catalog.prepare('SELECT DISTINCT form FROM form_senses ORDER BY form LIMIT ?');
  const searchForms = catalog.prepare(`SELECT DISTINCT f.form ${menuTables} WHERE instr(f.form,?) OR instr(lower(w.pinyin),?)
    OR instr(w.wordId,?) OR instr(s.senseId,?) OR instr(lower(s.label),?) ORDER BY f.form LIMIT ?`);
  function sensesFor(form: string) { return byForm.all(form).map(readerSense); }
  // The compiler requires all catalog menus to be in the lex cut; the lex maximum
  // therefore also covers every generated sense. Learned forms are added separately.
  return {
    dictionary: { byForm: new Map(), maxLength: manifest.lexCut.maximumLength,
      hasForm: (form: string) => !!hasForm.get(form) } satisfies Dictionary,
    lexDigest: manifest.binaries['lex.sqlite'].sha256, sensesFor,
    senseById(id: string) { const row = byId.get(id); return row ? readerSense(row) : undefined; },
    wordCount: manifest.counts.words, senseCount: manifest.counts.senses, resolveHistorical: history,
    readingsForSenses(ids: readonly string[]) {
      // A reading's spellings can differ by sense. Fetch only the requested mappings in one query.
      const readings = new Map<string, { forms: string[]; pinyin: string }>();
      if (ids.length) {
        const rows = catalog.prepare(`SELECT f.senseId, f.form, w.pinyin ${menuTables}
          WHERE f.senseId IN (SELECT value FROM json_each(?)) ORDER BY f.form`).iterate(JSON.stringify(ids));
        for (const row of rows) {
          const id = String(row.senseId);
          if (!readings.has(id)) readings.set(id, { forms: [], pinyin: String(row.pinyin) });
          readings.get(id)!.forms.push(String(row.form));
        }
      }
      return readings;
    },
    search(query: string, limit: number): WordEntry[] {
      return searchWords(query, limit, sensesFor, () => (query
        ? searchForms.all(query, query, query, query, query, limit)
        : firstForms.all(limit)).map(row => String(row.form)));
    },
  };
}

// Offline import uses both indexes independently. A form may support
// segmentation alone. Conversely, retired spellings can leave a sense
// accessible only by ID for historical decisions.
export function compiledLanguage(manifest: Manifest, root = defaultRoot) {
  const lex = openDatabase(root, manifest, 'lex.sqlite', manifest.sources['lex/forms.tsv']);
  try {
    const catalog = openDatabase(root, manifest, 'catalog.sqlite', manifest.catalogSourceSha256);
    try {
      const menus = new Map<string, string[]>();
      for (const row of lex.prepare('SELECT form FROM forms ORDER BY form').iterate()) menus.set(String(row.form), []);
      for (const row of catalog.prepare('SELECT form, senseId FROM form_senses ORDER BY form, menuOrder').iterate())
        menus.get(String(row.form))!.push(String(row.senseId));
      const senses = catalog.prepare(`SELECT ${senseColumns} FROM senses s JOIN words w ON w.wordId=s.wordId
        ORDER BY s.senseId`).all().map(readerSense);
      return { forms: Array.from(menus, ([form, ids]) => ({ form, ids })), senses };
    } finally { catalog.close(); }
  } finally { lex.close(); }
}

export function openLanguageRelease(setting = process.env.JOURNAL_LANGUAGE_RELEASE, assetsRoot = defaultRoot): LanguageRelease {
  try {
    if (setting === 'seed') return openSeedRelease(assetsRoot);
    const id = installedRelease(assetsRoot, setting);
    const { manifest, identity, history } = describeRelease(id, assetsRoot);
    const lex = openDatabase(assetsRoot, manifest, 'lex.sqlite', manifest.sources['lex/forms.tsv']);
    try {
      const catalog = openDatabase(assetsRoot, manifest, 'catalog.sqlite', manifest.catalogSourceSha256);
      try {
        return { identity, generated: generatedBase(lex, catalog, manifest, history),
          close() { catalog.close(); lex.close(); } };
      } catch (error) { catalog.close(); throw error; }
    } catch (error) { lex.close(); throw error; }
  } catch (error) {
    throw new Error(`Could not open journal language release "${setting ?? 'default'}": ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}
