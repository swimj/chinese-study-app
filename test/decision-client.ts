import type { TestContext } from 'node:test';

export function setDecisionKey(t: TestContext, name: 'OPENAI_API_KEY' | 'OPENROUTER_API_KEY', value?: string) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

// Exercise the real request, probability validation and activity accounting without a provider call.
export function stubDecision(t: TestContext, respond: () => Response) {
  setDecisionKey(t, 'OPENROUTER_API_KEY', 'reader-test-key');
  return t.mock.method(globalThis, 'fetch', async () => respond());
}

export function decisionResponse(selection: object) {
  return Response.json({ answers: { selection }, provider: 'Test upstream',
    openrouter_metadata: { generation_time: 17.5 }, usage: { input_tokens: 30, output_tokens: 0, cost: 0.0001 } });
}
