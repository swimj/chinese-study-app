import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ReaderSense } from '../reading/reader-catalog.ts';
import { JournalConflict } from '../reading/annotations.ts';

const id = z.string().uuid();
export const addWordAction = z.object({
  type: z.literal('addWord'),
  id,
  text: z.string().trim().min(1).max(320),
  context: z.string().trim().max(2000).optional(),
});
export const clarifyWordAction = z.object({
  type: z.literal('clarifyWord'),
  id,
  intakeId: id,
  reply: z.string().trim().min(1).max(1000),
});
export const retryWordAction = z.object({ type: z.literal('retryWord'), id, intakeId: id });

export const switchWordSenseAction = z.object({
  type: z.literal('switchWordSense'), id, intakeId: id, senseId: z.string().trim().min(1).max(320),
});

const alternative = z.object({ senseId: z.string(), example: z.string(), translation: z.string() });
const wordSchema = z.object({
  /** A supplied sense ID, "new" for growth, or "occurrence" for this save alone. */
  sense: z.string(),
  alternative: alternative.nullable(),
  title: z.string(),
  pinyin: z.string(),
  meaning: z.string(),
  example: z.string(),
  translation: z.string(),
  reuseId: z.string().nullable(),
});
export const wordDecisionSchema = z.union([
  z.object({
    kind: z.literal('ready'),
    words: z.array(wordSchema),
    /** What the expression means where the learner met it, and its register, for the learner to read first. */
    explanation: z.string(),
    /** Whether a reply to a clarification explicitly asked to save, learn or practice it. */
    saveRequested: z.boolean(),
  }),
  z.object({ kind: z.literal('clarify'), question: z.string(), suggestions: z.array(z.string()) }),
]);
export type WordDecision = z.infer<typeof wordDecisionSchema>;
export type WordContent = Omit<z.infer<typeof wordSchema>, 'title' | 'reuseId' | 'sense' | 'alternative'>;
type Switch = WordContent & { senseId: string };
type SensesFor = (title: string) => readonly ReaderSense[];

/** Present only on words prepared with dictionary evidence. The word fields
 * cache the last available reading and gloss for unavailable releases. */
type DictionaryWord = {
  intakeId: string;
  explanation: string;
  senseId: string | null;
  pending?: true;
  alternative?: Switch;
};
/**
 * ask: the learner brought the item in to find out about it; a judgment decides
 * whether it is also taught. save: they explicitly asked to keep or learn it. Both intents go to admission. Intakes from before this distinction are saves.
 */
export type IntakeIntent = 'ask' | 'save';
export type SavedWordItem = { savedAt?: string; id: string; kind: string; title: string; detail: string; source: string; word?: WordContent; dictionary?: DictionaryWord };
type Exchange = { question: string; suggestions: string[]; reply: string };
export type WordIntake = {
  id: string;
  text: string;
  context?: string;
  /** The original capture also identifies the learner action for withdrawal ordering. */
  externalNoteId?: string;
  status: 'pending' | 'ready' | 'clarify' | 'failed';
  intent?: IntakeIntent;
  history: Exchange[];
  /** The earliest reply that could have explicitly asked to save the clarified form. */
  firstClarificationId?: string;
  question?: string;
  suggestions?: string[];
  savedIds?: string[];
  switchTo?: Switch;
  error?: string;
  // Identifies this generation across retries, replies and server instances.
  requestId: string;
};
export type WordRequest = Pick<WordIntake, 'text' | 'context' | 'history'> & {
  localWords: { id: string; title: string; detail: string; senseId?: string }[];
  senses: { title: string; senseId: string; pinyin: string; label: string; notes?: readonly string[] }[];
};

function matchingWords(saved: SavedWordItem[], title: string) {
  return saved.filter((item) => item.kind === 'Word' && item.title === title && item.detail.trim());
}

// A plain save command can arrive as context from free input.
function bare({ text, context }: Pick<WordIntake, 'text' | 'context'>) {
  return !context || context.trim().replace(/^(?:(?:please )?(?:save|keep|learn|study|practice)\s+|收藏|记住)/iu, '') === text;
}

