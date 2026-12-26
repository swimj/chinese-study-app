import { z } from 'zod';

export const learningMomentPath = '/api/tutor-mcp/moments';

export const learningMomentFields = {
  title: z.string().trim().min(1).max(120).describe('A short title for this moment.'),
  forms: z.array(z.string().trim().min(1).max(200)).max(16).describe('The Mandarin words, phrases or constructions involved. Use [] if no specific form applies.'),
  learnerQuote: z.string().min(1).max(2000).regex(/\S/u).describe('Quote the learner verbatim. If a save request refers back, quote the earlier learner wording that identifies the moment.'),
  difficulty: z.string().trim().min(1).max(2000).describe('What the learner found difficult, or the point they explicitly wanted to keep.'),
  explicitSave: z.boolean().describe('True when the learner explicitly asked to record this moment.'),
  tutorFeedback: z.string().trim().min(1).max(2000).optional().describe('Any explanation or correction ChatGPT already gave for this point. Omit if none.'),
};

export const learningMomentSchema = z.strictObject(learningMomentFields);
export const learningMomentRequest = learningMomentSchema.extend({ id: z.uuid() });
export const momentWindowMs = 10 * 60_000;

function normalizedQuote(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');
}

function formKey(forms: string[]) {
  return JSON.stringify([...new Set(forms.map(form => form.normalize('NFKC').trim()))].sort());
}

/** Allow a small change in a copied excerpt, while protecting a different Mandarin example. */
function sameWording(left: string, right: string) {
  const a = normalizedQuote(left);
  const b = normalizedQuote(right);
  if (a === b) return a.length > 0 || left === right;
  const budget = Math.min(12, Math.floor(Math.min(a.length, b.length) / 12));
  if (!budget || Math.abs(a.length - b.length) > budget) return false;
  const han = /[^\p{Script=Han}]/gu;
  if (a.replace(han, '') !== b.replace(han, '')) return false;

  // Strip the common prefix and suffix. Only one short differing span may remain.
  let start = 0;
  const shortest = Math.min(a.length, b.length);
  while (start < shortest && a[start] === b[start]) start++;
  let end = 0;
  while (end < shortest - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  return Math.max(a.length, b.length) - start - end <= budget;
}

export function sameLearningMoment(moment: z.infer<typeof learningMomentSchema>, previous: { text: string; context: Record<string, unknown> }) {
  const forms = previous.context.forms;
  return previous.context.source === 'ChatGPT' && Array.isArray(forms) && forms.every(form => typeof form === 'string') &&
    formKey(forms) === formKey(moment.forms) && sameWording(previous.text, moment.learnerQuote);
}
