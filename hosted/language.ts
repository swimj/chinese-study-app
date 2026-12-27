import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { ReaderSense } from '../src/reading/reader-catalog.ts';
import { describeRelease, openSeedRelease, searchWords, type LanguageRelease } from '../src/reading/reader-language.ts';

export const hostedRelease = {
  id: 'v1', digest: '0a562e35c65f1bb8bd265d5cff41d3b9d5d741b3fe07b19f4b6f970bb863ef31',
} as const;

export function hostedManifest() {
  const description = describeRelease(hostedRelease.id);
  if (description.identity.digest !== hostedRelease.digest) throw new Error('Unexpected v1 language manifest');
  return description;
}

// The release contains two independently addressable indexes. The runtime
// consumes only these entries, with no database calls inside segmentation.
type Entries = {
  forms: { form: string; ids: string[] }[];
  senses: ReaderSense[];
};

// Pin the converted data as well as the original manifests. Rows arrive in
// UTF-8 byte order, regardless of the database's default locale.
export function verifyEntries(entries: Entries) {
  const hash = createHash('sha256');
  for (const s of entries.senses)
    hash.update(JSON.stringify([s.senseId, s.senseRev, s.wordId, s.wordRev, s.pinyin, s.label, s.notes]));
  for (const row of entries.forms) hash.update(JSON.stringify([row.form, row.ids]));
  if (hash.digest('hex') !== '3e9f4ab1f48f4cb677c86c1f09988ef75cf66b0930f9b2e9c7ef915cc6cfbef9') {
    throw new Error('Incomplete or damaged language release. Run the offline migrator.');
  }
}

export async function loadEntries(db: Pool | PoolClient): Promise<Entries> {
  const args = [hostedRelease.digest];
  const { rows: senses } = await db.query<ReaderSense>(`
    select sense_id as "senseId", sense_rev as "senseRev", word_id as "wordId", word_rev as "wordRev",
           pinyin, label, notes from dictionary.senses where release_digest=$1 order by sense_id`, args);
  const { rows: forms } = await db.query<Entries['forms'][number]>(`
    select form, sense_ids as ids from dictionary.forms where release_digest=$1 order by form`, args);
  const entries = { forms, senses };
  verifyEntries(entries);
  return entries;
}

export async function openHostedRelease(pool: Pool): Promise<LanguageRelease> {
  if (process.env.JOURNAL_LANGUAGE_RELEASE === 'seed') return openSeedRelease();
  const { manifest, identity, history } = hostedManifest();
  const entries = await loadEntries(pool);
  const senses = new Map<string, ReaderSense>();
  const menus = new Map<string, readonly ReaderSense[]>();
  const spellings = new Map<string, string[]>();
  for (const sense of entries.senses) {
    if (sense.notes) Object.freeze(sense.notes);
    senses.set(sense.senseId, Object.freeze(sense));
  }
  for (const { form, ids } of entries.forms) {
    const menu = ids.map(id => {
      const sense = senses.get(id);
      if (!sense) throw new Error('Missing dictionary sense');
      if (!spellings.has(id)) spellings.set(id, []);
      spellings.get(id)!.push(form);
      return sense;
    });
    menus.set(form, Object.freeze(menu));
  }

  const sensesFor = (form: string) => menus.get(form) ?? [];
  return { identity, close() {}, generated: {
    dictionary: { byForm: new Map(), maxLength: manifest.lexCut.maximumLength, hasForm: form => menus.has(form) },
    lexDigest: manifest.binaries['lex.sqlite'].sha256, resolveHistorical: history,
    wordCount: manifest.counts.words, senseCount: manifest.counts.senses,
    sensesFor, senseById: id => senses.get(id),
    readingsForSenses(ids) {
      const readings = new Map<string, { forms: string[]; pinyin: string }>();
      for (const id of ids) {
        const forms = spellings.get(id);
        if (forms) readings.set(id, { forms: [...forms], pinyin: senses.get(id)!.pinyin });
      }
      return readings;
    },
    search(query, limit) {
      return searchWords(query, limit, sensesFor, function* () {
        for (const [form, menu] of menus) {
          if (menu.length && (form.includes(query) || menu.some(s => s.wordId.includes(query) ||
            s.senseId.includes(query) || s.label.toLowerCase().includes(query) || s.pinyin.toLowerCase().includes(query))))
            yield form;
        }
      });
    },
  } };
}
