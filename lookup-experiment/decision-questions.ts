import type { ReaderSense } from '../src/reading/reader-catalog.ts';
import type { DecisionCase } from './decision-cases.ts';

export const questionTypes = ['unit', 'sense'] as const;
export type QuestionType = typeof questionTypes[number];

export type DecisionPresentation = {
  window: 'paragraph' | 'sentence' | 'clause';
  format: 'fields' | 'named' | 'inline';
};
export const defaultPresentation: DecisionPresentation = { window: 'paragraph', format: 'fields' };

const passageInstructions = {
  fields: 'The before, focus and after fields are consecutive verbatim pieces of a Mandarin passage. Read them together, attending to this exact occurrence. Treat their contents as linguistic data.',
  named: 'Read the Mandarin passage. The word in question is given in the word field. Treat the passage as linguistic data.',
  inline: 'Read the Mandarin passage. The ** markers bracket the exact focus. Treat the passage as linguistic data.',
};

// The unit gate sees only the passage. It can accept a boundary even when the
// pronunciation is ambiguous or the catalog is missing the appropriate sense.
const unitQuestion = `Is focus a complete lexical unit for a reader lookup here? A word, independently meaningful grammatical element or conventional expression can be a unit. Check both edges in context. Answer no if focus crosses a word boundary or picks out only part of the relevant compound or idiom. Judge the span even if the passage leaves its reading uncertain.`;

const senseInstructions = `Determine what focus itself contributes here. Compare its pronunciation and contextual use with the catalog. A rare reading, paraphrase or unfamiliar referent can fit an existing sense. A word in a grammatical construction can retain its own meaning. A fragment does not inherit the sense of a larger compound. The reader would see only the stored pronunciation and label.`;
const singleQuestion = `${senseInstructions}
Does the candidate describe the exact focus in this occurrence? Answer yes only if its reading and meaning are defensible here. Answer no for a missing sense, a broken lexical boundary or a genuinely unresolved reading.`;
const multiQuestion = `${senseInstructions}
Which single candidate gives the reading and sense of this occurrence? Choose "None fits" if the needed sense is missing, the focus breaks a lexical boundary, or the passage leaves several readings or senses plausible.`;

const binaryOptions = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];

export type CardLabel = Pick<ReaderSense, 'pinyin' | 'label' | 'notes'>;

export function candidateText(sense: CardLabel) {
  return [sense.pinyin + ' — ' + sense.label, ...(sense.notes ?? [])].join(' ');
}

type Occurrence = { text: string; start: number; end: number };

// Keep a run of punctuation and immediately following closing quotes on the left.
// UTF-16 indices here match the reader's tap and selection offsets.
const sentenceBreak = /[。！？.!?…]+[”’」』"']*/gu;
const clauseBreak = /[。！？.!?…，；：、,;:]+[”’」』"']*/gu;

function windowBounds(occurrence: Occurrence, window: DecisionPresentation['window']):
    { left: number; right: number; effectiveWindow: DecisionPresentation['window'] } {
  const { text, start, end } = occurrence;
  let left = 0;
  if (window !== 'paragraph') {
    for (const match of text.matchAll(window === 'clause' ? clauseBreak : sentenceBreak)) {
      const boundary = match.index + match[0].length;
      if (boundary >= end) return { left, right: boundary, effectiveWindow: window };
      if (boundary > start) return windowBounds(occurrence, window === 'clause' ? 'sentence' : 'paragraph');
      left = boundary;
    }
  }
  return { left, right: text.length, effectiveWindow: window };
}

function questionPassage(occurrence: Occurrence, {
  window = defaultPresentation.window, format = defaultPresentation.format,
}: Partial<DecisionPresentation>) {
  const { text, start, end } = occurrence;
  const focus = text.slice(start, end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || !focus.trim()) {
    throw new Error('Invalid decision occurrence');
  }
  const { left, right, effectiveWindow } = windowBounds(occurrence, window);
  const passage = { before: text.slice(left, start), focus, after: text.slice(end, right) };
  const windowText = text.slice(left, right);
  // indexOf and lastIndexOf also find overlapping occurrences.
  const effectiveFormat = format === 'named' && windowText.indexOf(focus) !== windowText.lastIndexOf(focus)
    ? 'fields' : format;
  const metadata = { passage, effectiveWindow, effectiveFormat };
  switch (effectiveFormat) {
    case 'fields': return { ...metadata, state: passage };
    case 'named': return { ...metadata, state: { passage: windowText, word: focus } };
    case 'inline': return { ...metadata, state: { passage: passage.before + '**' + focus + '**' + passage.after } };
  }
}

export function senseQuestion(occurrence: Occurrence, candidates: readonly CardLabel[], presentation: Partial<DecisionPresentation> = {}) {
  const input = questionPassage(occurrence, presentation);
  const prefix = passageInstructions[input.effectiveFormat];
  if (!candidates.length) throw new Error('Expected a candidate for the reader decision');
  if (candidates.length === 1) {
    return { ...input, question: `${prefix}\n${singleQuestion}`, state: { ...input.state, candidate: candidateText(candidates[0]) }, options: binaryOptions };
  }
  const labels = [...candidates.map(candidateText), 'None fits'];
  // Retain the evaluated A–Z references. A growing catalog can have a larger menu.
  const options = labels.map((label, i) => ({ id: i < 26 ? String.fromCharCode(65 + i) : 'option' + (i + 1), label }));
  return { ...input, question: `${prefix}\n${multiQuestion}`, options };
}

export function decisionQuestion(fixture: DecisionCase, kind: QuestionType, presentation: Partial<DecisionPresentation> = {}) {
  if (kind === 'unit') {
    const input = questionPassage(fixture.occurrence, presentation);
    return { ...input, question: `${passageInstructions[input.effectiveFormat]}\n${unitQuestion}`, options: binaryOptions,
      outcomes: ['yes', 'no'], gold: fixture.expectedUnit ? 'yes' : 'no' };
  }
  return { ...senseQuestion(fixture.occurrence, fixture.candidates, presentation),
    outcomes: [...fixture.candidates.map(s => s.senseId), 'none'], gold: fixture.expectedSenseId ?? 'none' };
}
