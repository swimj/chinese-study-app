import { openWritingEnabled } from '../src/practice/open-writing.ts';
import { choiceForms, writtenForm } from '../src/practice/contrast.ts';
import { z } from 'zod';
import { normalizedCue } from './recall.ts';
import { checkExercise, exerciseAction, focusedExerciseSchema, exerciseDesign, rejectOtherEffects, type Situation, type ExerciseAction } from './core.ts';

const schema = z.object({
  reply: z.string(),
  action: (openWritingEnabled ? exerciseAction : exerciseAction.extend({ exercise: focusedExerciseSchema })).nullable(),
});

export const materialPrompt = 'practiceGen-material-v16';
export const materialSchema = schema.extend({ everydayQuestion: z.boolean() });
export const materialInstructions = `For Daily mix, use openWriting to choose what would give this learner something fresh to say. Stay with the selected writing intention. Compare the conversation the proposed task would invite with recentPrompts and the topics the learner asked to see less often. Different passages or speakers can still lead to the same conversation. Give older preferences progressively less weight. A fresh angle on the material is welcome.

When openWriting.readingRole is savedExpression, the encounter shows how target.form was used. Leave the passage and its attribution out of exercise.prompt. Name target.form in the task and invite a thought of the learner’s own. Usually one sentence about something familiar is enough. For 顾客, try “想想你常去的一家店。那里的顾客大多是什么人？” Prefer a single question like this over finishing someone else’s message with several points to cover. Use the expression naturally in the sample answer. Leave room for the learner to say it another way.

When openWriting.readingRole is passage, quote one short, accessible Mandarin sentence verbatim in exercise.prompt. Choose a line that stands on its own. Ask the learner to respond to what it says, explain a detail or put the idea in their own words. For example: “惟有到了夜深人静的时候，我才能安心读书。” Tell a friend the same thing in words you'd actually say. If the task works just as well without the line, make the connection clearer or choose a different line.

If the selected material offers no fresh task, return an empty turn. When openWriting.material is none the tutor has chosen an everyday question. Imagine answering it yourself: a real habit, small choice or familiar detail should come to mind immediately. “你平时怎么记下要买的东西？” works whether someone keeps a list or remembers as they shop. Choose a fresh subject and a natural Mandarin question the learner can answer in their own way. Set everydayQuestion to true only for this selection and use the open question format. Set it to false for a material-based exercise or an empty turn.`;