/** Only short-circuit the tutor when the previous choice can be confirmed
 * or shown with a usable alternative. Ask locally for an unresolved repeat. */
export function reusableWord(saved: SavedWordItem[], intake: WordIntake, sensesFor: SensesFor) {
  if (intake.history.length) return;
  const { text, context } = intake;
  const existing = matchingWords(saved, text);
  if (existing.length !== 1 || !existing[0].word) return;
  const item = existing[0];
  const link = item.dictionary;
  if (!link || !bare(intake)) return !context || context === item.source ? { item } : undefined;
  const senses = sensesFor(text);
  const option = link.alternative && switchOption(text, link.alternative, sensesFor);
  if (link.senseId && senses.some(s => s.senseId === link.senseId) && (option || senses.length === 1))
    return { item, option };
  if (!link.senseId && !senses.length && (link.pending || item.source === text)) return { item };
  const question: WordDecision = { kind: 'clarify',
    question: 'Which use of ' + text + ' did you mean? You can also send the sentence where you saw it.',
    suggestions: senses.slice(0, 4).map(s => s.pinyin + ' · ' + s.label) };
  return { question };
}

export function reuseWord(intake: WordIntake, item: SavedWordItem, option?: Switch) {
  intake.status = 'ready';
  intake.savedIds = [item.id];
  if (option) intake.switchTo = option;
}

/**
 * Starts an intake. An existing word is reused at once only for an explicit save;
 * an ask always goes to the tutor, which explains it first.
 */
export function addWord(
  intakes: WordIntake[], saved: SavedWordItem[], action: z.infer<typeof addWordAction>, intent: IntakeIntent,
  source: { externalNoteId: string } | { sensesFor: SensesFor },
) {
  const { id, text, context } = action;
  // Routed words finish in the worker, including admission for reused words.
  const externalNoteId = 'externalNoteId' in source ? source.externalNoteId : undefined;
  const intake: WordIntake = {
    id,
    text,
    context,
    intent,
    ...(externalNoteId && { externalNoteId }),
    status: 'pending',
    history: [],
    requestId: id,
  };
  if ('sensesFor' in source && intent === 'save') {
    const reuse = reusableWord(saved, intake, source.sensesFor);
    if (reuse?.item) reuseWord(intake, reuse.item, reuse.option);
  }
  intakes.push(intake);
}

export function resumeWord(
  intakes: WordIntake[],
  action: z.infer<typeof clarifyWordAction | typeof retryWordAction>,
) {
  const item = intakes.find((item) => item.id === action.intakeId);
  if (!item) throw new JournalConflict('This word request is unavailable.');
  if (action.type === 'clarifyWord') {
    if (item.status !== 'clarify' || !item.question)
      throw new JournalConflict('This word no longer needs a reply.');
    if (!item.history.length) item.firstClarificationId = action.id;
    item.history.push({ question: item.question, suggestions: item.suggestions ?? [], reply: action.reply });
  } else if (item.status !== 'failed') {
    throw new JournalConflict('This word is no longer waiting for a retry.');
  }
  delete item.question;
  delete item.suggestions;
  delete item.error;
  item.status = 'pending';
  item.requestId = action.id;
}

export function wordRequest(intake: WordIntake, saved: SavedWordItem[], sensesFor: SensesFor): WordRequest {
  const { text, context, history } = intake;
  const evidence = [
    text,
    context,
    ...history.flatMap((exchange) => [...exchange.suggestions, exchange.reply]),
  ].join(' ');
  const localWords = saved
    .filter((item) => item.kind === 'Word' && item.detail.trim() && evidence.includes(item.title))
    .map(({ id, title, detail, dictionary }) => ({ id, title, detail, senseId: dictionary?.senseId ?? undefined }));
  // A clarification can select a compound, several expressions or a corrected spelling.
  const titles = new Set([text]);
  for (const { suggestions, reply } of history) {
    for (const value of [...suggestions, reply]) {
      for (const form of value.match(/\p{Script=Han}+/gu) ?? []) titles.add(form);
    }
  }
  const senses = [...titles].flatMap(title => sensesFor(title).map(({ senseId, pinyin, label, notes }) =>
    ({ title, senseId, pinyin, label, notes })));
  return { text, context, history, localWords, senses };
}

