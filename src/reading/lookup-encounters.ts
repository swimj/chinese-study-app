import type { JournalStorage } from '../storage/journal-storage.ts';
// Derived from the reader's immutable decisions and their current feedback.
import { statSync } from 'node:fs';
import { readerLedger, type ReaderDecisionRow } from './reader-ledger.ts';
import type { TextLookupSource } from './reader-lookup-input.ts';

type EncounterSource = { documentId: string } | { source: TextLookupSource };

export type LookupEncounter = {
  form: string; acceptedSenseId: string | null; count: number; readingCount: number; practiceCardCount?: number;
  messageCount?: number;
  firstAt: string; lastAt: string; sentence: string; pinyin: string; gloss: string;
  /** UTF-16 start in the sentence when the spelling occurs more than once. */
  contextStart?: number;
} & EncounterSource;

export function lookupSourceView(source?: TextLookupSource) {
  if (source) return { kind: source.kind, part: source.kind === 'practice' ? source.part : undefined };
}

// A reading can connect a save to a lookup. Other local keys only link
// records inside the Journal, including during later admission reviews.
export function lookupView(l: LookupEncounter) {
  return {
    count: l.count, readingCount: l.readingCount, practiceCardCount: l.practiceCardCount, messageCount: l.messageCount,
    firstAt: l.firstAt, lastAt: l.lastAt, sentence: l.sentence, contextStart: l.contextStart,
    pinyin: l.pinyin, gloss: l.gloss,
    ...('source' in l ? { source: lookupSourceView(l.source) } : { documentId: l.documentId }),
  };
}

type SourceCounts = Pick<LookupEncounter, 'readingCount' | 'practiceCardCount' | 'messageCount'>;

export function distinctLookupSources({ readingCount, practiceCardCount = 0, messageCount = 0 }: SourceCounts) {
  return readingCount + practiceCardCount + messageCount;
}

const sourceList = new Intl.ListFormat('en');

export function describeLookupSources({ readingCount, practiceCardCount = 0, messageCount = 0 }: SourceCounts) {
  const sources = [];
  if (readingCount) sources.push(readingCount === 1 ? 'one reading' : readingCount + ' readings');
  if (practiceCardCount) sources.push(practiceCardCount === 1 ? 'one practice card' : practiceCardCount + ' practice cards');
  if (messageCount) sources.push(messageCount === 1 ? 'one message' : messageCount + ' messages');
  return sourceList.format(sources);
}

/** The sense and source a lesson teaches. Its later recalls keep that meaning. */
export type ReadingSense = Pick<LookupEncounter, 'acceptedSenseId' | 'pinyin' | 'gloss' | 'sentence' | 'contextStart'> & { source?: TextLookupSource };

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });

// Check pronunciation even when the note spaces syllables or uses numbered tones.
const unaccent = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/(?<=[a-z])[1-5]/g, '');

export type ReadSource = { text?: string; start?: number };

// A brand or a stray English word can be part of Mandarin prose. Count a
// foreign word as a unit so its spelling alone cannot outweigh a short line.
function mainlyMandarin(text: string) {
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const other = text.replace(/\p{Script=Han}/gu, ' ').match(/\p{L}+/gu)?.length ?? 0;
  return other <= 1 || han > 2 * other;
}

