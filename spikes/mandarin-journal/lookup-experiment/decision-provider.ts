import { z } from 'zod';
import { LookupModelError, runReaderModel, type OpenRouterArm, type Trace } from '../reader-model.ts';

export const decisionArms = {
  jev: { model: 'typesafe/jev-1.14' },
  d1: { model: 'liquid/d1' },
  'd1.2': { model: 'liquid/d1.2' },
  'd1-ultra': { model: 'liquid/d1-ultra' },
  'drex-max': { model: 'nace-ai/drex-max' },
  'mercury-decide': { model: 'inception/mercury-decide' },
  'pplx-decider-v1.3-free': { model: 'perplexity/pplx-decider-v1.3:free' },
  'pplx-decider-v1.2': { model: 'perplexity/pplx-decider-v1.2' },
  'luna-low': { model: 'openai/gpt-6-luna', effort: 'low' },
  'sol-low': { model: 'openai/gpt-6.2-sol', effort: 'low' },
  'flash-lite-minimal': { model: 'google/gemini-3.5-flash-lite', effort: 'minimal' },
} as const;

export type DecisionArm = keyof typeof decisionArms;
export type DecisionOption = { id: string; label: string };
export type DecisionState = (
  { before: string; focus: string; after: string } | { passage: string; word?: string }
) & { candidate?: string };
type Answer = {
  selectedId: string | null;
  probabilities: Record<string, number> | null;
  /** Probability assigned to the selected option, for the threshold sweep. */
  confidence: number | null;
  /** The provider's separate confidence statistic, when explicitly returned. */
  providerConfidence: number | null;
};
export type DecisionResult = Trace & Answer & {
  servedModel: string | null; upstreamProvider: string | null; costUsd: number | null;
  inputTokens: number | null; outputTokens: number | null; error: string | null;
};
const noAnswer: Answer = { selectedId: null, probabilities: null, confidence: null, providerConfidence: null };
const probability = z.number().min(0).max(1);
const binaryAnswer = z.object({ type: z.literal('noul'), noul: probability, confidence: probability.optional() });
const choiceAnswer = z.object({
  type: z.literal('choice'), choice: z.string(), probabilities: z.record(z.string(), probability).optional(),
  confidence: probability.optional(),
});
const nativeEnvelope = z.object({ answers: z.object({ selection: z.union([binaryAnswer, choiceAnswer]) }) });
const metadata = z.object({
  model: z.string().optional(), provider: z.string().optional(), usage: z.object({
    cost: z.number().nonnegative().optional(), prompt_tokens: z.number().int().nonnegative().optional(),
    input_tokens: z.number().int().nonnegative().optional(), completion_tokens: z.number().int().nonnegative().optional(),
    output_tokens: z.number().int().nonnegative().optional(),
  }).optional(),
});

function result(trace: Trace, answer: Answer, error: string | null): DecisionResult {
  const details = metadata.safeParse(trace.raw).data;
  const usage = details?.usage;
  return {
    ...trace, ...answer, error, servedModel: details?.model ?? null, upstreamProvider: details?.provider ?? null,
    costUsd: usage?.cost ?? null, inputTokens: usage?.input_tokens ?? usage?.prompt_tokens ?? null,
    outputTokens: usage?.output_tokens ?? usage?.completion_tokens ?? null,
  };
}

function readNativeAnswer(raw: unknown, ids: string[], binary: boolean): Answer {
  const parsed = nativeEnvelope.safeParse(raw);
  if (!parsed.success) throw new Error('Invalid native decision response');
  const answer = parsed.data.answers.selection;
  const providerConfidence = answer.confidence ?? null;
  if (binary && answer.type === 'noul') {
    const probabilities = { yes: answer.noul, no: 1 - answer.noul };
    // A tie defers displaying a sense or treating the focus as a standalone unit.
    const selectedId = answer.noul > 0.5 ? 'yes' : 'no';
    return { selectedId, probabilities, confidence: probabilities[selectedId], providerConfidence };
  }
  if (binary || answer.type !== 'choice' || !ids.includes(answer.choice)) throw new Error('Unexpected native choice');
  const scores = answer.probabilities;
  if (!scores) throw new Error('Missing native option probabilities');
  if (Object.keys(scores).length !== ids.length || !ids.every(id => Object.hasOwn(scores, id))) {
    throw new Error('Incomplete native probability distribution');
  }
  if (Math.abs(Object.values(scores).reduce((sum, p) => sum + p, 0) - 1) > 0.002 ||
      scores[answer.choice] < Math.max(...Object.values(scores))) {
    throw new Error('Inconsistent native probability distribution');
  }
  return { selectedId: answer.choice, probabilities: scores, confidence: scores[answer.choice], providerConfidence };
}

