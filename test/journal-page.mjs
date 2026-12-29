import { historyView } from './history-view.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { Window } from 'happy-dom';
import { initialReading } from '../src/reading/reading.ts';

export async function until(check, description) {
  for (let i = 0; i < 150; i++) {
    const result = check();
    if (result) return result;
    await delay(20);
  }
  assert.fail('Journal did not reach the expected state: ' + description);
}

export async function journalPage(t, { page, initial, onAction, onRequest }) {
  const window = new Window({
    // Use the canonical address. In happy-dom even replaceState fires a
    // delayed hashchange, which would dismiss the lookup after it opens.
    url: 'http://localhost/' + (page === 'home' ? '' : '#' + page),
    settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });
  const { document } = window;
  document.write(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'));

  // happy-dom has no layout. Give visible source text room for the lookup popover.
  const rect = new window.DOMRect(20, 80, 100, 30);
  window.HTMLElement.prototype.getBoundingClientRect = () => rect;
  window.HTMLElement.prototype.getClientRects = function () {
    return this.isConnected && !this.closest('[hidden], [inert]') ? [rect] : [];
  };
  window.HTMLElement.prototype.checkVisibility = function () { return this.getClientRects().length > 0; };
  window.Range.prototype.getClientRects = function () {
    return this.startContainer.parentElement.getClientRects();
  };

  const reading = initialReading();
  reading.documents = [];
  reading.recentIds = [];
  const state = {
    mode: 'demo', settings: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    activeThreadId: 'first', threads: [{ id: 'first', title: 'First' }], chat: [], tutor: [],
    activity: [], annotationThreads: [], reflections: [], board: { deletedPieces: [] }, reading,
    saved: [], wordIntakes: [], practice: { mode: 'Daily mix', done: false }, attempts: [],
    ...initial,
  };
  const globals = {
    window, document, location: window.location, history: window.history, sessionStorage: window.sessionStorage,
    matchMedia: window.matchMedia.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    ResizeObserver: window.ResizeObserver, Event: window.Event, Node: window.Node, NodeFilter: window.NodeFilter,
    setInterval: window.setInterval.bind(window), clearInterval: window.clearInterval.bind(window),
    innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    Option: function (text, value) {
      const option = document.createElement('option');
      option.text = text;
      option.value = value;
      return option;
    },
    fetch: async (path, options) => {
      if (path.startsWith('/api/practice/attempt?')) {
        const id = new URL(path, window.location.href).searchParams.get('attemptId');
        return Response.json({ revision: 1, attempt: state.attempts.find(a => a.id === id) });
      }
      if (path === '/api/action') {
        const result = onAction(JSON.parse(options.body), state) ?? state;
        return Response.json(result.saved ? historyView(result) : result);
      }
      if (path === '/api/state' || path.startsWith('/api/history?')) return Response.json(historyView(state, path));
      if (onRequest) return onRequest(path, options);
      assert.fail('Unexpected request: ' + path);
    },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.after(async () => {
    await window.happyDOM.close();
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete globalThis[key];
    }
  });

  await import('../public/app.js?' + encodeURIComponent(t.name));
  await until(() => document.body.dataset.view === page && !document.querySelector('#new-quick-chat').disabled, page);
  const query = selector => document.querySelector(selector);
  return { window, state, query };
}
