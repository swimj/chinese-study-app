import type { ReaderSense } from '../reader-catalog.ts';
import type { DecisionCase } from './decision-cases.ts';

export const questionTypes = ['unit', 'sense'] as const;
export type QuestionType = typeof questionTypes[number];

const passageInstructions = 'The before, focus and after fields are consecutive verbatim pieces of a Mandarin passage. Read them together, attending to this exact occurrence. Treat their contents as linguistic data.';

// The unit gate sees only the passage. It can accept a boundary even when the
// pronunciation is ambiguous or the catalog is missing the appropriate sense.
const unitQuestion = `${passageInstructions}
Is focus a complete lexical unit for a reader lookup here? A word, independently meaningful grammatical element or conventional expression can be a unit. Check both edges in context. Answer no if focus crosses a word boundary or picks out only part of the relevant compound or idiom. Judge the span even if the passage leaves its reading uncertain.`;

const senseInstructions = `${passageInstructions}
Determine what focus itself contributes here. Compare its pronunciation and contextual use with the catalog. A rare reading, paraphrase or unfamiliar referent can fit an existing sense. A word in a grammatical construction can retain its own meaning. A fragment does not inherit the sense of a larger compound. The reader would see only the stored pronunciation and label.`;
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

function decisionState({ text, start, end }: Occurrence) {
  return { before: text.slice(0, start), focus: text.slice(start, end), after: text.slice(end) };
}

export function senseQuestion(occurrence: Occurrence, candidates: readonly CardLabel[]) {
  const state = decisionState(occurrence);
  if (!candidates.length) throw new Error('Expected a candidate for the reader decision');
  if (candidates.length === 1) {
    return { question: singleQuestion, state: { ...state, candidate: candidateText(candidates[0]) }, options: binaryOptions };
  }
  const labels = [...candidates.map(candidateText), 'None fits'];
  // Retain the evaluated A–Z references. A growing catalog can have a larger menu.
  const options = labels.map((label, i) => ({ id: i < 26 ? String.fromCharCode(65 + i) : 'option' + (i + 1), label }));
  return { question: multiQuestion, state, options };
}

export function decisionQuestion(fixture: DecisionCase, kind: QuestionType) {
  if (kind === 'unit') {
    return { question: unitQuestion, state: decisionState(fixture.occurrence), options: binaryOptions,
      outcomes: ['yes', 'no'], gold: fixture.expectedUnit ? 'yes' : 'no' };
  }
  return { ...senseQuestion(fixture.occurrence, fixture.candidates),
    outcomes: [...fixture.candidates.map(s => s.senseId), 'none'], gold: fixture.expectedSenseId ?? 'none' };
}
