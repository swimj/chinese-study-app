import { decisions } from '../curation-report.ts';
import type { CurationView } from '../curation-view.ts';
import { readerLedger } from '../reader-ledger.ts';

export function lookupPair(path: string, forms = ['只', '只是']) {
  const ledger = readerLedger(path);
  for (const form of forms) {
    const text = form === '只' ? '我只买了一张票。' : '她想去，只是没空。';
    const start = text.indexOf(form);
    ledger.record({ documentId: 'story', blockId: form, endBlockId: form, sourceEnd: text.length,
      input: { kind: 'tap', text, start, end: start + 1 }, startedAt: new Date().toISOString(),
      result: { route: 'context', start, end: start + form.length,
        answer: { span: form, pinyin: form === '只' ? 'zhǐ' : 'zhǐshì', gloss: form === '只' ? 'only' : 'but' }, evidence: {} } });
  }
}

// Force the comparison even after feedback, to exercise the journal's own checks.
export function comparePair(input: CurationView, pair = ['只', '只是']) {
  const members = input.candidates.filter(c => c.lookups || c.learnerRequest);
  const head = members[0];
  const assessments = Object.fromEntries(input.candidates.map(c => {
    if (c === head) return [c.id, { focus: 'Limit an action or add a reservation', objectives: ['contrast'],
      introduction: 'contrastLesson', pair, value: 'high', taughtAt: null, rationale: 'Reading lookups.' }];
    if (members.includes(c)) return [c.id, { join: head.id, rationale: 'Same distinction.' }];
    return [c.id, { focus: c.label, objectives: [], introduction: 'none', value: 'low', taughtAt: null, rationale: 'Pass.' }];
  }));
  return decisions(input, { assessments, order: head ? [head.id] : [] });
}
