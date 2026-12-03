// Derived from the reader's immutable decisions and their current feedback.
import { statSync } from 'node:fs';
import { readerLedger, type ReaderDecisionRow } from './reader-ledger.ts';
import type { PracticeLookupSource } from './reader-lookup-input.ts';

export type LookupEncounter = {
  form: string; acceptedSenseId: string | null; count: number; readingCount: number; practiceCardCount?: number;
  firstAt: string; lastAt: string; sentence: string; pinyin: string; gloss: string;
} & ({ documentId: string } | { source: PracticeLookupSource });

type SourceCounts = Pick<LookupEncounter, 'readingCount' | 'practiceCardCount'>;

export function distinctLookupSources({ readingCount, practiceCardCount = 0 }: SourceCounts) {
  return readingCount + practiceCardCount;
}

export function describeLookupSources({ readingCount, practiceCardCount = 0 }: SourceCounts) {
  return [
    readingCount && (readingCount === 1 ? 'one reading' : readingCount + ' readings'),
    practiceCardCount && (practiceCardCount === 1 ? 'one practice card' : practiceCardCount + ' practice cards'),
  ].filter(Boolean).join(' and ');
}

/** The sense and source a lesson teaches. Its later recalls keep that meaning. */
export type ReadingSense = Pick<LookupEncounter, 'acceptedSenseId' | 'pinyin' | 'gloss' | 'sentence'> & { source?: PracticeLookupSource };

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

function encounteredSentence(row: ReaderDecisionRow) {
  const { start, end } = row.result;
  const segments = sentences.segment(row.input.text);
  const first = segments.containing(start);
  const last = segments.containing(end - 1);
  if (!first || !last) throw new Error('Lookup answer outside its passage: ' + row.id);
  return row.input.text.slice(first.index, last.index + last.segment.length).trim();
}

/** Each gesture contributes its latest unflagged answer, including a correction
 * to the span or sense. Failed and flagged rechecks leave an earlier valid
 * answer in place. The time of the encounter is the time of the original tap. */
export function lookupEncounters(path: string): LookupEncounter[] {
  const gestures: ReaderDecisionRow[] = [];
  const rechecks = new Map<string, ReaderDecisionRow[]>();
  for (const row of readerLedger(path).rows()) {
    if (row.previousDecisionId) {
      const children = rechecks.get(row.previousDecisionId) ?? [];
      children.push(row);
      rechecks.set(row.previousDecisionId, children);
    } else if (row.trigger !== 'check_in_context') {
      gestures.push(row);
    }
  }

  const groups = new Map<string, { readings: Set<string>; cards: Set<string>; evidence: LookupEncounter }>();
  // Update the sample in gesture order so it always comes from the latest tap.
  gestures.sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
  for (const gesture of gestures) {
    const pending = [...(rechecks.get(gesture.id) ?? [])];
    let latest: ReaderDecisionRow | undefined;
    while (pending.length) {
      const row = pending.pop()!;
      pending.push(...(rechecks.get(row.id) ?? []));
      if (!row.result.answer || row.feedback) continue;
      if (!latest || row.completedAt > latest.completedAt ||
        (row.completedAt === latest.completedAt && row.id > latest.id)) latest = row;
    }
    const row = latest ?? gesture;
    const { answer, evidence } = row.result;
    if (!answer || row.feedback) continue;
    const acceptedSenseId = 'selectedSenseId' in evidence && typeof evidence.selectedSenseId === 'string'
      ? evidence.selectedSenseId : null;
    const key = JSON.stringify([answer.span, acceptedSenseId]);
    const prior = groups.get(key);
    const readings = prior?.readings ?? new Set<string>();
    const cards = prior?.cards ?? new Set<string>();
    if ('source' in gesture) cards.add(gesture.source.cardId);
    else readings.add(gesture.documentId);
    groups.set(key, { readings, cards, evidence: {
      form: answer.span, acceptedSenseId,
      count: (prior?.evidence.count ?? 0) + 1, readingCount: readings.size,
      ...(cards.size > 0 && { practiceCardCount: cards.size }),
      firstAt: prior?.evidence.firstAt ?? gesture.startedAt, lastAt: gesture.startedAt,
      ...('source' in gesture ? { source: gesture.source } : { documentId: gesture.documentId }),
      sentence: encounteredSentence(row), pinyin: answer.pinyin, gloss: answer.gloss,
    } });
  }
  return Array.from(groups.values(), group => group.evidence);
}

/** Published decisions and feedback are immutable directory entries. Share the
 * aggregate across card selections until a lookup or flag changes the directory. */
export function readingEvidence(path: string) {
  const directory = readerLedger(path).directory;
  let cached: { modified?: bigint; encounters: LookupEncounter[] } | undefined;
  return () => {
    const modified = statSync(directory, { throwIfNoEntry: false, bigint: true })?.mtimeNs;
    if (!cached || cached.modified !== modified) cached = { modified, encounters: lookupEncounters(path) };
    return cached.encounters;
  };
}
