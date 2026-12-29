import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { SignJWT } from 'jose';
import { provision, setEnabled } from '../../hosted/storage/admin.ts';
import { database } from '../../hosted/test/database.ts';
import { availablePort, prepared } from './journal.mjs';
import { providers } from './models.mjs';

const issuer = 'https://clerk.fixture.invalid';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ format: 'der', type: 'spki' });

export async function hostedJournal(t, scripts = {}, start = '2026-02-10T15:00:00Z', options = {}) {
  const models = providers(scripts);
  const failures = [];
  let now = Date.parse(start);
  let web, worker, browser, origin;
  const servers = new Set();
  t.after(async () => {
    await browser?.close();
    await stop(...servers);
    if (failures.length) throw failures[0];
  });
  const pools = await database(t);
  const zone = options.zone ?? 'UTC';
  const ids = { A: crypto.randomUUID(), B: crypto.randomUUID() };
  for (const [name, id] of Object.entries(ids)) {
    await provision(pools.migrator, id, zone, {
      account: { issuer, subject: 'user_' + name }, operator: name === 'A', synthetic: options.models === 'off',
    });
  }
  if (options.load) {
    await setEnabled(pools.migrator, ids.A, false);
    await options.load(pools.importer, ids.A);
    await setEnabled(pools.migrator, ids.A, true);
  }

  async function stop(...children) {
    for (const child of children) child.kill('SIGKILL');
    for (const child of children) {
      const [code, signal] = await child.closed;
      servers.delete(child);
      assert.equal(signal, 'SIGKILL', 'Unexpected server exit ' + code);
    }
  }
  async function signal(child, type) {
    const controller = new AbortController();
    try {
      const received = new Promise(resolve => {
        function onMessage(message) { if (message.type === type) resolve(); }
        child.on('message', onMessage);
        controller.signal.onabort = () => child.off('message', onMessage);
      });
      await Promise.race([received, child.closed.then(() => assert.fail('Server exited before ' + type)),
        new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error('No ' + type + ' signal')), 15000);
          controller.signal.addEventListener('abort', () => clearTimeout(timer));
        })]);
    } finally { controller.abort(); }
  }
  async function launch(name) {
    const port = await availablePort();
    const service = name === 'web';
    if (service) origin = 'http://127.0.0.1:' + port;
    const cwd = resolve(process.env.JOURNAL_PACKAGE ?? '.');
    const child = fork(resolve(cwd, 'hosted/' + name + '.ts'), [], {
      cwd, execPath: process.env.JOURNAL_PACKAGE ? resolve(cwd, 'node') : process.execPath,
      execArgv: ['--no-experimental-sqlite', '--import', new URL('./preload.mjs', import.meta.url).href],
      env: {
        PATH: process.env.PATH, TZ: 'UTC', PORT: String(port), SCENARIO_TIME: String(now),
        JOURNAL_SOCKET: process.env.JOURNAL_TEST_SOCKET, JOURNAL_DATABASE: pools.name,
        JOURNAL_DB_PASSWORD: 'unused', JOURNAL_LANGUAGE_RELEASE: options.release ?? 'seed',
        ...(service ? {
          ...(options.invitations && { CLERK_SECRET_KEY: 'sk_test_fixture' }),
          CLERK_INSTANCE: 'development', CLERK_ISSUER: issuer, JOURNAL_ORIGIN: origin,
          CLERK_PUBLIC_DER: der.toString('base64'), CLERK_KEY_SHA256: createHash('sha256').update(der).digest('hex'),
          CLERK_PUBLISHABLE_KEY: 'pk_test_' + Buffer.from(new URL(issuer).host + '$').toString('base64url'),
        } : { JOURNAL_MODELS: options.models ?? 'live', OPENAI_API_KEY: 'offline-openai', OPENROUTER_API_KEY: 'offline-router' }),
      },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    child.closed = once(child, 'close');
    servers.add(child);
    child.on('message', async message => {
      if (message.type === 'violation') failures.push(new Error(message.error));
      if (message.type !== 'request') return;
      let reply;
      try {
        reply = message.invitations ? await options.invitations(message) : await models.handle(message);
      }
      catch (error) { failures.push(error); reply = { status: 400, data: { error: { message: 'Unexpected request' } } }; }
      if (child.connected && !child.killed) child.send({ type: 'response', id: message.id, reply });
    });
    await signal(child, 'listening');
    return child;
  }

  function token(who, visit = 1, claims = {}) {
    const iat = Math.floor(now / 1000);
    return new SignJWT({ iss: issuer, sub: 'user_' + who, sid: 'sess_' + who + visit, v: 2,
      azp: origin, iat, nbf: iat, exp: iat + 60, ...claims }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).sign(privateKey);
  }
  async function account(who, visit = 1) {
    let view;
    async function request(path, init = {}) {
      if (failures.length) throw failures[0];
      const url = new URL(path, origin);
      assert.equal(url.origin, origin);
      return fetch(url, { signal: AbortSignal.timeout(20000), ...init, redirect: 'error',
        headers: { origin, authorization: 'Bearer ' + await token(who, visit),
          ...(view && { 'x-journal-view': view }), ...init.headers } });
    }
    async function json(path, data, status = 200, headers = {}) {
      const res = await request(path, data === undefined ? {} : {
        method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data),
      });
      if (failures.length) throw failures[0];
      if (res.status !== status) assert.fail(path + ' expected ' + status + ', got ' + res.status + ': ' + (await res.text()).slice(0, 300));
      if (res.status !== 204 && res.status !== 304) return res.json();
    }
    const identity = await json('/api/view');
    view = identity.view;
    const act = (action, status, headers) => json('/api/action', { id: crypto.randomUUID(), ...action }, status, headers);
    return {
      who, ...identity, act, request, json, state: () => json('/api/state'), practice: () => json('/api/practice'),
      prepared: scheduled => prepared(json, scheduled),
      signOut: () => request('/api/sign-out', { method: 'POST', headers: { 'x-journal-session': identity.sid } }),
    };
  }

  async function openPage({ who = 'A', signup, viewport = process.env.JOURNAL_PHONE ? { width:390, height:844 } : undefined } = {}) {
    const { firefox } = await import('@playwright/test');
    browser ??= await firefox.launch();
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', timezoneId: zone, reducedMotion: 'reduce' });
    await context.exposeFunction('testToken', token);
    if (signup) await context.exposeFunction('acceptInvitation', () => signup(who));
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.origin === issuer && ['/npm/@clerk/ui@1/dist/ui.browser.js', '/npm/@clerk/clerk-js@6/dist/clerk.browser.js'].includes(url.pathname)) {
        return route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' },
          body: url.pathname.endsWith('/clerk.browser.js') ? `
            const who = localStorage.getItem('account') ?? '${signup ? '' : who}';
            window.Clerk = { load: async () => {}, addListener() {},
              session: who && { id: 'sess_' + who + '1', getToken: () => testToken(who) },
              signOut: async () => localStorage.setItem('account', ''),
              mountSignUp(host, options) {
                if (new URLSearchParams(location.search).get('__clerk_ticket') !== 'fixture') throw new Error();
                const button = document.createElement('button');
                button.textContent = 'Accept invitation';
                button.onclick = async () => {
                  await acceptInvitation();
                  localStorage.setItem('account', '${who}');
                  location.replace(options.forceRedirectUrl);
                };
                host.append(button);
              },
              mountSignIn(host) {
                const button = document.createElement('button');
                button.textContent = 'Sign in B';
                button.onclick = () => { localStorage.setItem('account', 'B'); location.reload(); };
                host.append(button);
              } };
          ` : '' });
      }
      failures.push(new Error('Browser attempted ' + url.origin));
      return route.abort();
    });
    await context.routeWebSocket('**/*', socket => {
      failures.push(new Error('Browser attempted a WebSocket connection'));
      return socket.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(new Date(now));
    await page.goto(signup ? origin + '/?__clerk_ticket=fixture' : origin);
    if (signup) return page;
    // The bar enables New chat when the first journal snapshot arrives.
    await page.waitForSelector('#new-quick-chat:enabled', { state: 'attached' });
    return page;
  }

  worker = await launch('run-worker');
  web = await launch('web');
  const app = await account('A');
  return {
    ...app, pools, ids, token, account, openPage, calls: models.calls,
    get origin() { return origin; },
    stopWorker: () => stop(worker),
    secondWorker: () => launch('run-worker'),
    async restart(which = 'both') {
      const all = which === 'both';
      await stop(...(all ? [web,worker] : [which === 'web' ? web : worker]));
      if (all || which === 'worker') worker = await launch('run-worker');
      if (all || which === 'web') {
        web = await launch('web');
      }
    },
    async at(instant) {
      now = Date.parse(instant);
      assert.ok(Number.isFinite(now));
      await Promise.all([...servers].map(child => {
        const ready = signal(child, 'clock');
        child.send({ type: 'time', time: now });
        return ready;
      }));
    },
  };
}
