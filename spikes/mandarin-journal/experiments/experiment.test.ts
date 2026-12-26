import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { exportDecisions } from '../lookup-experiment/export-decisions.ts';
import { collect } from './results.ts';
import { execute } from './worker.ts';
import { limits, region, projectName, serviceName, trials, type Run } from './experiment.ts';
import { command, storage } from './main.ts';
import { runner } from './railway.ts';

const run: Run = { experiment: 'lookup', revision: 'a'.repeat(40), nonce: randomUUID() };
const instant = async () => {};
const yes = async () => true;
const edges = (...nodes: unknown[]) => ({ edges: nodes.map(node => ({ node })) });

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
  const state = { denied: false, logs: [] as string[], mutations: [] as string[], output: [] as string[],
    tokenEnv: environmentId, lag: 0, logReads: 0 };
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
      assert.deepEqual(definition.deploy, { restartPolicyType: 'NEVER', multiRegionConfig: { [region]: { numReplicas: 1 } } });
      const worker = join(dir, 'worker.mjs');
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
        if (state.denied) return Response.json({ errors: [{ message: 'Service limit reached ' + owner }] });
        project.services = edges({ id: serviceId, name: serviceName });
        return data({ serviceCreate: { id: serviceId, name: serviceName, projectId } });
      case 'Place':
        assert.deepEqual(variables, { environmentId, serviceId, input: { region, numReplicas: 1, restartPolicyType: 'NEVER' } });
        return data({ serviceInstanceUpdate: true });
      case 'Token':
        assert.equal(variables.input.projectId, projectId);
        assert.equal(variables.input.environmentId, environmentId);
        return data({ projectTokenCreate: token });
      case 'Runner': return data({ projectToken: { environmentId: state.tokenEnv, project } });
      case 'BeforeUpload': return data({ serviceInstance: instance, tcpProxies: [] });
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
  return { dir, output, project, workspace, deployment, instance, state, store, call, publicText };
}

test('setup previews before creating, refuses an occupied trial and rolls back only its own empty project on a quota race', async t => {
  const { call, workspace, store, state } = harness(t);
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
  state.denied = true;
  await assert.rejects(call(['setup']), /^Error: Railway project or service limit reached\. Check workspace capacity\. No other service was changed\.$/);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Remove']);
  assert.equal(store.load(), null);
});

test('fresh identity and scope checks refuse Journal, renamed or unverified projects, wrong token, and unrelated resources', async t => {
  const { dir, call, store, state, project } = harness(t);
  await call(['setup']);
  assert.equal(statSync(join(dir, 'target.json')).mode & 0o777, 0o600);
  assert.deepEqual(state.mutations, ['Create', 'Service', 'Place', 'Token']);
  state.mutations = [];
  await assert.rejects(call(['run', 'unknown']), /Use setup/);
  await assert.rejects(call(['setup']), /receipt/);
  const original = { ...project };
  for (const change of [{ name: 'mandarin-journal' }, { id: randomUUID() }, { description: '' },
    { workspaceId: '' }, { services: edges({ id: randomUUID(), name: serviceName }) }, { volumes: edges({}) }]) {
    Object.assign(project, change);
    await assert.rejects(call(['run', 'lookup']), /Cannot confirm/);
    await assert.rejects(call(['teardown']), /Cannot confirm/);
    Object.assign(project, original);
  }
  state.tokenEnv = randomUUID();
  await assert.rejects(runner(store.load()!), /Cannot confirm/);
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
  state.logs = logs;
  deployment.status = 'CRASHED';
  await assert.rejects(call(['fetch']), /Incomplete/);
  assert.equal(readdirSync(join(output, '..')).includes('results'), false);
  deployment.status = 'SUCCESS';
  await call(['fetch']);
  assert.equal(readdirSync(output).length, 1);
  assert.equal(state.mutations.filter(m => m === 'upload').length, 1);
});

test('the worker fails closed off Railway, beyond its call budget and before starting a call that cannot finish', async t => {
  const env = { ...process.env, RAILWAY_PROJECT_NAME: projectName, RAILWAY_SERVICE_NAME: serviceName,
    RAILWAY_REPLICA_REGION: region, RAILWAY_REPLICA_ID: randomUUID(), RAILWAY_DEPLOYMENT_ID: 'offline',
    OPENROUTER_API_KEY: randomUUID(), OPENAI_API_KEY: randomUUID() };
  const original = process.env;
  process.env = env;
  t.after(() => { process.env = original; });
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 500 }));
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(trials('lookup').length, limits.calls);
  await assert.rejects(execute(run, { ...limits, calls: limits.calls - 1 }), /panel size/);
  await assert.rejects(execute(run, { ...limits, milliseconds: 1199 }), /Time limit/);
  env.RAILWAY_REPLICA_REGION = '';
  await assert.rejects(execute(run), /runtime/);
  assert.equal(requests.mock.callCount(), 0);
  env.RAILWAY_REPLICA_REGION = region;
  let now = 0;
  t.mock.method(performance, 'now', () => now++ * 500);
  await assert.rejects(execute(run, { ...limits, milliseconds: 2000 }), /Time limit/);
  assert.equal(requests.mock.callCount(), 1);
  assert.equal(log.mock.callCount(), 1);
});
