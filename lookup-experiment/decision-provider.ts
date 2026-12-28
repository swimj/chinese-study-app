import { z } from 'zod';
import { meterUsage } from '../src/activity/activity-pricing.ts';
import { LookupModelError, runReaderModel, type OpenRouterArm, type Trace } from '../src/reading/reader-model.ts';

export const decisionArms = {
  jev: { model: 'typesafe/jev-1.14' },
  d1: { model: 'liquid/d1' },
  'd1.2': { model: 'liquid/d1.2' },
  'd1-ultra': { model: 'liquid/d1-ultra' },
  'drex-max': { model: 'nace-ai/drex-max' },
  'mercury-decide': { model: 'inception/mercury-decide' },
  'pplx-decider-v1.3-free': { model: 'perplexity/pplx-decider-v1.3:free' },
  'pplx-decider-v1.2': { model: 'perplexity/pplx-decider-v1.2' },
  'luna-decisions': { model: 'gpt-6-luna' },
  'luna-low': { model: 'openai/gpt-6-luna', effort: 'low' },
  'sol-low': { model: 'openai/gpt-6.2-sol', effort: 'low' },
  'flash-lite-minimal': { model: 'google/gemini-3.5-flash-lite', effort: 'minimal' },
} as const;

export type DecisionArm = keyof typeof decisionArms;
export const comparisonArms = ['d1-ultra', 'luna-decisions'] as const satisfies readonly DecisionArm[];
export function isComparisonArm(arm: string): arm is typeof comparisonArms[number] {
  return comparisonArms.some(name => name === arm);
}
export function decisionKeyName(arm: DecisionArm) {
  return arm === 'luna-decisions' ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY';
}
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
const openAIEnvelope = z.object({ answers: z.tuple([z.discriminatedUnion('type', [
  z.object({ type: z.literal('predicate'), name: z.literal('selection'), probability }),
  z.object({ type: z.literal('choice'), name: z.literal('selection'), choice: z.string(), confidence: probability,
    probabilities: z.array(z.object({ value: z.string(), probability })) }),
  z.object({ type: z.literal('refusal'), name: z.literal('selection') }),
])]) });
const metadata = z.object({
  model: z.string().optional(), provider: z.string().optional(), usage: z.object({
    cost: z.number().nonnegative().optional(), prompt_tokens: z.number().int().nonnegative().optional(),
    input_tokens: z.number().int().nonnegative().optional(), completion_tokens: z.number().int().nonnegative().optional(),
    output_tokens: z.number().int().nonnegative().optional(), input_tokens_details: z.unknown().optional(),
  }).optional(),
});

function result(trace: Trace, answer: Answer, error: string | null): DecisionResult {
  const details = metadata.safeParse(trace.raw).data;
  const usage = details?.usage;
  // Decisions charges standard Luna input/cache rates and no output tokens.
  // https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability
  const costUsd = trace.provider === 'openai'
    ? meterUsage('openai', trace.model, usage, undefined, 'decisions').cost
    : usage?.cost ?? null;
  return {
    ...trace, ...answer, error, servedModel: details?.model ?? null, upstreamProvider: details?.provider ?? null,
    costUsd, inputTokens: usage?.input_tokens ?? usage?.prompt_tokens ?? null,
    outputTokens: usage?.output_tokens ?? usage?.completion_tokens ?? null,
  };
}

function binaryResult(yes: number, providerConfidence: number | null): Answer {
  const probabilities = { yes, no: 1 - yes };
  // A tie defers displaying a sense or treating the focus as a standalone unit.
  const selectedId = yes > 0.5 ? 'yes' : 'no';
  return { selectedId, probabilities, confidence: probabilities[selectedId], providerConfidence };
}

function choiceResult(ids: string[], selectedId: string, scores: Record<string, number>, providerConfidence: number | null): Answer {
  if (!ids.includes(selectedId)) throw new Error('Unexpected native choice');
  if (Object.keys(scores).length !== ids.length || !ids.every(id => Object.hasOwn(scores, id))) {
    throw new Error('Incomplete native probability distribution');
  }
  if (Math.abs(Object.values(scores).reduce((sum, p) => sum + p, 0) - 1) > 0.002 ||
      scores[selectedId] < Math.max(...Object.values(scores))) {
    throw new Error('Inconsistent native probability distribution');
  }
  return { selectedId, probabilities: scores, confidence: scores[selectedId], providerConfidence };
}

