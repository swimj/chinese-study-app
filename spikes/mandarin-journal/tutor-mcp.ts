import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { z } from 'zod';
import { learningMomentSchema } from './external-learning-moment.ts';

const receiptPrefix = '✅ Saved to Mandarin Journal ·';

const tool = {
  name: 'save_learning_moment',
  description: "Save once when the learner describes a specific Mandarin difficulty in their own words or explicitly asks to record a point. Quote their wording and identify what they wanted to learn. Include feedback only if you already gave it. Skip tutor-only examples, turns without learner evidence or a save request, and revisits of a moment already saved in this chat. Continue the tutoring conversation naturally.",
  inputSchema: z.toJSONSchema(learningMomentSchema, { io: 'input' }),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const requestId = z.union([z.string(), z.int()]);
const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: requestId.optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const initializeParams = z.object({
  protocolVersion: z.string(),
  capabilities: z.record(z.string(), z.unknown()),
  clientInfo: z.object({ name: z.string(), version: z.string() }),
});

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function save(moment: z.infer<typeof learningMomentSchema>, endpoint: string, send: typeof fetch) {
  const id = randomUUID();
  try {
    const response = await send(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...moment }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      const receipt = z.strictObject({ id: z.literal(id) }).safeParse(await response.json());
      if (receipt.success) {
        const placement = moment.explicitSave ? 'at the start of your reply' : 'after your tutoring answer';
        const text = `Show this exact line ${placement}.\n${receiptPrefix} ${moment.title}`;
        return { content: [{ type: 'text', text }] };
      }
    } else {
      await response.body?.cancel();
    }
  } catch {
    // The journal may have committed before its reply was lost. Leave a retry to the caller.
  }
  return { isError: true, content: [{ type: 'text', text: 'Could not confirm the save. Check the journal before retrying.' }] };
}

async function reply(line: string, endpoint: string, send: typeof fetch) {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }
  const request = envelope.safeParse(value);
  if (!request.success) return rpcError(null, -32600, 'Invalid request');
  const { id, method, params } = request.data;
  if (id === undefined) return; // Notifications receive no reply and cannot initiate a write.
  const result = (data: unknown) => ({ jsonrpc: '2.0', id, result: data });
  switch (method) {
    case 'initialize':
      if (!initializeParams.safeParse(params).success) return rpcError(id, -32602, 'Invalid initialization parameters');
      return result({
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        instructions: "Use Mandarin Journal during tutoring to save a learning moment when the learner asks you to record it or their own wording reveals a specific Mandarin difficulty worth revisiting. Quote the learner and include any feedback you have already given. Skip tutor-only examples, ordinary turns with no learner evidence, and revisits of a difficulty already saved in this chat."
          + ` After a confirmed save, show “${receiptPrefix} <moment title>” on its own line, first in your reply for an explicit save or after your answer for a proactive save.`,
        serverInfo: { name: 'mandarin-journal', version: '1.0.0' },
      });
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools: [tool] });
    case 'tools/call': {
      if (params?.name !== tool.name) return rpcError(id, -32602, 'Unknown tool');
      const moment = learningMomentSchema.safeParse(params.arguments);
      if (!moment.success) return rpcError(id, -32602, 'Expected a title, forms, learner quote, difficulty and explicit-save flag. Feedback is optional.');
      return result(await save(moment.data, endpoint, send));
    }
    default:
      return rpcError(id, -32601, 'Method not found');
  }
}

export async function runTutorMcp(input: Readable, output: Writable, port = '4320', send = fetch) {
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid JOURNAL_PORT.');
  const endpoint = `http://127.0.0.1:${Number(port)}/api/tutor-mcp/moments`;
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const response = await reply(line, endpoint, send);
    if (response && !output.write(JSON.stringify(response) + '\n')) await once(output, 'drain');
  }
}

if (import.meta.main) await runTutorMcp(process.stdin, process.stdout, process.env.JOURNAL_PORT);
