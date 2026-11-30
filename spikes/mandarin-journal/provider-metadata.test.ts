import assert from 'node:assert/strict';
import test from 'node:test';
import { readProviderMetadata } from './provider-metadata.ts';

test('OpenRouter timing is limited to the reported upstream duration in milliseconds', () => {
  const raw = { provider: ' Google ', openrouter_metadata: { generation_time: 522.5, other_ms: 42 }, latency: 523 };
  assert.deepEqual(readProviderMetadata('openrouter', raw), {
    upstreamProvider: 'Google',
    providerTiming: { 'Upstream generation': 522.5 },
  });
  assert.deepEqual(readProviderMetadata('openai', raw), { upstreamProvider: null, providerTiming: {} });
});

test('missing and malformed OpenRouter metadata do not imply an upstream or duration', () => {
  const absent = { upstreamProvider: null, providerTiming: {} };
  for (const raw of [null, 'invalid JSON', { error: { message: 'Unavailable' } }, { provider: '  ', generation_time: 41 }]) {
    assert.deepEqual(readProviderMetadata('openrouter', raw), absent);
  }
  for (const duration of [null, '300', -1, Infinity, NaN]) {
    assert.deepEqual(readProviderMetadata('openrouter', { provider: 'Google', openrouter_metadata: { generation_time: duration } }),
      { upstreamProvider: 'Google', providerTiming: {} });
  }
});
