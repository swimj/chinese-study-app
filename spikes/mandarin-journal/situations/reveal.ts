import { z } from 'zod';
import { rejectOtherEffects, type Situation } from './core.ts';
import type { Cue } from './recall.ts';

export type RevealCard = Cue & { expected: string; explanation: string; targets: string[]; encounter: string };

const schema = z.object({ reply: z.string().describe('One memory hook in one or two short sentences, up to 400 characters.') });

export const reveal: Situation<typeof schema, { reply: string }> = {
  instructions: `The learner chose “Show me” on a practice card. The expected answer is already on screen. Give them one thing to picture or recall the next time they want this Mandarin expression. Read the cue, answer and explanation together to find its sense here. On a choice card the expected answer might be an English gloss or an entire caption; give the hook for the Mandarin it illustrates.

Choose a gesture, a tiny scene, a turn of phrase, or a transparent character combination that brings the expression to mind. For 偕 in 白头偕老, two white-haired people still reaching for each other's hands can carry the idea of growing old together. The encounter field may contain a saved passage, the learner’s note, a sentence the tutor taught, a catalogue label or a reason for scheduling this exercise. Preserve those distinctions. Pick up a detail from an actual passage or exchange when it fits. An exercise cue or planning label establishes nothing about what the learner once said or did. Otherwise introduce a fresh image as something to imagine. A visual association can be playful. Describe a character's origin or construction only when you know it to be accurate. The learner supplied no answer, so there is no choice, confusion, or error to explain. Return the hook in one or two short sentences, ready to read beside the answer.`,
  tools: [],
  schema,
  buildInput({ reveal, tutorHistory }) {
    if (!reveal) throw new Error('A reveal needs its practice card');
    return { card: reveal, recentTutorTurns: tutorHistory.slice(-8) };
  },
  validate(result) {
    rejectOtherEffects(result, []);
    const reply = result.reply?.trim();
    if (!reply || reply.length > 400) throw new Error('A reveal needs a short memory hook');
    return { reply };
  },
};
