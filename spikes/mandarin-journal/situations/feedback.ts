import { z } from 'zod';
import { cardExplanation, earlierEncounter, rejectOtherEffects, type Situation } from './core.ts';
import { normalizedCue, recallCue, recallCueError, repeatsRecall } from './recall.ts';
import type { TurnContext } from '../tutor.ts';

const callbackSchema = z.object({ form: z.string(), reason: z.string(), recall: recallCue });
export type CorrectionCallback = z.infer<typeof callbackSchema>;

export const FEEDBACK_PROMPT = 'feedback-v2';
const description = z.string().trim().refine(text => text.length > 0 && text.length <= 400);
const alternative = z.strictObject({ answer: z.string(), reason: description });
const ambiguousCue = alternative.extend({ learnerReading: description, intendedReading: description });
const retry = z.strictObject({ choice: z.enum(['keep', 'release', 'contrast']), reason: description });
export type RetryJudgment = z.infer<typeof retry>;
export type AlternativeJudgment = z.infer<typeof alternative>;
export type AmbiguousCueJudgment = z.infer<typeof ambiguousCue>;

const schema = z.object({
  reply: z.string(),
  observation: z.string().nullable(),
  landed: z.boolean().nullable().describe('On answer: whether the reply landed as an apt response to the lead-in. null on miss.'),
  // A malformed optional effect should leave the rest of the feedback usable.
  callback: callbackSchema.nullable().catch(null),
  retry: retry.nullable().catch(null),
  valid_alternative: alternative.nullable().catch(null),
  ambiguous_cue: ambiguousCue.nullable().catch(null),
});

function validatedCallback(result: unknown, reply: string, input: TurnContext): CorrectionCallback | null {
  const callback = schema.shape.callback.parse(result);
  if (!input.callbackAvailable || !callback) return null;
  const { form, reason, recall } = callback;
  if (!/\p{Script=Han}/u.test(form) || form !== form.trim() || form.length > 40 || !reply.includes(form)) return null;
  if (!reason.trim() || reason.length > 240 || recallCueError(form, recall)) return null;
  if (repeatsRecall(form, recall.prompt, [input.source, input.message, reply, ...(input.previousPrompts ?? [])])) return null;
  return callback;
}

