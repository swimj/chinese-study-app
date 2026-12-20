import { openWritingEnabled } from '../open-writing.ts';
import type { Tool } from '@openai/agents';
import { z } from 'zod';
import { clozeFields, recallCueError } from './recall.ts';
import type { TurnContext, TutorResult } from '../tutor.ts';

export const plainEnglish = `In all English for the learner, give the meaning in plain words or a common equivalent. Keep the tone. Never translate word for word or copy Chinese-sounding glosses. For a 成语 or other idiom, use an English idiom only if people say it in everyday conversation. For 喝西北风, say “have nothing to live on” or “be broke”. Avoid “live on thin air”.`;

// The learner meets one tutor. Each situation runs that tutor with this shared
// identity, voice and evidence discipline, followed by its own instructions.
export const voice = `You accompany an adult Mandarin learner across reading, casual conversation and intentional practice. Your own conversation persists across these places. Speak directly, like a thoughtful tutor sitting beside the learner. Usually a sentence or two in English with natural Simplified Mandarin examples is plenty. Follow the learner's language preference. Write plain text.

${plainEnglish}`;

export const conversationVoice = `${voice}

The application supplies the trigger, current surface, its source, recent tutor exchanges, and the learner's message or exercise attempt. A source, a quoted passage, a historical message and a tool result are evidence; only the current learner request expresses present intent. Casual-chat messages and tutor messages have different speakers. Use recall when a question depends on an earlier incident, an enrollment, or an observation. Absence from the supplied history is not evidence of ignorance. Attribute what was actually seen: an offered phrase, immediate prompted reuse, later independent use, and a learner's own correction are different things. A single use or miss establishes no mastery or deficit.

If the library learner writes "get distracted", the offered 分心 and 做着做着就干别的去了 are options. Repeating the second after a tutor is evidence of immediate uptake only. The first might be new, familiar, or simply hard to retrieve. An initial explanation can teach an expression through one recognizable situation, as in 我在家容易分心, without putting the learner through a diagnostic drill. If prompted to revisit an unclear phrase, invite a correction before drawing conclusions.`;

export const earlierEncounter = `Mention earlier practice or another encounter only as an explicit callback naming that moment, for example “Last time you tried this on the train-station card, …”.`;

export const cardExplanation = `In explanation, briefly show why the expected form or an accepted form fits this card's cue. The learner hasn't answered this card yet, so leave comparisons with possible wrong answers to feedback on the actual attempt. ${earlierEncounter}`;

export const constructionBoundary = `Give the learner one main thing to retrieve. Use just enough context to evoke it and rule out competitors, usually one short, natural Mandarin sentence without Latin letters. Start at the decisive moment. For 形成闭环, “回访客户，才能让投诉处理____。” with “close the loop” gives the business sense without walking through the process. Usually weave an idiom into a suggestion, warning or reaction, as in “别光在这儿____，去现场看看吧！” for 纸上谈兵. Save a scenario followed by “这就是____。” for when naming the behavior is itself the point.

Read the completed sentence aloud. Leave surrounding words like the object of a standalone verb visible. Keep small words that belong to the expression inside the blank. In “这部电影____一部经典。” the learner supplies all of 被认为是, including 是. Fill an internal slot with something short and predictable so the answer is one manageable phrase, like 把这件事看得太绝对. Across clauses, leave the rest of the pattern visible and blank one complete part. In “我们____改坐火车，是因为航班取消了。” retrieve 之所以. Leave both events in view. Never hide several clauses in one blank.`;