async function runChat(arm: OpenRouterArm, question: string, criteria: Record<string, string>, state: DecisionState) {
  const ids = Object.keys(criteria);
  try {
    const { answer, ...trace } = await runReaderModel(arm, {
      prompt: question, message: JSON.stringify({ state, criteria }), maxTokens: 256,
      format: { name: 'lookup_decision', strict: true, schema: { type: 'object', additionalProperties: false,
        required: ['choice'], properties: { choice: { type: 'string', enum: ids } } } },
      parse(output) {
        let value: unknown;
        try { value = JSON.parse(output); } catch { throw new Error('Invalid chat choice'); }
        const parsed = z.strictObject({ choice: z.enum(ids) }).safeParse(value);
        if (!parsed.success) throw new Error('Invalid chat choice');
        return parsed.data.choice;
      },
    });
    return result(trace, { ...noAnswer, selectedId: answer }, null);
  } catch (error) {
    if (!(error instanceof LookupModelError)) throw error;
    const { model, provider, request, raw, elapsedMs } = error;
    const safeMessage = error.message.match(/returned HTTP (\d{3})$/)?.[1];
    return result({ model, provider, request, raw, elapsedMs }, noAnswer,
      safeMessage ? `HTTP ${safeMessage}` : 'Chat transport or output validation failed');
  }
}

function decisionCriteria(question: string, options: readonly DecisionOption[], state: DecisionState) {
  const criteria = Object.fromEntries(options.map(({ id, label }) => [id, label]));
  const focus = 'focus' in state ? state.focus : state.word ?? state.passage;
  if (!question.trim() || !focus.trim() || options.length < 2 || Object.keys(criteria).length !== options.length ||
      options.some(option => !option.id.trim() || !option.label.trim())) throw new Error('Invalid decision question or options');
  return criteria;
}

export function runDecision(arm: DecisionArm, question: string, options: readonly DecisionOption[], state: DecisionState) {
  const target = decisionArms[arm];
  if ('effort' in target) return runChat(target, question, decisionCriteria(question, options, state), state);
  return runNativeDecision(target.model, question, options, state, 30_000);
}

export async function runNativeDecision(
  model: string, question: string, options: readonly DecisionOption[], state: DecisionState, timeoutMs: number,
): Promise<DecisionResult> {
  const criteria = decisionCriteria(question, options, state);
  const ids = Object.keys(criteria);
  const binary = ids.length === 2 && ids.includes('yes') && ids.includes('no');
  const selection = binary ? { type: 'noul', instructions: question, criteria: { true: criteria.yes, false: criteria.no } }
    : { type: 'choice', instructions: question, criteria };
  const request = { model, state, questions: { selection } };
  const started = performance.now();
  let raw: unknown = null;
  const trace = (): Trace => ({ model, provider: 'openrouter', request, raw,
    elapsedMs: Math.round(performance.now() - started) });
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return result(trace(), noAnswer, 'Missing OPENROUTER_API_KEY');
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch('https://openrouter.ai/api/alpha/decisions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(request), signal,
    });
    const body = (await response.text()).replaceAll(key, '[redacted]');
    try { raw = JSON.parse(body); } catch { raw = body; }
    if (!response.ok) return result(trace(), noAnswer, `HTTP ${response.status}`);
  } catch (error) {
    const timedOut = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
    return result(trace(), noAnswer, timedOut ? 'Decision timed out' : 'Decision transport failed');
  }
  try {
    const answer = readNativeAnswer(raw, ids, binary);
    return result(trace(), answer, null);
  } catch (error) {
    return result(trace(), noAnswer, error instanceof Error ? error.message : 'Invalid decision');
  }
}