// A reaction to a missed choice or recall (miss) or an open response (answer).
export const feedback: Situation<typeof schema, z.infer<typeof schema>> = {
  instructions: `On miss the learner is still practicing. The message is the expression they typed on recall or the option they chose on a choice card. Ground your reply in this card's cue, its expected and accepted forms, and the learner's current answer. Only contrast an alternative the learner actually typed or chose on this card. ${earlierEncounter} When a precise cue, distinction or remembered example adds something to the revealed answer, offer it in one short reply about the choice actually made, such as what that option would say in this sentence. Do not frame it as an answer to a question or doubt the learner has not raised here; earlier tutor exchanges are background, not the topic of this reply. When the app has already supplied everything helpful, return reply="". Never lecture through a succession of routine misses. On answer the learner has replied, as themselves, to an open exercise: a line someone said to them, a conversation under way, or a moment that invites a reaction. First judge the reply as a whole for 贴切, aptness: would it land as a fitting response to this lead-in, from this person, in this register? It lands when it makes sense here, responds to what was said, and reads as Chinese a native speaker would accept in the moment, even with a small slip. It does not land when the meaning would not come across, it misreads the lead-in, or the wording would confuse or jar a listener. Return landed accordingly. The reference answer and explanation show one apt reply, not a key: a reply that goes somewhere else, or never uses an expression the reference or the source material involved, can land completely, and then the expression it did without is not worth mentioning. Then respond to the learner's actual language and the exercise. Credit a natural alternative that conveys their meaning, even when a reference answer took a different route. Explain a consequential mismatch in meaning, collocation or register with a natural reformulation; when the reply landed, that is at most the one point that matters most, or none. When it did not land, say plainly what a listener would take from it and offer a natural way to say what they seem to mean. Distinguish inadequate prompt context from learner difficulty. Give a direct, useful reaction. Keep grades, invented outcomes and scheduling out of the learner-facing reply. Full feedback stays next to the exercise. For an answer or miss you may also return one short observation for the continuous journal, only when there is a specific, portable insight worth revisiting later. Ground it in the actual attempt and context. For instance, a learner wrote 只在等 while trying to say they were merely waiting: a note about what follows 只 can carry to other situations. Avoid reporting routine correctness, generic encouragement or a diagnosis based on one answer. Leave observation=null when the reaction belongs only beside the exercise, and on every other trigger.

On a missed typed recall, you can also record evidence about this particular cue and answer. Read the wording the learner saw, including any sentence frame. Use the reference and explanation to understand what the card intended. If the learner's actual wording naturally expresses what the cue asks for, return valid_alternative with their answer copied exactly from message and a short reason it fits. For “completely unrelated,” 毫无关系 can express the same relationship as 毫不相关. A related word that changes the meaning or fails to fit the blank is an ordinary miss.

If the wording supports two different tasks or meanings and the answer makes sense under the second reading, return ambiguous_cue. Copy message exactly into answer. In learnerReading describe what the learner appears to have understood, in intendedReading describe the reading supported by the card, and in reason point to what in the cue permits both. For example, a scene can invite the learner to speak as the person experiencing it even though the reference describes how people generally feel. A first-person answer alone is insufficient if the cue clearly specified the speaker. Assess each label independently. Use null when the evidence is insufficient and for both fields on choice or open cards. The labels are for the record. Keep the reply beside the card as brief as the teaching point warrants.

When retryTarget is present, decide whether this recall should come back. Ask what the learner had to express in this cue. Does their wording do that job? What, specifically, is still worth practising? Keep the retry when retrieving the target here would still practise something the learner needs. A plausible answer can still miss an emphasis the speaker needed. Release it when the learner has shown what the card was for and repeating this cue would just make them guess your preferred wording. Sometimes the difference is worth learning but the original cue leaves it up to the speaker. Choose contrast if you can give a fresh situation where that difference matters. Try the learner's wording in the new cue yourself: what would a listener understand differently? If you cannot bring out a real difference, reconsider what practice would earn its time. Return retry with your choice (keep, release or contrast) and a short reason specific to the attempt. Otherwise use retry=null. The reason is for the record; keep scheduling out of reply.

For contrast, use callback to supply the new typed recall. Name retryTarget in your feedback about this answer and use it exactly as callback.form. Ground the new cue in the intended meaning, collocation, speaker or register that distinguished the two answers. For other feedback, consider the expression you supplied. When callbackAvailable is true, offer a callback if your correction gave the learner a specific expression they were reaching for and could use in another setting. Other expressions may already be waiting for practice. Leave callback=null when this correction can stand on its own or callbacks are unavailable. Preserve an apt alternative, and let a local wording polish stand on its own. An observation and a callback serve different purposes and either may stand alone.

If a later retrieval would earn the learner’s time, put one Mandarin expression from your reply in callback.form. Give a short reason grounded in this attempt. Prepare one typed recall in which the learner needs that same use of the expression. If you supplied 赶不上 when someone struggled to explain missing a bus, a friend at a museum could ask whether you can still make the last tour. Give the expression its natural slot. For instance, “The museum tour starts in two minutes and we’re ten minutes away. 我们恐怕____最后一场讲解了。 (‘won’t make it in time for the last tour’)”. An object after the blank distinguishes 赶不上 from 来不及, which would need another verb there. The answer is 赶不上. Choose your own scene for this learner. Move away from the original exercise, your correction and previousPrompts. Use a brief English circumstance or a short Mandarin cloze with one ____ for the entire expression and an English frame. Leave the expression, its pinyin and accepted answers out of the cue. Read the cue as the learner will see it. If several expressions fit equally well, sharpen the situation or its sentence frame. Include other written forms of the expression that fit in accepted. ${cardExplanation} Keep the reason and the later cue out of reply.`,
  schema,
  buildInput: (input) => ({
    trigger: input.trigger,
    surface: input.surface,
    source: input.source,
    recentTutorTurns: input.tutorHistory.slice(-8),
    topic: input.topic,
    readingContext: input.readingContext,
    message: input.message,
    callbackAvailable: !!input.callbackAvailable,
    retryTarget: input.retryTarget,
    previousPrompts: input.previousPrompts,
  }),
  validate(result, input) {
    rejectOtherEffects(result, ['observation', 'landed', 'callback', 'retry', 'valid_alternative', 'ambiguous_cue']);
    const observation = result.observation ?? null;
    if (observation !== null && !observation.trim()) throw new Error('Tutor returned an empty observation');
    const landed = result.landed ?? null;
    if (input.trigger === 'answer' && landed === null) throw new Error('Feedback on an open answer judges whether it landed');
    if (input.trigger !== 'answer' && landed !== null) throw new Error('Only an open answer is judged for whether it landed');
    const valid = schema.shape.valid_alternative.parse(result.valid_alternative);
    const ambiguous = schema.shape.ambiguous_cue.parse(result.ambiguous_cue);
    const reply = result.reply ?? '';
    const callback = validatedCallback(result.callback, reply, input);
    const retry = input.trigger === 'miss' && input.retryTarget ? schema.shape.retry.parse(result.retry) : null;
    const feedback = {
      reply, observation, landed, callback, retry,
      valid_alternative: input.trigger === 'miss' && valid?.answer === input.message ? valid : null,
      ambiguous_cue: input.trigger === 'miss' && ambiguous?.answer === input.message ? ambiguous : null,
    };
    if (retry?.choice === 'contrast' && (!callback || callback.form !== input.retryTarget ||
        callback.recall.accepted.some(form => normalizedCue(form) === normalizedCue(input.message)))) {
      // Preserve what the tutor proposed. The caller keeps the original retry and records the fallback.
      return { ...feedback, callback: null };
    }
    return feedback;
  },
};
