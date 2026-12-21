// End-to-end against only the release directory. The test issuer replaces
// Clerk's *external* browser scripts in Playwright, never in the server.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { SignJWT } from 'jose';
import { chromium, request } from 'playwright';
import { dispatches, observe, hold, until } from './signals.mjs';
import { suspend, watchSwitch } from './switch.mjs';
import { isolation } from './isolation.mjs';
import { hostedId } from '../import/area.ts';
import { sealedJournal } from './sealed.ts';
import { connect } from './fixture.ts';
import * as containers from './containers.mjs';
import { request as http } from 'node:http';

const container = !!process.env.JOURNAL_TEST_NETWORK;
const admin = connect('postgres');
const dir = process.env.JOURNAL_TEST_SOCKET;
const cwd = dir + '/package';
const origin = 'https://127.0.0.1:9443', issuer = 'https://clerk.fixture.test';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ format: 'der', type: 'spki' });
const passwords = { web: randomUUID(), worker: randomUUID(), migrator: randomUUID(), importer: randomUUID() };
const offline = container ? { JOURNAL_TUNNEL_PORT: process.env.JOURNAL_TUNNEL_PORT } : { JOURNAL_SOCKET: dir };
const online = container ? { JOURNAL_DB_HOST: 'postgres.railway.internal' } : { JOURNAL_SOCKET: dir };
const webEnv = {
  ...online, ...(container ? { PORT: '8080' } : {}), JOURNAL_ORIGIN: origin, JOURNAL_DB_PASSWORD: passwords.web,
  CLERK_ISSUER: issuer, CLERK_PUBLISHABLE_KEY: 'pk_live_' + Buffer.from('clerk.fixture.test$').toString('base64url'),
  CLERK_PUBLIC_DER: der.toString('base64'), CLERK_KEY_SHA256: createHash('sha256').update(der).digest('hex'),
};
const runtime = name => name === 'web' ? webEnv : { ...online, JOURNAL_DB_PASSWORD: passwords.worker };
const args = { cwd, env: { ...offline, JOURNAL_DB_PASSWORD: passwords.migrator, CLERK_ISSUER: issuer }, timeout: 8000, stdio: 'pipe' };
const operator = (...params) => execFileSync('./node', ['hosted/operator.ts', ...params], args).toString().trim();
const children = new Set();
async function stop(child, signal = 'SIGTERM') {
  if (child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit');
    if (child.stopContainer) child.stopContainer(signal);
    else child.kill(signal);
    await done;
  }
  children.delete(child);
}
async function launch(name) {
  const env = runtime(name);
  const child = container ? containers.run(name, env) : spawn('./node', ['--import', new URL('./observe.mjs', import.meta.url).href, 'hosted/' + name + '.ts'],
    { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.retries = 0;
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => {
      if (/PRIVATE_CHAT_MARKER|PRIVATE_TUTOR_MARKER|PRIVATE_READING_MARKER|PRIVATE_URL_MARKER|article\.fixture\.test/.test(chunk.toString())) throw new Error('Logged private message');
    });
  }
  child.stderr.on('data', chunk => {
    if (chunk.toString().includes('worker queue unavailable')) child.retries++;
    process.stderr.write(chunk);
  });
  observe(child);
  children.add(child);
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error(name + ' exited'); })]);
  return child;
}
function fails(pattern, overrides = {}, name = 'web') {
  const env = { ...runtime(name), ...overrides };
  assert.throws(() => container ? containers.attempt(name, env) :
    execFileSync('./node', ['hosted/' + name + '.ts'], { ...args, env }),
    error => pattern.test(error.stderr.toString()) && !Object.values(passwords).some(p => error.stderr.includes(p)));
}
let visitNumber = 0;
function token(who, overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: issuer, sub: 'user_' + who, sid: 'sess_' + who + visitNumber, azp: origin, v: 2,
    nbf: now - 1, iat: now, exp: now + 60, ...overrides })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).sign(privateKey);
}

const db = container ? new Pool({ user: 'postgres', database: 'journal', password: process.env.POSTGRES_PASSWORD,
  host: '127.0.0.1', port: Number(offline.JOURNAL_TUNNEL_PORT) }) : connect('postgres', 4, 'journal');
