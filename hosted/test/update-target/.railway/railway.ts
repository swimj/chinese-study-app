import assert from 'node:assert/strict';

export function definitionFor(image: string, ...settings: unknown[]) {
  assert.deepEqual(settings, ['trial', 'private-fixture.up.railway.app', 500]);
  return () => ({ resources: [
    { address: 'service.postgres' }, { address: 'volume.journal-data' },
    ...['web', 'worker'].map(name => ({ address: 'service.' + name, source: { type: 'image', image } })),
  ] });
}
