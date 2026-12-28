import { recordProviderUsage, type ActivitySpan } from '../activity/activity.ts';
import { recallShadowPolicy } from '../reading/decision-policy.ts';
import { postDecision, runNativeDecision, type DecisionResult } from '../../lookup-experiment/decision-provider.ts';
import { meaningRecallArms, recallQuestion, type RecallQuestionInput } from './recall-decision-question.ts';

export { type RecallQuestionInput } from './recall-decision-question.ts';
export const recallShadowArms = meaningRecallArms;
export type RecallShadowArm = typeof recallShadowArms[number];
export { recallShadowPolicy };
export type RecallShadowResult = { arm: RecallShadowArm; policyVersion: string; saveMs?: number } & Pick<DecisionResult,
  'provider' | 'model' | 'servedModel' | 'selectedId' | 'probabilities' | 'confidence' | 'elapsedMs' | 'error' |
  'inputTokens' | 'outputTokens' | 'costUsd'>;
export type RecallShadowProvider = (
  arm: RecallShadowArm, input: RecallQuestionInput, span?: Pick<ActivitySpan, 'usage'>, send?: typeof fetch,
) => Promise<RecallShadowResult>;

export const runRecallShadow: RecallShadowProvider = async (arm, input, span, send = fetch) => {
  const { version, arms, timeoutMs } = recallShadowPolicy;
  const { model, provider } = arms[arm];
  const { question, options, state } = recallQuestion(arm, input);
  const { raw, servedModel, selectedId, probabilities, confidence, elapsedMs, error, inputTokens, outputTokens, costUsd } =
    await runNativeDecision(model, question, options, state, timeoutMs, provider, postDecision(send));
  if (span) recordProviderUsage(span, raw);
  return { arm, policyVersion: version, provider, model, servedModel, selectedId, probabilities, confidence, elapsedMs, error,
    inputTokens, outputTokens, costUsd };
};
