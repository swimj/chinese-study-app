import { recordProviderUsage, type ActivitySpan } from './src/activity/activity.ts';
import { recallShadowPolicy } from './src/reading/decision-policy.ts';
import { runNativeDecision, type DecisionResult } from './lookup-experiment/decision-provider.ts';
import { meaningRecallArms, recallQuestion, type RecallQuestionInput } from './recall-decision-question.ts';

export { type RecallQuestionInput } from './recall-decision-question.ts';
export const recallShadowArms = meaningRecallArms;
export type RecallShadowArm = typeof recallShadowArms[number];
export { recallShadowPolicy };
export type RecallShadowResult = { arm: RecallShadowArm; policyVersion: string } & Pick<DecisionResult,
  'provider' | 'model' | 'servedModel' | 'selectedId' | 'probabilities' | 'confidence' | 'elapsedMs' | 'error' |
  'inputTokens' | 'outputTokens' | 'costUsd'>;
export type RecallShadowProvider = (
  arm: RecallShadowArm, input: RecallQuestionInput, span?: Pick<ActivitySpan, 'usage'>,
) => Promise<RecallShadowResult>;

export const runRecallShadow: RecallShadowProvider = async (arm, input, span) => {
  const { version, arms, timeoutMs } = recallShadowPolicy;
  const { model, provider } = arms[arm];
  const { question, options, state } = recallQuestion(arm, input);
  const { raw, servedModel, selectedId, probabilities, confidence, elapsedMs, error, inputTokens, outputTokens, costUsd } =
    await runNativeDecision(model, question, options, state, timeoutMs, provider);
  if (span) recordProviderUsage(span, raw);
  return { arm, policyVersion: version, provider, model, servedModel, selectedId, probabilities, confidence, elapsedMs, error,
    inputTokens, outputTokens, costUsd };
};
