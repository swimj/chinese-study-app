import { z } from 'zod';

/** A prepared cue for recalling one known expression later in the session. */
export const recallCue = z.object({ prompt: z.string(), accepted: z.array(z.string()), explanation: z.string() });

export const normalizedCue = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, '');

/** Catch both a verbatim cue and a cloze made by blanking a sentence the learner just saw. */
export function repeatsRecall(form: string, prompt: string, material: string[]): boolean {
  const completed = (text: string) => normalizedCue(text.replace('____', form));
  const cue = completed(prompt);
  const cloze = prompt.match(/[\p{Script=Han}，、：“”「」\s]*____[\p{Script=Han}，、：“”「」\s]*/u)?.[0];
  const phrase = cloze && completed(cloze);
  return material.map(completed).some(text => text.includes(cue) ||
    (phrase && phrase !== normalizedCue(form) && text.includes(phrase)));
}

export function recallCueError(form: string, recall: z.infer<typeof recallCue>): string | undefined {
  const prompt = recall.prompt.trim();
  if (!prompt || !recall.explanation.trim() || !/\p{Script=Latin}/u.test(prompt)
      || recall.accepted.some(answer => !/\p{Script=Han}/u.test(answer)))
    return 'A follow-up needs a complete typed recall cue and explanation';
  const blanks = prompt.match(/_+/g) ?? [];
  if (blanks.length > 1 || (blanks.length && blanks[0] !== '____') || (/\p{Script=Han}/u.test(prompt) && !blanks.length))
    return 'A Mandarin recall cue needs one blank for the whole expression';
  if ([form, ...recall.accepted].some(answer => normalizedCue(prompt).includes(normalizedCue(answer))))
    return 'A recall cue gives away its answer';
}
