import type { State } from '../journal.ts';
import type { JournalStorage } from '../storage/journal-storage.ts';
import type { ReaderCatalogStore } from './reader-catalog.ts';
import { readerLedger, type ReaderDecisionRow } from './reader-ledger.ts';
import { selectionSentence, type TextLookupSource } from './reader-lookup-input.ts';
import { documentsFor } from './reading.ts';

// Popup saves have no word/sentence tag. Keep this display rule independent
// of admission and practice. A Stash word already has an explicit kind.
function shortExpression(text: string) {
  return /\p{Script=Han}/u.test(text) && /^[\p{L}\p{N}·]{1,8}$/u.test(text);
}

type Origin = TextLookupSource | { kind: 'read'; documentId: string; blockId: string };
function occurrence(source: Origin, start: number, end: number) {
  const place = source.kind === 'read' ? [source.documentId, source.blockId]
    : source.kind === 'practice' ? [source.cardId, source.part]
    : source.kind === 'chat' ? [source.threadId, source.messageId] : [source.messageId];
  return JSON.stringify([source.kind, ...place, start, end]);
}

type Selection = {
  key: string; at: string; quote: string; text?: string; sentence?: string;
  passage?: { start: number; end: number; text: string };
  latest?: ReaderDecisionRow; ambiguous?: boolean;
};
export type HistoryLookup = ReaderCatalogStore['historyLookup'];
type Preview = { pinyin?: string; meaning?: string; sentence?: string };

function location(row: ReaderDecisionRow) {
  if ('blockId' in row && row.endBlockId !== row.blockId) return;
  const source = 'source' in row ? row.source : { kind: 'read' as const, documentId: row.documentId, blockId: row.blockId };
  return occurrence(source, row.result.start, row.result.end);
}

function matches(save: Selection, row: ReaderDecisionRow) {
  const { text } = row.input;
  return text.slice(row.result.start, row.result.end) === save.quote &&
    (save.text !== undefined ? save.text === text : save.sentence === selectionSentence(text, row.result));
}

// Join against this journal's decisions before aggregating by spelling or
// sense. Neither a later lookup nor a different occurrence is evidence of
// what was on screen when the learner saved this selection.
export function historyWords(state: Pick<State, 'saved' | 'annotationThreads' | 'reading'>,
  path: JournalStorage | null, historyLookup?: HistoryLookup, detail?: ReadonlySet<string>) {
  const previews: Record<string, Preview> = {};
  const selections = new Map<string, Selection[]>();
  function add(location: string, selection: Selection) {
    const group = selections.get(location) ?? [];
    group.push(selection);
    selections.set(location, group);
  }
  for (const item of state.saved) {
    const { id, message, practice, savedAt, title, source } = item;
    if (!savedAt || !shortExpression(title)) continue;
    // “Just keep this” preserves a short expression as plain text.
    if (item.kind === 'Note' && !item.detail && !item.attachmentId && !item.triage && !item.reference)
      previews['saved:' + id] = {};
    if (!message && !practice) continue;
    if (detail && !detail.has('saved:' + id)) {
      previews['saved:' + id] = {};
      continue;
    }
    const save = { key: 'saved:' + id, at: savedAt, quote: title };
    if (message) add(occurrence(message.source, message.start, message.end), { ...save, sentence: message.sentence });
    else if (practice) add(occurrence({ kind: 'practice', ...practice }, practice.start, practice.end), { ...save, text: source });
  }
  const documents = documentsFor(state.reading);
  for (const { id, anchor, capturedAt } of state.annotationThreads) {
    const { surface, ownerId, startId, endId, startOffset, endOffset, quote } = anchor;
    if (!capturedAt || surface !== 'read' || startId !== endId || !shortExpression(quote)) continue;
    const text = documents.find(doc => doc.id === ownerId)?.paragraphs.find(p => p.id === startId)?.text;
    if (text?.slice(startOffset, endOffset) !== quote) continue;
    if (detail && !detail.has('annotation:' + id)) {
      previews['annotation:' + id] = {};
      continue;
    }
    add(occurrence({ kind: 'read', documentId: ownerId, blockId: startId }, startOffset, endOffset), {
      key: 'annotation:' + id, at: capturedAt, quote, text,
      passage: { start: startOffset, end: endOffset, text },
    });
  }

  if (!selections.size) return previews;
  const lookup = historyLookup?.();
  const candidates: ReaderDecisionRow[] = [];
  if (path) for (const row of readerLedger(path).rows()) {
    if (row.previousDecisionId && !row.feedback) candidates.push(row);
    const place = location(row);
    if (!place) continue;
    const { answer } = row.result;
    for (const save of selections.get(place) ?? []) {
      if (row.completedAt > save.at || !matches(save, row)) continue;
      const prior = save.latest;
      if (!prior || row.completedAt > prior.completedAt) {
        save.latest = row;
        save.ambiguous = false;
      } else if (row.completedAt === prior.completedAt && (row.feedback || prior.feedback ||
          answer?.gloss !== prior.result.answer?.gloss || answer?.pinyin !== prior.result.answer?.pinyin)) {
        save.ambiguous = true;
      }
    }
  }
  // Resolve published rechecks only for decisions on the open row.
  const originals = new Set([...selections.values()].flat().map(save => save.latest?.id));
  const rechecks = new Map<string, ReaderDecisionRow>();
  if (lookup) for (const row of candidates) {
    if (!row.previousDecisionId || !originals.has(row.previousDecisionId)) continue;
    const receipt = lookup(row.id);
    const prior = rechecks.get(row.previousDecisionId);
    if (receipt?.previousDecisionId === row.previousDecisionId && !receipt.flagged &&
        (!prior || row.completedAt > prior.completedAt || (row.completedAt === prior.completedAt && row.id > prior.id))) {
      rechecks.set(row.previousDecisionId, row);
    }
  }
  for (const [place, saves] of selections) for (const save of saves) {
    const { key, latest, ambiguous, quote, passage } = save;
    const answer = latest?.result.answer;
    const receipt = latest && lookup?.(latest.id);
    // A wrong flag invalidates the displayed answer. Don't resurrect an older guess.
    if (!latest || answer?.span !== quote || latest.feedback || receipt?.flagged || ambiguous) {
      previews[key] = passage ? { sentence: passageExcerpt(passage) } : {};
      continue;
    }
    const check = rechecks.get(latest.id);
    const linked = check
      ? location(check) === place && check.result.answer?.span === quote && matches(save, check) && lookup?.(check.id)?.preview
      : receipt?.preview;
    previews[key] = linked || { pinyin: answer.pinyin, meaning: answer.gloss };
  }
  return previews;
}

// Imported paragraphs can have no punctuation. Bound the preview around
// the saved range even when a sentence runs for thousands of characters.
function passageExcerpt({ text, start, end }: { text: string; start: number; end: number }) {
  const left = Math.max(0, start - 90);
  const right = Math.min(text.length, end + 90);
  const excerpt = text.slice(left, right).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '…');
  return selectionSentence(excerpt, { start: start - left, end: end - left });
}