async function setup() {
  if (!container) await admin.query('create database journal');
  await db.query('begin;\n' + readFileSync(cwd + '/hosted/storage/bootstrap.sql', 'utf8') + '\ncommit;');
  for (const [role, password] of Object.entries(passwords)) {
    await db.query("alter role journal_" + role + " password '" + password + "'");
  }
  if (!container) {
    writeFileSync(dir + '/db/pg_hba.conf', 'local all postgres trust\nlocal all all scram-sha-256\n');
    await admin.query('select pg_reload_conf()');
  }
  if (container) {
    fails(/private Railway hostname/, { JOURNAL_DB_HOST: 'db.example.org' });
    fails(/one database transport/, { JOURNAL_SOCKET: dir });
    fails(/Invalid port/, { PORT: '0' });
  }
  fails(/migrations/);
  fails(/credentials/, { JOURNAL_DB_PASSWORD: passwords.worker });
  fails(/credentials/, { JOURNAL_DB_PASSWORD: passwords.web }, 'run-worker');
  operator('migrate');
  await db.query("insert into control.migrations values ('unknown')");
  fails(/incompatible Journal migrations/, {}, 'run-worker');
  await db.query("delete from control.migrations where version='unknown'");
  await db.query('create role unexpected_login; grant unexpected_login to journal_worker; alter role journal_worker set role = unexpected_login');
  fails(/designated login/, {}, 'run-worker');
  await db.query('alter role journal_worker reset role; drop role unexpected_login');
  const first = operator('invite', 'user_A', 'Asia/Shanghai');
  operator('invite', 'user_B', 'America/New_York');
  assert.throws(() => operator('invite', 'user_A', 'UTC'), /Already bound/);
  fails(/Missing JOURNAL_DB_PASSWORD/, { JOURNAL_DB_PASSWORD: '' }, 'run-worker');
  fails(/fingerprint/, { CLERK_KEY_SHA256: 'wrong' });
  fails(/CLERK_PUBLISHABLE_KEY/, { CLERK_PUBLISHABLE_KEY: 'pk_test_example' });
  const asset = cwd + '/language-assets/.cache/v1/releases/v1/lex.sqlite';
  if (container) {
    fails(/language release/, { JOURNAL_LANGUAGE_RELEASE: 'seed' }, 'run-worker');
  } else {
    renameSync(asset, asset + '.absent');
    fails(/language release/, {}, 'run-worker');
    renameSync(asset + '.absent', asset);
  }

  const file = cwd + '/Caddyfile';
  // In container mode terminate test TLS only. No proxy route, cookie or size filters.
  const caddy = container ? '{\n admin off\n}\n{$JOURNAL_ORIGIN} {\n reverse_proxy 127.0.0.1:8787\n}\n'
    : readFileSync(file, 'utf8');
  writeFileSync(file, caddy.replace('admin off', 'admin off\n skip_install_trust\n auto_https disable_redirects'));
  children.add(spawn('caddy', ['run', '--config', file], { cwd, env: { PATH: process.env.PATH, JOURNAL_ORIGIN: origin, HOME: dir }, stdio: 'inherit' }));
  return first;
}

const api = await request.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
const bearer = async (id, claims) => ({ Authorization: 'Bearer ' + await token(id, claims) });
async function headers(id) {
  const h = await bearer(id);
  const response = await api.get('/api/view', { headers: h });
  assert.equal(response.status(), 200);
  return { ...h, 'X-Journal-View': (await response.json()).view, Origin: origin };
}

