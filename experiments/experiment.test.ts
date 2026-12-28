import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { probeSummary } from '../lookup-experiment/decision-metrics.ts';
import { decisionCases } from '../lookup-experiment/decision-cases.ts';
import { exportDecisions } from '../lookup-experiment/export-decisions.ts';
import { stage } from './build.ts';
import { collect } from './results.ts';
import { execute } from './worker.ts';
import { experiments, limits, region, projectName, serviceName, trials, type Run } from './experiment.ts';
import { command, storage } from './main.ts';
import { Stop, runner } from './railway.ts';

const run: Run = { experiment: 'lookup', revision: 'a'.repeat(40), nonce: randomUUID() };
const instant = async () => {};
const yes = async () => true;
const edges = (...nodes: unknown[]) => ({ edges: nodes.map(node => ({ node })) });
const eu = 'europe-west4-drams3a';
const singapore = { [region]: { numReplicas: 1 } };

function harness(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'experiment-test-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const output = join(dir, 'results');
  const store = storage(dir);
  const owner = randomUUID(), router = randomUUID(), ai = randomUUID(), token = randomUUID();
  writeFileSync(join(dir, 'owner.env'), `WORKSPACE_TOKEN=${owner}\nOPENAI_API_KEY=${ai}\nOPENROUTER_API_KEY=${router}`, { mode: 0o600 });
  const workspaceId = randomUUID(), projectId = randomUUID(), environmentId = randomUUID(), serviceId = randomUUID();
  const project = { id: projectId, name: projectName, workspaceId, description: '', deletedAt: null, isPublic: false,
    environments: edges({ id: environmentId, name: 'production' }), services: edges(), buckets: edges(), volumes: edges() };
  const workspace = { id: workspaceId, customer: { isTrialing: true }, plan: 'FREE',
    projects: { ...edges(), pageInfo: { hasNextPage: false } } };
  const deployment = { id: 'offline', projectId, environmentId, serviceId, status: 'SUCCESS',
    deploymentStopped: true, instances: [{ status: 'EXITED' }] };
  const instance = { serviceId, environmentId, cronSchedule: null, domains: { serviceDomains: [], customDomains: [] },
    latestDeployment: null as typeof deployment | null };
  const deploy = { multiRegionConfig: { [eu]: { numReplicas: 1 } } as unknown, restartPolicyType: 'ON_FAILURE' };
  const environment = { id: environmentId, config: { services: { [serviceId]: { deploy } } } };
  const faults = new Map<string, () => Response>();
  const state = { operations: [] as string[], logs: [] as string[], mutations: [] as string[], output: [] as string[],
    tokenEnv: environmentId, lag: 0, logReads: 0, ignoreRegion: false };
  const sensitive = [owner, router, ai, token, workspaceId, projectId, environmentId, serviceId];
  function publicText(text: string) {
    for (const value of sensitive) assert.ok(!text.includes(value));
  }
  t.mock.method(console, 'log', (message: string) => { publicText(message); state.output.push(message); });
  function offlineContainer(bytes: Uint8Array) {
    const dir = mkdtempSync(join(tmpdir(), 'archive-test-'));
    try {
      execFileSync('tar', ['-xzf', '-', '-C', dir], { input: bytes });
      assert.deepEqual(readdirSync(dir).sort(), ['Dockerfile', 'railway.json', 'run.json', 'sense-catalog.sample.json', 'worker.mjs']);
      for (const file of readdirSync(dir)) publicText(readFileSync(join(dir, file), 'utf8'));
      const definition = JSON.parse(readFileSync(join(dir, 'railway.json'), 'utf8'));
      assert.deepEqual(definition.deploy, { restartPolicyType: 'NEVER', multiRegionConfig: singapore });
      const worker = join(dir, 'worker.mjs');
      if (JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')).experiment !== 'lookup') {
        execFileSync('sh', ['experiments/stand-in-cert.sh', join(dir, 'stand-in.pem')]);
      }
      const text = execFileSync(process.execPath, ['--no-experimental-sqlite', '--import', join(import.meta.dirname, 'stand-in.mjs'), worker],
        { env: {}, timeout: 30_000 }).toString();
      publicText(text);
      assert.doesNotMatch(text, /Bearer|secret|provider":|request":|raw":|\b[0-9a-f]{8}-[0-9a-f]{4}-/);
      return text.trim().split('\n');
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(init.redirect, 'error');
    if (typeof init.body !== 'string') {
      assert.equal(url, `https://backboard.railway.com/project/${projectId}/environment/${environmentId}/up?serviceId=${serviceId}`);
      assert.equal(headers.get('Project-Access-Token'), token);
      assert.ok(init.body instanceof Uint8Array);
      state.mutations.push('upload');
      if (faults.has('upload')) return faults.get('upload')!();
      state.logs = offlineContainer(init.body);
      return Response.json({ deploymentId: deployment.id, url: owner });
    }
    const { query, variables } = JSON.parse(init.body);
    const [, kind, op] = /^(query|mutation) (\w+)/.exec(query.trim())!;
    assert.equal(url, 'https://backboard.railway.com/graphql/v2');
    if (['Runner', 'BeforeUpload', 'Logs', 'Status'].includes(op)) {
      assert.equal(headers.get('Project-Access-Token'), token);
      assert.equal(headers.get('Authorization'), null);
    } else assert.equal(headers.get('Authorization'), 'Bearer ' + owner);
    if (kind === 'mutation') state.mutations.push(op);
    state.operations.push(op);
    if (op === 'Placement' || op === 'BeforeUpload') {
      assert.equal(variables.env, environmentId);
      assert.match(query, /environment\(id: \$env\)\s*\{\s*id config\(decryptVariables: false\)\s*\}/);
    }
    if (faults.has(op)) return faults.get(op)!();
    const data = (result: object) => Response.json({ data: result });
    switch (op) {
      case 'Scope': return data({ apiToken: { workspaces: [{ id: workspaceId }] } });
      case 'Capacity': return data({ workspace });
      case 'Create':
        assert.equal(variables.input.name, projectName);
        assert.equal(variables.input.workspaceId, workspaceId);
        project.description = variables.input.description;
        return data({ projectCreate: project });
      case 'Target':
        assert.equal(variables.id, projectId);
        return data({ project });
      case 'Service':
        assert.deepEqual(variables.input, { name: serviceName, projectId, environmentId,
          variables: { OPENAI_API_KEY: ai, OPENROUTER_API_KEY: router } });
        project.services = edges({ id: serviceId, name: serviceName });
        return data({ serviceCreate: { id: serviceId, name: serviceName, projectId } });
      case 'Placement': return data({ environment });
      case 'Place':
        assert.match(query, /environmentPatchCommit\(environmentId: \$env, patch: \$patch\)/);
        assert.deepEqual(variables, { env: environmentId, patch: { services: { [serviceId]: { deploy: {
          multiRegionConfig: { [eu]: null, ...singapore }, restartPolicyType: 'NEVER',
        } } } } });
        deploy.restartPolicyType = 'NEVER';
        if (!state.ignoreRegion) deploy.multiRegionConfig = singapore;
        return data({ environmentPatchCommit: 'accepted' });
      case 'Token':
        assert.equal(variables.input.projectId, projectId);
        assert.equal(variables.input.environmentId, environmentId);
        return data({ projectTokenCreate: token });
      case 'Runner': return data({ projectToken: { environmentId: state.tokenEnv, project } });
      case 'BeforeUpload': return data({ serviceInstance: instance, tcpProxies: [], environment });
      case 'Status':
        assert.equal(variables.id, deployment.id);
        return data({ deployment });
      case 'Logs':
        assert.equal(variables.id, deployment.id);
        state.logReads++;
        return data({ deploymentLogs: ['noise ' + ai, ...state.logs.slice(state.lag-- > 0 ? 1 : 0).reverse()].map(message => ({ message })) });
      case 'Remove':
        assert.equal(variables.id, projectId);
        return data({ projectScheduleDelete: true });
      default: throw new Error('Unknown Railway operation');
    }
  });
  const call = (args: string[], ask = yes) => command(args, store, ask, instant, () => run.revision, output);
  const privateText = sensitive.join(' ');
  async function fails(args: string[], expected: RegExp) {
    await assert.rejects(call(args), error => {
      assert.ok(error instanceof Stop);
      publicText(error.message);
      assert.match(error.message, expected);
      return true;
    });
  }
  return { faults, privateText, fails, dir, output, project, workspace, deployment, instance, deploy, state, store, call, publicText };
}

test('setup previews before creating, refuses an occupied trial and resumes its own empty project after a quota race', async t => {
  const { call, workspace, store, state, faults, privateText, fails } = harness(t);
  await call(['setup'], async () => {
    assert.match(state.output.join(' '), /mandarin-experiments.*Singapore.*New private project/);
    assert.deepEqual(state.mutations, []);
    return false;
  });
  workspace.projects.edges = edges({ name: 'other', services: edges({}, {}) },
    { name: 'mandarin-journal', services: edges({}, {}, {}) }).edges;
  await assert.rejects(call(['setup']), /service limit/);
  assert.deepEqual(state.mutations, []);
  workspace.projects.edges = [];
  workspace.projects.edges = edges({ name: projectName, services: edges() }).edges;
  await fails(['setup'], /still lists.*48-hour/);
  workspace.projects.edges = [];
  faults.set('Service', () => Response.json({ errors: [{ message: 'Service limit reached ' + privateText }] }));
  await fails(['setup'], /service limit.*Setup stopped partway.*main.ts setup/);
  assert.deepEqual(state.mutations, ['Create', 'Service']);
  assert.ok(store.load()?.projectId);
  faults.clear();
  await call(['setup']);
  assert.ok(store.load()?.token);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Service', 'Place', 'Token']);
});

test('setup starts with an empty home and names each missing or blank key without showing values', async t => {
  const { dir, fails, state, call, privateText } = harness(t);
  const missing = spawnSync(process.execPath, ['experiments/main.ts', 'setup'], { env: { HOME: dir }, encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.ok(missing.stderr.includes(join(dir, '.config', projectName, 'owner.env')));
  assert.match(missing.stderr, /Create.*WORKSPACE_TOKEN.*OPENROUTER_API_KEY.*OPENAI_API_KEY/);
  const path = join(dir, 'owner.env');
  const settings = readFileSync(path, 'utf8').split('\n');
  for (const line of settings) {
    const name = line.split('=')[0];
    for (const replacement of ['', name + '=   ']) {
      writeFileSync(path, settings.map(s => s === line ? replacement : s).join('\n'));
      await fails(['setup'], new RegExp(name + '\\. Set'));
    }
  }
  assert.deepEqual(state.operations, []);
  writeFileSync(path, settings.join('\n'));
  chmodSync(path, 0o644);
  await call(['setup']);
  assert.deepEqual(state.operations, ['Scope', 'Capacity', 'Create', 'Service', 'Placement', 'Place', 'Placement', 'Token']);
  writeFileSync(path, settings[0]);
  await call(['teardown']);
  writeFileSync(join(dir, 'target.json'), '{' + privateText);
  await fails(['fetch'], /Cannot read the project receipt.*target.json.*restore/);
});

test('setup, run and fetch distinguish Railway failures without repeating private diagnostics', async t => {
  const { faults, fails, call, privateText, store, state } = harness(t);
  faults.set('Scope', () => Response.json({ data: { apiToken: { workspaces: [] } } }));
  await fails(['setup'], /WORKSPACE_TOKEN.*one workspace/);
  for (const args of [['setup'], ['run', 'lookup'], ['fetch']]) {
    const operation = args[0] === 'setup' ? 'Scope' : 'Runner';
    faults.set(operation, () => { throw new TypeError(privateText); });
    await fails(args, /Cannot reach Railway.*network/);
    faults.set(operation, () => { throw new DOMException(privateText, 'TimeoutError'); });
    await fails(args, /timed out.*connection/);
    faults.set(operation, () => new Response(privateText, { status: 401 }));
    await fails(args, operation === 'Scope' ? /refused.*401.*WORKSPACE_TOKEN/ : /refused.*401.*target.json/);
    faults.set(operation, () => Response.json({ errors: [{ message: 'Unauthorized ' + privateText }] }));
    await fails(args, /refused the token.*(WORKSPACE_TOKEN|target.json)/);
    for (const bad of [() => new Response(privateText), () => Response.json({ data: privateText })]) {
      faults.set(operation, bad);
      await fails(args, /Unexpected Railway reply while checking (WORKSPACE_TOKEN|the project token).*Check/);
    }
    faults.clear();
    if (operation === 'Scope') {
      await call(['setup']);
      store.save({ ...store.load()!, last: { ...run, deploymentId: 'offline' } });
    }
  }
  faults.set('Logs', () => new Response(privateText));
  await fails(['fetch'], /Unexpected Railway reply while reading deployment logs.*main.ts fetch/);
  faults.set('upload', () => Response.json({ url: privateText }));
  await fails(['run', 'lookup'], /Unexpected Railway reply while uploading.*Upload unconfirmed/);
  await fails(['fetch'], /Upload unconfirmed/);
  assert.equal(state.mutations.filter(m => m === 'upload').length, 1);
});

test('resume verifies the saved service before continuing placement without recreating resources', async t => {
  const { faults, fails, call, project, state, store, privateText } = harness(t);
  faults.set('Place', () => new Response(privateText));
  await fails(['setup'], /Singapore placement.*rerun node experiments\/main.ts setup/);
  await fails(['run', 'lookup'], /Setup stopped partway/);
  faults.clear();
  const marker = project.description;
  project.description = privateText;
  await fails(['setup'], /ownership marker/);
  project.description = marker;
  await call(['setup'], async () => false);
  await call(['setup']);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Place', 'Place', 'Token']);
  assert.ok(store.load()?.token);
});

test('setup catches an accepted but ineffective region change and respects a dashboard correction', async t => {
  const { call, fails, state, store, deploy } = harness(t);
  state.ignoreRegion = true;
  await fails(['setup'], /europe-west4-drams3a.*dashboard.*one-shot.*Scale.*Regions.*Singapore.*asia-southeast1-eqsg3a.*apply.*rerun node experiments\/main.ts setup/);
  assert.doesNotMatch(state.output.join(' '), /service ready/);
  const partial = store.load()!;
  assert.ok(partial.serviceId && !partial.token);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Place']);

  deploy.multiRegionConfig = { ...singapore, [eu]: null, 'us-west2': { numReplicas: null } };
  await call(['setup']);
  assert.deepEqual(state.operations.slice(-3), ['Target', 'Placement', 'Token']);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Place', 'Token']);
  const { token, ...saved } = store.load()!;
  assert.ok(token);
  assert.deepEqual(saved, partial);
  assert.equal(state.output.at(-1), 'Experiment service ready.');
});

test('setup never infers Singapore from a missing, malformed or inaccessible region', async t => {
  const { faults, fails, deploy, state, privateText } = harness(t);
  faults.set('Place', () => {
    deploy.multiRegionConfig = undefined;
    return Response.json({ data: { environmentPatchCommit: 'accepted' } });
  });
  await fails(['setup'], /region unconfirmed.*dashboard.*main.ts setup/);
  for (const invalid of [null, {}, { [region]: null }, { [region]: { numReplicas: 0 } },
    { [region]: privateText }, { [privateText]: { numReplicas: 1 } }]) {
    deploy.multiRegionConfig = invalid;
    await fails(['setup'], /region unconfirmed/);
  }
  faults.set('Placement', () => Response.json({ errors: [{ message: 'Unauthorized ' + privateText }] }));
  await fails(['setup'], /region unconfirmed.*permissions/);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Place']);
  assert.doesNotMatch(state.output.join(' '), /service ready/);
});

test('run rechecks the committed region with the project token before replacing a previous receipt or uploading', async t => {
  const { call, fails, state, store, deploy, faults, privateText } = harness(t);
  await call(['setup']);
  const previous = { ...store.load()!, last: { ...run, deploymentId: 'offline' } };
  store.save(previous);
  state.operations = [];
  state.mutations = [];
  deploy.multiRegionConfig = { [eu]: { numReplicas: 1 } };
  await fails(['run', 'lookup'], /europe-west4-drams3a.*Singapore/);
  assert.deepEqual(state.operations, ['Runner', 'BeforeUpload']);
  const client = await runner(previous);
  const attempt = () => client.deploy(Buffer.alloc(0), () => assert.fail('should not begin upload'));
  deploy.multiRegionConfig = { ...singapore, [eu]: { numReplicas: 1 } };
  await assert.rejects(attempt(), /europe-west4-drams3a/);
  deploy.multiRegionConfig = { [region]: { numReplicas: 2 } };
  await assert.rejects(attempt(), /× 2.*one replica/);
  deploy.multiRegionConfig = undefined;
  await assert.rejects(attempt(), /region unconfirmed/);
  deploy.multiRegionConfig = singapore;
  deploy.restartPolicyType = 'ON_FAILURE';
  await assert.rejects(attempt(), /restart policy/);
  faults.set('BeforeUpload', () => Response.json({ errors: [{ message: 'Unauthorized ' + privateText }] }));
  await fails(['run', 'lookup'], /region unconfirmed.*permissions.*target.json/);
  assert.deepEqual(state.mutations, []);
  assert.deepEqual(store.load(), previous);
});

test('fresh identity and scope checks refuse Journal, renamed or unverified projects, wrong token, and unrelated resources', async t => {
  const { dir, call, store, state, project } = harness(t);
  await call(['setup']);
  assert.equal(statSync(join(dir, 'target.json')).mode & 0o777, 0o600);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Place', 'Token']);
  state.mutations = [];
  await assert.rejects(call(['run', 'unknown']), /Use setup/);
  await assert.rejects(call(['setup']), /Setup is complete/);
  const original = { ...project };
  for (const [change, reason] of [
    [{ name: 'mandarin-journal' }, /project name/], [{ id: randomUUID() }, /workspace ID/],
    [{ description: '' }, /ownership marker/], [{ workspaceId: randomUUID() }, /workspace ID/],
    [{ services: edges({ id: randomUUID(), name: serviceName }) }, /one-shot service/],
    [{ volumes: edges({}) }, /storage/], [{ isPublic: true }, /public/], [{ environments: edges() }, /production/],
  ] as const) {
    Object.assign(project, change);
    await assert.rejects(call(['run', 'lookup']), reason);
    await assert.rejects(call(['teardown']), reason);
    Object.assign(project, original);
  }
  state.tokenEnv = randomUUID();
  await assert.rejects(runner(store.load()!), /Wrong project token/);
  assert.deepEqual(state.mutations, []);
  await call(['teardown']);
  await call(['teardown']);
  assert.deepEqual(state.mutations, ['Remove']);
});

test('one named upload, exit, delayed reordered logs, scoring and offline recovery of the same deployment', async t => {
  const { call, deployment, instance, state, store, output, publicText } = harness(t);
  await call(['setup']);
  state.lag = 1;
  await call(['run', 'lookup']);
  assert.equal(state.logReads, 2);
  const path = join(output, readdirSync(output)[0]);
  const files = readdirSync(path).map(file => join(path, file));
  assert.equal(files.length, 2);
  for (const file of files) assert.equal(statSync(file).mode & 0o777, 0o600);
  const { rows } = exportDecisions(files);
  assert.equal(rows.length, 264);
  assert.equal(rows.filter(r => r.error).length, 2);
  assert.equal(rows[132].latencyMs >= 1100, true);
  const text = files.map(p => readFileSync(p, 'utf8')).join('');
  publicText(text);
  for (const row of text.trimEnd().split('\n').map(line => JSON.parse(line))) {
    assert.equal(row.region, region);
    assert.equal(row.revision, run.revision);
    assert.equal(row.timeoutMs, 1200);
    assert.equal(row.threshold, 0.85);
    assert.deepEqual(row.presentation, { window: 'sentence', format: 'inline' });
  }
  assert.match(text, /Decision timed out/);
  assert.match(text, /HTTP 503/);
  assert.match(execFileSync(process.execPath, ['lookup-experiment/decision-metrics.ts', ...files]).toString(), /Selector alone/);
  const { deploymentId, ...uploaded } = store.load()!.last!;
  instance.latestDeployment = { ...deployment, deploymentStopped: false };
  await assert.rejects(call(['run', 'lookup']), /still be running/);
  assert.equal(store.load()!.last!.deploymentId, deploymentId);
  const logs = state.logs;
  assert.equal(collect(uploaded, 'different', logs), undefined);
  assert.throws(() => collect(uploaded, deploymentId!, [logs[1], ...logs.slice(1)]));
  assert.throws(() => collect(uploaded, deploymentId!, logs.map(m => m.replace(region, 'other'))));
  assert.throws(() => collect({ ...uploaded, revision: 'b'.repeat(40) }, deploymentId!, logs));
  rmSync(output, { recursive: true });
  state.logs = logs.slice(0, -1);
  await assert.rejects(call(['fetch']), /Incomplete/);
  state.logs = logs.slice(1);
  await assert.rejects(call(['fetch']), /Incomplete/);
  state.logs = [logs[0].slice(0, logs[0].indexOf(' ') + 1) + 'invalid record', ...logs.slice(1)];
  await assert.rejects(call(['fetch']), /Invalid records/);
  state.logs = logs;
  deployment.deploymentStopped = false;
  await assert.rejects(call(['fetch']), /still running.*main.ts fetch/);
  deployment.deploymentStopped = true;
  deployment.status = 'CRASHED';
  await assert.rejects(call(['fetch']), /CRASHED.*logs/);
  await assert.rejects(command(['fetch'], store, yes, instant, () => 'b'.repeat(40), output),
    /git switch --detach a{40}\nnpm ci\nnode experiments\/main.ts fetch\ngit switch -/);
  assert.equal(readdirSync(join(output, '..')).includes('results'), false);
  deployment.status = 'SUCCESS';
  await call(['fetch']);
  assert.equal(readdirSync(output).length, 1);
  assert.equal(state.mutations.filter(m => m === 'upload').length, 1);
});

function workerEnv() {
  return { RAILWAY_PROJECT_NAME: projectName, RAILWAY_SERVICE_NAME: serviceName,
    RAILWAY_REPLICA_REGION: region, RAILWAY_REPLICA_ID: randomUUID(), RAILWAY_DEPLOYMENT_ID: 'offline',
    OPENROUTER_API_KEY: randomUUID(), OPENAI_API_KEY: randomUUID() };
}

test('the packaged worker reports startup checks without making a request or printing arbitrary values', t => {
  const dir = mkdtempSync(join(tmpdir(), 'worker-test-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  stage(dir, run);
  const env = workerEnv();
  const secret = 'raw provider text ' + env.OPENAI_API_KEY;
  function stopped(change: NodeJS.ProcessEnv, expected: string, preload = '') {
    // Any attempt to call a provider in the lookup panel fails the test with a distinct exit code.
    const mock = 'globalThis.fetch = () => process.exit(42);' + preload;
    const result = spawnSync(process.execPath, ['--import=data:text/javascript,' + encodeURIComponent(mock), join(dir, 'worker.mjs')],
      { env: { ...env, ...change }, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Incomplete experiment. ' + expected + '\n');
  }
  stopped({ RAILWAY_REPLICA_REGION: eu }, `RAILWAY_REPLICA_REGION is ${eu}. Expected Singapore (${region}).`);
  for (const value of [undefined, '', secret]) {
    stopped({ RAILWAY_REPLICA_REGION: value }, `RAILWAY_REPLICA_REGION is unconfirmed. Expected Singapore (${region}).`);
  }
  stopped({ RAILWAY_PROJECT_NAME: secret }, `Wrong Railway project name. Expected ${projectName}.`);
  stopped({ RAILWAY_SERVICE_NAME: secret }, `Wrong Railway service name. Expected ${serviceName}.`);
  for (const name of ['RAILWAY_DEPLOYMENT_ID', 'RAILWAY_REPLICA_ID', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY']) {
    stopped({ [name]: undefined }, `Missing ${name}.`);
  }
  stopped({}, 'Time limit reached.', 'globalThis.setTimeout = callback => callback();');
  writeFileSync(join(dir, 'run.json'), secret);
  stopped({}, 'Unexpected worker error.');
});

test('the worker stops beyond its call budget and before starting a call that cannot finish', async t => {
  const original = process.env;
  process.env = workerEnv();
  t.after(() => { process.env = original; });
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 500 }));
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(trials('lookup').length, limits.calls);
  await assert.rejects(execute(run, { ...limits, calls: limits.calls - 1 }), /Call limit of 263.*264/);
  await assert.rejects(execute(run, { ...limits, milliseconds: 1199 }), /Time limit/);
  assert.equal(requests.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 0);
  let now = 0;
  t.mock.method(performance, 'now', () => now++ * 500);
  await assert.rejects(execute(run, { ...limits, milliseconds: 2000 }), /Time limit/);
  assert.equal(requests.mock.callCount(), 1);
  assert.equal(log.mock.callCount(), 1);
});

for (const experiment of ['lookup-timing', 'lookup-candidates'] as const) {
  test(experiment + ' confirms real TLS connections, preserves slow answers and scores every attempt', async t => {
    const { call, state, store, output, publicText } = harness(t);
    await call(['setup']);
    await call(['run', experiment]);
    const { deploymentId, ...uploaded } = store.load()!.last!;
    const { logs } = state;
    assert.equal(collect(uploaded, deploymentId!, logs.slice(0, -1)), undefined);
    assert.equal(collect(uploaded, deploymentId!, logs.slice(1)), undefined);
    const rows = collect(uploaded, deploymentId!, logs)!;
    const pairs = experiment === 'lookup-timing';
    assert.equal(rows.length, pairs ? 132 : 462);
    assert.equal(rows[0].error, 'HTTP 503');
    assert.equal(rows[1].error, null);
    assert.ok(rows[1].elapsedMs > 1200 && rows[1].elapsedMs < 6000);
    const errors = pairs ? 1 : 2;
    assert.equal(rows.filter(r => r.error).length, errors);
    if (!pairs) {
      assert.equal(rows[4].error, 'Decision timed out');
      assert.ok(rows[4].elapsedMs >= 5900);
    }
    for (const [i, row] of rows.entries()) {
      assert.ok('probe' in row);
      assert.equal(row.probe.experiment, experiment);
      const reuse = pairs && i % 2 === 1;
      assert.equal(row.probe.requested, reuse ? 'reuse' : 'new');
      // The server checks socket identity independently and closes after the third call.
      assert.equal(row.timing!.connection, reuse && i !== 3 ? 'reused' : 'new');
      assert.ok(row.timing!.setupMs !== null && row.timing!.setupMs <= row.elapsedMs);
      assert.equal(row.timeoutMs, 6000);
      assert.equal(row.threshold, 0.85);
      assert.equal(row.question, 'sense');
      assert.deepEqual(row.presentation, { window: 'sentence', format: 'inline' });
      assert.equal(row.region, region);
      assert.equal(row.revision, run.revision);
    }
    const dir = join(output, readdirSync(output)[0]);
    const files = readdirSync(dir).map(file => join(dir, file));
    assert.equal(files.length, pairs ? 1 : 7);
    const text = files.map(p => readFileSync(p, 'utf8')).join('');
    publicText(text);
    assert.doesNotMatch(text, /Bearer|secret|provider":|request":|raw":|\b[0-9a-f]{8}-[0-9a-f]{4}-/);
    const scored = exportDecisions(files).rows;
    const summary = probeSummary(scored);
    assert.equal(summary.reduce((sum, r) => sum + r.total, 0), rows.length);
    assert.equal(summary.reduce((sum, r) => sum + r.onTime, 0), rows.length - errors - 1);
    assert.equal(summary.reduce((sum, r) => sum + r.errors, 0), errors);
    if (pairs) {
      assert.deepEqual(summary.map(r => [r.name, r.total]), [
        ['liquid/d1-ultra · alpha · new', 66], ['liquid/d1-ultra · alpha · reused', 65], ['liquid/d1-ultra · alpha · reconnected', 1],
      ]);
    } else {
      assert.equal(summary.length, 7);
      for (const arm of experiments[experiment].arms) {
        assert.deepEqual(rows.filter(r => r.arm === arm).map(r => r.caseId).sort(), decisionCases.map(c => c.id).sort());
      }
    }
    const report = execFileSync(process.execPath, ['lookup-experiment/decision-metrics.ts', ...files]).toString();
    assert.match(report, /On-time right\/wrong.*Errors.*Valid on time.*p50\/p90.*USD/);
    assert.ok(state.output.join('\n').endsWith(report.trimEnd()));
    assert.match(report, /65\/66 \(98.5%\)/);
    assert.doesNotMatch(report, /Joint catalog/);
    const [first, ...rest] = readFileSync(files[0], 'utf8').split('\n');
    const bad = JSON.parse(first);
    bad.timing = { connection: 'reused', setupMs: 0 };
    writeFileSync(files[0], [JSON.stringify(bad), ...rest].join('\n'));
    assert.throws(() => exportDecisions(files), /Unexpected decision probe/);
    writeFileSync(files[0], rest.join('\n'));
    assert.throws(() => exportDecisions(files), /Incomplete trial panel/);
  });
}

test('all-slow runs fit their budgets including gaps, and a cut-short worker never signals completion', async t => {
  const original = process.env;
  process.env = workerEnv();
  t.after(() => { process.env = original; });
  let now = 0;
  const logs: string[] = [];
  const pause = async (ms: number) => { now += ms; };
  t.mock.method(console, 'log', (line: string) => logs.push(line));
  t.mock.method(performance, 'now', () => now);
  const calls = t.mock.method(https, 'request', () => {
    now += 6000;
    throw new DOMException('expired', 'TimeoutError');
  });
  for (const experiment of ['lookup-timing', 'lookup-candidates'] as const) {
    const { limits } = experiments[experiment];
    const current = { ...run, experiment };
    logs.length = 0;
    calls.mock.resetCalls();
    now = 0;
    await assert.rejects(execute(current, { ...limits, calls: limits.calls - 1 }, pause), /Call limit/);
    assert.equal(calls.mock.callCount(), 0);
    await execute(current, limits, pause);
    assert.equal(calls.mock.callCount(), limits.calls);
    assert.equal(now, limits.calls * 6000 + (experiment === 'lookup-timing' ? 65 * 6000 + 66 * 50 : 0));
    assert.ok(now < limits.milliseconds);
    const rows = collect(current, 'offline', logs)!;
    assert.equal(rows.length, limits.calls);
    assert.ok(rows.every(row => row.elapsedMs === 6000 && row.error === 'Decision timed out'));

    logs.length = 0;
    await assert.rejects(execute(current, { ...limits, milliseconds: 11999 }, pause), /Time limit/);
    assert.equal(logs.length, 1);
    assert.equal(collect(current, 'offline', logs), undefined);
  }
});
