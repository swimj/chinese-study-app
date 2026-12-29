import type { JournalStorage } from '../storage/journal-storage.ts';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { isUnit, type Store, openLocal, beginWrite, commitWrite, rollbackWrite } from '../storage/unit.ts';
import { z } from 'zod';
import { openSeedRelease, type HistoricalSense, type LanguageRelease } from './reader-language.ts';

const text = z.string().trim().min(1);
const entrySchema = z.strictObject({
  wordId: text, forms: z.array(text).min(1), pinyin: text,
  senses: z.array(z.strictObject({ senseId: text, label: text, notes: z.array(text).optional() })),
});
const entriesSchema = z.array(entrySchema);
export type WordEntry = z.infer<typeof entrySchema>;
export type ReaderSense = {
  wordId: string; senseId: string; pinyin: string; label: string; notes?: readonly string[];
  wordRev?: number; senseRev?: number;
};

export function createReaderCatalog(source: unknown) {
  const entries = entriesSchema.parse(source);
  const byForm = new Map<string, ReaderSense[]>();
  const words = new Set<string>();
  const byId = new Map<string, ReaderSense>();
  for (const entry of entries) {
    if (words.has(entry.wordId)) throw new Error('Duplicate reader word ID ' + entry.wordId);
    words.add(entry.wordId);
    const candidates = entry.senses.map(sense => {
      if (byId.has(sense.senseId)) throw new Error('Duplicate reader sense ID ' + sense.senseId);
      const candidate = { ...sense, wordId: entry.wordId, pinyin: entry.pinyin };
      byId.set(sense.senseId, candidate);
      return candidate;
    });
    for (const form of new Set(entry.forms)) {
      const existing = byForm.get(form);
      if (existing) existing.push(...candidates);
      else byForm.set(form, [...candidates]);
    }
  }
  const forms: ReadonlySet<string> = new Set(byForm.keys());
  const hash = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  return { forms, hash, senseById: (id: string) => byId.get(id), sensesFor(form: string): readonly ReaderSense[] { return byForm.get(form) ?? []; } };
}

const releaseSchema = z.strictObject({ id: text, digest: z.string().regex(/^[0-9a-f]{64}$/u) });
type ReleaseIdentity = LanguageRelease['identity'];
export function decisionRelease(evidence: object): ReleaseIdentity | undefined {
  return 'release' in evidence ? releaseSchema.parse(evidence.release) : undefined;
}

const receiptSchema = z.strictObject({
  decisionId: text, previousDecisionId: text.optional(), outcome: z.enum(['linked', 'added', 'occurrence']),
  senseId: text.nullable(), release: releaseSchema.optional(), reason: text, judgedAt: z.iso.datetime(), flagged: z.boolean(),
  model: text.nullable(), promptHash: text.nullable(), instantMatch: z.boolean().optional(),
});
export type GrowthReceipt = z.infer<typeof receiptSchema>;

const fileSchema = z.strictObject({
  version: z.literal(1), entries: entriesSchema, receipts: z.array(receiptSchema),
});
export type CatalogFile = z.infer<typeof fileSchema>;

// Historical comparisons need only the recorded IDs, even after a release is uninstalled.
export function readGrowthReceipts(databasePath: string) {
  const path = databasePath + '.catalog.json';
  if (!statSync(path, { throwIfNoEntry: false })) return undefined;
  const recorded = receiptSchema.strip().pick({
    decisionId: true, previousDecisionId: true, outcome: true, senseId: true, model: true, flagged: true, instantMatch: true,
  }).partial({ outcome: true, senseId: true, model: true, flagged: true });
  return z.object({ version: fileSchema.shape.version, receipts: z.array(recorded) })
    .parse(JSON.parse(readFileSync(path, 'utf8'))).receipts;
}
export type GrowthChoice =
  | { kind: 'link'; senseId: string; reason: string }
  | { kind: 'add'; pinyin: string; label: string; notes: string[]; reason: string }
  | { kind: 'occurrence'; reason: string };