export function sentenceFor(form: string, meaning: string, pinyin: string | undefined, sources: ReadSource[]) {
  const reading = unaccent(pinyin ?? '').replace(/[^a-z]/g, '');
  const pronunciation = reading && new RegExp("\\b" + [...reading].join("[\\s'’-]*") + "\\b");
  const gloss = meaning.toLowerCase().replace(/[.!?。！？]+$/u, '');
  for (const { text: source, start } of sources) {
    if (!source) continue;
    for (const { segment, index } of sentences.segment(source)) {
      const text = segment.trim();
      const ambiguous = text.indexOf(form) !== text.lastIndexOf(form);
      if (ambiguous && start === undefined) continue;
      const at = start === undefined ? text.indexOf(form) : start - index - (segment.length - segment.trimStart().length);
      // Explanations and save commands may name the word in isolation.
      if (at < 0 || !text.startsWith(form, at) || !mainlyMandarin(text) || !/\p{Script=Han}/u.test(text.replaceAll(form, ''))) continue;
      const command = text.replace(/[\s。！]/gu, '');
      if (command === '记住' + form || command === '收藏' + form) continue;
      // A definition or pronunciation can appear inline on a prior practice card.
      const after = text.slice(at + form.length);
      if (/^[”」』"']?\s*(?:这个词|这个字)?(?:在这里|这里)?(?:的意思是|意为|是指|指的是|读作|读音是|用来表示|表示的是)/u.test(after)) continue;
      if ((gloss && text.toLowerCase().includes(gloss)) || (pronunciation && pronunciation.test(unaccent(text))) ||
          /^\s*(?:[（(][^）)]*\p{Script=Latin}|(?:[=:：]|[—–])\s*\p{Script=Latin}|means\b)/iu.test(after)) continue;
      return { context: text, ...(ambiguous && { contextStart: at }) };
    }
  }
}

function encounteredSentence(row: ReaderDecisionRow, form: string) {
  const { start, end } = row.result;
  const segments = sentences.segment(row.input.text);
  const first = segments.containing(start);
  const last = segments.containing(end - 1);
  if (!first || !last) throw new Error('Lookup answer outside its passage: ' + row.id);
  const excerpt = row.input.text.slice(first.index, last.index + last.segment.length);
  const sentence = excerpt.trim();
  const contextStart = start - first.index - (excerpt.length - excerpt.trimStart().length);
  const repeated = sentence.indexOf(form) !== sentence.lastIndexOf(form);
  return { sentence, ...(repeated && sentence.startsWith(form, contextStart) && { contextStart }) };
}

type Occurrence = { form: string; acceptedSenseId: string | null; at: string; sentence: string; contextStart?: number;
  pinyin: string; gloss: string } & EncounterSource;
type Group = { readings: Set<string>; cards: Set<string>; messages: Set<string>; evidence: LookupEncounter; hasSentence: boolean };

function collect(groups: Map<string, Group>, key: string, hit: Occurrence, retainSentence = false) {
  const prior = groups.get(key);
  const readings = prior?.readings ?? new Set<string>();
  const cards = prior?.cards ?? new Set<string>();
  const messages = prior?.messages ?? new Set<string>();
  if ('documentId' in hit) readings.add(hit.documentId);
  else if (hit.source.kind === 'practice') cards.add(hit.source.cardId);
  else {
    const source = hit.source;
    // Each message contributes one source per sense, including within a single conversation.
    const identity = source.kind === 'chat' ? [source.kind, source.threadId, source.messageId] : [source.kind, source.messageId];
    messages.add(JSON.stringify(identity));
  }
  const { at, ...sample } = hit;
  // For recognition the last tap supplies recency; a bare-word tap can keep
  // the previous usable sample of this sense, including its original source.
  const usable = retainSentence && !!sentenceFor(hit.form, hit.gloss, hit.pinyin, [{ text: hit.sentence, start: hit.contextStart }]);
  const keepPrior = !usable && prior?.hasSentence;
  groups.set(key, { readings, cards, messages, hasSentence: usable || !!keepPrior, evidence: { ...(keepPrior ? prior.evidence : sample),
    count: (prior?.evidence.count ?? 0) + 1, readingCount: readings.size,
    ...(cards.size > 0 && { practiceCardCount: cards.size }),
    ...(messages.size > 0 && { messageCount: messages.size }),
    firstAt: prior?.evidence.firstAt ?? at, lastAt: at,
  } });
}

/** Each gesture contributes its latest unflagged answer, including a correction
 * to the span or sense. Failed and flagged rechecks leave an earlier valid
 * answer in place. The time of the encounter is the time of the original tap. */
export function collectLookups(rows: Iterable<ReaderDecisionRow>, includeRead: boolean) {
  const samples = new Map<string, string>();
  const gestures: ReaderDecisionRow[] = [];
  const rechecks = new Map<string, ReaderDecisionRow[]>();
  for (const row of rows) {
    if (row.previousDecisionId) {
      const children = rechecks.get(row.previousDecisionId) ?? [];
      children.push(row);
      rechecks.set(row.previousDecisionId, children);
    } else if (row.trigger !== 'check_in_context') {
      gestures.push(row);
    }
  }

  const groups = new Map<string, Group>();
  const readGroups = new Map<string, Group>();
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
    const hit: Occurrence = { form: answer.span, acceptedSenseId, at: gesture.startedAt,
      ...('source' in gesture ? { source: gesture.source } : { documentId: gesture.documentId }),
      ...encounteredSentence(row, answer.span), pinyin: answer.pinyin, gloss: answer.gloss };
    if (includeRead) samples.set(sampleKey(hit), row.id);
    collect(groups, key, hit);
    if (includeRead) {
      // Contextual answers without a catalog ID can describe unrelated senses.
      const readKey = acceptedSenseId ? key : JSON.stringify([hit.form, null, hit.pinyin, hit.gloss]);
      collect(readGroups, readKey, hit, true);
    }
  }
  return { samples, encounters: Array.from(groups.values(), group => group.evidence),
    read: Array.from(readGroups.values(), group => group.evidence) };
}

export function lookupEncounters(path: JournalStorage): LookupEncounter[] {
  return collectLookups(readerLedger(path).rows(), false).encounters;
}

// The newest lookup may replace the representative sentence without
// invalidating the older example used to prepare a card.
function sampleKey(hit: Occurrence | LookupEncounter) {
  return JSON.stringify([hit.form, hit.acceptedSenseId, hit.gloss, hit.pinyin, hit.sentence,
    'source' in hit ? hit.source : hit.documentId]);
}

/** Published decisions and feedback are immutable directory entries. Share the
 * aggregate across card selections until a lookup or flag changes the directory. */
export function readingEvidence(path: JournalStorage) {
  const directory = readerLedger(path).directory;
  let cached: { modified?: bigint } & ReturnType<typeof collectLookups> | undefined;
  function evidence() {
    const modified = typeof path !== 'string' ? path.lookupRevision : statSync(directory, { throwIfNoEntry: false, bigint: true })?.mtimeNs;
    if (!cached || cached.modified !== modified) cached = { modified, ...collectLookups(readerLedger(path).rows(), true) };
    return cached;
  }
  const read = (use: 'encounters' | 'read' = 'encounters') => evidence()[use];
  read.supports = (sample: LookupEncounter) => evidence().samples.has(sampleKey(sample));
  read.decisionId = (sample: LookupEncounter) => evidence().samples.get(sampleKey(sample));
  return read;
}
