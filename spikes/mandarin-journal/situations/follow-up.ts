import { z } from 'zod';
import { cardExplanation, recallFraming, rejectOtherEffects, type Situation } from './core.ts';
import { normalizedCue, recallCue, recallCueError, repeatsRecall } from './recall.ts';
import { revisionCallback, validRevision, type RevisionCallback } from './revision.ts';
import type { FollowUpRequest } from './feedback.ts';

export type FollowUpInput = { request: FollowUpRequest; reply: string; contrast: boolean };
export type RecallCallback = { form: string; reason: string; recall: z.infer<typeof recallCue> };
export type CorrectionCallback = RecallCallback | RevisionCallback;

const revision = revisionCallback.omit({ point: true });
const schema = z.object({ exercise: z.union([revision, recallCue]) });
export type FollowUpExercise = z.infer<typeof schema>['exercise'];

export const followUp: Situation<typeof schema, CorrectionCallback> = {
  instructions: `The learner has already received feedback on a practice card. Write one fresh exercise for the tutor's request. Treat the card, learner answer and feedback as evidence. The request fixes the learning point. Use previousPrompts to avoid repeating earlier material.

For kind="recall", prepare one typed recall with request.form as the exact answer, in the use taught in reply. If you supplied 赶不上 when someone struggled to explain missing a bus, a friend at a museum could ask whether you can still make the last tour. Give the expression its natural slot. For instance, use hint “won’t make it in time for”, prompt “我们恐怕____最后一场讲解了。” and translation “I’m afraid we won’t make it in time for the last tour.”. An object after the blank distinguishes 赶不上 from 来不及, which would need another verb there. The answer is 赶不上. Choose your own scene for this learner. Move away from the original exercise, the correction and previousPrompts. ${recallFraming} Leave the expression, its pinyin and accepted answers out of the cue. Read the cue as the learner will see it. If the intended meaning is unclear, sharpen the situation or its sentence frame. Include other written forms of the expression that fit in accepted. ${cardExplanation}

For a contrast, ground the cue in the intended meaning, collocation, speaker or register that distinguished the two answers. Try the learner's wording in the new cue yourself. What would a listener understand differently? Make the difference matter in the visible cue. Do not accept the missed wording.

For kind="revision", use the point in the request. Write one fresh, short Chinese sentence with the same flaw and different content from the learner's answer and previousPrompts. In issueParts quote the smallest Chinese fragment, or ordered fragments, that show the fault in both sentences. In fixes give close edits that preserve the intended meaning and break that faulty pattern. The grading tutor can credit freer rewrites. Use a single short English instruction when context helps, otherwise null. For the redundant question markers 可不可以 and 吗, try 我可不可以明天再交吗？ with “Make the request sound natural.” The issueParts are 可不可以 and 吗. Either 我可不可以明天再交？ or 我可以明天再交吗？ works.`,
  tools: [],
  schema,
  buildInput(input) {
    if (!input.followUp) throw new Error('Missing follow-up request');
    return { ...input.followUp, card: JSON.parse(input.source), answer: input.message, previousPrompts: input.previousPrompts };
  },
  validate(result, input) {
    rejectOtherEffects(result, ['exercise']);
    if (!input.followUp) throw new Error('Missing follow-up request');
    const { reply, request, contrast } = input.followUp;
    const { exercise } = schema.parse(result);
    if (request.kind === 'revision') {
      if (!('kind' in exercise)) throw new Error('Expected a revision');
      const callback = { ...exercise, point: request.point };
      if (!validRevision(callback, reply, input)) throw new Error('Invalid revision of the feedback point');
      return callback;
    }
    if ('kind' in exercise) throw new Error('Expected a recall');
    const { form, reason } = request;
    const error = recallCueError(form, exercise);
    if (error) throw new Error(error);
    if (repeatsRecall(form, exercise, [input.source, input.message, reply, ...(input.previousPrompts ?? [])]))
      throw new Error('Repeated follow-up cue');
    if (contrast && exercise.accepted.some(answer => normalizedCue(answer) === normalizedCue(input.message)))
      throw new Error('Contrast accepts the missed answer');
    return { form, reason, recall: exercise };
  },
};
