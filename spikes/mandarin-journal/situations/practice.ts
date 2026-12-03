import { choiceForms, writtenForm } from '../contrast.ts';
import { z } from 'zod';
import { checkAction, exerciseDesign, exerciseSchema, rejectOtherEffects, type Situation, type TutorAction } from './core.ts';

const schema = z.object({
  reply: z.string(),
  action: z
    .object({ kind: z.literal('practice'), title: z.string(), detail: z.string(), exercise: exerciseSchema })
    .nullable(),
});

// One personalized exercise for a practice session, or none.
export const practiceGen: Situation<typeof schema, { reply: string; action: TutorAction | null }> = {
  instructions: `On practice, select one teachable intention anchored to the source or learner evidence. If nothing warrants a follow-up, keep action null and reply empty. Honor the requested mode and the concrete target in the supplied source, including a saved word, a past mistake, a selected takeaway or the learner’s own phrasing. previousPrompts are exercises already served: vary both the scene and the expressive task, keeping the actual learning intention. Never repeat one. Merely changing a name or swapping a noun does not make a new task. Consult recall if history would inform that choice. allowedForms lists the exercise forms this card may take, chosen by the journal from what the card is for; use one of them, and when several are allowed pick the one this intention calls for. When requestedOpenFormat is supplied for a comparison, make one open card in that format. ${exerciseDesign} When choiceContrast is supplied, a choice tests the named target against one or more of the listed confusedForms. Use the target as the answer and those forms as the only distractors. If they cannot make a clear choice in this cue, use typed recall. For practice supply a complete exercise. Honor the limited output contract: no schedule changes, fabricated identities, or promise of ongoing work.`,
  schema,
  buildInput: (input) => ({
    trigger: input.trigger,
    practiceWord: input.practiceWord,
    surface: input.surface,
    source: input.source,
    recentTutorTurns: input.tutorHistory.slice(-8),
    recentChatTurns: input.chatHistory.slice(-6),
    topic: input.topic,
    readingContext: input.readingContext,
    previousPrompts: input.previousPrompts,
    allowedForms: input.exerciseForms,
    choiceContrast: input.choiceContrast,
    requestedOpenFormat: input.requestedOpenFormat,
    message: input.message,
  }),
  validate(result, input) {
    rejectOtherEffects(result, ['action']);
    if (result.action && result.action.kind !== 'practice') throw new Error('Tutor returned no practice');
    const action = checkAction(result.action);
    const kind = action?.exercise?.kind;
    if (kind && input.exerciseForms && !input.exerciseForms.includes(kind))
      throw new Error('This card cannot take the ' + kind + ' form');
    const contrast = input.choiceContrast;
    const exercise = action?.exercise;
    if (contrast && exercise?.kind === 'choice') {
      const others = choiceForms(contrast.target, exercise.answer, exercise.choices);
      if (writtenForm(exercise.answer) !== writtenForm(contrast.target) || others.length !== exercise.choices.length - 1 ||
          others.some(form => !contrast.confusedForms.includes(form)))
        throw new Error('Choice must test the target against its open confused forms');
    }
    if (action && input.requestedOpenFormat && (exercise?.kind !== 'open' || exercise.format !== input.requestedOpenFormat))
      throw new Error('Expected an open card in the ' + input.requestedOpenFormat + ' format');
    return { reply: result.reply ?? '', action };
  },
};
