import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { recallGradeIds } from '../src/practice/recall-decision-question.ts';

export const categories = ['listed', 'alternative', 'clear_miss', 'ime_typo', 'wrong_sense', 'partial', 'cue_mismatch'] as const;
export const goldLabel = z.enum(recallGradeIds);
const header = ['id', 'category', 'sentence', 'cue', 'accepted', 'answer', 'gold', 'provisional', 'reason'];
const text = z.string().trim().min(1);
const form = text.regex(/^\p{Script=Han}+$/u);
const caseSchema = z.object({
  id: text, category: z.enum(categories),
  sentence: text.refine(s => !s.includes('**') && (s.match(/_+/g) ?? []).join() === '____', 'Expected one ____ blank'),
  cue: text, accepted: z.array(form).min(1), answer: form,
  gold: goldLabel, provisional: z.enum(['yes', 'no']).transform(v => v === 'yes'), reason: text,
});

export type RecallCase = z.infer<typeof caseSchema>;
export type Gold = RecallCase['gold'];
export type Category = RecallCase['category'];

export function loadRecallCases(tsv = readFileSync(new URL('./recall-cases.tsv', import.meta.url), 'utf8')): RecallCase[] {
  const [first, ...lines] = tsv.trimEnd().split(/\r?\n/);
  if (first !== header.join('\t') || !lines.length) throw new Error('Expected typed-recall case header and rows');
  const ids = new Set<string>();
  return lines.map((line, i) => {
    const cols = line.split('\t');
    if (cols.length !== header.length) throw new Error('Wrong column count in recall case line ' + (i + 2));
    const values = Object.fromEntries(header.map((key, index) => [key, cols[index]]));
    const row = caseSchema.parse({ ...values, accepted: values.accepted.split('|') });
    if (ids.has(row.id)) throw new Error('Duplicate recall case ' + row.id);
    ids.add(row.id);
    const listed = row.accepted.includes(row.answer);
    if (listed !== (row.category === 'listed') || (listed && row.gold !== 'fits')) {
      throw new Error('Listed-control mismatch in ' + row.id);
    }
    return row;
  });
}
