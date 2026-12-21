import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRailwayContext, project, RAILWAY_GRAPH_VERSION, validateGraph, type Edge } from 'railway/iac';
import railway, { definitionFor, postgresImage } from '../../.railway/railway.ts';

test('Singapore service graph, private database and per-service secrets', async () => {
  const definition = await railway(createRailwayContext({ command: 'plan' }), project);
  assert.match(postgresImage, /postgres-ssl:17$/);
  assert.deepEqual(definition.variables?.ignore, ['postgres/WAL_ARCHIVE_*', 'worker/JOURNAL_REPLIES', 'worker/OPENAI_API_KEY']);
  const resources = definition.resources!.flat();
  const edges: Edge[] = [];
  const services = resources.filter(resource => resource.type === 'service');
  assert.deepEqual(services.map(s => s.name).sort(), ['copy', 'postgres', 'web', 'worker']);
  for (const service of services) {
    const { name, address: from, deploy, networking, variables } = service;
    assert.deepEqual(deploy?.multiRegionConfig, { 'asia-southeast1-eqsg3a': { numReplicas: 1 } });
    assert.ok(deploy.limitOverride?.containers?.cpu && deploy.limitOverride.containers.memoryBytes);
    assert.equal(networking?.tcpProxies, undefined);
    if (name === 'web') {
      const origin = variables?.JOURNAL_ORIGIN;
      assert.ok(origin?.type === 'literal' && origin.value);
      assert.deepEqual(networking?.customDomains, { [new URL(origin.value).host]: { port: 8080 } });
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
    const host = variables.JOURNAL_DB_HOST;
    assert.deepEqual(host, { type: 'reference', resource: 'service.postgres', output: 'RAILWAY_PRIVATE_DOMAIN' });
    edges.push({ from, to: host.resource, type: 'variable' });
    if (name === 'copy') {
      assert.equal(deploy.cronSchedule, '17 18 * * *');
      assert.equal(deploy.restartPolicyType, 'NEVER');
      assert.equal(deploy.startCommand, 'timeout --kill-after=30s 2h bash /copy.sh');
      assert.equal(service.build?.dockerfilePath, 'hosted/recovery/Dockerfile');
      for (const [key,value] of Object.entries(variables)) {
        if (key !== 'JOURNAL_DB_HOST') assert.deepEqual(value, { type: 'preserve' });
      }
    } else assert.equal(deploy.cronSchedule, undefined);
    assert.deepEqual(Object.keys(variables).sort(), [
      ...(name === 'copy' ? ['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','COPY_BUCKET','COPY_DEPLOYMENT','COPY_REGION',
        'COPY_ENDPOINT','COPY_RECIPIENT'] : []),
      ...(name === 'web' ? ['CLERK_ISSUER', 'CLERK_KEY_SHA256', 'CLERK_PUBLIC_DER',
        'CLERK_PUBLISHABLE_KEY', 'JOURNAL_ORIGIN', 'PORT'] : []),
      'JOURNAL_DB_HOST', 'JOURNAL_DB_PASSWORD',
    ].sort());
  }
  assert.deepEqual(validateGraph({ version: RAILWAY_GRAPH_VERSION, project: { name: definition.name },
    environments: [], resources, edges }), []);
});

test('the archived deployment runs exactly one digest for both processes', async () => {
  const image = 'ghcr.io/example/journal@sha256:' + 'a'.repeat(64);
  const definition = await definitionFor(image)(createRailwayContext({ command: 'plan' }), project);
  const services = definition.resources!.flat().filter(resource => resource.type === 'service');
  for (const service of services) {
    if (service.name === 'copy') {
      assert.equal(service.source?.repo, 'swimj/chinese-study-app');
      continue;
    }
    assert.equal(service.source?.image, service.name === 'postgres' ? postgresImage : image);
    assert.equal(service.source?.repo, undefined);
  }
});
