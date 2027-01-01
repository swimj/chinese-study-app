import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { z } from 'zod';
import { connectionTokenPattern } from '../server/connection-token.ts';
import { learningMomentPath, learningMomentSchema } from './external-learning-moment.ts';

const receiptPrefix = '✅ Saved to Mandarin Journal ·';

// Keep the Journal wire format stable and accept calls from cached tool listings.
const toolInput = learningMomentSchema.omit({ difficulty: true }).extend({
  learningPoint: learningMomentSchema.shape.difficulty,
});
const acceptedInput = z.union([
  toolInput.transform(({ learningPoint, ...fields }) => ({ ...fields, difficulty: learningPoint })),
  learningMomentSchema,
]);

const guidance = `Use Mandarin Journal in conversations about any topic. Save when the learner asks. Also save proactively when their own words show curiosity about Mandarin or a clear slip or gap in their Chinese, even if neither of you mentions it. A question about meaning, wider usage, register, nuance, cultural associations or how an idea carries between Mandarin and English is enough. Keep saving points that stand out as the conversation goes on. There is no limit for the thread. Many replies need no save. Usually make at most one proactive save per reply, but save more when several distinct points stand out. Save each point once. Do not save a word simply because you introduced it. Keep talking naturally without asking permission to save.`;

const tool = {
  name: 'save_learning_moment',
  description: guidance,
  inputSchema: z.toJSONSchema(toolInput, { io: 'input' }),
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

type Target = { endpoint: string; token?: string };

function hostedTarget(file: string): Target {
  // Read through the checked descriptor. Never echo a config line or URL in an error.
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (stat.isFile() && stat.uid === process.getuid?.() && !(stat.mode & 0o077) && stat.size <= 4096) {
        const [origin, token, ...extra] = readFileSync(fd, 'utf8').trimEnd().split('\n');
        const url = URL.parse(origin);
        if (url?.protocol === 'https:' && url.origin === origin && token && connectionTokenPattern.test(token) && !extra.length)
          return { endpoint: origin + learningMomentPath, token };
      }
    } finally { closeSync(fd); }
  } catch { /* Missing, unreadable or linked file. */ }
  throw new Error('Expected an owner-only file with the exact HTTPS origin and connection token. Run --configure-hosted again.');
}

function localTarget(port: string): Target {
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid JOURNAL_PORT.');
  return { endpoint: `http://127.0.0.1:${Number(port)}${learningMomentPath}` };
}

async function save(moment: z.infer<typeof learningMomentSchema>, { endpoint, token }: Target, send: typeof fetch) {
  const id = randomUUID();
  try {
    const response = await send(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify({ id, ...moment }),
      redirect: 'error',
      // Leave room for worker lease recovery and a cold journal load.
      signal: AbortSignal.timeout(token ? 45_000 : 15_000),
    });
    if (response.status === 200) {
      const receipt = z.strictObject({ id: z.literal(id) }).safeParse(await response.json());
      if (receipt.success) {
        const placement = moment.explicitSave ? 'at the start of your reply' : 'after your answer';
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

async function reply(line: string, target: Target, send: typeof fetch) {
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
        instructions: guidance
          + " Quote the learner exactly. For example, keep a question about whether a word sounds formal among friends, or a missing expression in 我老是 get distracted. Only attribute a slip to the learner when the wording is theirs and their meaning is clear. Respect casual speech, deliberate code-switching and self-corrections. Skip likely typos. Include only feedback already given."
          + ` After a confirmed save, show “${receiptPrefix} <moment title>” on its own line, first in your reply for an explicit save or after your answer for a proactive save.`,
        serverInfo: { name: 'mandarin-journal', version: '1.0.0' },
      });
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools: [tool] });
    case 'tools/call': {
      if (params?.name !== tool.name) return rpcError(id, -32602, 'Unknown tool');
      const moment = acceptedInput.safeParse(params.arguments);
      if (!moment.success) return rpcError(id, -32602, 'Expected title, forms, verbatim learnerQuote, learningPoint (what the learner wondered about, meant or asked to keep) and explicitSave. tutorFeedback is optional.');
      return result(await save(moment.data, target, send));
    }
    default:
      return rpcError(id, -32601, 'Method not found');
  }
}

export async function runTutorMcp(input: Readable, output: Writable, destination: string | { hostedFile: string } = '4320', send = fetch) {
  const target = typeof destination === 'string' ? localTarget(destination) : hostedTarget(destination.hostedFile);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    const response = await reply(line, target, send);
    if (response && !output.write(JSON.stringify(response) + '\n')) await once(output, 'drain');
  }
}

if (import.meta.main) {
  const [mode, file] = process.argv.slice(2);
  const hostedFile = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'mandarin-journal', 'tutor-hosted.credentials');
  if (mode === '--check-hosted') hostedTarget(file ?? hostedFile);
  else if (mode === '--hosted') await runTutorMcp(process.stdin, process.stdout, { hostedFile });
  else if (!mode) await runTutorMcp(process.stdin, process.stdout, process.env.JOURNAL_PORT);
  else throw new Error('Unknown tutor adapter mode.');
}