type SenseState = 'base' | 'learned' | 'replace' | 'split' | 'merge' | 'retire' | 'unavailable' | 'unknown';
type SenseReference = { senseId: string; state: SenseState; label: string | null; successors: string[];
  laterTransitions?: HistoricalSense['laterTransitions'] };

function readCatalog(file: CatalogFile, seed: WordEntry[], release: LanguageRelease) {
  const generated = release.generated;
  const all = new Map(seed.map(entry => [entry.wordId, { ...entry, senses: [...entry.senses] }]));
  const learned = new Set<string>();
  for (const entry of file.entries) {
    if (learned.has(entry.wordId)) throw new Error('Duplicate learned word ID ' + entry.wordId);
    learned.add(entry.wordId);
    const existing = all.get(entry.wordId);
    if (existing) {
      if (entry.pinyin !== existing.pinyin || JSON.stringify(entry.forms) !== JSON.stringify(existing.forms)) {
        throw new Error('Learned extension conflicts with seed word ' + entry.wordId);
      }
      existing.senses.push(...entry.senses);
    } else all.set(entry.wordId, entry);
  }
  const entries = [...all.values()];
  const inventory = createReaderCatalog(entries);
  const learnedIds = new Set(file.entries.flatMap(entry => entry.senses.map(sense => sense.senseId)));
  if (generated) {
    for (const id of learnedIds) {
      if (generated.senseById(id)) throw new Error('Duplicate reader sense ID ' + id);
    }
  }

  function resolveSense(senseId: string, origin?: ReleaseIdentity): { reference: SenseReference; current?: ReaderSense } {
    const currentSense = inventory.senseById(senseId) ?? generated?.senseById(senseId);
    if (currentSense) return { current: currentSense, reference: {
      senseId, state: learnedIds.has(senseId) ? 'learned' : 'base', label: currentSense.label, successors: [],
    } };
    const transition = generated?.resolveHistorical(senseId);
    if (transition) return { reference: { senseId, label: null, ...transition } };
    const inactiveRelease = origin && origin.digest !== release.identity.digest;
    return { reference: { senseId, state: inactiveRelease ? 'unavailable' : 'unknown', label: null, successors: [] } };
  }

  const visible = new Set(seed.flatMap(entry => entry.senses.map(sense => sense.senseId)));
  const superseded = new Set(file.receipts.filter(receipt => !receipt.flagged).map(receipt => receipt.previousDecisionId).filter(Boolean));
  const receipts = new Map<string, GrowthReceipt>();
  for (const receipt of file.receipts) {
    if (receipts.has(receipt.decisionId)) throw new Error('Duplicate catalog decision ' + receipt.decisionId);
    if (receipt.senseId !== null && resolveSense(receipt.senseId, receipt.release).reference.state === 'unknown') {
      throw new Error('Unknown sense in catalog receipt ' + receipt.senseId);
    }
    receipts.set(receipt.decisionId, receipt);
    // Showing a previously learned label again is a link, but supplies no new linguistic evidence.
    if (receipt.senseId && !receipt.instantMatch && !receipt.flagged && !superseded.has(receipt.decisionId)) visible.add(receipt.senseId);
  }
  const filtered = [...learnedIds].every(id => visible.has(id)) ? inventory : createReaderCatalog(entries.map(entry => ({
    ...entry, senses: entry.senses.filter(sense => visible.has(sense.senseId)),
  })).filter(entry => entry.senses.length));
  // Only seed and journal rows live in memory. Generated menus keep their SQLite editorial order.
  function sensesFor(form: string, includeInactive: boolean) {
    const journal = (includeInactive ? inventory : filtered).sensesFor(form);
    return generated ? [...generated.sensesFor(form), ...journal] : journal;
  }
  const snapshot = {
    release: release.identity, forms: filtered.forms,
    hash: generated ? createHash('sha256').update(release.identity.digest + filtered.hash).digest('hex') : filtered.hash,
    sensesFor: (form: string) => sensesFor(form, false),
  };
  function historyLookup(id: string) {
    const receipt = receipts.get(id);
    if (!receipt) return;
    const { previousDecisionId, flagged, outcome, senseId, release } = receipt;
    const sense = !flagged && outcome !== 'occurrence' && senseId ? resolveSense(senseId, release).current : undefined;
    return { previousDecisionId, flagged, preview: sense && { pinyin: sense.pinyin, meaning: sense.label } };
  }
  return { entries, sensesFor, learnedIds, visible, receipts, snapshot, historyLookup,
    resolveSense: (id: string, origin?: ReleaseIdentity) => resolveSense(id, origin).reference };
}

