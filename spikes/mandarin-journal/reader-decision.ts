import { createHash } from 'node:crypto';
import { activityStep, recordProviderUsage } from './activity.ts';
import { runNativeDecision, type DecisionResult } from './lookup-experiment/decision-provider.ts';
import { senseQuestion, type CardLabel, type DecisionPresentation } from './lookup-experiment/decision-questions.ts';
import { readProviderMetadata } from './provider-metadata.ts';
import { traceContext } from './lookup-trace.ts';

export const readerDecisionPolicy = {
  model: 'liquid/d1-ultra', threshold: 0.90, timeoutMs: 1_200,
  presentation: { window: 'sentence', format: 'inline' },
} as const;
type Candidate = CardLabel & { senseId?: string };

function cardOutcome(result: DecisionResult, hasWinningCard: boolean, singleton: boolean, threshold: number) {
  if (result.error) return 'error';
  if (!hasWinningCard) return singleton ? 'no' : 'none-fits';
  if (result.confidence === null) throw new Error('Native decision missing its winning probability');
  return result.confidence >= threshold ? 'accepted' : 'below-threshold';
}

export async function decideReaderCard(
  occurrence: { text: string; start: number; end: number }, candidates: readonly Candidate[],
  presentation: DecisionPresentation = readerDecisionPolicy.presentation,
) {
  const { model, threshold, timeoutMs } = readerDecisionPolicy;
  const { question, options, state, passage, effectiveWindow, effectiveFormat } = senseQuestion(occurrence, candidates, presentation);
  const singleton = candidates.length === 1;
  return activityStep('model', 'Reader decision', async span => {
    const result = await runNativeDecision(model, question, options, state, timeoutMs);
    recordProviderUsage(span, result.raw);
    const index = options.findIndex(option => option.id === result.selectedId);
    const winner = candidates[index];
    // The negative option follows all the cards (No in a singleton, None fits in a menu).
    const outcome = cardOutcome(result, Boolean(winner), singleton, threshold);
    const accepted = outcome === 'accepted' ? winner : null;
    span.outcome(result.error ?? outcome);

    const call = {
      stage: 'decision' as const, provider: result.provider, model, servedModel: result.servedModel,
      ...readProviderMetadata(result.provider, result.raw),
      questionType: singleton ? 'singleton' : 'menu', source: candidates[0].senseId ? 'catalog' : 'dictionary',
      // Catalog IDs refer to the full cards already stored in evidence.candidates.
      options: options.map(({ id, label }, i) => {
        const senseId = candidates[i]?.senseId ?? null;
        return senseId ? { id, senseId } : { id, label, senseId };
      }),
      ...(!candidates[0].senseId && 'candidate' in state && { candidate: state.candidate }),
      probabilities: result.probabilities, selectedOption: result.selectedId, threshold, outcome,
      acceptedSenseId: accepted?.senseId ?? null, elapsedMs: result.elapsedMs, error: result.error,
      promptSha256: createHash('sha256').update(question).digest('hex'),
      effectiveWindow, effectiveFormat,
      inputTokens: result.inputTokens, outputTokens: result.outputTokens, costUsd: result.costUsd,
    };
    return { accepted, call, stepId: span.id };
  }, { model, provider: 'openrouter', reference: 'reader_decision', lookupCall: {
    presentation: { window: effectiveWindow, format: effectiveFormat },
    context: traceContext(passage),
    options: options.map(({ id, label }, i) => ({ id, label, senseId: candidates[i]?.senseId ?? null,
      ...(i === 0 && 'candidate' in state && { candidate: state.candidate }) })),
  } });
}

export type ReaderCardCall = Awaited<ReturnType<typeof decideReaderCard>>['call'];
