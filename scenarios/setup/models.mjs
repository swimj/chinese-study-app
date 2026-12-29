import assert from 'node:assert/strict';

// Classify SDK turns by the shape of the requested output and the learner
// payload. Only the provider adapter needs to know the wire envelopes.
function turn(body) {
  const format = body.text?.format;
  if (typeof body.input === 'string') return { kind: format.name, input: JSON.parse(body.input) };
  const message = body.input.find(item => item.role === 'user').content;
  const parts = Array.isArray(message) ? message : [{ text: message }];
  const input = JSON.parse(parts.find(part => part.text?.startsWith('{')).text);
  const images = parts.filter(part => part.type === 'input_image').map(part => part.image_url);
  const keys = Object.keys(format?.schema?.properties ?? {});
  let kind = keys[0] ?? 'chat';
  if (keys.includes('valid_alternative')) kind = 'feedback';
  else if (keys.includes('action')) kind = input.allowedForms ? 'exercise' : 'tutor';
  else if (keys.includes('imageEvidence') && keys.includes('reply')) kind = 'photoExplore';
  else if (keys.includes('reply')) kind = 'guided';
  return { kind, input, images };
}

export const unavailable = Symbol('unavailable');

// End a provider stream after the draft, before the completion event.
export function interrupted(draft) {
  return { interrupted: true, draft };
}

function response(body, value) {
  const incomplete = value.interrupted;
  if (incomplete) value = value.draft;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const item = { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', annotations: [], text }] };
  const data = { id: 'resp_1', object: 'response', status: 'completed', output: [item],
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } };
  if (!body.stream) return { data };
  const events = [
    { type: 'response.created', response: { ...data, output: [], status: 'in_progress' } },
    { type: 'response.output_text.delta', delta: text, item_id: item.id, output_index: 0, content_index: 0 },
    { type: 'response.completed', response: data },
  ];
  if (incomplete) events.pop();
  if (body.text?.format?.name === 'practice_curation') events.splice(1, 1);
  return { stream: events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') };
}

export function providers(scripts) {
  const answers = {
    points: { points: [] },
    notice: { notice: { uses: [], needs: [], intended: [], confusions: [] } },
    practice_curation: { additions: [] },
    ...scripts,
  };
  const calls = [];
  return {
    calls: kind => calls.filter(call => kind === undefined || call.kind === kind),
    async handle({ method, url, body }) {
      assert.equal(method, 'POST');
      // The asynchronous shadow graders never decide the visible grade.
      if (url === 'https://api.openai.com/v1/decisions') {
        calls.push({ kind: 'shadow-binary', input: body.input[0].content[0].data });
        return { data: { answers: [{ type: 'predicate', name: 'selection', probability: 0.1 }] } };
      }
      const router = url === 'https://openrouter.ai/api/alpha/decisions';
      if (router && body.state.accepted) {
        calls.push({ kind: 'shadow-graded', input: body.state });
        const probabilities = { fits: 0, typo: 0, cue_mismatch: 0, miss: 1 };
        return { data: { answers: { selection: { type: 'choice', choice: 'miss', probabilities } } } };
      }
      if (!router) assert.equal(url, 'https://api.openai.com/v1/responses', 'Unexpected outbound request to ' + url);
      const call = router ? { kind: 'decision', input: body.state } : turn(body);
      calls.push(call);
      const script = answers[call.kind];
      assert.ok(script, 'Unexpected model call: ' + call.kind + ' ' + JSON.stringify(call.input).slice(0, 250));
      const value = typeof script === 'function' ? await script(call.input) : script;
      if (value === unavailable) return { status: 400, data: { error: { message: 'Request rejected' } } };
      assert.ok(value, 'Missing reply for ' + call.kind);
      if (router) return { data: { answers: { selection: value } } };
      return response(body, value);
    },
  };
}