const readingKey = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s’']/gu, '');

function addSense(file: CatalogFile, seed: WordEntry[], candidates: readonly ReaderSense[],
  form: string, choice: Extract<GrowthChoice, {kind:'add'}>) {
  const sameReading = (reading: string) => readingKey(reading) === readingKey(choice.pinyin);
  const duplicate = candidates.find(sense =>
    sameReading(sense.pinyin) && sense.label.toLowerCase() === choice.label.trim().toLowerCase());
  if (duplicate) return { outcome: 'linked', senseId: duplicate.senseId } as const;

  // Seed extensions retain the legacy reading and aliases. A new generated-mode meaning
  // belongs to its attested spelling and persists independently of the installed release.
  const seedWords = seed.filter(entry => entry.forms.includes(form) && sameReading(entry.pinyin));
  if (seedWords.length > 1) throw new Error('Ambiguous catalog entry for ' + form);
  const word = seedWords[0];
  const extensions = word ? file.entries.filter(entry => entry.wordId === word.wordId) :
    file.entries.filter(entry => sameReading(entry.pinyin) && entry.forms.includes(form) &&
      (seed.length > 0 || entry.forms.length === 1));
  if (extensions.length > 1) throw new Error('Ambiguous learned reading for ' + form);
  let extension = extensions[0];
  if (!extension) {
    extension = { wordId: word?.wordId ?? randomUUID(), forms: word?.forms ?? [form], pinyin: word?.pinyin ?? choice.pinyin, senses: [] };
    file.entries.push(extension);
  }
  const senseId = randomUUID();
  extension.senses.push({ senseId, label: choice.label, notes: choice.notes });
  return { outcome: 'added', senseId } as const;
}

type DecisionIdentity = { id: string; feedback: object | null };
type CatalogCommit = {
  id: string; previousDecisionId?: string; selected?: { senseId: string; release?: ReleaseIdentity }; form: string; choice: GrowthChoice;
  instantMatch: boolean; expectedHash: string; flagged: () => boolean; model: string | null; promptHash: string | null;
};
export type ReceiptObserver = (db: Store, receipt: GrowthReceipt) => void;

function seedEntries(release: LanguageRelease) {
  const seedFile = new URL('../../lookup-experiment/sense-catalog.sample.json', import.meta.url);
  return release.generated ? [] : entriesSchema.parse(JSON.parse(readFileSync(seedFile, 'utf8')));
}

// Validate an already-read snapshot without opening the writable catalog store.
export function inspectCatalog(source: unknown, release: LanguageRelease) {
  const file = fileSchema.parse(source);
  const { resolveSense } = readCatalog(file, seedEntries(release), release);
  return { file, resolveSense };
}

