import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ReaderSense, WordEntry } from './reader-catalog.ts';
import type { Dictionary } from './reader-dictionary.ts';

export const defaultRoot = fileURLToPath(new URL('../../language-assets/', import.meta.url));
const seedSample = new URL('../../lookup-experiment/sense-catalog.sample.json', import.meta.url);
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
export type Manifest = z.infer<typeof manifestSchema>;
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

export function checkedBytes(path: string | URL, pin: { sha256: string; bytes?: number }) {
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
export function installedRelease(root: string, setting?: string) {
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
// changes are loaded. Current definitions come from the active catalog.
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

export function openSeedRelease(root = defaultRoot): LanguageRelease {
  return { identity: readSeed(root), close() {} };
}

export function describeRelease(id: string, root = defaultRoot) {
  const { manifest, digest } = readManifest(root, id);
  const history = historicalResolver(root, readLineage(root, manifest));
  return { manifest, identity: { id, digest }, history };
}

// Keep an exact spelling ahead of partial matches. Some senses apply to
// only one spelling, so each matching form must have its own reading list.
export function searchWords(query: string, limit: number, sensesFor: (form: string) => readonly ReaderSense[],
                            matchingForms: () => Iterable<string>): WordEntry[] {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid catalog search limit');
  if (!limit) return [];
  const exact = query ? sensesFor(query) : [];
  const results: WordEntry[] = [];
  for (const form of exact.length ? [query] : matchingForms()) {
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
}
