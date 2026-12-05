// Compare the original menu with the growth judgment on a recorded context answer.
import { existsSync } from 'node:fs';
import { readGrowthReceipts } from './reader-catalog.ts';
import {
  comparedReaderDecisionCategories, inspectReaderDecision, readerComparisonAnswerPriority, readerDecisionCategory,
  readerDecisionMatchedCategory, readerGrowthCategories, winningProbability,
} from './reader-decision-comparison.ts';
import { readerLedger } from './reader-ledger.ts';

const outcomes = ['accepted', 'below-threshold', 'no', 'none-fits', 'error'] as const;
type Lookup = ReturnType<typeof inspectReaderDecision>;
type Receipt = NonNullable<ReturnType<typeof readGrowthReceipts>>[number];

// A learner can retry a second look. Attribute one answer to the original menu,
// preferring the latest unflagged successful answer over failed or flagged retries.
function comparisonAnswer(original: Lookup, rechecks: Lookup[]) {
  const attempts = [original, ...rechecks];
  return attempts.reduce((preferred, attempt) =>
    readerComparisonAnswerPriority(attempt) >= readerComparisonAnswerPriority(preferred) ? attempt : preferred);
}

function sample(original: Lookup, answer: Lookup, receipt?: Receipt) {
  const { row, evidence, decision } = original;
  const { start, end } = evidence.localSpan ?? row.input;
  const { text } = row.input;
  const snippet = (text.slice(Math.max(0, start - 22), start) + '【' + text.slice(start, end) + '】' +
    text.slice(end, end + 22)).replaceAll(/\s+/gu, ' ');
  const options = decision?.options.map(option => {
    const card = evidence.candidates.find(candidate => candidate.senseId === option.senseId);
    const label = card?.label ?? (option.id === 'yes' ? decision.candidate : undefined) ?? option.label;
    return [option.id, option.senseId, card?.pinyin, label].filter(Boolean).join(' ') + ' p=' + (decision.probabilities?.[option.id] ?? 'n/a');
  });
  const stronger = answer.answered ? answer.context?.model + ' ' + answer.row.result.answer!.span + ' · ' +
    answer.row.result.answer!.gloss : [answer.context?.model, answer.context?.outcome, 'no stronger-model comparison answer'].filter(Boolean).join(' · ');
  return [
    '    ' + snippet + '  [' + row.id + ']',
    '      Offered  ' + (options?.join(' | ') || 'unrecorded'),
    '      Winner  ' + (decision?.selectedOption ?? 'none') + '  p=' + (winningProbability(decision) ?? 'n/a') +
      '  threshold=' + (decision?.threshold ?? 'n/a'),
    '      ' + (answer === original ? 'Lookup' : 'Recheck') + '  ' + stronger +
      '  ·  growth ' + (receipt ? [receipt.outcome ?? 'unknown outcome', receipt.senseId, receipt.flagged && '(flagged)'].filter(Boolean).join(' ') : 'no receipt'),
  ].join('\n');
}

