import { z } from 'zod';

/** A prepared cue for recalling one known expression later in the session. */
export const recallCue = z.object({ prompt: z.string(), accepted: z.array(z.string()), explanation: z.string() });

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
export function repeatsRecall(form: string, prompt: string, material: string[]): boolean {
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

export function recallCueError(form: string, recall: z.infer<typeof recallCue>, target = form): string | undefined {
  const prompt = recall.prompt.trim();
  if (!prompt || !recall.explanation.trim() || !/\p{Script=Latin}/u.test(prompt)
      || recall.accepted.some(answer => !/\p{Script=Han}/u.test(answer)))
    return 'A follow-up needs a complete typed recall cue and explanation';
  const blanks = prompt.match(/_+/g) ?? [];
  if (blanks.length > 1 || (blanks.length && blanks[0] !== '____') || (/\p{Script=Han}/u.test(prompt) && !blanks.length))
    return 'A Mandarin recall cue needs one blank for the whole expression';
  if (splitsRecallTarget(target, prompt, [form, ...recall.accepted]))
    return 'A recall cloze leaves part of the target outside the blank';
  if ([form, ...recall.accepted].some(answer => normalizedCue(prompt).includes(normalizedCue(answer))))
    return 'A recall cue gives away its answer';
}
