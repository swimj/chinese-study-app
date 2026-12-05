// Compare the original menu with the growth judgment on a recorded context answer.
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { readGrowthReceipts } from './reader-catalog.ts';
import { readerLedger, type ReaderDecisionRow } from './reader-ledger.ts';

const outcomes = ['accepted', 'below-threshold', 'no', 'none-fits', 'error'] as const;
const probability = z.number().min(0).max(1);
const callSchema = z.object({
  stage: z.string(), model: z.string().optional(), outcome: z.string().optional(),
  source: z.string().optional(), questionType: z.string().optional(),
  options: z.array(z.object({ id: z.string(), senseId: z.string().nullable(), label: z.string().optional() })).catch([]),
  selectedOption: z.string().nullish(), acceptedSenseId: z.string().nullish(),
  probabilities: z.record(z.string(), probability).nullish().catch(null), threshold: probability.nullish().catch(null),
  candidate: z.string().optional(),
});
const evidenceSchema = z.object({
  policyVersion: z.number().int().optional().catch(undefined),
  release: z.object({ id: z.string(), digest: z.string() }).optional().catch(undefined),
  localSpan: z.object({ start: z.number(), end: z.number() }).optional().catch(undefined),
  candidates: z.array(z.object({ senseId: z.string(), label: z.string(), pinyin: z.string().optional() })).catch([]),
  calls: z.array(z.unknown()).catch([]),
});

function inspect(row: ReaderDecisionRow) {
  const evidence = evidenceSchema.parse(row.result.evidence ?? {});
  const calls = evidence.calls.flatMap(raw => {
    const call = callSchema.safeParse(raw);
    return call.success ? [call.data] : [];
  });
  const decision = calls.find(call => call.stage === 'decision' && call.model === 'liquid/d1-ultra');
  const context = calls.find(call => call.stage === 'context');
  const answered = row.result.route === 'context' && !!row.result.answer && context?.outcome === 'answered';
  return { row, evidence, decision, context, answered };
}
type Lookup = ReturnType<typeof inspect>;
type Decision = NonNullable<Lookup['decision']>;
type Receipt = NonNullable<ReturnType<typeof readGrowthReceipts>>[number];

const matched = 'linked to the selected card';
const offered = 'linked to another offered card';
const negative = 'confident negative linked to an offered card';
const unselected = 'linked to an offered card (no card selected)';
const unoffered = 'linked outside the offered cards';
const added = 'added a new sense';
const kept = 'kept with the passage';
const compared = new Set([matched, offered, negative, unselected, unoffered, added, kept]);

function hasRecordedMenu(call: Decision) {
  const cards = call.options.filter(option => option.senseId);
  if (!cards.length || call.options.length !== cards.length + 1 ||
      call.questionType !== (cards.length === 1 ? 'singleton' : 'menu') || call.threshold == null) return false;
  if (call.outcome === 'error') return true; // The provider returned no winner.
  const selected = call.options.find(option => option.id === call.selectedOption);
  if (!selected || winningProbability(call) == null) return false;
  switch (call.outcome) {
    case 'accepted': return !!selected.senseId && selected.senseId === call.acceptedSenseId;
    case 'below-threshold': return !!selected.senseId;
    case 'no': return call.questionType === 'singleton' && selected.senseId === null;
    case 'none-fits': return call.questionType === 'menu' && selected.senseId === null;
    default: return false;
  }
}

function classify(original: Lookup, answer: Lookup, receipt: Receipt | undefined, hasCatalog: boolean) {
  const call = original.decision;
  if (!call) return 'not comparable (no recorded d1-ultra decision)';
  const historical = [original, answer].some(({ evidence }) => !evidence.release || evidence.release.id === 'seed');
  if (historical || call.source === 'dictionary') {
    return 'not comparable (seed, unversioned release or dictionary card)';
  }
  if (call.source !== 'catalog' || original.evidence.policyVersion === undefined || !hasRecordedMenu(call)) {
    return 'not comparable (incomplete decision evidence)';
  }
  if (!answer.answered) {
    if (call.outcome === 'accepted' && !answer.context) return 'no stronger-model comparison answer';
    return 'not comparable (no stronger-model comparison answer)';
  }
  if (answer.context?.model !== 'gpt-6.2-sol') return 'not comparable (context model differs or is unknown)';
  if (answer.row.feedback || receipt?.flagged) return 'not comparable (flagged answer)';
  if (!receipt) return hasCatalog ? 'pending growth' : 'not comparable (missing catalog sidecar)';
  if (!receipt.outcome || receipt.flagged === undefined) return 'not comparable (incomplete growth receipt)';
  if (!receipt.model || receipt.instantMatch) return 'not comparable (no growth model judgment)';
  if (receipt.outcome === 'added') return added;
  if (receipt.outcome === 'occurrence') return kept;
  if (!receipt.senseId) return 'not comparable (growth link missing sense ID)';
  const selected = call.options.find(option => option.id === call.selectedOption);
  if (selected?.senseId === receipt.senseId) return matched;
  if (!call.options.some(card => card.senseId === receipt.senseId)) return unoffered;
  const winning = winningProbability(call);
  if ((call.outcome === 'no' || call.outcome === 'none-fits') &&
      winning != null && call.threshold != null && winning >= call.threshold) return negative;
  return selected?.senseId ? offered : unselected;
}

// A learner can retry a second look. Attribute one answer to the original menu,
// preferring the latest unflagged successful answer over failed or flagged retries.
function comparisonAnswer(original: Lookup, rechecks: Lookup[]) {
  const attempts = [original, ...rechecks];
  return attempts.findLast(lookup => lookup.answered && !lookup.row.feedback)
    ?? attempts.findLast(lookup => lookup.answered) ?? attempts.at(-1)!;
}

function winningProbability(call?: Decision) {
  return call?.selectedOption ? call.probabilities?.[call.selectedOption] : undefined;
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
  const matches = below.filter(item => item.category === matched);
  const denominator = below.filter(item => compared.has(item.category)).length;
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
  const lookups = [...ledger.rows()].map(inspect).sort((a, b) =>
    a.row.completedAt.localeCompare(b.row.completedAt) || a.row.id.localeCompare(b.row.id));
  const rechecks = groupBy(lookups.filter(lookup => lookup.row.previousDecisionId), lookup => lookup.row.previousDecisionId);

  const cases = lookups.map(lookup => {
    const answer = lookup.decision ? comparisonAnswer(lookup, rechecks.get(lookup.row.id) ?? []) : lookup;
    const receipt = byId.get(answer.row.id);
    const category = classify(lookup, answer, receipt, receipts !== undefined);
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
    'Comparable growth added a new sense: ' + decisions.filter(item => item.category === added).length +
      ' · kept with the passage: ' + decisions.filter(item => item.category === kept).length +
      ' · confident no/none-fits linked to an offered card: ' + decisions.filter(item => item.category === negative).length,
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
