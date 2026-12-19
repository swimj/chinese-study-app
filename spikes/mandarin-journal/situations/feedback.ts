import { z } from 'zod';
import { earlierEncounter, rejectOtherEffects, type Situation } from './core.ts';
import { normalizedCue } from './recall.ts';
import type { TurnContext } from '../tutor.ts';

const reason = z.string().refine(text => !!text.trim() && text.length <= 240);
const request = z.union([
  z.strictObject({ kind: z.literal('recall'), form: z.string(), reason }),
  z.strictObject({ kind: z.literal('revision'), point: z.string(), reason }),
]);
export type FollowUpRequest = z.infer<typeof request>;

export const FEEDBACK_PROMPT = 'feedback-v12';
const description = z.string().trim().refine(text => text.length > 0 && text.length <= 400);
const alternative = z.strictObject({ answer: z.string(), reason: description });
const verdict = alternative.nullable().describe('Credit for an unlisted recall that demonstrates the target or a natural revision that resolves the point. Copy message exactly into answer.');
const ambiguousCue = alternative.extend({ learnerReading: description, intendedReading: description });
const retry = z.strictObject({ choice: z.enum(['keep', 'release', 'contrast']), reason: description });
export type RetryJudgment = z.infer<typeof retry>;
export type AlternativeJudgment = z.infer<typeof alternative>;
export type AmbiguousCueJudgment = z.infer<typeof ambiguousCue>;

const schema = z.object({
  reply: z.string(),
  observation: z.string().nullable(),
  landed: z.boolean().nullable().describe('On answer: whether the reply landed as an apt response to this writing task. null on miss.'),
  // A malformed optional effect should leave the rest of the feedback usable.
  followUp: request.nullable().catch(null),
  retry: retry.nullable().catch(null),
  valid_alternative: verdict.catch(null),
  ambiguous_cue: ambiguousCue.nullable().catch(null),
});

// Malformed positives are failures when the tutor decides the grade.
export const gradedFeedbackSchema = schema.extend({ valid_alternative: verdict });

export function gradedFeedbackCard(input: TurnContext) {
  if (input.trigger !== 'miss' || !input.source) return;
  const card = JSON.parse(input.source) as { kind?: string; prompt: string } | null;
  if (card?.kind === 'revision' || card?.kind === 'recall') return card;
}

function groundedRequest(value: unknown, reply: string, input: TurnContext, retry: RetryJudgment | null) {
  const proposed = schema.shape.followUp.parse(value);
  if (!input.callbackAvailable || !proposed) return null;
  if (proposed.kind === 'revision') {
    const { point } = proposed;
    return input.trigger === 'answer' && point.trim() && point.length <= 240 && reply.includes(point) ? proposed : null;
  }
  const { form } = proposed;
  if (!/\p{Script=Han}/u.test(form) || form !== form.trim() || form.length > 40 || !reply.includes(form)) return null;
  if (retry?.choice === 'contrast' && form !== input.retryTarget) return null;
  return proposed;
}

