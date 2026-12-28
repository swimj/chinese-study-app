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

test('OpenRouter routing metadata can identify the successful provider after a fallback', () => {
  const raw = { openrouter_metadata: {
    attempts: [{ provider: 'Google', status: 503 }, { provider: 'Google Vertex', status: 200 }],
    endpoints: { available: [{ provider: 'Google', selected: true }] },
  } };
  assert.equal(readProviderMetadata('openrouter', raw).upstreamProvider, 'Google Vertex');
  assert.equal(readProviderMetadata('openrouter', { ...raw, provider: 'Explicit provider' }).upstreamProvider, 'Explicit provider');
});

test('OpenRouter endpoint metadata names only an unambiguous selected provider', () => {
  const available = [
    { provider: 'Google Vertex', selected: true },
    { provider: 'Google', selected: false },
    { provider: 'Implicit', selected: 'true' },
  ];
  const metadata = (endpoints: unknown[]) => ({
    openrouter_metadata: { endpoints: { available: endpoints } },
  });
  assert.equal(readProviderMetadata('openrouter', metadata(available)).upstreamProvider, 'Google Vertex');
  assert.equal(readProviderMetadata('openrouter', metadata(available.slice(1))).upstreamProvider, null);
  assert.equal(readProviderMetadata('openrouter', metadata([...available, { provider: 'Another', selected: true }])).upstreamProvider, null);
  assert.equal(readProviderMetadata('openrouter', metadata([...available, { selected: true }])).upstreamProvider, null);
});

test('ambiguous successful attempts are not resolved by a selected endpoint', () => {
  const raw = { openrouter_metadata: {
    attempts: [{ provider: 'Google', status: 200 }, { provider: 'Google Vertex', status: 200 }],
    endpoints: { available: [{ provider: 'Google', selected: true }] },
  } };
  assert.equal(readProviderMetadata('openrouter', raw).upstreamProvider, null);
  assert.equal(readProviderMetadata('openrouter', { openrouter_metadata: {
    attempts: [{ provider: 'Google', status: 503 }],
  } }).upstreamProvider, null);
});