type Case = { lookup: Lookup; answer: Lookup; receipt?: Receipt; category: string };
function groupBy<T, K>(items: T[], keyOf: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
const cutoffBands = [0, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 1];
function headline(cases: Case[]) {
  const below = cases.filter(item => item.lookup.decision?.outcome === 'below-threshold');
  const matches = below.filter(item => item.category === readerDecisionMatchedCategory);
  const denominator = below.filter(item => comparedReaderDecisionCategories.has(item.category)).length;
  const rate = denominator ? (100 * matches.length / denominator).toFixed(1) + '% of comparable decisions' : 'rate unavailable';
  return { matches, text: matches.length + ' matched · ' + denominator + ' comparable · ' + below.length + ' below-threshold in total · ' + rate };
}

export function readerDecisionReport(databasePath: string, sampleLimit = 3) {
  const ledger = readerLedger(databasePath);
  if (!existsSync(databasePath) && !existsSync(ledger.directory)) {
    throw new Error('Journal does not exist. Select an existing fixture or a journal copy.');
  }
  const receipts = readGrowthReceipts(databasePath);
  const byId = new Map(receipts?.map(receipt => [receipt.decisionId, receipt]));
  if (receipts && byId.size !== receipts.length) throw new Error('Duplicate decision ID in catalog receipts.');
  const lookups = [...ledger.rows()].map(inspectReaderDecision).sort((a, b) =>
    a.row.completedAt.localeCompare(b.row.completedAt) || a.row.id.localeCompare(b.row.id));
  const rechecks = groupBy(lookups.filter(lookup => lookup.row.previousDecisionId), lookup => lookup.row.previousDecisionId);

  const cases = lookups.map(lookup => {
    const answer = lookup.decision ? comparisonAnswer(lookup, rechecks.get(lookup.row.id) ?? []) : lookup;
    const receipt = byId.get(answer.row.id);
    const category = readerDecisionCategory(lookup, answer, receipt, receipts !== undefined);
    return { lookup, answer, receipt, category };
  });
  const decisions = cases.filter(item => item.lookup.decision);
  const accepted = decisions.filter(item => item.lookup.decision?.outcome === 'accepted');
  const lines = [
    'Below-threshold decisions where growth linked the selected card',
    headline(decisions).text,
    'Ledger rows: ' + cases.length + ' · d1-ultra decisions: ' + decisions.length +
      ' · rows without a d1-ultra decision: ' + (cases.length - decisions.length) + ' (includes rechecks)',
    'Accepted: ' + accepted.length + ' · no stronger-model comparison answer: ' +
      accepted.filter(item => !item.answer.answered).length + ' · with a stronger-model answer: ' + accepted.filter(item => item.answer.answered).length,
    'Comparable growth added a new sense: ' + decisions.filter(item => item.category === readerGrowthCategories.added).length +
      ' · kept with the passage: ' + decisions.filter(item => item.category === readerGrowthCategories.kept).length +
      ' · confident no/none-fits linked to an offered card: ' + decisions.filter(item => item.category === readerGrowthCategories.negative).length,
  ];
  if (!existsSync(ledger.directory)) lines.push('Lookup ledger absent. Copies need the .lookups directory to report recorded decisions.');
  if (!receipts) lines.push('Catalog sidecar absent. Growth receipts are unavailable.');

  const groups = groupBy(cases, ({ lookup }) => 'Policy ' + (lookup.evidence.policyVersion ?? 'unknown') + ' · ' +
    (lookup.decision ? lookup.decision.questionType ?? 'unknown question' : 'no d1-ultra decision'));
  for (const group of [...groups.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const items = groups.get(group)!;
    lines.push('', group + ' (' + items.length + ')');
    if (items[0].lookup.decision) {
      const byOutcome = groupBy(items, item => item.lookup.decision!.outcome);
      lines.push('  ' + outcomes.map(outcome => outcome + '=' + (byOutcome.get(outcome)?.length ?? 0)).join('  '));
      const { matches, text } = headline(items);
      lines.push('  Selected card matched growth: ' + text);
      if (matches.length) {
        const scores = matches.map(item => winningProbability(item.lookup.decision!)!);
        const bins = cutoffBands.slice(0, -1).map((lower, index) => {
          const upper = cutoffBands[index + 1];
          return '[' + lower.toFixed(2) + ', ' + upper.toFixed(2) + (upper === 1 ? ']' : ')') + ' ' +
            scores.filter(p => p >= lower && (p < upper || upper === 1)).length;
        });
        lines.push('  Winning probability for those matches: ' + bins.join(' | '));
      }
    }
    const categories = groupBy(items, item => [item.lookup.decision?.outcome, item.category].filter(Boolean).join(' · '));
    for (const label of [...categories.keys()].sort()) {
      const members = categories.get(label)!;
      lines.push('  ' + label + ': ' + members.length);
      for (const item of members.slice(0, sampleLimit)) lines.push(sample(item.lookup, item.answer, item.receipt));
    }
  }
  return lines.join('\n');
}
