import { pinyin } from 'pinyin-pro';
import { z } from 'zod';

// Only new clozes have the English fields. Saved single strings stay opaque.
export type Cue = { prompt: string; hint?: string; translation?: string };
export const clozeFields = { hint: z.string(), translation: z.string() };
const plainCue = z.strictObject({ prompt: z.string(), accepted: z.array(z.string()), explanation: z.string() });
export const clozeCue = z.strictObject({ ...clozeFields, ...plainCue.shape });
export const recallCue = z.union([clozeCue, plainCue]);

export function cueParts({ prompt, hint, translation }: Cue) {
  return hint && translation ? [hint, prompt, translation] : [prompt];
}

export function cueContext({ prompt, hint, translation }: Cue): Cue {
  return hint && translation ? { prompt, hint, translation } : { prompt };
}

export const normalizedCue = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');

const compactReading = (text: string) => text.normalize('NFC').toLowerCase().replace(/[\s’'-]/gu, '');

/** An unambiguous tone-marked reading identifies the intended use (e.g. háng vs xíng). */
export function changesRecordedReading(recorded: string | null | undefined, proposed: string): boolean {
  return !!recorded && /\p{M}/u.test(recorded.normalize('NFD')) && /^[\p{Script=Latin}\p{M}\s’'-]+$/u.test(recorded) &&
    compactReading(recorded) !== compactReading(proposed);
}

export function givesReading(prompt: string, reading: string, form: string) {
  const compact = compactReading(reading);
  if (!/^[\p{Script=Latin}\p{M}]+$/u.test(compact)) return false;
  const spellings = [compact];
  // Toneless compound pinyin also gives the answer away. Short syllables like ān can be ordinary English words.
  if ([...form].length > 1) spellings.push(compact.normalize('NFD').replace(/\p{M}/gu, ''));
  return spellings.some(spelling => {
    const spaced = [...spelling].join("[\\s’'-]*");
    return new RegExp('(?<!\\p{L})' + spaced + '(?!\\p{L})', 'iu').test(prompt.normalize('NFC'));
  });
}

/** Catch both a verbatim cue and a cloze made by blanking a sentence the learner just saw. */
export function repeatsRecall(form: string, candidate: Cue | string, material: string[]): boolean {
  const { prompt, hint, translation } = typeof candidate === 'string' ? { prompt: candidate } : candidate;
  // Short hints can occur incidentally in prose. Match those as whole cues.
  if (hint && material.some(text => normalizedCue(text) === normalizedCue(hint))) return true;
  if (translation && material.some(text => normalizedCue(text).includes(normalizedCue(translation)))) return true;
  const completed = (text: string) => normalizedCue(text.normalize('NFKC').replace(/_+/gu, form));
  const cue = completed(prompt);
  const cloze = prompt.match(/[\p{Script=Han}，、：“”「」\s]*____[\p{Script=Han}，、：“”「」\s]*/u)?.[0];
  const phrase = cloze && completed(cloze);
  return material.map(completed).some(text => text.includes(cue) ||
    (phrase && phrase !== normalizedCue(form) && text.includes(phrase)));
}

/** A literal edge of the target is already printed beside the gap (e.g. ____是 + 被认为).
 * A shorter alternative alone says nothing about whether a particle is required. */
export function splitsRecallTarget(target: string, prompt: string, answers: string[]): boolean {
  const [before, after] = prompt.split('____');
  if (after === undefined || !/^\p{Script=Han}+$/u.test(target)) return false;
  return answers.some(text => {
    const answer = text.trim();
    if (!answer || answer.length >= target.length) return false;
    return (target.startsWith(answer) && after.trimStart().startsWith(target.slice(answer.length))) ||
      (target.endsWith(answer) && before.trimEnd().endsWith(target.slice(0, -answer.length)));
  });
}

export function recallCueError(form: string, recall: Cue & { accepted: string[]; explanation: string },
  target = form, reading?: string | null): string | undefined {
  const { hint, translation } = recall;
  const prompt = recall.prompt.trim();
  const answers = [form, ...recall.accepted];
  if (!prompt || !recall.explanation.trim() || answers.some(answer => !/\p{Script=Han}/u.test(answer)))
    return 'A follow-up needs a complete typed recall cue and explanation';
  const blanks = prompt.match(/[_＿]+/g) ?? [];
  if (splitsRecallTarget(target, prompt, answers))
    return 'A recall cloze leaves part of the target outside the blank';
  const parts = [prompt, hint ?? '', translation ?? ''];
  if (answers.some(answer => parts.some(part => normalizedCue(part).includes(normalizedCue(answer)))))
    return 'A recall cue gives away its answer';
  if (blanks.length || hint !== undefined || translation !== undefined) {
    if (blanks.length !== 1 || blanks[0] !== '____' || !/\p{Script=Han}/u.test(prompt))
      return 'A Mandarin recall cue needs one blank for the whole expression';
    if (/\p{Script=Latin}/u.test(prompt) || [hint, translation].some(text =>
      !text || !/\p{Script=Latin}/u.test(text) || /[\p{Script=Han}_＿]/u.test(text)))
      return 'A cloze needs separate Mandarin, English hint and full translation';
    // Direct requests, filled constructions and accepted spellings may have no saved reading.
    for (const answer of answers) {
      const inferred = pinyin(answer, { toneSandhi: false });
      if (parts.some(part => givesReading(part.replace(/[0-5]/gu, ''), inferred, answer)))
        return 'A recall cue gives away its answer’s reading';
    }
  } else if (/\p{Script=Han}/u.test(prompt) || !/\p{Script=Latin}/u.test(prompt)) {
    return 'A Mandarin recall cue needs one blank for the whole expression';
  }
  if (reading && parts.some(part => givesReading(part, reading, form)))
    return 'A recall cue gives away its answer’s reading';
}
