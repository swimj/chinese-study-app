import { decisions } from '../src/practice/curation-report.ts';
import type { CurationView } from '../src/practice/curation-view.ts';
import { readerLedger } from '../src/reading/reader-ledger.ts';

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
  return decisions(input, { additions: members.length ? [{
    members: members.map(c => c.id), focus: 'Limit an action or add a reservation', objectives: ['contrast'],
    introduction: 'contrastLesson', pair, taughtAt: null, rationale: 'Reading lookups.',
  }] : [] });
}
