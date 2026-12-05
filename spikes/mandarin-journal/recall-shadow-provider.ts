import { runNativeDecision, type DecisionResult } from './lookup-experiment/decision-provider.ts';
import { meaningRecallArms, recallQuestion, type RecallQuestionInput } from './recall-decision-question.ts';

export { type RecallQuestionInput } from './recall-decision-question.ts';
export const recallShadowArms = meaningRecallArms;
export type RecallShadowArm = typeof recallShadowArms[number];
export const recallShadowPolicy = { version: 'recall-shadow-v1', model: 'liquid/d1-ultra', timeoutMs: 1_200, threshold: 0.90 } as const;
export type RecallShadowResult = { arm: RecallShadowArm; policyVersion: string } & Pick<DecisionResult,
  'model' | 'servedModel' | 'selectedId' | 'probabilities' | 'confidence' | 'elapsedMs' | 'error' |
  'inputTokens' | 'outputTokens' | 'costUsd'>;
export type RecallShadowProvider = (arm: RecallShadowArm, input: RecallQuestionInput) => Promise<RecallShadowResult>;

export const runRecallShadow: RecallShadowProvider = async (arm, input) => {
  const { version, model, timeoutMs } = recallShadowPolicy;
  const { question, options, state } = recallQuestion(arm, input);
  const { servedModel, selectedId, probabilities, confidence, elapsedMs, error, inputTokens, outputTokens, costUsd } =
    await runNativeDecision(model, question, options, state, timeoutMs);
  return { arm, policyVersion: version, model, servedModel, selectedId, probabilities, confidence, elapsedMs, error,
    inputTokens, outputTokens, costUsd };
};
