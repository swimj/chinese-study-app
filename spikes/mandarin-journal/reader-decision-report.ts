// Compare the original menu with the growth judgment on a recorded context answer.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { readGrowthReceipts } from './reader-catalog.ts';
import {
  comparedReaderDecisionCategories, inspectReaderDecision, readerComparisonAnswerPriority, readerDecisionCategory,
  readerDecisionMatchedCategory, readerGrowthCategories, winningProbability,
} from './reader-decision-comparison.ts';
import { compareAnswers, readerLedger } from './reader-ledger.ts';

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

function offeredOptions({ evidence, decision }: Lookup) {
  const options = decision?.options.map(option => {
    const card = evidence.candidates.find(candidate => candidate.senseId === option.senseId);
    const label = card?.label ?? (option.id === 'yes' ? decision.candidate : undefined) ?? option.label;
    return [option.id, option.senseId, card?.pinyin, label].filter(Boolean).join(' ') + ' p=' + (decision.probabilities?.[option.id] ?? 'n/a');
  });
  return options?.join(' | ') || 'unrecorded';
}

function sample(original: Lookup, answer: Lookup, receipt?: Receipt) {
  const { row, evidence, decision } = original;
  const { start, end } = evidence.localSpan ?? row.input;
  const { text } = row.input;
  const snippet = (text.slice(Math.max(0, start - 22), start) + '【' + text.slice(start, end) + '】' +
    text.slice(end, end + 22)).replaceAll(/\s+/gu, ' ');
  const stronger = answer.answered ? (answer.contextModel ?? 'unknown model') + ' ' + answer.row.result.answer!.span + ' · ' +
    answer.row.result.answer!.gloss : [answer.context?.model, answer.context?.outcome, 'no stronger-model comparison answer'].filter(Boolean).join(' · ');
  return [
    '    ' + snippet + '  [' + row.id + ']',
    '      Offered  ' + offeredOptions(original),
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
function modelCounts(answers: Lookup[]) {
  const counts = new Map<string, number>();
  for (const { contextModel } of answers) {
    if (contextModel) counts.set(contextModel, (counts.get(contextModel) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([model, n]) => model + '=' + n).join(' · ');
}

const cutoffBands = [0, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 1];
function headline(cases: Case[]) {
  const below = cases.filter(item => item.lookup.decision?.outcome === 'below-threshold');
  const matches = below.filter(item => item.category === readerDecisionMatchedCategory);
  const comparable = below.filter(item => comparedReaderDecisionCategories.has(item.category));
  const denominator = comparable.length;
  const rate = denominator ? (100 * matches.length / denominator).toFixed(1) + '% of comparable decisions' : 'rate unavailable';
  const text = matches.length + ' matched · ' + denominator + ' comparable · ' + below.length + ' below-threshold in total · ' + rate;
  const models = modelCounts(comparable.map(item => item.answer));
  return { matches, text: models ? text + ' · comparable by context model: ' + models : text };
}

function readDecisions(databasePath: string) {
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

  return { ledger, receipts, byId, lookups, rechecks };
}

export function readerDecisionReport(databasePath: string, sampleLimit = 3) {
  const { ledger, receipts, byId, lookups, rechecks } = readDecisions(databasePath);
  const cases = lookups.map(lookup => {
    const answer = lookup.decision ? comparisonAnswer(lookup, rechecks.get(lookup.row.id) ?? []) : lookup;
    const receipt = byId.get(answer.row.id);
    const category = readerDecisionCategory(lookup, answer, receipt, receipts !== undefined);
    return { lookup, answer, receipt, category };
  });
  const decisions = cases.filter(item => item.lookup.decision);
  const comparable = decisions.filter(item => comparedReaderDecisionCategories.has(item.category));
  const accepted = decisions.filter(item => item.lookup.decision?.outcome === 'accepted');
  const lines = [
    'Below-threshold decisions where growth linked the selected card',
    headline(decisions).text,
    'Comparable decisions across all outcomes by context model: ' + (modelCounts(comparable.map(item => item.answer)) || 'none'),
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
      const models = modelCounts(members.map(item => item.answer));
      if (members[0].lookup.decision && models) lines.push('    Context answers: ' + models);
      for (const item of members.slice(0, sampleLimit)) lines.push(sample(item.lookup, item.answer, item.receipt));
    }
  }
  return lines.join('\n');
}

const growthLabels = [
  'linked same sense', 'linked different sense', 'added a sense', 'kept with the passage',
  'link not comparable', 'no growth judgment', 'missing growth result',
] as const;

function recheckGrowth(acceptedId: string | null | undefined, attempt: Lookup, receipt?: Receipt): typeof growthLabels[number] {
  if (!receipt?.outcome) return 'missing growth result';
  // A flag before publication suppresses growth even if the model ran. A later
  // flag preserves the published recheck's parent ID and original judgment.
  if (!attempt.row.result.answer || (receipt.flagged && !receipt.previousDecisionId && receipt.outcome === 'occurrence')) {
    return 'no growth judgment';
  }
  if (receipt.outcome === 'added') return 'added a sense';
  if (receipt.outcome === 'occurrence') return 'kept with the passage';
  if (!receipt.senseId || !acceptedId) return 'link not comparable';
  return receipt.senseId === acceptedId ? 'linked same sense' : 'linked different sense';
}

function answerText({ row }: Lookup) {
  const answer = row.result.answer;
  return answer ? [answer.span, answer.pinyin, answer.gloss].join(' · ') : 'no answer';
}

type ReviewBand = { lower: number; upper: number; since?: string; countsOnly: boolean };

function acceptedBandReport(databasePath: string, { lower, upper, since, countsOnly }: ReviewBand) {
  const { ledger, receipts, byId, lookups, rechecks } = readDecisions(databasePath);
  const accepts = lookups.toReversed().flatMap(lookup => {
    const { decision, row } = lookup;
    if (decision?.outcome !== 'accepted' || (since && row.completedAt < since)) return [];
    const probability = winningProbability(decision);
    if (probability == null || probability < lower || probability >= upper) return [];
    const attempts = (rechecks.get(row.id) ?? []).map(attempt => {
      const receipt = byId.get(attempt.row.id);
      return { attempt, receipt, growth: recheckGrowth(decision.acceptedSenseId, attempt, receipt) };
    });
    return [{ lookup, decision, probability, attempts }];
  });
  const checked = accepts.filter(item => item.attempts.length);
  const unchecked = accepts.filter(item => !item.attempts.length);
  const allAttempts = checked.flatMap(item => item.attempts);
  const byGrowth = groupBy(allAttempts, item => item.growth);
  const models = modelCounts(allAttempts.map(item => item.attempt));
  const lines = [
    `Accepts in [${lower}, ${upper})${since ? ' since ' + since + ' UTC' : ''}: ${accepts.length} · rechecked: ${checked.length}`,
    `Growth per recheck (${allAttempts.length} attempts)`,
    ...growthLabels.map(label => `  ${label}: ${byGrowth.get(label)?.length ?? 0}`),
  ];
  if (models) lines.push('Context answers: ' + models);
  if (!existsSync(ledger.directory)) lines.push('Lookup ledger absent. Copy the matching .lookups directory.');
  if (!receipts) lines.push('Missing catalog file (.catalog.json). Growth results are unavailable.');
  if (countsOnly) return lines.join('\n');

  for (const { lookup, decision, probability, attempts } of [...checked, ...unchecked]) {
    const { row, evidence } = lookup;
    const { text, start, end } = row.input;
    lines.push('',
      `${row.completedAt}  [${row.id}]  Policy ${evidence.policyVersion ?? 'unknown'} · cutoff=${decision.threshold ?? 'n/a'}`,
      text.slice(0, start) + '【' + text.slice(start, end) + '】' + text.slice(end),
      '  Offered  ' + offeredOptions(lookup),
      `  Accepted  ${decision.selectedOption} ${decision.acceptedSenseId ?? '(no sense ID)'} p=${probability} · ${answerText(lookup)}`,
    );
    if (!attempts.length) lines.push('  No recheck');
    for (const { attempt, receipt, growth } of attempts) {
      const { result, completedAt, feedback } = attempt.row;
      const flagged = feedback || receipt?.flagged ? ' (flagged)' : '';
      let span = 'span unavailable';
      if (result.answer && row.result.answer) {
        span = compareAnswers(row.result, result).spanChanged ? 'span changed' : 'span unchanged';
      }
      const status = result.answer ? answerText(attempt) : 'failed · no answer';
      lines.push(
        `  Recheck  ${completedAt} · ${attempt.context?.model?.trim() || 'unknown model'}${flagged} · ${status} · ${span}`,
        '    Growth  ' + [growth, receipt?.senseId, growth === 'no growth judgment' && receipt?.outcome].filter(Boolean).join(' · '),
      );
    }
  }
  return lines.join('\n');
}

export function readerDecisionOutcomes(databasePath: string, args: string[]) {
  const { values } = parseArgs({ args, options: {
    samples: { type: 'string' }, band: { type: 'string' }, since: { type: 'string' }, 'counts-only': { type: 'boolean' },
  } });
  const { band, since } = values;
  const samples = Number(values.samples ?? '3');
  if ((values.samples !== undefined && !/^\d+$/u.test(values.samples)) || !Number.isSafeInteger(samples)) {
    throw new Error('--samples needs a nonnegative integer.');
  }
  const countsOnly = values['counts-only'] || samples === 0;
  if (band === undefined) {
    if (since !== undefined) throw new Error('--since requires --band.');
    return readerDecisionReport(databasePath, countsOnly ? 0 : samples);
  }
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/u.exec(band);
  if (!match || Number(match[1]) >= Number(match[2]) || Number(match[2]) > 1) {
    throw new Error('--band needs LOW-HIGH with 0 <= LOW < HIGH <= 1, for example 0.85-0.90.');
  }
  if (since !== undefined && !z.iso.date().safeParse(since).success) {
    throw new Error('--since needs a valid date in YYYY-MM-DD format.');
  }
  if (values.samples !== undefined && samples > 0) {
    throw new Error('--band lists all accepts. Omit --samples or use --samples 0 for counts only.');
  }
  return acceptedBandReport(databasePath, { lower: Number(match[1]), upper: Number(match[2]), since, countsOnly });
}
