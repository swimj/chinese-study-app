import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRailwayContext, project, RAILWAY_GRAPH_VERSION, validateGraph, type Edge } from 'railway/iac';
import railway, { definitionFor, postgresImage } from '../../.railway/railway.ts';

const image = 'ghcr.io/example/journal@sha256:' + 'a'.repeat(64);
const generated = 'example.up.railway.app';
const plan = (graph: typeof railway) => graph(createRailwayContext({ command: 'plan' }), project);

test('first creation provisions only private PostgreSQL and its volume', async () => {
  const definition = await plan(definitionFor('', 'bootstrap'));
  const resources = definition.resources!.flat();
  assert.deepEqual(resources.map(r => r.address), ['service.postgres', 'volume.journal-data']);
  const postgres = resources.find(r => r.type === 'service')!;
  assert.equal(postgres.networking, undefined);
  assert.equal(postgres.source?.image, postgresImage);
  assert.equal(postgres.volumeAttachments!['journal-data'].mountPath, '/var/lib/postgresql/data');
  assert.equal(resources.find(r => r.type === 'volume')!.config?.sizeMB, undefined);
});

test('existing capacity is carried through the volume and mount for either profile', async () => {
  for (const [mode, sizeMB] of [['trial', 500], ['standard', 5000]] as const) {
    const host = mode === 'trial' ? generated : 'journal.example.org';
    const resources = (await plan(definitionFor(image, mode, host, sizeMB))).resources!.flat();
    const volume = resources.find(r => r.type === 'volume')!;
    const postgres = resources.find(r => r.name === 'postgres');
    assert.ok(postgres?.type === 'service');
    const config = { region: 'asia-southeast1-eqsg3a', sizeMB };
    assert.deepEqual(volume.config, config);
    assert.deepEqual(postgres.volumeAttachments!['journal-data'].volumeConfig, config);
  }
  for (const size of [0, -1, 0.5]) {
    await assert.rejects(async () => plan(definitionFor(image, 'trial', generated, size)), /volume size/);
  }
});

test('application plans refuse placeholder domains, unpinned images and source fallback', async () => {
  await assert.rejects(async () => plan(definitionFor(image, 'trial', 'journal.invalid')), /hostname/);
  await assert.rejects(async () => plan(definitionFor(image)), /hostname/);
  for (const source of ['', 'ghcr.io/example/journal:latest']) {
    await assert.rejects(async () => plan(definitionFor(source, 'trial', generated)), /digest/);
    await assert.rejects(async () => plan(definitionFor(source, 'standard', 'journal.example.org')), /digest/);
  }
});

test('standard Singapore graph with custom domain', () => checkGraph(false));
test('trial Singapore graph with generated origin', () => checkGraph(true));

async function checkGraph(trial: boolean) {
  const definition = await plan(trial
    ? definitionFor(image, 'trial', generated)
    : definitionFor(image, 'standard', 'journal.example.org'));
  assert.match(postgresImage, /postgres-ssl:17$/);
  assert.deepEqual(definition.variables?.ignore, [
    'web/CLERK_SECRET_KEY', 'postgres/WAL_ARCHIVE_*', 'worker/JOURNAL_MODELS', 'worker/OPENAI_API_KEY', 'worker/OPENROUTER_API_KEY',
  ]);
  const resources = definition.resources!.flat();
  const edges: Edge[] = [];
  const services = resources.filter(resource => resource.type === 'service');
  assert.deepEqual(services.map(s => s.name).sort(), ['postgres', 'web', 'worker']);
  for (const service of services) {
    const { name, address: from, deploy, networking, variables } = service;
    assert.deepEqual(deploy?.multiRegionConfig, { 'asia-southeast1-eqsg3a': { numReplicas: 1 } });
    assert.ok(deploy.limitOverride?.containers?.cpu && deploy.limitOverride.containers.memoryBytes);
    assert.equal(networking?.tcpProxies, undefined);
    if (name === 'web') {
      const origin = variables?.JOURNAL_ORIGIN;
      assert.ok(origin?.type === 'literal' && origin.value);
      if (trial) {
        assert.equal(origin.value, 'https://' + generated);
        assert.equal(networking?.customDomains, undefined);
        assert.deepEqual(variables?.CLERK_INSTANCE, { type: 'literal', value: 'development' });
      } else assert.deepEqual(networking?.customDomains, { [new URL(origin.value).host]: { port: 8080 } });
      assert.deepEqual(variables?.PORT, { type: 'literal', value: '8080' });
      assert.equal(deploy.healthcheckPath, '/health');
    } else assert.equal(networking, undefined);
    if (name === 'postgres') {
      const mount = service.volumeAttachments!['journal-data'];
      assert.equal(mount.mountPath, '/var/lib/postgresql/data');
      assert.equal(deploy.requiredMountPath, mount.mountPath);
      assert.deepEqual(variables?.DATABASE_URL, { type: 'literal', value: 'postgresql://postgres.railway.internal:5432/journal' });
      assert.equal(mount.volumeConfig?.region, 'asia-southeast1-eqsg3a');
      edges.push({ from, to: mount.volume, type: 'mount' });
      continue;
    }
    assert.deepEqual(variables?.JOURNAL_DB_PASSWORD, { type: 'preserve' });
    assert.equal(service.source?.image, image);
    assert.equal(service.source?.repo, undefined);
    const host = variables.JOURNAL_DB_HOST;
    assert.deepEqual(host, { type: 'reference', resource: 'service.postgres', output: 'RAILWAY_PRIVATE_DOMAIN' });
    edges.push({ from, to: host.resource, type: 'variable' });
    assert.equal(deploy.cronSchedule, undefined);
    assert.equal(deploy.startCommand, name === 'web' ? './node --no-experimental-sqlite hosted/web.ts' : './node --no-experimental-sqlite hosted/run-worker.ts');
    assert.deepEqual(Object.keys(variables).sort(), [
      ...(trial && name === 'web' ? ['CLERK_INSTANCE'] : []),
      ...(name === 'web' ? ['CLERK_ISSUER', 'CLERK_KEY_SHA256', 'CLERK_PUBLIC_DER',
        'CLERK_PUBLISHABLE_KEY', 'JOURNAL_ORIGIN', 'PORT'] : []),
      'JOURNAL_DB_HOST', 'JOURNAL_DB_PASSWORD',
    ].sort());
  }
  assert.deepEqual(validateGraph({ version: RAILWAY_GRAPH_VERSION, project: { name: definition.name },
    environments: [], resources, edges }), []);
}
