import { z } from 'zod';
import { meterUsage } from '../activity-pricing.ts';
import { askOpening, defaultChatModel, defaultTutorModel, partnerInstructions, replyOnlyVoice, screenshotAskInstructions } from '../reply-prompts.ts';
import type { ReplyInput } from './storage/reply-worker.ts';

const tutorInstructions = replyOnlyVoice + '\n\n' + askOpening + ` The source is the selected piece and its original note. You can only answer here. If asked to save something, arrange practice or check its status, explain that this is unavailable and help with the Mandarin. Never claim or promise a journal action.`;
const format = {
  type: 'json_schema', name: 'output', strict: true,
  schema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'], additionalProperties: false },
};

export function requestBody(input: ReplyInput) {
  const common = { model: input.kind === 'quick' ? defaultChatModel : defaultTutorModel, include: [], stream: false, store: false };
  if (input.kind === 'quick') {
    const { source, topic, recentChatTurns, message } = input;
    return { ...common, instructions: partnerInstructions, tools: [],
      input: [{ role: 'user', content: JSON.stringify({ source, topic, recentChatTurns, message }) }] };
  }
  const { trigger, surface, piece, note, jpeg, recentTutorTurns, topic, recentReadings, message } = input;
  const source = piece ? JSON.stringify({ piece, note }) : note ?? '';
  const text = JSON.stringify({ trigger, surface, source, recentTutorTurns, topic, recentReadings, focus: piece?.focus, message });
  const content = jpeg ? [
    { type: 'input_text', text },
    { type: 'input_text', text: 'Original capture' },
    { type: 'input_image', detail: 'high', image_url: 'data:image/jpeg;base64,' + jpeg.toString('base64') },
  ] : text;
  return { ...common, instructions: tutorInstructions + (jpeg ? '\n\n' + screenshotAskInstructions : ''),
    input: [{ role: 'user', content }], text: { format } };
}

const envelope = z.object({
  status: z.string().optional(), service_tier: z.string().nullish(), usage: z.unknown(),
  output: z.array(z.object({
    type: z.string(), role: z.string().optional(),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })).nullish(),
  })).optional(),
});
const tutorAnswer = z.strictObject({ reply: z.string() });

function decode(status: number, raw: unknown, model: string) {
  if (status === 408 || status === 429 || status >= 500) return { outcome: 'transient' as const };
  if (status !== 200) return { outcome: 'rejected' as const };
  const data = envelope.safeParse(raw).data;
  const usage = meterUsage('openai', model, data?.usage, data?.service_tier ?? undefined);
  const messages = data?.output?.filter(item => item.type !== 'reasoning');
  const parts = messages?.[0]?.content;
  if (parts?.some(part => part.type === 'refusal')) return { outcome: 'refused' as const, usage };
  if (data?.status !== 'completed' || messages?.length !== 1 || messages[0].type !== 'message' ||
      messages[0].role !== 'assistant' || parts?.length !== 1 || parts[0].type !== 'output_text') {
    return { outcome: 'invalid' as const, usage };
  }
  return { outcome: 'completed' as const, usage, text: parts[0].text };
}

export type Measurement = {
  outcome: 'success' | 'refused' | 'rejected' | 'invalid' | 'transient' | 'timeout';
  duration: number;
  usage?: ReturnType<typeof meterUsage>;
};

// One POST per durable attempt. No agent runner, tracing, SDK retries,
// environment-selected base URL, redirects or exception text in the result.
async function send(key: string, body: string, model: string, tutor: boolean) {
  const signal = AbortSignal.timeout(60_000);
  const start = performance.now();
  const result = (outcome: Measurement['outcome'], usage?: Measurement['usage'], reply?: string) => ({
    measurement: { outcome, usage, duration: Math.round(performance.now() - start) },
    answer: reply ? { reply, action: null } : null,
  });
  try {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', redirect: 'manual', signal, body,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    });
    const raw: unknown = response.ok ? await response.json() : undefined;
    if (!response.ok) await response.body?.cancel();
    const decoded = decode(response.status, raw, model);
    if (decoded.outcome !== 'completed') return result(decoded.outcome, decoded.usage);
    let text = decoded.text;
    if (tutor && text) {
      try { text = tutorAnswer.parse(JSON.parse(text)).reply; }
      catch { return result('invalid', decoded.usage); }
    }
    if (!text?.trim() || /[\0\p{Surrogate}]/u.test(text) || text.includes(key)) return result('invalid', decoded.usage);
    return result('success', decoded.usage, text);
  } catch (error) {
    return result(signal.aborted ? 'timeout' : error instanceof SyntaxError ? 'invalid' : 'transient');
  }
}

export function replyProvider(env: NodeJS.ProcessEnv) {
  const mode = env.JOURNAL_REPLIES ?? 'off';
  const key = env.OPENAI_API_KEY?.trim();
  if (mode !== 'off' && mode !== 'synthetic' && mode !== 'openai') {
    throw new Error('Expected JOURNAL_REPLIES=off, synthetic or openai');
  }
  if (mode !== 'openai') {
    if (key) throw new Error('OPENAI_API_KEY requires JOURNAL_REPLIES=openai');
    return mode;
  }
  if (!key || !/^[!-~]+$/.test(key)) throw new Error('JOURNAL_REPLIES=openai requires OPENAI_API_KEY');
  return {
    enabled: () => env.JOURNAL_REPLIES === 'openai' && env.OPENAI_API_KEY?.trim() === key,
    prepare(input: ReplyInput) {
      const request = requestBody(input);
      const body = JSON.stringify(request);
      return { model: request.model, send: () => send(key, body, request.model, input.kind === 'tutor') };
    },
  };
}
