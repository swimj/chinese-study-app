import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ReaderSense, WordEntry } from './reader-catalog.ts';
import type { Dictionary } from './reader-dictionary.ts';

const defaultRoot = fileURLToPath(new URL('./language-assets/', import.meta.url));
const seedSample = new URL('./lookup-experiment/sense-catalog.sample.json', import.meta.url);
const releaseId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const filePin = z.object({ path: z.string().min(1), sha256: digest });
const binary = z.object({ bytes: z.int().positive(), sha256: digest });
const parent = z.object({ releaseId, manifest: z.string(), manifestSha256: digest });
const manifestSchema = z.object({
  releaseId, schemaVersion: z.literal(1), parent, idMap: filePin, transitionMap: filePin,
  catalogSourceSha256: digest, sources: z.object({ 'lex/forms.tsv': digest }),
  lexCut: z.object({ maximumLength: z.int().positive() }),
  counts: z.object({ words: z.int().nonnegative(), senses: z.int().nonnegative() }),
  binaries: z.object({ 'lex.sqlite': binary, 'catalog.sqlite': binary }),
});
type Manifest = z.infer<typeof manifestSchema>;
const registryState = z.strictObject({
  releaseId, parent: releaseId, transitionSha256: digest,
  highWater: z.strictObject({ word: z.int().nonnegative(), sense: z.int().nonnegative() }),
});
const idRef = z.strictObject({ id: z.string().min(1), rev: z.int().positive() });
const transition = z.strictObject({
  fromRelease: releaseId, toRelease: releaseId, entity: z.enum(['word', 'sense']),
  op: z.enum(['replace', 'split', 'merge', 'retire']), old: z.array(idRef), new: z.array(idRef),
  reason: z.string().min(1), evidenceRef: z.string().min(1),
});

export type SenseTransition = { state: 'replace' | 'split' | 'merge' | 'retire'; successors: string[] };
export type HistoricalSense = SenseTransition & { laterTransitions?: (SenseTransition & { senseId: string })[] };
export type LanguageRelease = {
  identity: { id: string; digest: string };
  generated?: {
    dictionary: Dictionary; lexDigest: string; wordCount: number; senseCount: number;
    sensesFor(form: string): readonly ReaderSense[];
    senseById(id: string): ReaderSense | undefined;
    readingsForSenses(ids: readonly string[]): Map<string, { forms: string[]; pinyin: string }>;
    search(query: string, limit: number): WordEntry[];
    resolveHistorical(id: string): HistoricalSense | undefined;
  };
  close(): void;
};

