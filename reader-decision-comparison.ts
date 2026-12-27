import { z } from 'zod';
import type { GrowthReceipt, readGrowthReceipts } from './reader-catalog.ts';
import type { ReaderDecisionRow } from './reader-ledger.ts';

const decisionModel = 'liquid/d1-ultra';
const catalogDecisionHeader = z.object({
  stage: z.literal('decision'), model: z.literal(decisionModel), source: z.literal('catalog'),
});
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

export function inspectReaderDecision(row: ReaderDecisionRow) {
  const evidence = evidenceSchema.parse(row.result.evidence ?? {});
  const calls = evidence.calls.flatMap(raw => {
    const call = callSchema.safeParse(raw);
    return call.success ? [call.data] : [];
  });
  const decision = calls.find(call => call.stage === 'decision' && call.model === decisionModel);
  const context = calls.find(call => call.stage === 'context');
  const answered = row.result.route === 'context' && !!row.result.answer && context?.outcome === 'answered';
  const contextModel = answered ? context.model?.trim() || null : null;
  return { row, evidence, decision, context, answered, contextModel };
}
type Lookup = ReturnType<typeof inspectReaderDecision>;
type Decision = NonNullable<Lookup['decision']>;
type Receipt = NonNullable<ReturnType<typeof readGrowthReceipts>>[number];

export const readerDecisionMatchedCategory = 'linked to the selected card';
const offered = 'linked to another offered card';
const negative = 'confident negative linked to an offered card';
const unselected = 'linked to an offered card (no card selected)';
const unoffered = 'linked outside the offered cards';
const added = 'added a new sense';
const kept = 'kept with the passage';
const flagged = 'not comparable (flagged answer)';
const historical = 'not comparable (seed, unversioned release or dictionary card)';
export const readerGrowthCategories = { added, kept, negative };
export const comparedReaderDecisionCategories: ReadonlySet<string> = new Set([
  readerDecisionMatchedCategory, offered, negative, unselected, unoffered, added, kept,
]);

function historicalRelease({ evidence }: Lookup) {
  return !evidence.release || evidence.release.id === 'seed';
}

function supportedDecision(original: Lookup) {
  const call = original.decision;
  if (!call) return 'not comparable (no recorded d1-ultra decision)';
  if (historicalRelease(original) || call.source === 'dictionary') return historical;
  const { policyVersion } = original.evidence;
  const { outcome, threshold } = call;
  const cards = call.options.filter(option => option.senseId);
  const questionType = cards.length === 1 ? 'singleton' : 'menu';
  const selected = call.options.find(option => option.id === call.selectedOption);
  const incomplete = 'not comparable (incomplete decision evidence)';
  if (call.source !== 'catalog' || policyVersion === undefined || !cards.length ||
      call.options.length !== cards.length + 1 || call.questionType !== questionType || threshold == null) return incomplete;
  const probability = winningProbability(call);
  if (outcome !== 'error') {
    if (!selected || probability == null) return incomplete;
    switch (outcome) {
      case 'accepted':
        if (!selected.senseId || selected.senseId !== call.acceptedSenseId) return incomplete;
        break;
      case 'below-threshold':
        if (!selected.senseId) return incomplete;
        break;
      case 'no':
        if (questionType !== 'singleton' || selected.senseId !== null) return incomplete;
        break;
      case 'none-fits':
        if (questionType !== 'menu' || selected.senseId !== null) return incomplete;
        break;
      default:
        return incomplete;
    }
  }
  return {
    call, policyVersion, outcome, questionType, threshold,
    selectedSenseId: outcome === 'error' ? null : selected?.senseId ?? null,
    probability: outcome === 'error' ? null : probability ?? null,
  } as const;
}

function classifyGrowth(call: Decision, answer: Lookup, receipt: Receipt | undefined, hasCatalog: boolean) {
  if (!answer.answered) {
    if (call.outcome === 'accepted' && !answer.context) return 'no stronger-model comparison answer';
    return 'not comparable (no stronger-model comparison answer)';
  }
  if (!answer.contextModel) return 'not comparable (unknown context model)';
  if (answer.row.feedback || receipt?.flagged) return flagged;
  if (!receipt) return hasCatalog ? 'pending growth' : 'not comparable (missing catalog sidecar)';
  if (!receipt.outcome || receipt.flagged === undefined) return 'not comparable (incomplete growth receipt)';
  if (!receipt.model || receipt.instantMatch) return 'not comparable (no growth model judgment)';
  if (receipt.outcome === 'added') return added;
  if (receipt.outcome === 'occurrence') return kept;
  if (!receipt.senseId) return 'not comparable (growth link missing sense ID)';
  const selected = call.options.find(option => option.id === call.selectedOption);
  if (selected?.senseId === receipt.senseId) return readerDecisionMatchedCategory;
  if (!call.options.some(card => card.senseId === receipt.senseId)) return unoffered;
  const winning = winningProbability(call);
  if ((call.outcome === 'no' || call.outcome === 'none-fits') &&
      winning != null && call.threshold != null && winning >= call.threshold) return negative;
  return selected?.senseId ? offered : unselected;
}

export function winningProbability(call?: Decision) {
  return call?.selectedOption ? call.probabilities?.[call.selectedOption] : undefined;
}

export function readerDecisionCategory(original: Lookup, answer: Lookup, receipt: Receipt | undefined, hasCatalog: boolean) {
  if (original.decision && historicalRelease(answer)) return historical;
  const decision = supportedDecision(original);
  return typeof decision === 'string' ? decision : classifyGrowth(decision.call, answer, receipt, hasCatalog);
}

export type ReaderDecisionComparison = {
  policyVersion: number;
  outcome: string;
  questionType: 'singleton' | 'menu';
  selectedSenseId: string | null;
  probability: number | null;
  threshold: number;
  contextModel: string | null;
  growth: GrowthReceipt['outcome'] | null;
  linkedSenseId: string | null;
  category: string;
};

export function readerComparisonAnswerPriority(answer: Lookup, receiptFlagged = false) {
  if (!answer.answered) return 0;
  return answer.row.feedback || receiptFlagged ? 1 : 2;
}

export function readerDecisionComparison(
  original: ReaderDecisionRow, answer: ReaderDecisionRow, receipt: GrowthReceipt,
): { comparison: ReaderDecisionComparison; answerPriority: number } | null {
  const originalLookup = inspectReaderDecision(original);
  const decision = supportedDecision(originalLookup);
  if (typeof decision === 'string') {
    const catalogDecision = originalLookup.decision ? originalLookup.decision.source === 'catalog'
      : originalLookup.evidence.calls.some(raw => catalogDecisionHeader.safeParse(raw).success);
    if (catalogDecision && !historicalRelease(originalLookup)) throw new Error(decision);
    return null;
  }
  const answerLookup = original === answer ? originalLookup : inspectReaderDecision(answer);
  const { call, ...evidence } = decision;
  // Flagging can produce a receipt without a successful context answer or a growth model.
  const category = answer.feedback || receipt.flagged ? flagged
    : historicalRelease(answerLookup) ? historical : classifyGrowth(call, answerLookup, receipt, true);
  const growth = comparedReaderDecisionCategories.has(category) ? receipt.outcome : null;
  return {
    comparison: { ...evidence, contextModel: answerLookup.contextModel, growth,
      linkedSenseId: growth === 'linked' ? receipt.senseId : null, category },
    answerPriority: readerComparisonAnswerPriority(answerLookup, receipt.flagged),
  };
}
