import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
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
const idRef = z.object({ id: z.string().min(1), rev: z.int().positive() });
const transition = z.object({
  fromRelease: releaseId, toRelease: releaseId, entity: z.enum(['word', 'sense']),
  op: z.enum(['keep', 'add', 'replace', 'split', 'merge', 'retire']), old: z.array(idRef), new: z.array(idRef),
});

export type SenseTransition = { state: 'replace' | 'split' | 'merge' | 'retire'; successors: string[] };
export type HistoricalSense = SenseTransition & { laterTransitions?: (SenseTransition & { senseId: string })[] };
export type LanguageRelease = {
  identity: { id: string; digest: string };
  generated?: {
    dictionary: Dictionary; lexDigest: string; wordCount: number; senseCount: number;
    sensesFor(form: string): readonly ReaderSense[];
    senseById(id: string): ReaderSense | undefined;
    search(query: string, limit: number): WordEntry[];
    resolveHistorical(id: string): HistoricalSense | undefined;
  };
  close(): void;
};

function sha256(data: Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

function checkedBytes(path: string, pin: { sha256: string; bytes?: number }) {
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

function latest(root: string) {
  const folders = readdirSync(join(root, 'releases'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== 'seed');
  const tips = new Set(folders.map(folder => folder.name));
  const parents = new Map<string, string>();
  for (const folder of folders) {
    const data = JSON.parse(readFileSync(join(root, manifestPath(folder.name)), 'utf8'));
    const parentId = parent.parse(data.parent).releaseId;
    parents.set(folder.name, parentId);
    tips.delete(parentId);
  }
  if (tips.size !== 1) throw new Error('Expected one latest generated release, found: ' + [...tips].join(', '));
  const [tip] = tips;
  let id = tip;
  while (id !== 'seed') {
    const next = parents.get(id);
    if (!next) throw new Error('Missing or cyclic release ancestry at ' + id);
    parents.delete(id);
    id = next;
  }
  if (parents.size) throw new Error('Disconnected language releases: ' + [...parents.keys()].join(', '));
  return tip;
}

function readSeed(root: string, pinnedManifest?: string) {
  const path = join(root, manifestPath('seed'));
  const bytes = pinnedManifest ? checkedBytes(path, { sha256: pinnedManifest }) : readFileSync(path);
  const manifest = z.object({ releaseId: z.literal('seed'), catalog: z.literal('catalog.json'),
    bytes: z.int().positive(), sha256: digest }).parse(JSON.parse(bytes.toString()));
  checkedBytes(join(root, 'releases/seed', manifest.catalog), manifest);
  if (sha256(readFileSync(seedSample)) !== manifest.sha256) throw new Error('Seed archive and runtime seed differ');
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
  while (true) {
    if (seen.has(release.releaseId)) throw new Error('Cycle in language release ancestry: ' + release.releaseId);
    seen.add(release.releaseId);
    lineage.push(release);
    const state = z.object({ releaseId, parent: releaseId, transitionSha256: digest }).parse(JSON.parse(
      checkedBytes(assetPath(root, release.idMap.path), release.idMap).toString()));
    if (state.releaseId !== release.releaseId || state.parent !== release.parent.releaseId ||
        state.transitionSha256 !== release.transitionMap.sha256) throw new Error('Identity registry disagrees with release ' + release.releaseId);
    checkedBytes(assetPath(root, release.transitionMap.path), release.transitionMap);
    if (release.parent.releaseId === 'seed') {
      readSeed(root, release.parent.manifestSha256);
      return lineage.reverse();
    }
    release = readManifest(root, release.parent.releaseId, release.parent.manifestSha256).manifest;
  }
}

// The compiler checks every transition before pinning the map. A normal tap needs
// neither the JSON records nor an index of thousands of unchanged/current IDs.
function historicalResolver(root: string, lineage: Manifest[]) {
  let changes: Map<string, SenseTransition> | undefined;
  function readChanges() {
    const map = new Map<string, SenseTransition>();
    for (const release of lineage) {
      const lines = checkedBytes(assetPath(root, release.transitionMap.path), release.transitionMap).toString().trimEnd();
      if (!lines) continue;
      for (const line of lines.split('\n')) {
        const row = transition.parse(JSON.parse(line));
        if (row.fromRelease !== release.parent.releaseId || row.toRelease !== release.releaseId) {
          throw new Error('Wrong release in transition map ' + release.transitionMap.path);
        }
        if (row.entity !== 'sense' || row.op === 'keep' || row.op === 'add') continue;
        const edge = { state: row.op, successors: row.new.map(ref => ref.id) };
        for (const old of row.old) {
          if (map.has(old.id)) throw new Error('Duplicate historical sense ' + old.id);
          map.set(old.id, edge);
        }
      }
    }
    return map;
  }
  return (id: string): HistoricalSense | undefined => {
    changes ??= readChanges();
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
  const path = join(root, 'releases', release.releaseId, name);
  checkedBytes(path, release.binaries[name]);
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

export function openLanguageRelease(setting = process.env.JOURNAL_LANGUAGE_RELEASE ?? 'v1', assetsRoot = defaultRoot): LanguageRelease {
  try {
    if (setting === 'seed') return { identity: readSeed(assetsRoot), close() {} };
    const id = setting === 'latest' ? latest(assetsRoot) : releaseId.parse(setting);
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
    throw new Error(`Could not open journal language release "${setting}": ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}