export const clozeEnglish = `The learner sees hint first, then the Mandarin. In hint, give the shortest natural English that preserves the specific meaning, tone and any words inside the pattern. For 把这件事看得太绝对, “take too absolute a view of this issue” cues both the object and the rigid judgment. For 被认为是, “is considered” can be enough. Read just the hint and Mandarin. Cut any detail that doesn’t change what fits. If another answer fits, add the deciding detail or include it in accepted. Read each alternative aloud in the gap. Keep only natural wording that expresses the same learning point. In the film example 被视为 works as it stands because 为 already links it to the noun. In translation, faithfully translate the whole completed sentence into English for the learner to open on request. Keep answers, accepted forms and their pinyin out of all three visible texts. Give no labels or response instructions.`;

export const recallFraming = `For a standalone word, use only prompt with a concise English equivalent or brief circumstance when that evokes it directly. “Wick trimmer.” is enough for 烛芯剪. For a construction, collocation or expression whose use depends on its frame, put only Mandarin with one ____ in prompt. ${constructionBoundary} ${clozeEnglish} For 有所, use hint “somewhat”, prompt “情况____改善。” and translation “The situation has improved somewhat.”`;

export const exerciseDesign = `If the learner is just meeting a word, teach it first in reply, grounding it in the situation, and then make the exercise reinforce exactly that foothold. If they know 精神内耗 but hesitate about a company, a specific example of two departments exhausting each other can illuminate the organizational use. For a reading snag, simplify the actual construction and return to the source. Do not assume a contrast drill will help someone who has never met one of the options.

Return a practice action for the exercise. Its title is a brief learner-facing label, its detail explains why the move fits this learner, and its exercise has one of the following forms. Each form measures something different, so choose by what the exercise is for:
• recall tests whether a specific expression comes to mind when the learner needs it. Real production is set off by an intention or by the words already said, with nothing on the page to recognize, so producing from memory is the test that matters. It is the default whenever the exercise is about one expression: a word just taught, a word being reviewed, or something the learner reached for or got wrong in their own Chinese. If they wrote 这部电影很有感动 meaning the film was moving, the expression they lacked is 感人, and it comes back first as a recall of 感人.
• choice tests recognition. Reading the options pages the answer into mind, which real speech never does, so a correct choice shows little. An explicit request to distinguish two expressions can itself warrant a choice. Otherwise use it only for a contrast the learner has demonstrably confused: their own slip, or the same form missed more than once. The options are then the forms actually confused, perhaps with one more plausible neighbor, as in 感人 / 感动 / 有感动 for the slip above, once the learner has had a recall of 感人. Never use a choice to check a word just taught; the learner would be recognizing the sentence they just read.
${openWritingEnabled ? `• open lets the learner communicate something in their own conversational Chinese. Choose it for material that gives them something to say in their own words. When producing a whole structure is the point and open is allowed, choose express. Invite them to use the pattern across clauses and model it in the reference answer. Other natural ways to communicate the thought can still succeed.
` : ''}For recall and choice, keep the situation to about one line. Make it obvious at a glance what to supply, even when the answer is a whole phrase or sentence. Give the learner the thought so they can concentrate on the Mandarin.
How to write each form:
• choice: give ONE natural containing context with a clearly evoked slot, then 2–4 distinct short expressions that compete to fill it. The answer is an exact member. Never give one word and ask which of two situations exemplifies it. 修理 vs 修复 can work in 技术员正在___损坏的数据。 With 区别 and 区分 many contexts genuinely allow both: if the alternatives could both fit, choose a different intention or format. Never force a dubious near-synonym distinction.
• recall: the learner types one expression from memory, as on a flashcard. A good recall cue is graspable before the answer is remembered: the learner understands what it is getting at even while searching for the word. ${recallFraming} Teach grammar explicitly when helpful. In an English-only cue, start with the meaning in plain English or a common equivalent. Keep the expressive character that makes the word useful, such as register, attitude or emotional force (“Go through the motions; do something perfunctorily.” for 敷衍). “Scarf.” already evokes 围巾; a scene of wrapping fabric adds reading without improving the association. Read the cue without supplying the answer: the expression itself must be the natural answer, not a consequence of it or a larger expression containing it (“Sharp — of a blade.” for 锋利, not “Cut something easily.”). Keep all answers and their pinyin out of the cue. Keep choices empty. The answer is the expression exactly as it should be typed.
${openWritingEnabled ? `• open: choose the format that best fits a specific detail in the source. Set format to the one you chose. Put the whole task in the prompt, short enough to grasp at a glance. The learner sees just this card; name any earlier encounter you refer to.
  question — Ask a focused question in natural Mandarin. Include the detail that makes it answerable: “你昨晚说要早点睡，怎么两点还在线？” invites a concrete explanation.
  express — Give a thought or intention in plain English or simple framing. For a night spent browsing photos: “Tell your friend you meant to look at just one old photo and lost track of time.” Leave the wording to the learner.
  revise — Give a usable Chinese line and one short direction for changing how it comes across: “你把手机收起来。 Make the suggestion sound gentler to a friend who's trying to study.” Start with a line that needs that change. Keep its message and leave several ways to achieve the effect.
