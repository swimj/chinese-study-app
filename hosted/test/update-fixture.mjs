// Used both as a Node preload (no external HTTP) and as the railway executable.
// The tunnel forwards to a separate, synthetic socket-only PostgreSQL 17 cluster.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';

const file = join(process.env.HOME, 'service.json');
const read = () => JSON.parse(readFileSync(file));
const save = () => writeFileSync(file, JSON.stringify(state));
const log = event => appendFileSync(join(process.env.HOME, 'events'), event + '\n');
const state = read();
const { projectId, environmentId, domain, migratorPassword, problem } = state;
const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
const json = value => console.log(JSON.stringify(value));

if (process.argv[1].endsWith('main.ts')) {
  // Advance the verification deadline without spending minutes in the test.
  let time = Date.now();
  Date.now = () => time;
  timers.setTimeout = async () => { time += 80_000; };
  syncBuiltinESMExports();
  globalThis.fetch = async input => {
    const url = new URL(input);
    if (url.hostname === domain && url.pathname === '/health') return new Response(problem === 'health' ? 'bad' : 'ok');
    assert.equal(url.hostname, 'ghcr.io');
    if (url.pathname === '/token') return Response.json({ token: 'fixture-token' });
    if (url.pathname.endsWith('/tags/list')) return Response.json({ tags: state.tags });
    const ref = url.pathname.split('/').at(-1);
    const image = state.images.find(i => [i.digest, i.commit, i.configDigest].includes(ref));
    assert.ok(image);
    assert.ok(url.pathname.startsWith('/v2/' + image.name + '/'));
    return new Response(url.pathname.includes('/blobs/') ? image.config : image.manifest);
  };
} else {
  for (const secret of [projectId, environmentId, domain, migratorPassword, 'fixture-token', 'synthetic-content', 'PRIVATE_KEY']) {
    if (args.join(' ').includes(secret)) log('leak');
  }
  if (process.env.JOURNAL_DB_PASSWORD || process.env.OPENAI_API_KEY) log('leak');
  assert.equal(process.env.RAILWAY_TOKEN, undefined);
  if (args[0] === 'environment' || (args[0] === 'status' && !process.env.RAILWAY_PROJECT_ID)) {
    assert.ok(process.cwd().endsWith('/.config/mandarin-journal'));
    assert.equal(process.env.RAILWAY_PROJECT_ID, undefined);
    assert.equal(process.env.RAILWAY_ENVIRONMENT_ID, undefined);
  } else {
    assert.equal(process.env.RAILWAY_PROJECT_ID, projectId);
    assert.equal(process.env.RAILWAY_ENVIRONMENT_ID, environmentId);
  }
  console.error(projectId, domain, migratorPassword, 'synthetic-content');
  if (problem === 'unlinked' && args[0] === 'environment') {
    json({ environments: [{ id: environmentId, isLinked: false }] });
    process.exit(0);
  }
  const services = ['web', 'worker'];
  const { count } = state.staging;
  if (args[0] === 'environment') {
    if (problem === 'login') process.exit(1);
    json({ environments: [{ id: problem === 'link' ? 'other' : environmentId, isLinked: true,
      unmergedChangesCount: count ?? undefined }] });
  } else if (args[0] === 'status') {
    const edges = [...services, 'postgres'].map(serviceName => {
      const image = state[serviceName];
      const down = state.down.includes(serviceName);
      const failed = problem === 'crash' && serviceName === 'worker' && state.applied && image !== state.images[0].ref;
      const wrong = problem === 'digest' && serviceName === 'worker' && state.applied;
      const active = { id: serviceName + '-' + image.slice(-12), deploymentStopped: down,
        status: down ? 'REMOVED' : failed ? 'CRASHED' : 'SUCCESS',
        instances: [{ status: down ? 'REMOVED' : failed ? 'CRASHED' : 'RUNNING' }],
        meta: { imageDigest: wrong ? 'sha256:' + '9'.repeat(64) : image.split('@')[1] } };
      return { node: { serviceName, source: { image }, latestDeployment: active,
        activeDeployments: down ? [] : [active] } };
    });
    if (services.every(name => state.down.includes(name))) log('confirmed');
    json({ id: problem === 'project' ? 'other' : projectId, environments: { edges: [{ node: {
      id: environmentId, unmergedChangesCount: count, serviceInstances: { edges },
    } }] } });
  } else if (args[0] === 'connect') {
    assert.deepEqual(args, ['connect', 'postgres', '--tunnel-only']);
    const server = createServer(socket => {
      const db = connect(join(state.socket, '.s.PGSQL.5432'));
      socket.pipe(db).pipe(socket);
      socket.on('error', () => db.destroy());
      db.on('error', () => socket.destroy());
    });
    server.listen(0, '127.0.0.1', () => {
      log('tunnel');
      console.error('  Host:     127.0.0.1\n  Port:     ' + server.address().port + '\n  Password: hidden\nPress Ctrl+C to close the tunnel.');
    });
    process.on('SIGINT', () => { log('closed'); server.close(); });
  } else if (args[0] === 'config' && args[1] === 'plan') {
    // Keep the private plan beside the clone, regardless of the app's depth.
    assert.match(relative(process.env.HOME, value('--out')), /^journal-update-[^/]+\/plan\.json$/);
    const { default: graph } = await import(pathToFileURL(join(process.cwd(), value('--file'))));
    const { createRailwayContext, project } = await import(pathToFileURL(join(process.cwd(), 'node_modules/railway/dist/iac/index.js')));
    const definition = await graph(createRailwayContext({ command: 'plan' }), project);
    const resources = definition.resources.flat();
    const changes = [];
    for (const name of services) {
      const address = 'service.' + name;
      const after = resources.find(r => r.address === address).source;
      if (state[name] === after.image) continue;
      changes.push({ address, kind: 'resource.update', field: 'source', path: 'resources.' + address + '.source',
        summary: 'Update image', severity: 'safe', deployEffect: 'deploy', before: { type: 'image', image: state[name] }, after });
    }
    if (problem === 'drift') changes.push({ kind: 'resource.delete', address: 'volume.journal-data' });
    const plan = { kind: 'railway.config.plan', version: 1, environmentId, configEtag: 'etag', destructive: false,
      changeSet: { version: 1, declared: resources.map(r => r.address), changes,
        diagnostics: [{ severity: 'warning', path: 'variables.ignore' }], telemetry: { language: 'typescript' } } };
    writeFileSync(value('--out'), JSON.stringify(plan));
    json({ ok: true, currentEnvironment: { projectId, environmentId } });
  } else if (args[0] === 'down') {
    assert.ok(args.includes('--yes'));
    const service = value('--service');
    log('stop ' + service);
    if (problem === 'stopping' && service === 'worker') process.exit(1);
    state.down.push(service);
    save();
  } else if (args[0] === 'config' && args[1] === 'apply') {
    assert.ok(args.includes('--yes') && args.includes('--plan') && !args.includes('--confirm-destructive'));
    log('apply');
    if (problem === 'apply') process.exit(1);
    const { changes } = JSON.parse(readFileSync(value('--plan'))).changeSet;
    for (const change of changes) {
      const service = change.address.split('.')[1];
      assert.ok(services.includes(service));
      state[service] = change.after.image;
      if (problem !== 'interrupted') state.down = state.down.filter(s => s !== service);
    }
    state.applied = true;
    save();
    if (problem === 'interrupted') process.exit(1);
    json({ status: 'applied', changes: changes.map(() => ({ status: 'applied' })) });
  } else if (args[0] === 'redeploy') {
    assert.ok(args.includes('--from-source') && args.includes('--yes'));
    const name = value('--service');
    log('restart ' + name);
    state.down = state.down.filter(s => s !== name);
    save();
    json({ success: true });
  } else if (args[0] === 'api') {
    assert.deepEqual(args.slice(2), ['--variables', '@-']);
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (args[1].includes('environmentStagedChanges')) {
      assert.equal(args[1].replace(/\s+/g, ' '), 'query StagedChanges($environmentId: String!) { ' +
        'environmentStagedChanges(environmentId: $environmentId) { status patch(decryptVariables: false) } }');
      assert.deepEqual(input, { environmentId });
      log('staging');
      if (problem === 'query-failed') process.exit(1);
      if (problem === 'bad-json') console.log('synthetic-content');
      else if (state.staging.replies?.length) {
        const reply = state.staging.replies.shift();
        save();
        json(reply);
      } else {
        json({ data: { environmentStagedChanges: { status: 'STAGED', patch: { services: {}, volumes: null } } } });
      }
    } else {
      assert.equal(input.id, 'worker-' + state.worker.slice(-12));
      assert.equal(input.filter, '"Journal worker ready"');
      json({ data: { deploymentLogs: problem === 'ready' ? [] : [{ message: 'Journal worker ready' }] } });
    }
  } else {
    process.exit(1);
  }
}
