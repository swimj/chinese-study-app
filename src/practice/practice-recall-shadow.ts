import type { Store } from '../storage/unit.ts';
import { prepareProviderCall } from '../server/provider-dispatch.ts';
import { activityStep } from '../activity/activity.ts';
import { finishRecallShadowCall } from '../activity/recall-shadow-activity.ts';
import {
  recallShadowArms, recallShadowPolicy, type RecallShadowProvider, type RecallShadowResult,
} from './recall-shadow-provider.ts';
import type { Cue } from '../tutor/situations/recall.ts';

// Only legacy cards need parsing. For a bilingual cloze, use its Mandarin
// frame and the surrounding cue. Keep the full context for mixed-script frames.
function recallInput({ prompt, hint, translation }: Cue, accepted: string[], answer: string) {
  if (hint) return { sentence: prompt, cue: hint, ...(translation && { translation }), accepted, answer };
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

export async function runPracticeRecallShadow(db: Store, provider: RecallShadowProvider,
  answerId: string, cue: Cue, forms: string[], answer: string) {
  const input = recallInput(cue, forms, answer);
  const calls = recallShadowArms.map(async arm => {
    // Commit the answer and its at-most-once claim before starting either
    // the model activity span or the native decision deadline.
    const { send, saveMs } = await prepareProviderCall('checkpoint');
    return activityStep('model', 'Typed recall · ' + arm, async span => {
      const started = performance.now();
      let result: RecallShadowResult;
      try {
        result = await provider(arm, input, span, send);
      } catch {
        // Providers normally return safe errors. Never retain thrown text that
        // might quote the submitted answer or a credential.
        result = { arm, policyVersion: recallShadowPolicy.version, ...recallShadowPolicy.arms[arm],
          servedModel: null, probabilities: null, selectedId: null, confidence: null, error: 'Decision provider failed',
          elapsedMs: Math.round(performance.now() - started), costUsd: null, inputTokens: null, outputTokens: null };
      }
      span.outcome(result.error ?? result.selectedId ?? 'No decision');
      finishRecallShadowCall(db, answerId, { ...result, saveMs });
    }, { ...recallShadowPolicy.arms[arm], api: 'decisions', reference: arm });
  });
  // Even if storing one result fails, let the peer finish before releasing
  // the claim or closing the journal's database.
  const outcomes = await Promise.allSettled(calls);
  const failed = outcomes.find(outcome => outcome.status === 'rejected');
  if (failed) throw failed.reason;
}
