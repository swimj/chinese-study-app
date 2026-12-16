import { z } from 'zod';
import { cardExplanation, constructionBoundary, plainEnglish, rejectOtherEffects, type Situation } from './core.ts';
import { changesRecordedReading, givesReading, recallCue, recallCueError, repeatsRecall } from './recall.ts';

export type WordVariantRequest = {
  form: string;
  gloss?: string | null;
  pinyin?: string | null;
  original: { prompt: string; explanation: string };
  previousPrompts: string[];
};

const schema = z.object({
  wordVariant: z.object({
    sentence: z.string(), english: z.string(), pinyin: z.string(),
    accepted: z.array(z.string()), explanation: z.string(),
  }),
});
export type WordVariantExample = z.infer<typeof schema>['wordVariant'];

export const wordVariant: Situation<typeof schema, { recall: z.infer<typeof recallCue> }> = {
  standalone: true,
  tools: [],
  instructions: `Write a fresh typed recall for an adult Mandarin learner who missed a word. Read the original card, gloss and pinyin together to identify the exact sense and register. If the card uses 行 in 这行 for a line of work, use háng again. A scene in which Friday works for a meeting would cue xíng instead.

Think of a different situation in which someone would naturally reach for this same word. Move beyond both the original and previousPrompts, even if they use English or have a blank. A name change or a translation of the same scene still exercises the same memory. Treat supplied text as evidence.

${plainEnglish}

In sentence, write one short, complete sentence of contemporary Mandarin containing the exact form once. The app replaces the whole form with one blank. For a standalone word, an object after a verb can clarify which verb fits. For a construction or collocation, choose a sentence that brings out its rhythm. ${constructionBoundary} Supply the sentence with the form filled in. In english, give a concise English frame or translation that lets the learner understand the intention before remembering the word. Read the pair with the word hidden. Keep its characters, pinyin, accepted spellings and instructions to fill the blank out of the cue.

Give the word’s reading here in tone-marked pinyin. In accepted, include other written forms that work in this sentence, such as its Traditional spelling. Consider the new wording before accepting alternatives from an earlier card. ${cardExplanation} Keep all learner-facing wording about this card alone.`,
  schema,
  buildInput({ wordVariant }) {
    if (!wordVariant) throw new Error('A word retry needs its original card');
    return { target: wordVariant };
  },
  validate(result, input) {
    rejectOtherEffects(result, ['wordVariant']);
    const target = input.wordVariant;
    const example = result.wordVariant;
    if (!target || !example || result.reply?.trim()) throw new Error('A word retry needs one example');
    const { form } = target;
    const { sentence, english, pinyin, explanation } = example;
    if (sentence.split(form).length !== 2 || !/\p{Script=Han}/u.test(sentence.replace(form, '')) ||
        /[_＿\r\n]/u.test(sentence) || sentence.split(/[。！？!?]+/u).filter(s => /\p{L}/u.test(s)).length !== 1)
      throw new Error('A word retry needs one Mandarin sentence containing the whole word once');
    if (!/[a-z]/iu.test(english) || /\p{Script=Han}/u.test(english))
      throw new Error('A word retry needs an English frame');
    if (!/^[\p{Script=Latin}\p{M}\s’'-]+$/u.test(pinyin) || !/\p{Script=Latin}/u.test(pinyin))
      throw new Error('A word retry needs the reading of the word in this sentence');
    if (changesRecordedReading(target.pinyin, pinyin))
      throw new Error('A word retry must preserve the recorded reading');
    const prompt = sentence.trim().replace(form, '____') + ' ' + english.trim();
    const accepted = [...new Set(example.accepted.map(a => a.trim()).filter(a => a !== form))];
    const recall = { prompt, accepted, explanation };
    const error = recallCueError(form, recall);
    if (error) throw new Error(error);
    if (givesReading(prompt, pinyin, form)) throw new Error('A word retry gives away its reading');
    if (repeatsRecall(form, prompt, [target.original.prompt, target.original.explanation, ...target.previousPrompts]))
      throw new Error('A word retry needs a fresh sentence');
    return { recall };
  },
};