/** Resolve references against exactly the menu the tutor saw, before admission.
 * In particular, another spelling's valid ID is never a valid answer here. */
export function resolveWordDecision(request: WordRequest, decision: WordDecision): WordDecision {
  if (decision.kind !== 'ready') return decision;
  const words = decision.words.map(w => {
    const offered = (id: string) => request.senses.find(s => s.title === w.title && s.senseId === id);
    const sense = offered(w.sense);
    if (!sense && w.sense !== 'new' && w.sense !== 'occurrence') throw new Error('Unknown word sense');
    if (w.alternative && (!sense || w.sense === w.alternative.senseId || !offered(w.alternative.senseId) ||
        !w.alternative.example.includes(w.title) || !w.alternative.translation.trim()))
      throw new Error('Invalid alternative sense');
    if (w.reuseId && !request.localWords.some(item => item.id === w.reuseId && item.title === w.title))
      throw new Error('Invalid local word reference');
    return sense ? { ...w, meaning: sense.label, pinyin: sense.pinyin } : w;
  });
  return { ...decision, words };
}

function detailOf(word: WordContent) {
  return word.pinyin + ' · ' + word.meaning + '\n' + word.example + ' ' + word.translation;
}

function switchOption(title: string, option: z.infer<typeof alternative>, sensesFor: SensesFor): Switch | undefined {
  const sense = sensesFor(title).find(s => s.senseId === option.senseId);
  if (sense) return { ...option, pinyin: sense.pinyin, meaning: sense.label };
}

/** Refresh the practice and display cache against this learner's active release. */
export function refreshSavedWords(saved: SavedWordItem[], sensesFor: SensesFor) {
  let changed = false;
  for (const item of saved) {
    const link = item.dictionary;
    if (!link?.senseId || !item.word) continue;
    const sense = sensesFor(item.title).find(s => s.senseId === link.senseId);
    if (sense && (item.word.pinyin !== sense.pinyin || item.word.meaning !== sense.label)) {
      item.word = { ...item.word, pinyin: sense.pinyin, meaning: sense.label };
      item.detail = detailOf(item.word);
      changed = true;
    }
  }
  return changed;
}

/** Whether a ready decision still needs the learner to choose among expressions. */
export function needsChoice(intake: Pick<WordIntake, 'history' | 'text'>, decision: WordDecision) {
  return decision.kind === 'ready' && !intake.history.length && (decision.words.length !== 1 || decision.words[0].title !== intake.text);
}

/** Whether this intake is an explicit save: the learner's submission, or a reply to a clarification, asked to keep it. */
export function isExplicitSave(intake: Pick<WordIntake, 'intent' | 'history'>, decision?: WordDecision) {
  return intake.intent !== 'ask' || (!!intake.history.length && decision?.kind === 'ready' && decision.saveRequested);
}

/** A reused word's explanation, from what was prepared when it was first saved. */
export function describeSaved(item: SavedWordItem) {
  const w = item.word;
  if (item.dictionary?.senseId && w)
    return `${item.title} (${w.pinyin}) means “${w.meaning.replace(/\.$/, '')}”.\n${w.example} ${w.translation}`;
  return w ? `${item.title} (${w.pinyin}): ${w.meaning}\n${w.example} ${w.translation}` : `${item.title}: ${item.detail}`;
}

/** The tutor's reply to a finished intake: the explanation first, then one line on practice only if admitted. */
export function intakeReply(explanation: string, admittedTitles: string[]) {
  const text = explanation.trim();
  if (!text) throw new Error('An intake reply needs its explanation');
  return admittedTitles.length ? text + '\n\nI’ll also bring ' + admittedTitles.join('、') + ' into practice.' : text;
}

