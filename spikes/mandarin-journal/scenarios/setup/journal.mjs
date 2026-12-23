import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { providers } from './models.mjs';

export async function eventually(description, read) {
  const deadline = Date.now() + 12_000;
  do {
    const result = await read();
    if (result) return result;
    await delay(25);
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for ' + description);
}

// server.ts requires a nonzero port. Wait for its own listening message,
// never a successful request to whatever process might own this port.
export async function availablePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

export async function journal(t, scripts = {}, start = '2026-02-10T15:00:00Z', options = {}) {
  if (process.env.JOURNAL_SCENARIOS === 'postgres')
    return (await import('./hosted.mjs')).hostedJournal(t, scripts, start, options);
  const folder = await mkdtemp(join(tmpdir(), 'journal-scenario-'));
  const models = providers(scripts);
  const failures = [];
  let now = Date.parse(start);
  let child, closed, origin, browser;

  async function stop() {
    if (!child) return;
    child.kill('SIGKILL');
    const [code, signal] = await closed;
    child = undefined;
    assert.equal(signal, 'SIGKILL', 'Unexpected server exit ' + code);
  }

  t.after(async () => {
    try {
      try { await browser?.close(); } finally { await stop(); }
      if (failures.length) throw failures[0];
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  async function launch() {
    const port = await availablePort();
    origin = 'http://127.0.0.1:' + port;
    const server = fork(new URL('../../server.ts', import.meta.url), [], {
      execArgv: ['--import', new URL('./preload.mjs', import.meta.url).href],
      env: {
        PATH: process.env.PATH, HOME: folder, TZ: 'UTC', JOURNAL_HOME: folder,
        JOURNAL_DB: join(folder, 'journal.sqlite'), JOURNAL_PORT: String(port),
        JOURNAL_LANGUAGE_RELEASE: 'seed', SCENARIO_TIME: String(now),
        ...(options.models === 'off' ? { JOURNAL_DEMO: '1' }
          : { OPENAI_API_KEY: 'offline-openai', OPENROUTER_API_KEY: 'offline-router' }),
        OPENAI_AGENTS_DISABLE_TRACING: '1',
      },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    child = server;
    closed = once(server, 'close');
    server.on('message', async message => {
      if (message.type === 'violation') failures.push(new Error(message.error));
      if (message.type !== 'request') return;
      let reply;
      try {
        reply = await models.handle(message);
      } catch (error) {
        failures.push(error);
        reply = { status: 400, data: { error: { message: 'Unexpected request' } } };
      }
      if (server.connected && !server.killed) server.send({ type: 'response', id: message.id, reply });
    });
    await signal('listening');
  }

  async function signal(type) {
    const controller = new AbortController();
    const received = new Promise(resolve => {
      function onMessage(message) {
        if (message.type === type) resolve();
      }
      child.on('message', onMessage);
      controller.signal.onabort = () => child.off('message', onMessage);
    });
    try {
      await Promise.race([received, closed.then(() => assert.fail('Server exited before ' + type)),
        delay(15_000, null, { signal: controller.signal }).then(() => assert.fail('No ' + type + ' signal'))]);
    } finally {
      controller.abort();
    }
  }

  async function request(path, init = {}) {
    if (failures.length) throw failures[0];
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    return fetch(url, { signal: AbortSignal.timeout(20_000), ...init, redirect: 'error' });
  }
  async function json(path, data, status = 200, headers = {}) {
    const res = await request(path, data === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data),
    });
    if (failures.length) throw failures[0];
    if (res.status !== status) assert.fail(path + ' expected ' + status + ', got ' + res.status + ': ' + (await res.text()).slice(0, 300));
    if (res.status !== 204 && res.status !== 304) return res.json();
  }
  const act = (action, status, headers) => json('/api/action', { id: crypto.randomUUID(), ...action }, status, headers);
  if (options.load) await options.load(join(folder, 'journal.sqlite'));
  await launch();
  if (!options.load) await act({ type: 'settings', pictures: 'off' });
  return {
    act, request, json, calls: models.calls,
    state: () => json('/api/state'),
    practice: () => json('/api/practice'),
    // Observe preparation in Model activity. Polling the learner's deck here
    // could itself assign a card, wake a worker or roll the day.
    prepared: scheduled => prepared(json, scheduled),
    async restart() { await stop(); await launch(); },
    async at(instant) {
      now = Date.parse(instant);
      assert.ok(Number.isFinite(now));
      const ready = signal('clock');
      child.send({ type: 'time', time: now });
      await ready;
    },
    async openPage() {
      const { firefox } = await import('@playwright/test');
      browser ??= await firefox.launch();
      const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'UTC', reducedMotion: 'reduce' });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return route.continue();
        failures.push(new Error('Browser attempted ' + url.origin));
        return route.abort();
      });
      await context.routeWebSocket('**/*', socket => {
        failures.push(new Error('Browser attempted a WebSocket connection'));
        return socket.close();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await page.clock.setFixedTime(new Date(now));
      await page.goto(origin);
      return page;
    },
  };
}

export async function prepared(json, scheduled = false) {
  await eventually(scheduled ? 'scheduled review' : 'prepared practice', async () => {
    const { calls } = await json('/api/operator/activity');
    for (const id of new Set(calls.map(call => call.actionId))) {
      const { preparation } = await json('/api/operator/activity/' + id);
      if (preparation?.scheduled !== scheduled) continue;
      const failed = preparation.cards.find(c => c.result === 'failed');
      if (failed) assert.fail(failed.detail);
      if (preparation.cards.some(c => c.status === 'ready')) return true;
    }
  });
}
