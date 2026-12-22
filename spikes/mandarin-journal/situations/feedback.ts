import { z } from 'zod';
import { cardExplanation, earlierEncounter, recallFraming, rejectOtherEffects, type Situation } from './core.ts';
import { clozeCue, cueParts, normalizedCue, recallCue, recallCueError, repeatsRecall } from './recall.ts';
import { revisionCallback, validRevision } from './revision.ts';
import type { TurnContext } from '../tutor.ts';

const recallCallback = z.object({ form: z.string(), reason: z.string(), recall: recallCue });
export type RecallCallback = z.infer<typeof recallCallback>;
const phraseParts = z.strictObject({ parts: z.array(recallCallback.extend({ recall: clozeCue })).min(1).max(2) });
const callbackSchema = z.union([revisionCallback, recallCallback, phraseParts]);
export type CorrectionCallback = z.infer<typeof revisionCallback> | RecallCallback;
export type FeedbackCallback = z.infer<typeof callbackSchema>;
export type RecallProposal = RecallCallback | z.infer<typeof phraseParts>;

export const FEEDBACK_PROMPT = 'feedback-v17';
const description = z.string().trim().refine(text => text.length > 0 && text.length <= 400);
const alternative = z.strictObject({ answer: z.string(), reason: description });
const accepted = alternative.extend({ untested: z.array(z.string()) });
const verdict = accepted.nullable().describe('A good answer to the visible cue. Copy message exactly into answer. List unused recall targets in untested, otherwise [].');
const ambiguousCue = alternative.extend({ learnerReading: description, intendedReading: description });
const retry = z.strictObject({ choice: z.enum(['keep', 'release', 'contrast', 'focus']), reason: description });
export type RetryJudgment = z.infer<typeof retry>;
export type AlternativeJudgment = z.infer<typeof accepted>;
export type AmbiguousCueJudgment = z.infer<typeof ambiguousCue>;

const schema = z.object({
  reply: z.string(),
  observation: z.string().nullable(),
  landed: z.boolean().nullable().describe('On answer: whether the reply landed as an apt response to this writing task. null on miss.'),
  // A malformed optional effect should leave the rest of the feedback usable.
  callback: callbackSchema.nullable().catch(null),
  retry: retry.nullable().catch(null),
  valid_alternative: verdict.catch(null),
  ambiguous_cue: ambiguousCue.nullable().catch(null),
});

// Malformed positives are failures when the tutor decides the grade.
export const gradedFeedbackSchema = schema.extend({ valid_alternative: verdict });

export function gradedFeedbackCard(input: TurnContext) {
  if (input.trigger !== 'miss' || !input.source) return;
  const card = JSON.parse(input.source) as { kind?: string; prompt: string; targets?: string[] } | null;
  if (card?.kind === 'revision' || card?.kind === 'recall') return card;
}

function validRecall({ form, reason, recall }: RecallCallback, reply: string, material: string[]) {
  return /\p{Script=Han}/u.test(form) && form === form.trim() && form.length <= 40 && reply.includes(form) &&
    !!reason.trim() && reason.length <= 240 && !recallCueError(form, recall) && !repeatsRecall(form, recall, material);
}

function validatedCallback(result: unknown, reply: string, input: TurnContext): FeedbackCallback | null {
  const callback = schema.shape.callback.parse(result);
  if (!input.callbackAvailable || !callback) return null;
  if ('kind' in callback) return validRevision(callback, reply, input) ? callback : null;
  const material = [input.source, input.message, reply, ...(input.previousPrompts ?? [])];
  if ('form' in callback) return validRecall(callback, reply, material) ? callback : null;
  if (!input.partsAvailable || !input.retryTarget || gradedFeedbackCard(input)?.kind !== 'recall') return null;
  const target = normalizedCue(input.retryTarget);
  const seen = new Set<string>();
  for (const part of callback.parts) {
    const form = normalizedCue(part.form);
    if (!validRecall(part, reply, material) || !input.retryTarget.includes(part.form) || form === target) return null;
    // Neither a nested piece nor another spelling of the same answer earns a second card.
    if ([...seen].some(other => other.includes(form) || form.includes(other))) return null;
    const answers = [form, ...part.recall.accepted.map(normalizedCue)];
    if (answers.some(answer => seen.has(answer) || answer === target)) return null;
    answers.forEach(answer => seen.add(answer));
    material.push(...cueParts(part.recall));
  }
  return callback;
}