export function finishWord(intake: WordIntake, saved: SavedWordItem[], decision: WordDecision, sensesFor: SensesFor) {
  if (decision.kind === 'clarify') {
    if (
      !decision.question.trim() ||
      decision.suggestions.length > 5 ||
      decision.suggestions.some((s) => !s.trim() || s.length > 1000)
    )
      throw new Error('Incomplete word clarification');
    intake.status = 'clarify';
    intake.question = decision.question.trim();
    intake.suggestions = [...new Set(decision.suggestions)];
    return;
  }
  if (!decision.words.length || decision.words.length > 6)
    throw new Error('Invalid number of lexical targets');
  if (!decision.explanation.trim()) throw new Error('A ready word needs its explanation');
  for (const w of decision.words) {
    if (
      ![w.title, w.pinyin, w.meaning, w.example, w.translation].every((field) => field.trim()) ||
      !w.example.includes(w.title) ||
      !/\p{Script=Han}/u.test(w.title)
    )
      throw new Error('Incomplete contextual word');
    if (w.sense !== 'new' && w.sense !== 'occurrence' && !sensesFor(w.title).some(s => s.senseId === w.sense))
      throw new Error('The chosen sense is no longer available');
  }
  if (needsChoice(intake, decision)) {
    const suggestions = [...new Set(decision.words.map((w) => w.title))];
    if (suggestions.length > 1) suggestions.push(suggestions.join(' + '));
    intake.status = 'clarify';
    intake.question = 'Which expression in “' + intake.text + '” do you mean?';
    intake.suggestions = suggestions;
    return;
  }
  const savedIds = new Set<string>();
  for (const { title, reuseId, sense, alternative, ...word } of decision.words) {
    const detail = detailOf(word);
    const senseId = sense === 'new' || sense === 'occurrence' ? null : sense;
    const source = intake.context || intake.text;
    const matches = matchingWords(saved, title);
    // A concurrent intake can finish during admission. Match on its actual
    // current sense, even when the tutor supplied an older reuse suggestion.
    const previous = matches.find(item => senseId && item.dictionary?.senseId === senseId) ??
      matches.find(item => (!item.dictionary || !senseId && !item.dictionary.senseId &&
        (item.source === source || sense === 'new' && item.dictionary.pending && item.id === reuseId)) &&
        (item.id === reuseId || item.detail === detail));
    const option = alternative && switchOption(title, alternative, sensesFor);
    const item = previous ?? {
      id: randomUUID(), kind: 'Word', savedAt: new Date().toISOString(), title, detail, source, word,
      dictionary: { intakeId: intake.id, explanation: decision.explanation, senseId,
        ...(sense === 'new' && { pending: true as const }) },
    };
    if (!previous) saved.push(item);
    else previous.word ??= word;
    if (item.dictionary && option) item.dictionary.alternative = option;
    if (item.dictionary && option && decision.words.length === 1 && bare(intake) && !intake.history.length)
      intake.switchTo = option;
    savedIds.add(item.id);
  }
  intake.savedIds = [...savedIds];
  intake.status = 'ready';
}

export function switchWordSense(intakes: WordIntake[], saved: SavedWordItem[],
  action: z.infer<typeof switchWordSenseAction>, sensesFor: SensesFor) {
  const intake = intakes.find(i => i.id === action.intakeId);
  const item = saved.find(w => w.id === intake?.savedIds?.[0]);
  const option = intake?.switchTo;
  const chosen = item && option && switchOption(item.title, option, sensesFor);
  if (!intake || !item?.word || !item.dictionary?.senseId || !chosen || chosen.senseId !== action.senseId ||
      item.dictionary.senseId === chosen.senseId)
    throw new JournalConflict('This choice has changed. Reopen the word in History.');
  const other = matchingWords(saved, item.title).find(w => w.dictionary?.senseId === chosen.senseId);
  delete intake.switchTo;
  if (other) {
    intake.savedIds = [other.id];
    return other;
  }
  for (const request of intakes) if (request.savedIds?.includes(item.id)) delete request.switchTo;
  const { senseId, ...word } = chosen;
  item.dictionary.alternative = { ...item.word, senseId: item.dictionary.senseId };
  item.dictionary.senseId = senseId;
  item.word = word;
  item.detail = detailOf(word);
  item.dictionary.explanation = describeSaved(item);
  return item;
}

export class OfflineWordUnavailable extends Error {}
