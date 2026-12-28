import { pinyin, polyphonic } from 'pinyin-pro';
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

const englishFunctionWords = new Set(['a', 'an', 'can', 'he', 'me', 'she', 'you']);

export function givesReading(prompt: string, reading: string, form: string) {
  const compact = compactReading(reading).replace(/[0-5]/gu, '');
  if (!/^[\p{Script=Latin}\p{M}]+$/u.test(compact)) return false;
  const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');
  // Single syllables can be English words (ān / an). Require a tone mark or number there.
  if ([...form.trim()].length === 1) {
    const marked = compact !== plain(compact) ? compact + '|' : '';
    return new RegExp('(?<!\\p{L})(?:' + marked + plain(compact) + '[0-5])(?!\\p{L})', 'iu').test(prompt.normalize('NFC'));
  }
  // Keep tones and separators in the match so "I found you an ..." passes for
  // 幽暗 while yōu àn, you1 an4, you’an and youan still give away the reading.
  const spaced = [...plain(compact)].map(letter => letter + '[\\p{M}0-5]*').join("[\\s’'-]*");
  const pattern = new RegExp('(?<![\\p{L}\\p{M}])' + spaced + '(?![\\p{L}\\p{M}])', 'giu');
  for (const [match] of prompt.normalize('NFD').matchAll(pattern)) {
    const words = match.toLowerCase().split(/\s+/u);
    if (words.length === 1 || !words.every(word => englishFunctionWords.has(word))) return true;
  }
  return false;
}

/** Catch both a verbatim cue and a cloze made by blanking a sentence the learner just saw. */
export function repeatsRecall(form: string, candidate: Cue, material: string[]): boolean {
  const { prompt, hint, translation } = candidate;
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
  const answers = [form, ...recall.accepted].map(answer => answer.trim());
  if (!prompt || !recall.explanation.trim() || answers.some(answer => !/\p{Script=Han}/u.test(answer)))
    return 'A follow-up needs a complete typed recall cue and explanation';
  // Commas can belong to a single thought. Check each alternative independently.
  if (answers.some(answer => answer.split(/[;；\r\n]/u).filter(part => /\p{Script=Han}/u.test(part)).length > 1))
    return 'Ask for one expression per recall. Put alternative answers separately in accepted';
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
      const inferred = [...answer].length === 1 ? polyphonic(answer, { type: 'array' })[0] : [pinyin(answer)];
      if (inferred.some(value => parts.some(part => givesReading(part, value, answer))))
        return 'A recall cue gives away its answer’s reading';
    }
  } else if (/\p{Script=Han}/u.test(prompt) || !/\p{Script=Latin}/u.test(prompt)) {
    return 'A Mandarin recall cue needs one blank for the whole expression';
  }
  if (reading && parts.some(part => givesReading(part, reading, form)))
    return 'A recall cue gives away its answer’s reading';
}
