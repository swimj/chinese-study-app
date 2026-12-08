import { z } from 'zod';
import type { TurnContext } from '../tutor.ts';
import { normalizedCue } from './recall.ts';

export const revisionCallback = z.object({
  kind: z.literal('revision'),
  sentence: z.string(),
  instruction: z.string().nullable(),
  point: z.string(),
  issueParts: z.array(z.string()),
  fixes: z.array(z.string()),
});
export type RevisionCallback = z.infer<typeof revisionCallback>;

function shortSentence(text: string) {
  return text.length <= 80 && text === text.trim() && /\p{Script=Han}/u.test(text) &&
    /^[^\r\n。！？.!?]+[。！？.!?]*$/u.test(text);
}

// Literal evidence for a local error, including a construction with intervening words.
function containsIssue(text: string, parts: string[]) {
  let start = 0;
  for (const part of parts) {
    const index = text.indexOf(part, start);
    if (index < 0) return false;
    start = index + part.length;
  }
  return true;
}

export function validRevision(callback: RevisionCallback, reply: string, input: TurnContext): boolean {
  const { sentence, instruction, point, issueParts, fixes } = callback;
  if (input.trigger !== 'answer' || !shortSentence(sentence)) return false;
  if (instruction !== null && (!instruction.trim() || instruction.length > 120 ||
      !/[a-z]/i.test(instruction) || /[\r\n\p{Script=Han}]/u.test(instruction))) return false;
  if (!point.trim() || point.length > 240 || !reply.includes(point)) return false;
  if (!issueParts.length || issueParts.some(part => !/\p{Script=Han}/u.test(part) || part !== part.trim())) return false;
  if (!containsIssue(input.message, issueParts) || !containsIssue(sentence, issueParts)) return false;
  const cue = normalizedCue(sentence);
  if (cue.includes(normalizedCue(input.message))) return false;
  // Rule answers are close edits of this sentence. Leave freer paraphrases to the grading tutor.
  const characters = [...new Set(sentence.match(/\p{Script=Han}/gu))];
  const seen = normalizedCue(reply);
  if (!fixes.length) return false;
  for (const fix of fixes) {
    const wording = normalizedCue(fix);
    if (!shortSentence(fix) || containsIssue(fix, issueParts) || wording === cue || seen.includes(wording)) return false;
    const retained = characters.filter(character => fix.includes(character));
    if (retained.length < Math.min(2, characters.length)) return false;
  }
  return ![input.message, input.source, reply, ...(input.previousPrompts ?? [])].some(text => normalizedCue(text).includes(cue));
}
