// Preloaded only by offline tests. The deployment archive never contains this module.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

Object.assign(process.env, {
  OPENAI_API_KEY: randomUUID(), OPENROUTER_API_KEY: randomUUID(),
  RAILWAY_PROJECT_NAME: 'mandarin-experiments', RAILWAY_SERVICE_NAME: 'one-shot',
  RAILWAY_REPLICA_REGION: 'asia-southeast1-eqsg3a', RAILWAY_REPLICA_ID: randomUUID(),
  RAILWAY_DEPLOYMENT_ID: 'offline',
});
let count = 0;
globalThis.fetch = async (url, { headers, body, signal }) => {
  const openAI = url === 'https://api.openai.com/v1/decisions';
  assert.ok(openAI || url === 'https://openrouter.ai/api/alpha/decisions');
  const { model, questions } = JSON.parse(body);
  assert.equal(model, openAI ? 'gpt-6-luna' : 'liquid/d1-ultra');
  const secret = headers.Authorization;
  assert.equal(secret, 'Bearer ' + (openAI ? process.env.OPENAI_API_KEY : process.env.OPENROUTER_API_KEY));
  count++;
  if (count === 1) return Response.json({ error: secret }, { status: 503 });
  if (count === 133) {
    // Keep the event loop alive just like a socket until the real AbortSignal fires.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 5000);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
    });
    throw new Error('Missing timeout');
  }
  const q = openAI ? questions[0] : questions.selection;
  let selection;
  if (q.type === 'choice') {
    const ids = openAI ? q.choices.map(c => c.value) : Object.keys(q.criteria);
    const scores = ids.map((value, i) => ({ value, probability: i === 0 ? 1 : 0 }));
    selection = { type: 'choice', choice: ids[0], confidence: 1,
      probabilities: openAI ? scores : Object.fromEntries(scores.map(s => [s.value, s.probability])) };
  } else {
    selection = openAI ? { type: 'predicate', probability: 0.82 } : { type: 'noul', noul: 0.82 };
  }
  return Response.json({ model: secret, provider: secret, usage: { input_tokens: 50, cost: 0.00001 },
    answers: openAI ? [{ ...selection, name: 'selection' }] : { selection } });
};