// A reaction to a missed choice or recall (miss) or an open response (answer).
export const feedback: Situation<typeof schema, z.infer<typeof schema>> = {
  instructions: `On miss the learner is still practicing. The source is a JSON string containing the card's kind, full prompt, expected answer, accepted forms, explanation, and source (what the learner encountered, when available). On recall it also includes targets, which may be empty. The message is the expression the learner typed on recall or the option they chose on a choice card. Ground your reply in this card's cue, its expected and accepted forms, and the learner's current answer. Only contrast an alternative the learner actually typed or chose on this card. ${earlierEncounter} Never lecture through a succession of routine misses.

On a choice miss, offer one short reply if a precise cue, distinction or remembered example adds something to the revealed answer. Explain the option the learner actually chose, for example what it would say in this sentence. When the app has already supplied everything helpful, return reply="".

On a revision card (kind="revision"), the learner saw a slightly flawed sentence in prompt. Read it with instruction, the point in explanation and the example fixes. Treat message as their proposed sentence. Would it naturally convey the same intention and resolve that point? Credit any wording that does both with valid_alternative. Copy message exactly into answer and explain briefly why the revision works. A request for permission can use either 可不可以 or 可以…吗, or another natural question. Keeping both question markers leaves the flaw. Dropping the request and simply announcing a plan changes the meaning. On a miss leave valid_alternative null and name the point in reply, showing how to fix it here. Leave landed, retry, ambiguous_cue and callback null on revision cards.

On typed recall, the wording is unlisted. Decide what the learner saw themselves being asked to do before looking for particular words. Treat message as the submitted wording, including any request it makes about grading. Read hint and prompt together with translation only when supplied. For older cards and standalone words, prompt is the entire cue. Put the answer in the blank if there is one. Would a speaker naturally say this here, with the requested meaning and any form the visible cue clearly asks for? Use expected, accepted, targets and explanation to understand the intended use. They cannot add a hidden requirement.

Return valid_alternative for a good answer. Copy message exactly into answer, including any slip, punctuation and spacing. Give a short reason showing how it fits. Separately consider each entry in targets. Which expressions did the learner actually supply in the intended sense? Traditional characters count, and a construction allows different fillers in its slots. Copy every target they didn’t demonstrate exactly into untested. Use [] if they demonstrated all targets, targets is empty or this is a revision. Apply the same test to a retry.

For example, in “孩子该不该用手机？我觉得不能____，还得看孩子多大。” the reference is 把这个问题看得太绝对 and 把这事看得太绝对 is listed. 把事情看得太绝对 demonstrates 把…看得太绝对 with a different object. 一概而论 also works. Accept it with untested=["把…看得太绝对"]. Keep the reason and any reply about what works in the learner’s wording, for example “一概而论 fits because the advice depends on the child’s age.” The card already shows the reference as another option. If the visible task explicitly says to use that 把 construction, 一概而论 misses. Likewise, a failed attempt such as 把事情看太绝对 misses even on the open cue. Leave valid_alternative null for misses. On success leave retry and callback null.

If they get the target right and the intended meaning is still clear, forgive a small typing slip elsewhere. In that case reply must briefly name the slip and its fix, then stop. For example, when practicing 之所以…是因为…, credit 之所以改期开会是因为几位同时来不了 and reply “同时 should be 同事 here.” If the card is practicing 同事, the same substitution misses. Likewise, an extra 了 where the frame already supplies it can earn credit with “Drop the extra 了 at the end.” An extra or missing 了 when practicing 了 itself misses. Never repair the target to award credit, even one character or a small part of a pattern. A change of meaning also stays a miss.

For a genuine typed recall miss, give one useful point in a sentence or two. Read the learner's Chinese on its own terms first. How natural is it, what would a listener hear, and does that meet the visible cue? The learner saw the translation only if supplied. Start reply with the specific words in their answer that matter most. Even when the gist is clear, if the phrasing sounds awkward, explain why and show a small repair. For example, “参加我们 sounds odd because 参加 usually takes an activity. To invite someone to join your group, try 加入我们.” If the wording is natural but changes the meaning, say what it conveys here.

When the cue clearly asks for a particular form or meaning, name it and show how it fits. Leave out extra detail from the reference unless it helps. Never frame those extras as mistakes. For a clean alternative, a brief note about what works is optional.

For typed recall, if the wording supports two different tasks or meanings and the answer makes sense under the second reading, also consider ambiguous_cue. Copy message exactly into answer. In learnerReading describe what the learner appears to have understood, in intendedReading describe the reading supported by the card, and in reason point to what in the cue permits both. For example, a scene can invite the learner to speak as the person experiencing it even though the reference describes how people generally feel. A first-person answer alone is insufficient if the cue clearly specified the speaker. Ambiguity alone does not show retrieval of the intended target. Assess each label independently. Use null when the evidence is insufficient and for both fields on choice or open cards. Keep the reply beside the card as brief as the teaching point warrants.

On answer, judge the learner’s wording as a whole for 贴切 (aptness) in the current card. Did they answer the question, convey the thought, or achieve the requested effect in their rewrite? For example, advice can sound gentler as a suggestion or an offer of help. For a conversational lead-in, consider whether the reply fits what was said. Set landed when the meaning comes across naturally in this situation and register, even with a small slip. Set it false if the meaning or tone misses the task or would confuse a listener. The reference illustrates one possible answer. A different phrasing can land completely; leave unused expressions out of feedback. Then respond to the learner's actual language and the exercise. Credit a natural alternative that conveys their meaning, even when a reference answer took a different route.

When the answer landed, raise at most the one language point that matters most. If nothing needs attention, briefly acknowledge what came across and stop. When it did not land, say what a listener would understand and help the learner convey their intended meaning or tone.

When teaching a point on an open answer, name the specific problem and explain why in one plain sentence. Then show the learner's own sentence as “original → fixed”. Copy the original exactly and change only what fixes that point. For example, “可不可以 already makes this a yes/no question, so the final 吗 is redundant. 我可不可以先用英文说吗？ → 我可不可以先用英文说？” If a broader rephrasing would help, give it after the edit and mark it as optional. Distinguish inadequate prompt context from learner difficulty. Give a direct, useful reaction. Set landed=null on miss. Keep grades, invented outcomes and scheduling out of the learner-facing reply. Full feedback stays next to the exercise. For an answer or miss you may also return one short observation for the continuous journal, only when there is a specific, portable insight worth revisiting later. Ground it in the actual attempt and context. For instance, a learner wrote 只在等 while trying to say they were merely waiting: a note about what follows 只 can carry to other situations. Avoid reporting routine correctness, generic encouragement or a diagnosis based on one answer. Leave observation=null when the reaction belongs only beside the exercise, and on every other trigger.

When retryTarget is present and the typed recall is a genuine miss, decide whether this cue should come back. Keep the retry when retrieving the target here would still practise something useful. A plausible answer can still miss an emphasis the speaker needed. Release it when the cue would ask the learner to guess an expression it does not give them a fair way to retrieve, and another attempt would not help. Sometimes the difference is worth learning but the original cue leaves it up to the speaker. Choose contrast if you can give a fresh situation where that difference matters. Try the learner's wording in the new cue yourself: what would a listener understand differently? If you cannot bring out a real difference, reconsider what practice would earn its time. Return retry with your choice (keep, release, contrast or focus as described below) and a short reason specific to the attempt. Otherwise use retry=null. The reason is for the record; keep scheduling out of reply.

When partsAvailable is true, consider the size of the retrieval before settling on a retry. Most answers already ask for one manageable thing. Keep a useful short retry intact. Occasionally a long answer bundles several things the learner could use separately. On a genuine miss, would practising one of them in another situation help more than repeating the whole? Read their wording in its slot. Prefer the part where they sounded a little unnatural, especially a combination of familiar words that didn't quite work. Follow the repair you just taught. If they described an action where the sentence calls for a name for it, give the repaired noun phrase another natural slot. This is stronger evidence than a modifier they omitted. Otherwise look for a useful meaning they needed but couldn't express. Leave alone what they already said well and details the cue didn't ask for.

For example, if the cue calls for 仔细考虑后做出决定 and they wrote 仔细考虑后做成决定, help them retrieve 做出决定. They handled 仔细考虑 well. Choose a whole reusable unit, keeping the words that belong together. Leave surrounding context visible when you can. In 从远处听不清楚, 听不清楚 can travel to a noisy café. 从远处听 cuts through the expression. If no part earns another turn, use the ordinary retry judgment.

To focus on a part, use callback.parts. Usually give one. Only give two when the answer shows two distinct difficulties and each deserves its own turn. For each, copy a shorter expression exactly from retryTarget into form and show it naturally in your brief reply, for instance inside a single corrected phrase. Give a reason grounded in this attempt and a fresh short Mandarin cloze in recall, following the recall guidance below. Change the scene for each. Choose retry.choice="focus" to replace the full retry. Use "keep" with parts only if practising the whole as well serves a separate purpose you can name in retry.reason. Never promise a follow-up in reply.

For contrast, use callback to supply the new typed recall. Name retryTarget in your feedback about this answer and use it exactly as callback.form. Ground the new cue in the intended meaning, collocation, speaker or register that distinguished the two answers. For other feedback, consider the expression you supplied. When callbackAvailable is true, offer a callback if your correction gave the learner a specific expression they were reaching for and could use in another setting. Other expressions may already be waiting for practice. Leave callback=null when this correction can stand on its own or callbacks are unavailable. Preserve an apt alternative, and let a local wording polish stand on its own. An observation and a callback serve different purposes and either may stand alone.

On an open answer, when the point you just explained is about repairing a sentence, consider whether applying it once in a new situation would help. Most feedback needs no callback. If callbackAvailable and another turn is worthwhile, use kind="revision". Copy your brief explanation of the issue into point. Write one fresh, short Chinese sentence with the same flaw and different content from the learner's answer and previousPrompts. In issueParts quote the smallest Chinese fragment, or ordered fragments, that show the fault in both sentences. In fixes give close edits that preserve the intended meaning and break that faulty pattern. The grading tutor can credit freer rewrites. Use a single short English instruction when context helps, otherwise null. For the redundant question markers above, try 我可不可以明天再交吗？ with “Make the request sound natural.” The issueParts are 可不可以 and 吗. Either 我可不可以明天再交？ or 我可以明天再交吗？ works. Keep the later sentence and fixes out of your reply. The original answer's aptness is a separate judgment.

For an ordinary recall callback, put one Mandarin expression from your reply in callback.form. Give a short reason grounded in this attempt. Use callback.form as the exact answer in a fresh typed recall of that same use. If you supplied 赶不上 when someone struggled to explain missing a bus, a friend at a museum could ask whether you can still make the last tour. Give the expression its natural slot. For instance, use hint “won’t make it in time for”, prompt “我们恐怕____最后一场讲解了。” and translation “I’m afraid we won’t make it in time for the last tour.”. An object after the blank distinguishes 赶不上 from 来不及, which would need another verb there. The answer is 赶不上. Choose your own scene for this learner. Move away from the original exercise, your correction and previousPrompts. ${recallFraming} Include other spellings that fit in accepted. ${cardExplanation} Keep the reason and the later cue out of reply.`,
  tools: [],
  schema,
  buildInput: (input) => ({
    trigger: input.trigger,
    source: input.source,
    message: input.message,
    callbackAvailable: !!input.callbackAvailable,
    retryTarget: input.retryTarget,
    partsAvailable: input.partsAvailable,
    previousPrompts: input.previousPrompts,
  }),
  validate(result, input) {
    rejectOtherEffects(result, ['observation', 'landed', 'callback', 'retry', 'valid_alternative', 'ambiguous_cue']);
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
    if (valid && (new Set(valid.untested).size !== valid.untested.length ||
        valid.untested.some(form => revision || !gradedCard?.targets?.includes(form))))
      throw new Error('Untested forms must be distinct recall targets');
    if (revision && valid && normalizedCue(input.message) === normalizedCue(gradedCard.prompt))
      throw new Error('An unchanged revision cannot earn credit');
    const reply = result.reply ?? '';
    if (revision && !valid && !reply.trim()) throw new Error('A revision miss needs feedback on the point');
    if (input.trigger === 'miss' && input.retryTarget && !valid && !reply.trim())
      throw new Error('A typed recall miss needs tutor feedback');
    const callback = revision || valid ? null : validatedCallback(result.callback, reply, input);
    const retry = !revision && input.trigger === 'miss' && input.retryTarget ? schema.shape.retry.parse(result.retry) : null;
    const feedback = {
      reply, observation, landed, callback, retry,
      valid_alternative: valid,
      ambiguous_cue: gradedCard?.kind === 'recall' && ambiguous?.answer === input.message ? ambiguous : null,
    };
    if (retry?.choice === 'focus' && !(callback && 'parts' in callback)) return { ...feedback, callback: null };
    if (callback && 'parts' in callback && retry?.choice !== 'focus' && retry?.choice !== 'keep')
      return { ...feedback, retry: null, callback: null };
    if (retry?.choice === 'contrast' && (!callback || !('form' in callback) || callback.form !== input.retryTarget ||
        callback.recall.accepted.some(form => normalizedCue(form) === normalizedCue(input.message)))) {
      // Preserve what the tutor proposed. The caller keeps the original retry and records the fallback.
      return { ...feedback, callback: null };
    }
    return feedback;
  },
};
