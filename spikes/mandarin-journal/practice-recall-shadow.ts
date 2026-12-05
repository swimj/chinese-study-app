import type { DatabaseSync } from 'node:sqlite';
import { activityStep } from './activity.ts';
import { finishRecallShadowCall } from './recall-shadow-activity.ts';
import {
  recallShadowArms, recallShadowPolicy, type RecallShadowProvider, type RecallShadowResult,
} from './recall-shadow-provider.ts';

// Practice stores one display prompt. For a bilingual cloze, use its Mandarin
// frame and the surrounding cue. Keep the full context for mixed-script frames.
function recallInput(prompt: string, accepted: string[], answer: string) {
  const cloze = /\S*[_＿]+\S*/u.exec(prompt);
  if (!cloze) return { sentence: '____', cue: prompt, accepted, answer };
  const rest = [prompt.slice(0, cloze.index).trim(), prompt.slice(cloze.index + cloze[0].length).trim()]
    .filter(Boolean).join(' ');
  const separate = !/\p{Script=Han}/u.test(rest);
  return {
    sentence: (separate ? cloze[0] : prompt).replace(/[_＿]+/u, '____'),
    cue: separate ? rest : prompt, accepted, answer,
  };
}

export async function runPracticeRecallShadow(db: DatabaseSync, provider: RecallShadowProvider,
  answerId: string, prompt: string, forms: string[], answer: string) {
  const input = recallInput(prompt, forms, answer);
  const calls = recallShadowArms.map(arm => activityStep('model', 'Typed recall · ' + arm, async span => {
    const started = performance.now();
    let result: RecallShadowResult;
    try {
      result = await provider(arm, input);
    } catch {
      // Providers normally return safe errors. Never retain thrown text that
      // might quote the submitted answer or a credential.
      result = { arm, policyVersion: recallShadowPolicy.version, model: recallShadowPolicy.model,
        servedModel: null, probabilities: null, selectedId: null, confidence: null, error: 'Decision provider failed',
        elapsedMs: Math.round(performance.now() - started), costUsd: null, inputTokens: null, outputTokens: null };
    }
    span.usage({ model: result.servedModel, usage: {
      input_tokens: result.inputTokens, output_tokens: result.outputTokens, cost: result.costUsd,
    } });
    span.outcome(result.error ?? result.selectedId ?? 'No decision');
    finishRecallShadowCall(db, answerId, result);
  }, { model: recallShadowPolicy.model, provider: 'openrouter', reference: arm }));
  // Even if storing one result fails, let the peer finish before releasing
  // the claim or closing the journal's database.
  const outcomes = await Promise.allSettled(calls);
  const failed = outcomes.find(outcome => outcome.status === 'rejected');
  if (failed) throw failed.reason;
}