// One personalized exercise for a practice session, or none.
export const practiceGen: Situation<typeof schema, { reply: string; action: ExerciseAction | null; everydayQuestion?: true }> = {
  instructions: `Write one exercise for the requested task and focus. The encounter is what the learner met or said. Use earlierTeaching to build on what was shown. Move away from the situations and sentences in taughtWith. For compareForms or a requested comparison, test which expression fits one situation. Discuss both in explanation, allowing for genuine overlap. When learnerRequests is present, write one card serving those aims together. Let the request determine the task even without a saved target. Use the encounter for context and focus for the plan. ${openWritingEnabled ? 'For discretionary work only, if nothing warrants a follow-up, keep action null and reply empty.' : 'For a saved request, focus on the particular language the learner wanted to practise. If there is no specific language to practise or no suitable exercise, keep action null and reply empty.'} Honor the allowed forms and the supplied target, including a saved word, a past mistake, a selected takeaway or the learner’s own phrasing. previousPrompts are exercises already served: vary both the scene and the expressive task, keeping the actual learning intention. Never repeat one. Merely changing a name or swapping a noun does not make a new task. allowedForms lists the exercise forms this card may take, chosen by the journal from what the card is for; use one of them, and when several are allowed pick the one this intention calls for.${openWritingEnabled ? ' When requestedOpenFormat is supplied for a comparison, make one open card in that format.' : ''} ${exerciseDesign} For an English-only recall cue, omit hint and translation entirely. Empty strings in those fields would mark the card as a cloze. When choiceContrast is supplied, a choice tests the named target against one or more of the listed confusedForms. Use the target as the answer and those forms as the only distractors. If they cannot make a clear choice in this cue, use typed recall. For choice${openWritingEnabled ? ' and open' : ''} use accepted: []. For recall, check that neither the answer nor any accepted form appears in the cue. Honor the limited output contract: no schedule changes, fabricated identities, or promise of ongoing work.`,
  tools: [],
  schema,
  buildInput: (input) => ({
    trigger: input.trigger,
    target: input.practiceWord && {
      form: input.practiceWord.title,
      pinyin: input.practiceWord.pinyin || undefined,
      gloss: input.practiceWord.meaning || undefined,
      savedExample: input.practiceWord.example ? { text: input.practiceWord.example, translation: input.practiceWord.translation } : undefined,
    },
    ...input.writer,
    learnerRequests: input.learnerRequests,
    preparationRetry: input.preparationRetry,
    difficulty: input.difficulty,
    compareForms: input.compareForms,
    taughtWith: input.taughtWith,
    surface: input.surface,
    encounter: input.source || undefined,
    previousPrompts: input.previousPrompts,
    allowedForms: input.exerciseForms,
    choiceContrast: input.choiceContrast,
    ...(openWritingEnabled && { requestedOpenFormat: input.requestedOpenFormat, openWriting: input.openWriting }),
    message: input.message,
  }),
  validate(result, input) {
    rejectOtherEffects(result, ['action', 'everydayQuestion']);
    if (result.action && result.action.kind !== 'practice') throw new Error('Tutor returned no practice');
    const action = checkExercise(result.action, input.practiceWord?.title ?? input.choiceContrast?.target, input.practiceWord?.pinyin);
    const kind = action?.exercise?.kind;
    if (kind && (kind === 'open' && !openWritingEnabled || input.exerciseForms && !input.exerciseForms.includes(kind)))
      throw new Error('This card cannot take the ' + kind + ' form');
    const contrast = input.choiceContrast;
    const exercise = action?.exercise;
    if (exercise?.kind === 'recall' && (input.compareForms?.length ?? 0) > 1 && !exercise.prompt.includes('____'))
      throw new Error('A comparison recall needs one Mandarin sentence with one blank, a hint and a translation');
    if (result.everydayQuestion && (!input.openWriting || exercise?.kind !== 'open' || exercise.format !== 'question'))
      throw new Error('An everyday question needs a Daily mix open question');
    if (input.openWriting?.material === 'none' && action && !result.everydayQuestion)
      throw new Error('A card without journal material must be an everyday question');
    if (input.openWriting?.readingRole === 'savedExpression' && exercise?.kind === 'open' && !result.everydayQuestion) {
      const form = input.practiceWord?.title;
      if (!form || !exercise.prompt.includes(form)) throw new Error('Name the saved expression in the writing prompt');
      const sentence = normalizedCue(input.source);
      if (sentence && !normalizedCue(form).includes(sentence) && normalizedCue(exercise.prompt).includes(sentence))
        throw new Error('Leave the saved sentence out of the writing prompt');
    }
    if (contrast && exercise?.kind === 'choice') {
      const others = choiceForms(contrast.target, exercise.answer, exercise.choices);
      if (writtenForm(exercise.answer) !== writtenForm(contrast.target) || others.length !== exercise.choices.length - 1 ||
          others.some(form => !contrast.confusedForms.includes(form)))
        throw new Error('Choice must test the target against its open confused forms');
    }
    if (action && input.requestedOpenFormat && (exercise?.kind !== 'open' || exercise.format !== input.requestedOpenFormat))
      throw new Error('Expected an open card in the ' + input.requestedOpenFormat + ' format');
    return { reply: result.reply ?? '', action, ...(result.everydayQuestion && { everydayQuestion: true }) };
  },
};

export const topicPreferencePrompt = 'topicPreference-v2';
const topicSchema = z.object({ topicDescription: z.string() });
export const topicPreference: Situation<typeof topicSchema, string> = {
  standalone: true,
  tools: [],
  schema: topicSchema,
  instructions: `The learner chose “Less of this topic” on selectedPrompt. First identify what that card invited them to talk about. Compare each of the earlierOpenPrompts with that subject. Use an earlier card only if it clearly invites the same conversation and helps you name the subject of the selected card. A shared word, book or writing format alone is too little evidence. If the connection is uncertain, leave that card out.

For example, if the selected card asks what one troupe member misses about rehearsing together, another member’s memories of rehearsals can support “troupe members looking back on rehearsing together”. A question about remembering your keys adds nothing to that description. If the keys card is selected, “remembering to take your keys when leaving home” is sufficient even after several troupe cards.

Return one concrete English phrase of at most 160 characters that still describes the selected card on its own. Leave out unrelated subjects, judgments about the learner, and instructions to avoid a book or passage.`,
  buildInput: input => ({ selectedPrompt: input.source, earlierOpenPrompts: input.previousPrompts }),
  validate(result) {
    rejectOtherEffects(result, ['topicDescription']);
    const description = result.topicDescription?.trim();
    if (!description || description.length > 160) throw new Error('Expected a short topic description');
    return description;
  },
};