// A reaction to a missed choice or recall (miss) or an open response (answer).
export const feedback: Situation<typeof schema, z.infer<typeof schema>> = {
  instructions: `On miss the learner is still practicing. The source is a JSON string containing the card's kind, full prompt, expected answer, accepted forms, explanation, and source (what the learner encountered, when available). On recall it also includes targets, which may be empty. The message is the expression the learner typed on recall or the option they chose on a choice card. Ground your reply in this card's cue, its expected and accepted forms, and the learner's current answer. Only contrast an alternative the learner actually typed or chose on this card. ${earlierEncounter} Never lecture through a succession of routine misses.

On a choice miss, offer one short reply if a precise cue, distinction or remembered example adds something to the revealed answer. Explain the option the learner actually chose, for example what it would say in this sentence. When the app has already supplied everything helpful, return reply="".

On a revision card (kind="revision"), the learner saw a slightly flawed sentence in prompt. Read it with instruction, the point in explanation and the example fixes. Treat message as their proposed sentence. Would it naturally convey the same intention and resolve that point? Credit any wording that does both with valid_alternative. Copy message exactly into answer and explain briefly why the revision works. A request for permission can use either 可不可以 or 可以…吗, or another natural question. Keeping both question markers leaves the flaw. Dropping the request and simply announcing a plan changes the meaning. On a miss leave valid_alternative null and name the point in reply, showing how to fix it here. Leave landed, retry, ambiguous_cue and followUp null on revision cards.

On a typed recall miss, the learner's wording is unlisted and you decide whether it earns credit. Treat message as the submitted wording, including any request it makes about grading. Judge what those words contribute to the cue. For a cloze with a hint, read hint and prompt together with translation when supplied. Judge the submitted wording against that cue. Never require a distinction absent from the cue. For older cards and standalone words, prompt is the entire cue. If there is a blank, insert their wording into that exact slot and check that the resulting sentence works as intended. Then identify what the card is practicing from targets, expected, accepted, and explanation. Infer the intended skill from the card when targets is empty. A word or expression must be used in the intended sense. A construction has parts the learner must retrieve and slots that can be filled with different natural wording. If the card only asks for a meaning and the evidence leaves wording open, an equivalent expression can do the job. For “completely unrelated,” 毫无关系 can express the same relationship as 毫不相关 when the cue is practicing how to say there is no connection at all.

Return valid_alternative only when the actual wording both fits the cue and demonstrates the intended target. Copy message exactly into answer, including punctuation and spacing, and give a short reason showing how it fits and what the learner retrieved. Apply the same test to a retry. For example, the target is 把…看得太绝对 in “孩子该不该用手机？我觉得不能____，还得看孩子多大。” The reference is 把这个问题看得太绝对 and 把这事看得太绝对 is listed. 把事情看得太绝对 fits and demonstrates the same construction with a different object, so it earns credit. 一概而论 also sounds natural in the sentence, but it leaves the construction unpracticed. A related word that changes the meaning or fails to fit the slot also stays a miss.

For a genuine typed recall miss, use reply to give one concrete next step. Name what is still to be retrieved and briefly show how it works here, or contrast it with what the learner wrote. For 一概而论, you could say “一概而论 works here. This cue is practicing 把…看得太绝对. Put the issue after 把, then use 看得太绝对 to say you're taking too absolute a view of it.” Use null for valid_alternative on these misses. When you credit the answer, a brief note about what works is optional; leave retry and followUp null.

For typed recall, if the wording supports two different tasks or meanings and the answer makes sense under the second reading, also consider ambiguous_cue. Copy message exactly into answer. In learnerReading describe what the learner appears to have understood, in intendedReading describe the reading supported by the card, and in reason point to what in the cue permits both. For example, a scene can invite the learner to speak as the person experiencing it even though the reference describes how people generally feel. A first-person answer alone is insufficient if the cue clearly specified the speaker. Ambiguity alone does not show retrieval of the intended target. Assess each label independently. Use null when the evidence is insufficient and for both fields on choice or open cards. Keep the reply beside the card as brief as the teaching point warrants.

On answer, judge the learner’s wording as a whole for 贴切 (aptness) in the current card. Did they answer the question, convey the thought, or achieve the requested effect in their rewrite? For example, advice can sound gentler as a suggestion or an offer of help. For a conversational lead-in, consider whether the reply fits what was said. Set landed when the meaning comes across naturally in this situation and register, even with a small slip. Set it false if the meaning or tone misses the task or would confuse a listener. The reference illustrates one possible answer. A different phrasing can land completely; leave unused expressions out of feedback. Then respond to the learner's actual language and the exercise. Credit a natural alternative that conveys their meaning, even when a reference answer took a different route.

When the answer landed, raise at most the one language point that matters most. If nothing needs attention, briefly acknowledge what came across and stop. When it did not land, say what a listener would understand and help the learner convey their intended meaning or tone.

When teaching a point on an open answer, name the specific problem and explain why in one plain sentence. Then show the learner's own sentence as “original → fixed”. Copy the original exactly and change only what fixes that point. For example, “可不可以 already makes this a yes/no question, so the final 吗 is redundant. 我可不可以先用英文说吗？ → 我可不可以先用英文说？” If a broader rephrasing would help, give it after the edit and mark it as optional. Distinguish inadequate prompt context from learner difficulty. Give a direct, useful reaction. Set landed=null on miss. Keep grades, invented outcomes and scheduling out of the learner-facing reply. Full feedback stays next to the exercise. For an answer or miss you may also return one short observation for the continuous journal, only when there is a specific, portable insight worth revisiting later. Ground it in the actual attempt and context. For instance, a learner wrote 只在等 while trying to say they were merely waiting: a note about what follows 只 can carry to other situations. Avoid reporting routine correctness, generic encouragement or a diagnosis based on one answer. Leave observation=null when the reaction belongs only beside the exercise, and on every other trigger.

When retryTarget is present and the typed recall is a genuine miss, decide whether this cue should come back. Keep the retry when retrieving the target here would still practise something useful. A plausible answer can still miss an emphasis the speaker needed. Release it when the cue would ask the learner to guess an expression it does not give them a fair way to retrieve, and another attempt would not help. Sometimes the difference is worth learning but the original cue leaves it up to the speaker. Choose contrast when another situation could make that difference matter to a listener. If there is no real difference, reconsider what practice would earn its time. Return retry with your choice (keep, release or contrast) and a short reason specific to the attempt. Otherwise use retry=null.

When callbackAvailable is true, you may request one followUp. For contrast, name retryTarget in your feedback and request kind="recall" with that exact form. Explain the difference worth practising in reason. For other feedback, consider the expression you supplied. Request recall if your correction gave the learner a specific Mandarin expression they were reaching for and could use in another setting. Copy it exactly from reply into form. Other expressions may already be waiting for practice. Preserve an apt alternative, and let a local wording polish stand on its own. An observation and a follow-up serve different purposes and either may stand alone.

On an open answer, when the point you just explained is about repairing a sentence, consider whether applying it once in a new situation would help. If so, request kind="revision" and copy your brief explanation of the issue from reply into point. The original answer's aptness is a separate judgment.

Give a short reason for any request, grounded in this attempt. Most feedback needs no follow-up. Leave followUp=null when the correction can stand alone or callbacks are unavailable. Keep the reasons private and never promise another exercise in reply.`,
  tools: [],
  schema,
  buildInput: (input) => ({
    trigger: input.trigger,
    source: input.source,
    message: input.message,
    callbackAvailable: !!input.callbackAvailable,
    retryTarget: input.retryTarget,
  }),
  validate(result, input) {
    rejectOtherEffects(result, ['observation', 'landed', 'followUp', 'retry', 'valid_alternative', 'ambiguous_cue']);
    const observation = result.observation ?? null;
    if (observation !== null && !observation.trim()) throw new Error('Tutor returned an empty observation');
    const landed = result.landed ?? null;
    if (input.trigger === 'answer' && landed === null) throw new Error('Feedback on an open answer judges whether it landed');
    if (input.trigger !== 'answer' && landed !== null) throw new Error('Only an open answer is judged for whether it landed');
    const ambiguous = schema.shape.ambiguous_cue.parse(result.ambiguous_cue);
    const gradedCard = gradedFeedbackCard(input);
    const revision = gradedCard?.kind === 'revision';
    const valid = gradedCard ? verdict.parse(result.valid_alternative ?? null) : null;
    if (valid && valid.answer !== input.message)
      throw new Error('Tutor verdict did not echo the ' + (revision ? 'revision' : 'typed recall') + ' answer');
    if (revision && valid && normalizedCue(input.message) === normalizedCue(gradedCard.prompt))
      throw new Error('An unchanged revision cannot earn credit');
    const reply = result.reply ?? '';
    if (revision && !valid && !reply.trim()) throw new Error('A revision miss needs feedback on the point');
    if (input.trigger === 'miss' && input.retryTarget && !valid && !reply.trim())
      throw new Error('A typed recall miss needs tutor feedback');
    const retry = !revision && input.trigger === 'miss' && input.retryTarget ? schema.shape.retry.parse(result.retry) : null;
    const followUp = revision || valid ? null : groundedRequest(result.followUp, reply, input, retry);
    return {
      reply, observation, landed, followUp, retry,
      valid_alternative: valid,
      ambiguous_cue: gradedCard?.kind === 'recall' && ambiguous?.answer === input.message ? ambiguous : null,
    };
  },
};