function sha256(data: Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

function checkedBytes(path: string | URL, pin: { sha256: string; bytes?: number }) {
  const bytes = readFileSync(path);
  if ((pin.bytes !== undefined && bytes.length !== pin.bytes) || sha256(bytes) !== pin.sha256) {
    throw new Error('Digest or size mismatch for ' + path);
  }
  return bytes;
}

function assetPath(root: string, path: string) {
  const result = resolve(root, path);
  if (!result.startsWith(resolve(root) + sep)) throw new Error('Invalid release asset path ' + path);
  return result;
}

function manifestPath(id: string) {
  return 'releases/' + releaseId.parse(id) + '/manifest.json';
}

// A build in progress can already have a lex.sqlite. Only a published bundle
// can be pinned here, and the operator may retain sibling releases for replay.
function installedRelease(root: string, setting?: string) {
  if (setting !== undefined && setting !== 'latest') return releaseId.parse(setting);
  const index = z.object({ default: releaseId, latest: releaseId }).parse(
    JSON.parse(readFileSync(join(root, 'releases/index.json'), 'utf8')));
  return setting === 'latest' ? index.latest : index.default;
}

function readSeed(root: string, pinnedManifest?: string) {
  const path = join(root, manifestPath('seed'));
  const bytes = pinnedManifest ? checkedBytes(path, { sha256: pinnedManifest }) : readFileSync(path);
  const manifest = z.object({ releaseId: z.literal('seed'), catalog: z.literal('catalog.json'),
    bytes: z.int().positive(), sha256: digest }).parse(JSON.parse(bytes.toString()));
  checkedBytes(seedSample, manifest);
  return { id: 'seed', digest: sha256(bytes) };
}

function readManifest(root: string, id: string, pin?: string) {
  const path = join(root, manifestPath(id));
  const bytes = pin ? checkedBytes(path, { sha256: pin }) : readFileSync(path);
  const manifest = manifestSchema.parse(JSON.parse(bytes.toString()));
  if (manifest.releaseId !== id || manifest.parent.manifest !== manifestPath(manifest.parent.releaseId)) {
    throw new Error('Release manifest has inconsistent identity or parent: ' + id);
  }
  return { manifest, digest: sha256(bytes) };
}

function readLineage(root: string, active: Manifest) {
  const seen = new Set<string>();
  const lineage: Manifest[] = [];
  let release = active;
  let childHighWater: z.infer<typeof registryState>['highWater'] | undefined;
  while (true) {
    if (seen.has(release.releaseId)) throw new Error('Cycle in language release ancestry: ' + release.releaseId);
    seen.add(release.releaseId);
    lineage.push(release);
    const state = registryState.parse(JSON.parse(checkedBytes(assetPath(root, release.idMap.path), release.idMap).toString()));
    if (state.releaseId !== release.releaseId || state.parent !== release.parent.releaseId ||
        state.transitionSha256 !== release.transitionMap.sha256) throw new Error('Identity registry disagrees with release ' + release.releaseId);
    if (childHighWater && (childHighWater.word < state.highWater.word || childHighWater.sense < state.highWater.sense)) {
      throw new Error('Identity registry high-water marks decreased after ' + release.releaseId);
    }
    childHighWater = state.highWater;
    if (release.parent.releaseId === 'seed') {
      readSeed(root, release.parent.manifestSha256);
      return lineage.reverse();
    }
    release = readManifest(root, release.parent.releaseId, release.parent.manifestSha256).manifest;
  }
}

// Shared IDs and new standalone IDs need no history entry. Only explicit
// changes are loaded, so taps still use SQLite for the current catalog.
function historicalResolver(root: string, lineage: Manifest[]) {
  const changes = new Map<string, SenseTransition>();
  const retired = { word: new Set<string>(), sense: new Set<string>() };
  const introduced = { word: new Map<string, string>(), sense: new Map<string, string>() };
  for (const release of lineage) {
    const pin = release.transitionMap;
    const payload = checkedBytes(assetPath(root, pin.path), pin).toString();
    if (!payload) continue;
    for (const [index, line] of payload.trimEnd().split('\n').entries()) {
      const location = pin.path + ':' + (index + 1);
      const row = transition.parse(JSON.parse(line));
      if (row.fromRelease !== release.parent.releaseId || row.toRelease !== release.releaseId) {
        throw new Error('Wrong release in transition map ' + location);
      }
      const validOld = row.op === 'merge' ? row.old.length >= 2 : row.old.length === 1;
      const validNew = row.op === 'split' ? row.new.length >= 2 : row.new.length === (row.op === 'retire' ? 0 : 1);
      if (!validOld || !validNew || row.new.some(ref => ref.rev !== 1)) throw new Error('Invalid identity transition ' + location);
      const edge = { state: row.op, successors: row.new.map(ref => ref.id) };
      for (const { id } of row.old) {
        if (retired[row.entity].has(id) || introduced[row.entity].get(id) === release.releaseId) {
          throw new Error('Invalid source identity ' + id + ' in ' + location);
        }
        retired[row.entity].add(id);
        if (row.entity === 'sense') changes.set(id, edge);
      }
      for (const { id } of row.new) {
        if (retired[row.entity].has(id) || introduced[row.entity].has(id)) {
          throw new Error('Reused successor identity ' + id + ' in ' + location);
        }
        introduced[row.entity].set(id, release.releaseId);
      }
    }
  }
  return (id: string): HistoricalSense | undefined => {
    const edge = changes.get(id);
    if (!edge) return;
    // Preserve every branch, including a split successor retired by a later
    // release. Distinct paths can converge on a single merged sense.
    const reachable = new Set(edge.successors);
    const laterTransitions = [];
    for (const senseId of reachable) {
      const next = changes.get(senseId);
      if (next) {
        laterTransitions.push({ senseId, ...next });
        for (const successor of next.successors) reachable.add(successor);
      }
    }
    return laterTransitions.length ? { ...edge, laterTransitions } : edge;
  };
}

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

function generatedBase(lex: DatabaseSync, catalog: DatabaseSync, manifest: Manifest, history: ReturnType<typeof historicalResolver>) {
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
      if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid catalog search limit');
      if (!limit) return [];
      const exact = query ? sensesFor(query) : [];
      const forms = exact.length ? [query] : (query
        ? searchForms.all(query, query, query, query, query, limit)
        : firstForms.all(limit)).map(row => String(row.form));
      const results: WordEntry[] = [];
      for (const form of forms) {
        // Keep aliases separate: individual senses may apply on only one spelling.
        const readings = new Map<string, WordEntry>();
        for (const sense of exact.length ? exact : sensesFor(form)) {
          if (!readings.has(sense.wordId)) readings.set(sense.wordId,
            { wordId: sense.wordId, forms: [form], pinyin: sense.pinyin, senses: [] });
          readings.get(sense.wordId)!.senses.push({ senseId: sense.senseId, label: sense.label,
            ...(sense.notes?.length && { notes: [...sense.notes] }) });
        }
        results.push(...readings.values());
        if (results.length >= limit) break;
      }
      return results.slice(0, limit);
    },
  };
}

export function openLanguageRelease(setting = process.env.JOURNAL_LANGUAGE_RELEASE, assetsRoot = defaultRoot): LanguageRelease {
  try {
    if (setting === 'seed') return { identity: readSeed(assetsRoot), close() {} };
    const id = installedRelease(assetsRoot, setting);
    const { manifest, digest: releaseDigest } = readManifest(assetsRoot, id);
    const history = historicalResolver(assetsRoot, readLineage(assetsRoot, manifest));
    const lex = openDatabase(assetsRoot, manifest, 'lex.sqlite', manifest.sources['lex/forms.tsv']);
    try {
      const catalog = openDatabase(assetsRoot, manifest, 'catalog.sqlite', manifest.catalogSourceSha256);
      try {
        return { identity: { id, digest: releaseDigest }, generated: generatedBase(lex, catalog, manifest, history),
          close() { catalog.close(); lex.close(); } };
      } catch (error) { catalog.close(); throw error; }
    } catch (error) { lex.close(); throw error; }
  } catch (error) {
    throw new Error(`Could not open journal language release "${setting ?? 'default'}": ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}
