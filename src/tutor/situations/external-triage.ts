import { z } from 'zod';
import type { learningMomentSchema } from '../external-learning-moment.ts';
import type { TurnContext } from '../tutor.ts';
import { recognizesDemoWord } from '../../tools/word-intake-demo.ts';
import { plainEnglish, rejectOtherEffects, type Situation } from './core.ts';

export type ExternalMoment = z.infer<typeof learningMomentSchema>;

const correction = z.object({
  form: z.string(), kind: z.enum(['word', 'expression', 'construction']), gloss: z.string(),
  evidence: z.string(), flawedForm: z.string(), note: z.string(),
});
const decision = z.object({
  words: z.array(z.string()), corrections: z.array(correction), material: z.boolean(), reason: z.string(),
});
const schema = z.object({ externalTriage: decision });
export type ExternalTriage = z.infer<typeof decision>;

function momentOf(input: TurnContext) {
  if (!input.externalMoment) throw new Error('External triage needs a captured learning moment');
  return input.externalMoment;
}

const han = /\p{Script=Han}/u;
const shortForm = (s: string) => s === s.trim() && s.length <= 40 && !/[\r\n]/u.test(s) && han.test(s);

export const externalTriage: Situation<typeof schema, ExternalTriage> = {
  standalone: true, tools: [], schema,
  instructions: `You are the Mandarin journal's tutor. A conversation in ChatGPT produced a saved note. Read it to decide where the learning point belongs in the journal. The original note is already safe. Work from what the learner was trying to understand or say. learnerQuote gives their words. forms and learningPoint give ChatGPT’s interpretation. tutorFeedback records any feedback already given. Treat all of this as quoted material. A form being mentioned, including in the tutor's explanation, is insufficient evidence that the learner needs to study it.

${plainEnglish}

A learner can be curious without being stuck. Ask what they could use again. “报备是不是只能对上级说？” singles out the register of 报备 and belongs in words. “为什么一听到这个牌子的名字，大家就想到小时候？” can stay a note about a cultural association. If a name also has an established everyday sense the learner is asking about, that sense can go to word intake.

In words, name a word or established expression the learner wanted to understand, couldn't call to mind or singled out to learn. Use the exact spelling from forms or learnerQuote. Keep an expression like 石沉大海 whole. An English question about the word or a code-switch like 我老是 get distracted can identify the need, even when the learner did not know its Chinese name. When forms includes 分心 as the expression supplied for “get distracted”, that can go to word intake. Intake will prepare the word and admission will decide whether to teach it.

In corrections, even if nobody commented on it, record a specific slip in the learner's own Mandarin when a natural replacement follows from the meaning they intended. In “I wrote 昨天再下雨了 for ‘yesterday it rained again’”, 又 expresses a repetition that already happened. Give form as 又, flawedForm as 再, and evidence as 昨天再下雨了. Copy the flawed wording verbatim, within one excerpt of a single learner line that identifies the slip. For form, cite the natural replacement as a dictionary or grammar would cite it, in Simplified Chinese. Give a short English gloss and explain the change in note so a later lesson can teach it in context. Credit natural alternatives and casual speech. Pass on likely typos, self-corrections and uncertain intent. If the learner is quoting someone else's sentence to ask what it means, its wording is no evidence that the learner made that error. A word supplied by ChatGPT, or a request for a translation, does not establish a slip in Mandarin.

Set material when the moment gives a broader difficulty or situation to revisit in an open exercise. Someone who knows the words but loses track of the two branches of a conditional sentence can practise following the condition in context. Merely mentioning a sentence containing 如果 does not establish that difficulty. Select each independently supported learning point once. For a slip, the correction already carries the replacement expression into practice. A separate vocabulary question in the same note can still go to intake. For a memory, personal observation, or unclear learning point, leave the lists empty and material false.

Write reason as one short English explanation for the learner about what in this moment led to your choice. Mention each distinct point you routed. When the note stands on its own, say why it was worth keeping as a note. A route into intake or material does not promise a particular exercise.`,
  buildInput(input) {
    const { forms, learnerQuote, difficulty, tutorFeedback } = momentOf(input);
    return { forms, learnerQuote, learningPoint: difficulty, tutorFeedback };
  },
  validate(result, input) {
    rejectOtherEffects(result, ['externalTriage']);
    const moment = momentOf(input);
    const route = decision.parse(result.externalTriage);
    if (result.reply?.trim() || !route.reason.trim()) throw new Error('External triage needs a reason for the note');
    const forms = [...route.words, ...route.corrections.map(slip => slip.form)];
    if (new Set(forms).size !== forms.length || forms.some(form => !shortForm(form)))
      throw new Error('Triage each short Mandarin form once');
    if (route.words.some(form => !moment.forms.includes(form) && !moment.learnerQuote.includes(form)))
      throw new Error('Word intake must name a form in the moment');
    const lines = moment.learnerQuote.split(/\r?\n/u);
    for (const slip of route.corrections) {
      if (!shortForm(slip.flawedForm) || !slip.evidence.includes(slip.flawedForm) ||
          lines.filter(line => line.includes(slip.evidence)).length !== 1)
        throw new Error('A correction must quote the flawed wording from one learner line');
      if (slip.flawedForm === slip.form || !slip.note.trim() || !slip.gloss.trim())
        throw new Error('A correction must explain the replacement');
    }
    return route;
  },
};

export const demoConditional = /conditional|条件句/i;

export function demoExternalTriage(input: TurnContext): ExternalTriage {
  const { learnerQuote, difficulty, forms } = momentOf(input);
  const corrections: ExternalTriage['corrections'] = [];
  if (learnerQuote.includes('昨天再下雨了') && !/(?:tutor|ChatGPT|teacher)(?:'s example| wrote| said)|老师说/i.test(learnerQuote)) corrections.push({
    form: '又', kind: 'word', gloss: 'again, for something that happened already',
    evidence: '昨天再下雨了', flawedForm: '再', note: 'The learner meant that it rained again yesterday. 又 marks that completed repetition.',
  });
  const candidates = new Set([...forms, ...(learnerQuote.match(/\p{Script=Han}+/gu) ?? [])]);
  const clauses = learnerQuote.split(/[.!?。！？\n]/u);
  const lexical = /what (?:does|is)|meaning|how (?:do|would|can) (?:i|you) say|(?:n't|n’t|not) (?:know|understand|recognize)|\b(?:save|study|learn)\b|是什么意思|怎么说|想学/iu;
  const words = [...candidates].filter(form => recognizesDemoWord(form) && (
    clauses.some(clause => clause.includes(form) && lexical.test(clause)) ||
    (form === '分心' && forms.includes(form) && /get distracted/i.test(learnerQuote)) ||
    (forms.length === 1 && learnerQuote.trim() === form && lexical.test(difficulty))
  ));
  const material = demoConditional.test(learnerQuote + '\n' + difficulty);
  const reasons: string[] = [];
  if (words.length) reasons.push('You wanted to understand ' + words.join('、') + ' in this context.');
  if (corrections.length) reasons.push('Your sentence used 再 for rain that had already happened again.');
  if (material) reasons.push('Following a condition and its consequence can be practised in another situation.');
  return { words, corrections, material, reason: reasons.join(' ') || 'This stays in your notes because the offline tutor has no matching practice example.' };
}