function readNativeAnswer(raw: unknown, ids: string[], binary: boolean): Answer {
  const parsed = nativeEnvelope.safeParse(raw);
  if (!parsed.success) throw new Error('Invalid native decision response');
  const answer = parsed.data.answers.selection;
  const providerConfidence = answer.confidence ?? null;
  if (binary && answer.type === 'noul') return binaryResult(answer.noul, providerConfidence);
  if (binary || answer.type !== 'choice') throw new Error('Unexpected native choice');
  if (!answer.probabilities) throw new Error('Missing native option probabilities');
  return choiceResult(ids, answer.choice, answer.probabilities, providerConfidence);
}

function readOpenAIAnswer(raw: unknown, ids: string[], binary: boolean): Answer {
  const parsed = openAIEnvelope.safeParse(raw);
  if (!parsed.success) throw new Error('Invalid OpenAI decision response');
  const [answer] = parsed.data.answers;
  if (answer.type === 'refusal') throw new Error('OpenAI declined the decision');
  if (binary && answer.type === 'predicate') return binaryResult(answer.probability, null);
  if (binary || answer.type !== 'choice') throw new Error('Unexpected OpenAI answer type');
  if (answer.probabilities.length !== ids.length) throw new Error('Incomplete native probability distribution');
  const scores = Object.fromEntries(answer.probabilities.map(({ value, probability }) => [value, probability]));
  return choiceResult(ids, answer.choice, scores, answer.confidence);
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

export function runDecision(arm: DecisionArm, question: string, options: readonly DecisionOption[], state: DecisionState, timeoutMs = 30_000) {
  const target = decisionArms[arm];
  if ('effort' in target) return runChat(target, question, decisionCriteria(question, options, state), state);
  return runNativeDecision(target.model, question, options, state, timeoutMs, arm === 'luna-decisions' ? 'openai' : 'openrouter');
}

function openAIRequest(model: string, question: string, criteria: Record<string, string>, state: DecisionState, binary: boolean) {
  // Preserve the same evidence and option labels in the provider's native format.
  const selection = binary
    ? { type: 'predicate', name: 'selection', instructions: `${question}\nTrue: ${criteria.yes}\nFalse: ${criteria.no}` }
    : { type: 'choice', name: 'selection', instructions: question,
        choices: Object.entries(criteria).map(([value, description]) => ({ value, description })) };
  return { model, input: [{ role: 'user', content: [{ type: 'input_json', data: state }] }], questions: [selection] };
}

export type DecisionPost = (url: string, headers: Record<string, string>, request: object, signal: AbortSignal) =>
  Promise<Pick<Response, 'ok' | 'status' | 'text'>>;

export function postDecision(send: typeof fetch): DecisionPost {
  return (url, headers, request, signal) =>
    send(url, { method: 'POST', headers, body: JSON.stringify(request), signal });
}

export async function runNativeDecision(
  model: string, question: string, options: readonly DecisionOption[], state: DecisionState, timeoutMs: number,
  provider: Trace['provider'] = 'openrouter', post: DecisionPost = postDecision(fetch),
): Promise<DecisionResult> {
  const criteria = decisionCriteria(question, options, state);
  const ids = Object.keys(criteria);
  const binary = ids.length === 2 && ids.includes('yes') && ids.includes('no');
  const selection = binary ? { type: 'noul', instructions: question, criteria: { true: criteria.yes, false: criteria.no } }
    : { type: 'choice', instructions: question, criteria };
  const openAI = provider === 'openai';
  const request = openAI ? openAIRequest(model, question, criteria, state, binary) : { model, state, questions: { selection } };
  const started = performance.now();
  let raw: unknown = null;
  const trace = (): Trace => ({ model, provider, request, raw,
    elapsedMs: Math.round(performance.now() - started) });
  const keyName = openAI ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY';
  const key = process.env[keyName];
  if (!key) return result(trace(), noAnswer, 'Missing ' + keyName);
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const url = openAI ? 'https://api.openai.com/v1/decisions' : 'https://openrouter.ai/api/alpha/decisions';
    const response = await post(url, { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, request, signal);
    const body = (await response.text()).replaceAll(key, '[redacted]');
    try { raw = JSON.parse(body); } catch { raw = body; }
    if (!response.ok) return result(trace(), noAnswer, `HTTP ${response.status}`);
  } catch (error) {
    const timedOut = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
    return result(trace(), noAnswer, timedOut ? 'Decision timed out' : 'Decision transport failed');
  }
  try {
    const answer = openAI ? readOpenAIAnswer(raw, ids, binary) : readNativeAnswer(raw, ids, binary);
    return result(trace(), answer, null);
  } catch (error) {
    return result(trace(), noAnswer, error instanceof Error ? error.message : 'Invalid decision');
  }
}