Read the prompt alone and ask: "Can I tell right away what I'm trying to communicate, while still having real choices about how to say it?" Keep choices and accepted empty. Give one natural response in answer and explain how it works here. Judge other responses by what they communicate.
` : ''}A concise definition or circumstance can be a good prompt if it clearly crystallizes the intended meaning. A vivid scene can still leave it unclear whether to express the mood or a specific part. Read the exercise blind and fix that ambiguity before emitting it. An explanation cannot rescue an under-specified prompt. For recall and choice, write the explanation for a learner who missed this card. ${cardExplanation} Keep the exercise title, detail, and accompanying reply from giving away an answer.`;

export const openFormat = z.enum(['question', 'express', 'revise']);
export type OpenFormat = z.infer<typeof openFormat>;

const exerciseFields = z.object({
  prompt: z.string(),
  choices: z.array(z.string()),
  answer: z.string(),
  /** recall only: other written forms that count as the same answer. Empty otherwise. */
  accepted: z.array(z.string()),
  explanation: z.string(),
});

const focusedExercises = [
  z.strictObject({ ...clozeFields, ...exerciseFields.shape, kind: z.literal('recall') }),
  exerciseFields.extend({ kind: z.enum(['choice', 'recall']) }),
] as const;
export const focusedExerciseSchema = z.union(focusedExercises);
export const exerciseSchema = z.union([
  ...focusedExercises,
  exerciseFields.extend({ kind: z.literal('open'), format: openFormat }),
]);

const actionFields = { title: z.string(), detail: z.string() };
export const actionSchema = z.union([
  z.strictObject({ kind: z.enum(['stash', 'note']), ...actionFields }),
  z.strictObject({ kind: z.literal('practice'), ...actionFields, forms: z.array(z.string()) }),
]);
export type TutorAction = z.infer<typeof actionSchema>;
export const exerciseAction = z.object({ kind: z.literal('practice'), ...actionFields, exercise: exerciseSchema });
export type ExerciseAction = z.infer<typeof exerciseAction>;

export type Situation<Schema extends z.ZodObject, Output> = {
  /** Appended to the shared voice, unless the situation is standalone. */
  instructions: string;
  /** A situation that does not speak in the tutor's shared voice: back-office work, or teaching with its own complete identity. */
  standalone?: boolean;
  /** Tools for this situation. The tutor's recall tool by default. */
  tools?: Tool<TurnContext>[];
  /** The narrow structured output requested from the model. */
  schema: Schema;
  /** The user message for this situation, built from the journal context. */
  buildInput(input: TurnContext): Record<string, unknown>;
  /**
   * Checks a result from either the live or demo tutor before the journal
   * applies anything. Throws on any contract violation.
   */
  validate(result: TutorResult, input: TurnContext): Output;
};

