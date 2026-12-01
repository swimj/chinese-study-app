import type { TestContext } from 'node:test';

// Exercise the real request, probability validation and activity accounting without a provider call.
export function stubDecision(t: TestContext, respond: () => Response) {
  const previous = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'reader-test-key';
  t.after(() => {
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous;
  });
  return t.mock.method(globalThis, 'fetch', async () => respond());
}

export function decisionResponse(selection: object) {
  return Response.json({ answers: { selection }, provider: 'Test upstream',
    openrouter_metadata: { generation_time: 17.5 }, usage: { input_tokens: 30, output_tokens: 0, cost: 0.0001 } });
}
