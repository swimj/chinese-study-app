import { z } from 'zod';
import type { AdmissionDecision } from '../../intake/admission.ts';
import { sourceView } from '../history-view.ts';
import { describeLookupSources, lookupView } from '../../reading/lookup-encounters.ts';
import type { TurnContext } from '../tutor.ts';
import { rejectOtherEffects, type Situation } from './core.ts';

const schema = z.object({
  admission: z.object({
    decisions: z
      .array(
        z.object({
          form: z.string().describe('The expression exactly as given in forms.'),
          admit: z.boolean(),
          reason: z.string().describe('One short internal sentence: why it is or is not worth practicing for this learner.'),
        }),
      )
      .describe('One decision per form, in the order given.'),
  }),
});

// The same back-office judgment reads asks, deliberate saves and historical reruns.
export const admit: Situation<typeof schema, AdmissionDecision[]> = {
  standalone: true,
  tools: [],
  instructions: `Decide which expressions are worth an intermediate-to-advanced adult Mandarin learner's practice time. Admitting one means teaching it on a lesson card and asking the learner to produce it from memory over the following days. Give one decision per form for the sense they encountered.

Read sent, context and replies together to understand why the learner brought it in. A question and all its clarifications are one encounter. The tutor's explanation, gloss and prepared example help identify the sense. Saving that explanation automatically adds no evidence. explicit=true means the learner deliberately asked to keep or learn it. A null flag is an older save whose intent was not recorded. Use the original wording when available. Weigh that interest alongside the situations in which they might actually say or write it.

Would this expression help them do something they are likely to need or want to talk about? A single encounter can be enough for a reusable skill. 报备 lets them notify someone for the record, 有所 in 有所改善 helps them qualify a change, and 石沉大海 fits a message that gets no reply. Look for transfer in this particular sense. A reference to a dish, a place like 静安寺, a pun tied to one post or an unusual regional or literary expression often only calls for understanding. For slang or coarse language, weigh whether this learner would naturally use that register with the people they talk to. Even a deliberate save can be curiosity. Consider specialist vocabulary when the learner's circumstances give them a recurring reason to use it.

Each form's encounters summarizes other evidence available in the record. Another intake or a selected reading passage can suggest repeated exposure. Compare otherIntakeContext, when available, with the present source before treating it as a different situation. Read the learnerChat quotation to see whether they used this particular word and sense, mentioned it, or used a compound that happens to contain the same characters. productionNeed quotes words from their own conversation that a reflection identified as a reach for this form. That strengthens the case even if they used English to fill the gap. A repeated question about the same quotation still shows curiosity about one situation. Missing evidence leaves room to admit a clearly transferable expression on its own merits.

For origin=lookup the learner looked up the expression while reading. Their gesture shows they needed its meaning in that moment. Each entry in encounters.lookups describes one group of answers with its count of distinct lookups, readingCount, dates, and a sentence from the latest encounter. Compare the gloss and sentence to the sense under review before counting that group as support. Another reading can show a wider use for the expression. Repeated taps in one passage may simply mean it was hard to recognize. Weigh that evidence against a concrete reason they might produce it. For a lookup candidate, mention the reading evidence in your reason.

When the case for productive practice is uncertain, leave the expression for recognition. Give one short internal reason naming the decisive evidence, for example "A useful way to keep a colleague informed" or "They saved a pun from one post to remember the joke." Nothing you write is shown to the learner.`,
  schema,
  buildInput({ admission }) {
    if (!admission) throw new Error('Missing admission request');
    const { origin, sent, context, replies, explanation, explicit, forms } = admission;
    return {
      origin, sent, context: sourceView(context), replies, explanation, explicit,
      forms: forms.map(({ form, pinyin, gloss, example, encounters }) => ({
        form, pinyin, gloss, example,
        encounters: {
          otherIntake: encounters.otherIntake, otherIntakeContext: sourceView(encounters.otherIntakeContext),
          selectedInReading: encounters.selectedInReading, selectedInPractice: encounters.selectedInPractice,
          selectedInMessage: encounters.selectedInMessage, learnerChat: encounters.learnerChat,
          productionNeed: encounters.productionNeed,
          lookups: encounters.lookups?.map(lookup => ({ form: lookup.form, ...lookupView(lookup) })),
        },
      })),
    };
  },
  validate(result, input) {
    rejectOtherEffects(result, ['admission']);
    const request = input.admission;
    if (!request) throw new Error('Missing admission request');
    const decisions = result.admission?.decisions;
    if (!decisions) throw new Error('The judgment returned no admission');
    if (decisions.length !== request.forms.length || decisions.some((d, i) => d.form !== request.forms[i].form))
      throw new Error('Decide each form once, in order');
    if (decisions.some((d) => !d.reason.trim())) throw new Error('An admission needs a reason');
    return decisions.map((d) => ({ form: d.form, admit: d.admit, reason: d.reason.trim() }));
  },
};

/**
 * The offline demo's deliberately simple policy: admit what the demo can teach,
 * and leave the rest as pieces. It still decides per form; nothing assumes admit-all.
 */
export function demoAdmission(input: TurnContext, teachable: (form: string) => boolean): AdmissionDecision[] {
  const request = input.admission;
  if (!request) throw new Error('Missing admission request');
  return request.forms.map(({ form, encounters }) => {
    if (request.origin === 'lookup') {
      const evidence = encounters.lookups?.[0];
      if (!evidence) throw new Error('Missing lookup encounter');
      const met = 'Looked up ' + evidence.count + ' times in ' + describeLookupSources(evidence);
      if (form === '散场') return { form, admit: true, reason: met + ' and useful for saying when a film or gathering lets out.' };
      if (form === '氍毹') return { form, admit: false, reason: met + ' to understand a specialized stage carpet.' };
      const admit = teachable(form) && form !== '屠龙之技';
      return { form, admit, reason: met + (admit ? ' and useful in everyday speech.' : ' and best kept for recognition.') };
    }
    if (form === '屠龙之技') return { form, admit: false, reason: 'A literary allusion saved out of curiosity.' };
    return teachable(form)
      ? { form, admit: true, reason: 'An everyday word the demo can teach.' }
      : { form, admit: false, reason: 'The demo only teaches its curated words.' };
  });
}