function direct(path, headers, method = 'GET', data) {
  return new Promise((resolve, reject) => {
    const req = http({ host: '127.0.0.1', port: 8787, path, method, headers }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function boundaries() {
  const probe = { Host: 'healthcheck.railway.app' }, expected = { Host: new URL(origin).host };
  assert.equal(await direct('/health', probe), container ? 200 : 403);
  assert.equal(await direct('/health', { Host: 'other.test' }), 403);
  assert.equal(await direct('/health', probe, 'POST'), 403);
  assert.equal(await direct('/health', { ...probe, Origin: 'https://other.test' }), 403);
  assert.equal(await direct('/', probe), 403);
  assert.equal(await direct('/', { ...expected, Origin: 'https://other.test' }), 403);
  assert.equal(await direct('/api/view', probe), 403);
  assert.equal(await direct('/', { ...expected, Cookie: 'fixture=discard' }), 200);
  assert.equal(await direct('/unknown', expected), 404);
  assert.equal(await direct('/api/saves', { ...expected, Origin: origin }, 'POST', Buffer.alloc(1572865)), 413);
  const health = await api.get('/health', { maxRetries: 3 });
  assert.equal(await health.text(), 'ok');
  for (const path of ['/mcp', '/api/tutor/mcp', '/%2e%2e%2fhosted%2fweb.ts', '/api/state', '/api/intake', '/api/extension/import', '/api/dev-notes', '/api/operator',
    '/server.ts', '/hosted/operator.ts', '/api/saves?learnerId=other']) {
    assert.equal((await api.get(path)).status(), 404, path);
  }
  for (const claims of [{ exp: 1 }, { nbf: 3000000000 }, { azp: 'https://other.test' }, { azp: undefined },
    { sid: undefined }, { iss: 'https://other.test' }, { sts: 'pending' }, { v: 1 }]) {
    assert.equal((await api.get('/api/view', { headers: await bearer('A', claims) })).status(), 401);
  }
  assert.equal((await api.get('/api/view', { headers: { Authorization: 'Bearer broken' } })).status(), 401);
  const [head, body, signature] = (await token('A')).split('.');
  const forged = [head, body, (signature[0] === 'a' ? 'b' : 'a') + signature.slice(1)].join('.');
  assert.equal((await api.get('/api/view', { headers: { Authorization: 'Bearer ' + forged } })).status(), 401);
  assert.equal((await api.get('/api/view')).status(), 401);
  assert.equal((await api.get('/api/view', { headers: await bearer('unknown') })).status(), 403);
  const a = await headers('A'), b = await headers('B');
  assert.equal(await direct('/api/saves', { ...expected, ...a,
    'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' }, 'POST', Buffer.alloc(1572865)), 413);
  const data = { requestId: randomUUID(), note: 'forbidden' };
  assert.equal((await api.post('/api/sign-out', {
    headers: { ...a, 'X-Journal-Session': 'sess_A' + visitNumber }, data: { learnerId: 'B' },
  })).status(), 400);
  for (const Origin of [undefined, 'https://other.test']) {
    const h = { ...a };
    if (Origin) h.Origin = Origin;
    else delete h.Origin;
    assert.equal((await api.post('/api/saves', { headers: h, data })).status(), 403);
  }
  assert.equal((await api.post('/api/saves', { headers: a, data: { ...data, learnerId: 'B' } })).status(), 400);
  assert.equal((await api.post('/api/saves', { headers: { ...a, Authorization: b.Authorization }, data })).status(), 409);
  console.log('Closed routes, rejected sessions, ownership and origin checks passed');
}

let browser;
async function visit(width, account) {
  visitNumber++;
  browser = await chromium.launch();
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 800 } });
  await context.route('**/*', route => {
    assert.equal(new URL(route.request().url()).origin, origin);
    return route.continue();
  });
  await context.route(issuer + '/**', async route => {
    const jwt = { A: await token('A'), B: await token('B'), C: await token('C') };
    const body = route.request().url().endsWith('/clerk.browser.js') ? `
      const who = localStorage.getItem('testAccount');
      window.Clerk = {
        load: async () => {}, addListener: () => {},
        session: who && { id: 'sess_' + who + ${visitNumber}, getToken: async () => (${JSON.stringify(jwt)})[who] },
        signOut: async () => localStorage.removeItem('testAccount'),
        mountSignIn: node => {
          for (const name of ['A','B','C']) {
            const button = document.createElement('button');
            button.textContent = 'Sign in ' + name;
            button.onclick = () => { localStorage.setItem('testAccount', name); location.reload(); };
            node.append(button);
          }
        },
      };` : '';
    await route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('response', response => {
    if (response.status() >= 400) console.log(response.status(), new URL(response.url()).pathname);
  });
  page.on('pageerror', error => console.error(error.message));
  await page.goto(origin);
  await page.getByText('Sign in ' + account).click();
  await page.locator('#note').waitFor();
  return page;
}

const note = id => id + ' 在哪儿？' + '很长'.repeat(70);
const people = [['A', 360], ['B', 1100]];
const screenshots = new Map();
async function saveNotes() {
  for (const [id, width] of people) {
    const page = await visit(width, id);
    const field = page.locator('#note');
    await field.fill(note(id));
    await page.reload();
    await field.waitFor();
    await page.getByText('No saved notes yet.').waitFor();
    assert.equal(await field.inputValue(), note(id));
    const buffer = await field.screenshot({ type: 'jpeg' });
    screenshots.set(id, buffer);
    await page.locator('#file').setInputFiles({ name: 'test.jpg', mimeType: 'image/jpeg', buffer });
    // Lose the first durable response. An unchanged retry must reuse the receipt.
    await page.route('**/api/saves', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      assert.equal((await route.fetch()).status(), 200);
      await route.abort();
    }, { times: 1 });
    await page.locator('#save').press('Enter');
    await page.getByText('Retry save').click();
    await page.getByText('Saved', { exact: true }).waitFor();
    await page.getByText('Interpretation pending…').waitFor();
    await browser.close();
  }
}

async function reopenNotes() {
  for (const [id, width] of people) {
    const page = await visit(width, id);
    const rows = page.locator('#list button');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 1);
    await rows.first().press('Enter');
    await page.getByText(/Interpretation ready/).waitFor();
    assert.equal(await page.locator('#original p').first().textContent(), note(id));
    const img = page.locator('#original img');
    await img.evaluate(node => node.decode());
    assert.ok(await img.evaluate(node => node.naturalWidth > 250));
    await page.screenshot({ path: '.local/hosted/' + width + '.png', fullPage: true });
    await page.addStyleTag({ content: ':root { font-size: 150% }' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const h = await headers(id);
    const [row] = await (await api.get('/api/saves', { headers: h })).json();
    const path = '/api/saves/' + row.pieceId;
    const jpeg = await api.get(path + '/image', { headers: h });
    assert.match(jpeg.headers()['cache-control'], /no-store/);
    assert.deepEqual(await jpeg.body(), screenshots.get(id));
    const badImage = await api.get(path + '/image', { headers: { ...h, ...await bearer(id, { exp: 1 }) } });
    assert.equal(badImage.status(), 401);
    assert.equal((await api.get(path + '/image')).status(), 401);
    const other = await headers(id === 'A' ? 'B' : 'A');
    for (const ending of ['', '/image']) {
      const foreign = await api.get(path + ending, { headers: other });
      const missing = await api.get('/api/saves/' + randomUUID() + ending, { headers: other });
      assert.equal(foreign.status(), 404);
      assert.equal(missing.status(), 404);
      assert.deepEqual(await foreign.body(), await missing.body());
    }
    await browser.close();
  }
  assert.equal((await db.query('select count(*)::int as n from journal.interpretations')).rows[0].n, 2);
  console.log('Both originals and interpretations survived browser and process restarts');
}

async function switching(first) {
  const page = await visit(390, 'A');
  const wake = await suspend(page, origin, screenshots.get('A'));
  const stale = await page.context().newPage();
  await stale.goto(origin);
  await stale.locator('#note').fill('private draft');
  const back = await page.context().newPage();
  await back.goto(origin);
  await back.locator('#note').fill('discard on Back');
  await back.goto(origin + '/health');

  const committed = Promise.withResolvers(), release = Promise.withResolvers();
  const submitting = await page.context().newPage();
  await submitting.goto(origin);
  await submitting.route('**/api/saves', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    committed.resolve(response.status());
    await release.promise;
    await route.fulfill({ response }).catch(() => {});
  });
  await submitting.locator('#note').fill('finished for A');
  await submitting.locator('#save').click();
  assert.equal(await committed.promise, 200);
  const a = await headers('A');
  const admission = hold('save.accepted', first);
  const accepted = api.post('/api/saves', { headers: a, data: { requestId: randomUUID(), note: 'accepted for A' } });
  const held = await admission;
  const verifySwitch = await watchSwitch(page, origin);
  await page.route('**/api/sign-out', route => route.abort(), { times: 1 });
  await page.locator('#exit').click();
  await page.getByText('Retry sign-out').waitFor();
  assert.equal(await page.locator('#note').count(), 0);
  await page.reload();
  await page.getByText('Sign in B').click();
  await page.locator('#note').waitFor();
  release.resolve();
  held.release();
  assert.equal((await accepted).status(), 403);
  assert.equal((await api.get('/api/view', { headers: a })).status(), 403);
  await submitting.getByText('Sign-in changed.').waitFor();
  assert.equal(await submitting.locator('#journal').innerHTML(), '');
  await stale.getByText('Sign-in changed.').waitFor();
  assert.equal(await stale.locator('#note').count(), 0);
  await wake();
  await stale.reload();
  await back.goBack();
  for (const tab of [page, stale, back]) {
    await tab.locator('#note').waitFor();
    assert.equal(await tab.locator('#note').inputValue(), '');
    await tab.locator('#list button').first().waitFor();
    assert.equal(await tab.locator('#list button').count(), 1);
    assert.doesNotMatch(await tab.locator('body').innerText(), /A 在|private draft|finished for A|discard on Back/);
    assert.equal(await tab.evaluate(() => sessionStorage.getItem('journal.capture')), null);
  }
  await verifySwitch([page, stale, back]);
  await browser.close();
  const returned = await visit(390, 'A');
  assert.equal(await returned.locator('#note').inputValue(), '');
  await returned.locator('#list button').filter({ hasText: 'finished for A' }).click();
  await returned.getByText(/Interpretation ready/).waitFor();
  assert.doesNotMatch(await returned.locator('#original').innerText(), /pending/);
  assert.equal(await returned.locator('#original img').count(), 0);
  assert.equal(await returned.locator('#list button').count(), 3);
  await returned.locator('#list button').filter({ hasText: 'accepted for A' }).click();
  await returned.getByText(/Interpretation ready/).waitFor();
  await browser.close();
  const effects = await db.query(`select learner_id from journal.interpretations
    where result::json->>'note' in ('finished for A', 'accepted for A')`);
  assert.deepEqual(effects.rows.map(row => row.learner_id), [first, first]);
  operator('disable', first);
  assert.equal((await api.get('/api/view', { headers: await bearer('A', { sid: 'sess_new' }) })).status(), 403);
  console.log('Logout, delayed save, stale tab, Back, reload and disablement passed');
}

async function restartDatabase({ worker, owner }) {
  const cluster = dir + '/db';
  // Keep both packaged processes running. Leave the socket absent through
  // multiple poll intervals so the worker also sees connection refusals.
  const outage = until('worker retry after socket closed', () => worker.retries >= 2);
  if (container) await containers.restart(outage);
  else {
    execFileSync('pg_ctl', ['-D', cluster, '-m', 'fast', '-w', 'stop']);
    await outage;
    assert.equal(worker.exitCode, null);
    assert.equal(worker.signalCode, null);
    execFileSync('pg_ctl', ['-D', cluster, '-l', dir + '/log',
      '-o', `-c listen_addresses='' -k ${dir} -p 5432`, '-w', 'start']);
  }
  const h = await headers('B');
  const data = { requestId: randomUUID(), note: 'BLUE after PostgreSQL restart' };
  const saved = await api.post('/api/saves', { headers: h, data });
  assert.equal(saved.status(), 200);
  const { pieceId } = await saved.json();
  for (let i = 0; i < 100; i++) {
    const response = await api.get('/api/saves/' + pieceId, { headers: h });
    assert.equal(response.status(), 200);
    const opened = await response.json();
    if (opened.status === 'ready') {
      assert.equal(JSON.parse(opened.result).note, data.note);
      const { learnerId, name, input } = dispatches.at(-1);
      assert.deepEqual([learnerId, name, input], [owner, 'interpret.dispatch', { note: data.note, jpeg: null }]);
      assert.equal(worker.exitCode, null);
      assert.equal(worker.signalCode, null);
      console.log('The same worker published a new interpretation after PostgreSQL restarted');
      return;
    }
    await delay(100);
  }
  assert.fail('Worker did not recover after PostgreSQL restart');
}

// Start without a worker. Reopen both a draft and an accepted message,
// then exercise the packaged worker under the same access races as saves.
async function conversations(page, owner, f, own, other) {
  const section = page.locator('#conversation'), field = page.locator('#message');
  const start = page.locator('#start-chat'), list = page.locator('#chats');
  const send = section.getByRole('button', { name: 'Send', exact: true });
  const imported = '/api/quick/' + hostedId(owner,'thread','open');
  const tutor = '/api/saves/' + hostedId(owner,'piece',f.visible) + '/tutor';
  for (const path of [imported,tutor]) {
    const absent = path.replace(/[a-f0-9-]{36}/,randomUUID());
    for (const [suffix, data] of [['',null],['',{ requestId: randomUUID(), revision: 0, text: 'foreign' }],
      ['/retry',{ jobId: randomUUID() }], ...(path === imported ? [['/close',{}]] : [])]) {
      const probe = base => api.fetch(base + suffix, { headers: other, method: data ? 'POST' : 'GET', ...(data && { data }) });
      const [foreign, missing] = await Promise.all([probe(path),probe(absent)]);
      assert.equal(foreign.status(),404);
      assert.equal(missing.status(),404);
      assert.deepEqual(await foreign.body(),await missing.body());
      assert.match(foreign.headers()['cache-control'], /no-store/);
    }
  }
  assert.deepEqual(await (await api.get('/api/quick',{ headers: other })).json(),[]);
  await field.fill('question draft');
  await list.getByText('Train').press('Enter');
  await field.waitFor();
  assert.equal(await field.inputValue(),'');
  assert.deepEqual(await section.locator('p').allTextContents(),['我到车站了。80','赶上了吗？']);
  await field.fill('赶上了。');
  await page.reload();
  await page.locator('#list button').last().click();
  await field.waitFor();
  assert.equal(await field.inputValue(),'question draft');
  await list.getByText('Train').click();
  await field.waitFor();
  assert.equal(await field.inputValue(),'赶上了。');
  const newer = await api.post(imported,{ headers: own, data: { requestId: randomUUID(), revision: 2, text: '另一台设备' } });
  assert.equal(newer.status(),200);
  await send.press('Enter');
  await section.getByText(/conversation changed/).waitFor();
  await section.getByText('另一台设备').waitFor();
  assert.equal(await field.inputValue(),'赶上了。');
  // Simulate an exhausted lease before allowing any dispatch.
  assert.equal((await db.query(`update journal.jobs set status='failed',attempts=3
    where learner_id=$1 and kind='reply' and status='queued'`,[owner])).rowCount,1);
  await section.getByText('Retry reply').click();
  await section.getByText(/Reply pending/).waitFor();
  const worker = await launch('run-worker');
  await section.getByText(/Reply ready/).waitFor();
  assert.equal(await field.inputValue(),'赶上了。');
  // Lose the POST response, reload and reconcile the submitted draft
  // with the receipt, even if the answer has already arrived.
  await page.route('**' + imported, async route => {
    assert.equal(route.request().method(),'POST');
    assert.equal((await route.fetch()).status(),200);
    await route.abort();
  }, { times: 1 });
  await send.click();
  await section.getByText(/Could not confirm/).waitFor();
  await page.reload();
  await list.getByText('Train').click();
  await section.getByText(/Reply ready/).waitFor();
  assert.equal(await field.inputValue(),'');
  assert.equal(await section.getByText('赶上了。',{ exact:true }).count(),1);
  await start.click();
  await section.getByRole('heading',{ name:'Quick chat' }).waitFor();
  await field.waitFor();
  assert.equal(await field.inputValue(),'');
  const long = '今天天气真好。' + '好'.repeat(55) + 'PRIVATE_CHAT_MARKER';
  await field.fill(long);
  const paused = hold('reply.replied',owner);
  await send.press('Enter');
  const pending = await paused;
  await section.getByText(/Reply pending/).waitFor();
  await browser.close();
  pending.release();
  const returned = await visit(360,'C');
  await returned.addStyleTag({ content: ':root { font-size: 150% }' });
  await returned.locator('#chats').getByText(/今天天气/).click();
  const reopened = returned.locator('#conversation');
  await reopened.getByText(/Reply ready/).waitFor();
  assert.deepEqual(await reopened.locator('p').allTextContents(),[long,'嗯，我在听。你接着说。']);
  assert.ok(await returned.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await returned.screenshot({ path: '.local/hosted/quick.png', fullPage: true });
  await reopened.getByText('Close quick chat').click();
  await returned.locator('#chats').getByText(/今天天气/).waitFor({ state:'detached' });
  await returned.locator('#list button').last().click();
  const question = returned.locator('#message');
  await question.waitFor();
  // A different sign-in session cannot inherit the earlier Tutor draft.
  assert.equal(await question.inputValue(),'');
  await question.fill('How do I read this? PRIVATE_TUTOR_MARKER');
  const thinking = hold('reply.replied',owner);
  await reopened.getByText('Ask Tutor',{ exact:true }).click();
  const delayed = await thinking;
  await reopened.getByText(/Reply pending/).waitFor();
  await question.fill('private unsent follow-up');
  await returned.locator('#exit').click();
  await returned.getByText('Sign in C').waitFor();
  delayed.release();
  await until('one Tutor answer after sign-out', async () =>
    (await db.query('select from journal.tutor_messages where learner_id=$1 and reply_to is not null',[owner])).rowCount === 1);
  assert.equal(await returned.locator('#message').count(),0);
  assert.equal(await returned.evaluate(() => sessionStorage.getItem('journal.chats')),null);
  assert.doesNotMatch(await returned.locator('body').innerText(),/Test reply|private unsent/);
  await browser.close();
  const fresh = await visit(1000,'C');
  await fresh.locator('#list button').last().click();
  await fresh.locator('#conversation').getByText(/Reply ready/).waitFor();
  assert.equal(await fresh.locator('#message').inputValue(),'');
  assert.equal(await fresh.locator('#conversation p').count(),2);
  await fresh.screenshot({ path: '.local/hosted/tutor.png', fullPage: true });
  await stop(worker);
}

async function readAcrossDevices(owner, phone, own, other, restartWeb) {
  const path = '/api/readings/' + hostedId(owner, 'reading', 'web');
  const read = async headers => (await api.get(path, { headers })).json();
  const list = await api.get('/api/readings', { headers: own });
  assert.match(list.headers()['cache-control'], /no-store/);
  assert.doesNotMatch(await list.text(), /石板路|paragraphs/);
  const book = await read(own);
  const move = { revision: book.revision, paragraphId: book.paragraphs[1].id, setBookmark: true };
  for (const headers of [other, own]) {
    const target = headers === other ? path : '/api/readings/' + randomUUID();
    for (const response of [await api.get(target, { headers }),
      await api.post(target + '/position', { headers, data: move })]) {
      assert.equal(response.status(), 404);
      assert.equal(await response.text(), '');
      assert.match(response.headers()['cache-control'], /no-store/);
    }
  }
  assert.equal((await api.post(path + '/position', { headers: { ...own, Authorization: other.Authorization },
    data: move })).status(), 409);
  const fit = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('#reading article, #shelf')].every(el => el.scrollWidth <= el.clientWidth));
  async function open(page) {
    await page.locator('#library').press('Enter');
    const entry = page.locator('#shelf button').filter({ hasText: book.title });
    await entry.waitFor();
    assert.ok(await fit(page));
    if (page === phone) await page.screenshot({ path: '.local/hosted/library-phone.png' });
    await entry.press('Enter');
    const article = page.locator('#reading article');
    await article.waitFor();
    assert.ok(await fit(page));
    assert.equal(await article.locator('h3').textContent(), '  雨后  ');
    assert.deepEqual(await article.locator('h3,p').allTextContents(), book.paragraphs.map(p => p.text));
    return article;
  }
  const article = await open(phone);
  const atBookmark = article => article.evaluate(node =>
    Math.abs(node.querySelector('[data-bookmark]').getBoundingClientRect().top - node.getBoundingClientRect().top) < 2);
  assert.ok(await atBookmark(article));
  assert.equal((await read(own)).revision, 0);
  await phone.screenshot({ path: '.local/hosted/reading-phone.png' });
  const advanced = phone.waitForResponse(r => r.url().endsWith('/position') && r.ok());
  await article.hover();
  await phone.mouse.wheel(0, 1400);
  const progress = await (await advanced).json();
  assert.ok(progress.progress.at > book.progress.at && !progress.finished);
  await phone.locator('#reading > div > button').first().click();
  await phone.locator('#shelf button').filter({ hasText: book.title }).waitFor();
  const latest = await read(own);
  assert.equal((await api.post(path + '/position', { headers: own, data: move })).status(), 412);
  assert.equal(latest.finished, false);
  await browser.close();
  await restartWeb();

  const desktop = await visit(1000, 'C');
  const fresh = await headers('C');
  const second = await open(desktop);
  assert.ok(await atBookmark(second));
  assert.equal(await second.locator('[data-bookmark] p').textContent(), book.paragraphs[latest.progress.at - 1].text);
  await second.press('End');
  await desktop.locator('#reading [role=status]').filter({ hasText: 'Finished' }).waitFor();
  await restartWeb();
  await desktop.reload();
  await open(desktop);
  assert.ok(await second.locator('div:last-child[data-bookmark]').count());
  await desktop.locator('#reading [role=status]').filter({ hasText: 'Finished' }).waitFor();
  const saved = desktop.waitForResponse(r => r.url().endsWith('/position') && r.ok());
  await second.getByRole('button', { name: 'Bookmark paragraph 4', exact: true }).press('Enter');
  await saved;
  const rewound = await read(fresh);
  assert.equal(rewound.bookmark, book.paragraphs[3].id);
  assert.equal(rewound.finished, true);
  await desktop.reload();
  const resumed = await open(desktop);
  assert.ok(await atBookmark(resumed));
  assert.equal((await read(fresh)).revision, rewound.revision);
  await desktop.screenshot({ path: '.local/hosted/reading-desktop.png' });

  const race = hold('reading.accepted', owner);
  const delayed = api.post(path + '/position', { headers: fresh, data: { ...move, revision: rewound.revision } });
  const held = await race;
  await desktop.locator('#exit').click();
  await desktop.getByText('Sign in B').waitFor();
  held.release();
  assert.equal((await delayed).status(), 403);
  assert.equal(await desktop.locator('#reading').textContent(), '');
  await desktop.getByText('Sign in B').click();
  await desktop.locator('#library').click();
  await desktop.getByText('No readings yet.').waitFor();
  assert.doesNotMatch(await desktop.locator('body').textContent(), /石板路|雨后的街道/);
  const stored = await db.query('select revision from journal.reading_progress where learner_id=$1 and document_id=$2',
    [owner,book.id]);
  assert.equal(stored.rows[0].revision, rewound.revision);
}

async function reopenImport(restartWeb) {
  const owner = operator('invite', 'user_C', 'UTC');
  operator('disable', owner);
  const f = await sealedJournal();
  try {
    // The operator uses the checkout. Only the packaged server reads the result.
    execFileSync(process.execPath, ['hosted/import/cli.ts', 'load', f.copy, f.manifest, owner,
      '--confirm-learner', owner], { env: { ...offline, JOURNAL_DB_PASSWORD: passwords.importer }, timeout: 15000 });
    operator('enable', owner);
    const page = await visit(360, 'C');
    await page.addStyleTag({ content: ':root { font-size: 150% }' });
    const entries = page.locator('#list button');
    const detail = page.locator('#original');
    await entries.first().press('Enter');
    assert.equal(await entries.count(), 4);
    await detail.getByText(/Take an umbrella/).waitFor();
    assert.match(await detail.innerText(), /sǎn/);
    assert.match(await detail.innerText(), /Example photographer/);
    assert.equal(await detail.locator('a').getAttribute('href'), 'https://example.test/source');
    assert.equal(await detail.locator('img').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: '.local/hosted/import-word.png', fullPage: true });
    await entries.nth(1).press('Enter');
    await detail.getByText('Later explanation').waitFor();
    assert.equal(await detail.locator('h2').textContent(), 'Where the umbrella went');
    assert.equal(await detail.locator('strong + p').last().textContent(), f.quote);
    await entries.nth(2).press('Enter');
    await detail.getByText('No original was recorded.').waitFor();
    await detail.getByText('Open reading').waitFor();
    assert.equal(await detail.locator('a').count(), 0);
    await detail.locator('img').evaluate(img => img.decode());
    await detail.getByText('Open reading').press('Enter');
    await page.locator('#reading article').getByText(/演唱会散场了/).waitFor();
    await page.locator('#reading').getByText('Back', { exact: true }).click();
    await entries.last().press('Enter');
    await detail.locator('img').evaluate(img => img.decode());
    assert.equal(await detail.locator('strong + p').last().textContent(), f.text);
    const own = await headers('C'), other = await headers('B');
    const path = key => '/api/saves/' + hostedId(owner, 'piece', key);
    assert.deepEqual(await (await api.get(path(f.legacy) + '/image', { headers: own })).body(), f.jpeg);
    for (const ending of ['', '/image']) {
      const missing = await api.get('/api/saves/' + randomUUID() + ending, { headers: own });
      for (const [key, hdr] of [[f.hidden,own],[f.deleted,own],[f.word,other],[f.legacy,other],[f.external,other]]) {
        const denied = await api.get(path(key) + ending, { headers: hdr });
        assert.equal(denied.status(), 404);
        assert.deepEqual(await denied.body(), await missing.body());
      }
    }
    assert.equal(await page.locator('#original [role=status]').textContent(), '');
    assert.equal(await page.locator('#lookups').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(!dispatches.some(d => d.learnerId === owner));
    await conversations(page,owner,f,own,other);
    await browser.close();

    const priorDispatches = dispatches.length;
    const phone = await visit(360, 'C');
    await phone.addStyleTag({ content: ':root { font-size: 150% }' });
    await readAcrossDevices(owner, phone, await headers('C'), await headers('B'), restartWeb);
    assert.equal(dispatches.length, priorDispatches);
    await browser.close();
    operator('disable', owner);
  } finally { f.cleanup(); }
}

async function exercise() {
  const first = await setup();
  let web = await launch('web');
  await boundaries();
  await saveNotes();
  let worker = await launch('run-worker');
  await until('two interpretations', async () =>
    (await db.query('select count(*)::int as n from journal.interpretations')).rows[0].n === 2);
  await Promise.all([stop(worker), stop(web)]);
  web = await launch('web');
  worker = await launch('run-worker');
  await reopenNotes();
  await switching(first);
  operator('enable', first);
  await stop(worker);
  const restartWeb = async () => {
    await stop(web);
    web = await launch('web');
  };
  const owner = await isolation({ api, db, cwd, headers, launch, restartWeb, stop, operator, visit,
    closeBrowser: () => browser.close(), screenshots, note });
  await reopenImport(restartWeb);
  await importFromWeb(first, restartWeb);
  return { worker: await launch('run-worker'), owner };
}

try {
  const processes = await exercise().finally(async () => {
    await db.end();
    await admin.end();
  });
  await restartDatabase(processes);
} finally {
  await browser?.close();
  await api.dispose();
  await Promise.all([...children].map(child => stop(child, 'SIGKILL')));
}

async function importFromWeb(owner, restartWeb) {
  const address = 'http://article.fixture.test/';
  const path = '/api/readings/import';
  const data = { requestId: randomUUID(), url: address + 'story?PRIVATE_URL_MARKER' };
  const post = async (who, input) => api.post(path, { headers: await headers(who), data: input });
  assert.equal((await post('A', data)).status(), 503);
  webEnv.JOURNAL_URL_IMPORT = 'on';
  await restartWeb();
  assert.equal((await post('A', { ...data, learnerId: owner })).status(), 400);
  assert.equal((await post('A', { ...data, url: 'http://postgres.railway.internal' })).status(), 422);
  const phone = await visit(340, 'A');
  await phone.addStyleTag({ content: ':root {font-size: 150%}' });
  await phone.locator('#library').press('Enter');
  const field = phone.getByLabel('Web address');
  await field.fill(address + 'blocked');
  await field.press('Enter');
  await phone.getByText(/site blocked access/).waitFor();
  assert.equal(await field.inputValue(), address + 'blocked');
  await field.fill(data.url);
  const request = phone.waitForRequest(r => r.url().endsWith(path));
  await field.press('Enter');
  const sent = (await request).postDataJSON();
  const article = phone.locator('#reading article');
  await article.getByText('最后一段。').waitFor();
  assert.deepEqual(await article.locator('h2,p,h3').allTextContents(), ['河边散步','第一段。','第二天','最后一段。']);
  assert.equal(await article.evaluate(node => node.scrollTop), 0);
  assert.equal(await article.locator('script').count(), 0);
  const again = await (await post('A', sent)).json();
  assert.deepEqual(await (await post('A', data)).json(), again);
  assert.equal((await post('A', { ...sent, url: address + 'changed' })).status(), 422);
  await phone.getByRole('button', { name: 'Back', exact: true }).press('Enter');
  await field.fill(address + 'preview');
  await field.press('Enter');
  const preview = phone.getByRole('article', { name: 'Reading preview' });
  await preview.getByText('PRIVATE_READING_MARKER').waitFor();
  assert.equal(await preview.locator('img').count(), 0);
  assert.ok(await preview.evaluate(node => document.activeElement === node));
  const reviewed = await preview.locator('h2,p,h3').allTextContents();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.screenshot({ path: '.local/hosted/url-preview.png', fullPage: true });
  await restartWeb();
  await preview.press('Tab');
  assert.equal(await phone.evaluate(() => document.activeElement.textContent), 'Save and read');
  await phone.keyboard.press('Enter');
  await article.getByText('PRIVATE_READING_MARKER').waitFor();
  assert.deepEqual(await article.locator('h2,p,h3').allTextContents(), reviewed);
  assert.equal(await article.locator('img').count(), 0);
  await browser.close();

  const desktop = await visit(950, 'A');
  await desktop.locator('#library').click();
  await desktop.locator('#shelf button').filter({ hasText: '河边散步' }).click();
  await desktop.locator('#reading h3').filter({ hasText: '第二天' }).waitFor();
  await desktop.getByRole('button', { name: 'Back', exact: true }).click();
  const pause = hold('import.downloaded', owner);
  await desktop.locator('#address').fill(address + 'late');
  await desktop.locator('#address').press('Enter');
  const held = await pause;
  await desktop.locator('#exit').click();
  await desktop.getByText('Sign in B').click();
  await desktop.locator('#library').click();
  held.release();
  await desktop.getByText('No readings yet.').waitFor();
  assert.equal(await desktop.locator('#address').inputValue(), '');
  assert.doesNotMatch(await desktop.locator('body').innerText(), /PRIVATE_READING_MARKER|河边散步/);
  await browser.close();

  webEnv.JOURNAL_URL_IMPORT = 'off';
  await restartWeb();
  const disabled = await visit(720, 'A');
  await disabled.locator('#library').click();
  assert.ok(await disabled.locator('#add-reading').isHidden());
  await browser.close();
  assert.equal((await post('A', { ...data, requestId: randomUUID(), url: address + 'off' })).status(), 503);
  const h = await headers('A');
  assert.equal((await api.get('/api/readings/' + again.documentId, { headers: h })).status(), 200);
  assert.equal((await (await api.get('/api/readings', { headers: h })).json()).length, 2);
}