export function openReaderCatalog(databasePath: JournalStorage, release = openSeedRelease()) {
  const workspace = typeof databasePath !== 'string' ? databasePath : undefined;
  const path = typeof databasePath === 'string' ? databasePath + '.catalog.json' : '';
  const seed = seedEntries(release);
  let cached: { stamp: string; file: CatalogFile; view: ReturnType<typeof readCatalog> } | undefined;

  function current() {
    if (workspace) {
      if (!cached) {
        const body = workspace.db.catalog;
        const file = body ? fileSchema.parse(body) : { version: 1 as const, entries: [], receipts: [] };
        cached = { stamp: '', file, view: readCatalog(file, seed, release) };
      }
      return cached;
    }
    const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
    // Every publication is a rename. A reader in another process sees either complete snapshot.
    const stamp = stat ? [stat.ino, stat.mtimeNs, stat.size].join('/') : 'absent';
    if (!cached || cached.stamp !== stamp) {
      const file = stat ? fileSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) :
        { version: 1 as const, entries: [], receipts: [] };
      cached = { stamp, file, view: readCatalog(file, seed, release) };
    }
    return cached;
  }

  function publish(file: CatalogFile) {
    const persisted = fileSchema.parse(file);
    readCatalog(persisted, seed, release);
    if (workspace) {
      workspace.db.catalog = persisted;
      cached = undefined;
      return;
    }
    const temp = path + '.' + randomUUID() + '.tmp';
    const previous = temp + '.previous';
    try {
      writeFileSync(temp, JSON.stringify(persisted, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true });
      if (statSync(path, { throwIfNoEntry: false })) {
        // The journal write lock covers both renames. Keep the complete previous inode.
        linkSync(path, previous);
        renameSync(previous, path + '.bak');
      }
      renameSync(temp, path);
    } finally {
      if (statSync(temp, { throwIfNoEntry: false })) unlinkSync(temp);
      if (statSync(previous, { throwIfNoEntry: false })) unlinkSync(previous);
    }
    cached = undefined;
  }

  function search(query: string, limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Expected a positive dictionary search limit');
    const { view } = current();
    const needle = query.normalize().toLowerCase();
    const matches = (entry: WordEntry) => [entry.wordId, entry.pinyin, ...entry.forms,
      ...entry.senses.flatMap(s => [s.senseId, s.label])].some(value => value.normalize().toLowerCase().includes(needle));
    const annotate = (entry: WordEntry) => ({ ...entry, senses: entry.senses.map(sense => ({
      ...sense, active: !view.learnedIds.has(sense.senseId) || view.visible.has(sense.senseId),
      source: view.learnedIds.has(sense.senseId) ? 'learned' as const : 'base' as const,
    })) });
    const local = view.entries.filter(matches);
    const base = release.generated?.search(needle, limit) ?? [];
    if (release.generated && needle) {
      // A spelling search groups eligible senses by reading across both layers.
      // A substring match elsewhere must not hide the exact base reading.
      const readings = new Map<string, WordEntry>();
      for (const entry of [...base, ...local]) {
        if (!entry.forms.includes(needle)) continue;
        const reading = readings.get(entry.wordId);
        if (reading) reading.senses.push(...entry.senses);
        else readings.set(entry.wordId, { ...entry, forms: [needle], senses: [...entry.senses] });
      }
      if (readings.size) return structuredClone([...readings.values()].slice(0, limit).map(annotate));
    }
    return structuredClone([...local, ...base].slice(0, limit).map(annotate));
  }

  return {
    path, release: release.identity, search,
    readingsForSenses(ids: ReadonlySet<string>) {
      const { view } = current();
      const readings = new Map<string, { forms: string[]; pinyin: string }>();
      for (const { forms, pinyin, senses } of view.entries) {
        for (const { senseId } of senses) {
          if (ids.has(senseId)) readings.set(senseId, { forms: [...forms], pinyin });
        }
      }
      if (release.generated) {
        const base = [...ids].filter(id => !readings.has(id));
        for (const [id, reading] of release.generated.readingsForSenses(base)) readings.set(id, reading);
      }
      return readings;
    },
    summary() {
      const { file, view } = current();
      return {
        baseWords: release.generated?.wordCount ?? seed.length,
        baseSenses: release.generated?.senseCount ?? seed.reduce((count, entry) => count + entry.senses.length, 0),
        learnedWords: file.entries.length, learnedSenses: view.learnedIds.size,
      };
    },
    resolveSense: (id: string, origin?: ReleaseIdentity) => current().view.resolveSense(id, origin),
    snapshot: () => current().view.snapshot,
    historyLookup: () => current().view.historyLookup,
    entries() {
      if (release.generated) throw new Error('Use a bounded search to list generated catalog entries');
      return structuredClone(current().view.entries);
    },
    receipts: () => structuredClone(current().file.receipts),
    receipt: (id: string) => current().view.receipts.get(id),
    needsDecision(row: DecisionIdentity) {
      const receipt = current().view.receipts.get(row.id);
      return !receipt || (!!row.feedback && !receipt.flagged);
    },
    // The journal's short SQLite write lock serializes JSON publication across processes
    // and is released by the OS on exit. The observer can record the published
    // receipt under the same lock, before a concurrent flag can withdraw it.
    // Model judgment runs before acquiring it and retries against a changed inventory.
    commit(input: CatalogCommit, onPublished?: ReceiptObserver): GrowthReceipt | 'retry' {
      const db = typeof databasePath === 'string' ? openLocal(databasePath) : databasePath.db;
      try {
        if (!isUnit(db)) db.exec('PRAGMA busy_timeout=5000');
        beginWrite(db);
        const { file, view } = current();
        const flagged = input.flagged();
        const existing = view.receipts.get(input.id);
        if (existing && (!flagged || existing.flagged)) return existing;
        const next = structuredClone(file);
        function publishReceipt(receipt: GrowthReceipt) {
          publish(next);
          if (workspace) commitWrite(db);
          if (onPublished) {
            try {
              onPublished(db, receipt);
              if (!workspace) commitWrite(db);
            } catch (error) {
              // Closing the connection rolls back any unfinished observation.
              // The catalog file is already durable and must not be retried.
              if (typeof databasePath === 'string')
                console.warn('Reader decision comparison skipped', receipt.decisionId, error instanceof Error ? error.name : 'Error');
              else console.warn('Reader decision comparison skipped');
            }
          }
          return receipt;
        }
        if (existing) {
          const updated = { ...existing, flagged: true };
          next.receipts[next.receipts.findIndex(r => r.decisionId === input.id)] = updated;
          return publishReceipt(updated);
        }

        if (!flagged && view.snapshot.hash !== input.expectedHash) return 'retry';
        const { choice } = input;
        let outcome: GrowthReceipt['outcome'] = 'occurrence';
        let senseId: string | null = null;
        if (!flagged && choice.kind === 'link') {
          const historical = input.selected?.senseId === choice.senseId &&
            view.resolveSense(choice.senseId, input.selected.release).state !== 'unknown';
          if (!historical && !view.sensesFor(input.form, true).some(sense => sense.senseId === choice.senseId)) {
            throw new Error('Cannot link an unknown reader sense for this form');
          }
          outcome = 'linked';
          senseId = choice.senseId;
        } else if (!flagged && choice.kind === 'add') {
          ({ outcome, senseId } = addSense(next, seed, view.sensesFor(input.form, true), input.form, choice));
        }
        // Unversioned selected cards predate generated releases and keep their legacy provenance.
        const origin = input.selected ? input.selected.release : release.identity;
        const receipt: GrowthReceipt = { decisionId: input.id,
          ...(input.previousDecisionId && !flagged ? { previousDecisionId: input.previousDecisionId } : {}),
          ...(input.instantMatch && { instantMatch: true }),
          ...(senseId && origin && { release: origin }),
          outcome, senseId, reason: flagged ? 'Reader flagged this answer.' : choice.reason,
          flagged, judgedAt: new Date().toISOString(), model: input.model, promptHash: input.promptHash };
        next.receipts.push(receipt);
        return publishReceipt(receipt);
      } finally {
        if (!workspace) db.close();
        else if (db.isTransaction) rollbackWrite(db);
      }
    },
  };
}
export type ReaderCatalogStore = ReturnType<typeof openReaderCatalog>;