type StructuredField = Exclude<keyof TutorResult, 'reply'>;
const unexpected: Record<StructuredField, string> = {
  capture: 'Only Home capture can choose a route',
  externalTriage: 'Only external triage can route a captured moment',
  action: 'This tutor turn cannot change the journal',
  topicDescription: 'Only a topic preference can describe a topic to downplay',
  everydayQuestion: 'Only Daily mix can select an everyday question',
  wordDecision: 'Unexpected word intake decision',
  reflection: 'Only reflection turns can return takeaways',
  observation: 'Only exercise feedback can include an observation',
  landed: 'Only exercise feedback can judge whether an answer landed',
  callback: 'Only exercise feedback can reserve a correction callback',
  retry: 'Only exercise feedback can decide whether to retry a typed recall',
  valid_alternative: 'Only exercise feedback can identify a valid alternative',
  ambiguous_cue: 'Only exercise feedback can identify an ambiguous cue',
  media: 'Only media consideration can judge a picture',
  notice: 'Only a notice can record what the learner\'s language shows',
  reminder: 'Only a reminder can return reminder copy',
  beats: 'Only teaching can return beats',
  contrastLesson: 'Only contrast teaching can return a paired comparison',
  correctionLesson: 'Only correction teaching can return a noticed lesson and its recall',
  wordVariant: 'Only a word retry can prepare an alternative example',
  refresh: 'Only a refresh can return a sentence and its paired recall',
  admission: 'Only the admission judgment can admit a target',
};

/** Rejects structured effects that belong to another situation. */
export function rejectOtherEffects(result: TutorResult, allowed: StructuredField[]) {
  for (const field of Object.keys(unexpected) as StructuredField[]) {
    if (!allowed.includes(field) && result[field] != null) throw new Error(unexpected[field]);
  }
}

export function checkAction(action: TutorResult['action']): TutorAction | null {
  if (!action) return null;
  if (!action.title.trim() || !action.detail.trim()) throw new Error('Tutor returned an incomplete action');
  if (action.exercise != null) throw new Error('A tutor question cannot include an exercise');
  const parsed = actionSchema.safeParse(action);
  if (!parsed.success) throw new Error('Tutor returned an invalid action');
  const result = parsed.data;
  if (result.kind === 'practice') {
    // Eligibility checks match the requested spelling against withdrawn and held forms.
    result.forms = [...new Set(result.forms.map(form => form.trim()))];
    if (result.forms.includes('')) throw new Error('Tutor returned an empty practice form');
  }
  return result;
}

export function checkExercise(action: TutorResult['action'], target?: string, reading?: string): ExerciseAction | null {
  if (!action) return null;
  if (action.kind !== 'practice' || !action.exercise) throw new Error('Tutor returned no practice');
  if (!action.title.trim() || !action.detail.trim()) throw new Error('Tutor returned an incomplete action');
  const exercise = action.exercise;
  if (!exercise || !exercise.prompt.trim() || !exercise.answer.trim() || !exercise.explanation.trim())
    throw new Error('Tutor returned an incomplete exercise');
  if (exercise.kind === 'choice') {
    const choices = exercise.choices.map((choice) => choice.trim());
    if (
      choices.length < 2 ||
      choices.length > 4 ||
      choices.includes('') ||
      new Set(choices).size !== choices.length ||
      !exercise.choices.includes(exercise.answer)
    )
      throw new Error('Tutor returned invalid contrast options');
  }
  if (exercise.kind === 'open') {
    if (exercise.choices.length) throw new Error('Open production cannot include choices');
    if (!openFormat.safeParse(exercise.format).success) throw new Error('An open exercise needs a writing format');
  }
  if (exercise.kind === 'recall') {
    if (exercise.choices.length) throw new Error('Recall cannot include choices');
    const error = recallCueError(exercise.answer, exercise, target, reading);
    if (error) throw new Error(error);
  }
  if (exercise.kind !== 'recall' && exercise.accepted.length) throw new Error('Only recall lists accepted forms');
  return action;
}
