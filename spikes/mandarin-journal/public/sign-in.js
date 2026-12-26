import { bindSession, forgetDrafts, operatorModule, requestState, session } from './session.js';
import { attachmentUrl, showScreenshot } from './images.js';

const entrance = document.body;
const opening = document.getElementById('opening');
const access = document.getElementById('access');
const gate = document.getElementById('gate');
const reload = document.getElementById('reload');
const exit = document.getElementById('exit');
const activeKey = 'mandarin-journal.active-view';
const controller = new AbortController();
const { signal } = controller;
let clerkSession, verification = 0;

function restart() {
  history.replaceState(null, '', '/');
  location.reload();
}
reload.onclick = restart;

function showAccess() {
  opening.remove();
  access.hidden = false;
}

function closeView(message, { keepDrafts = false, canSignOut = false } = {}) {
  controller.abort();
  if (!keepDrafts) {
    try { forgetDrafts(); } catch { /* Storage is unavailable. */ }
    history.replaceState(null, '', '/');
  }
  // A late response can only update detached elements. Switching accounts
  // always creates a fresh document, including all of the app's module state.
  if (entrance !== document.body) document.body.replaceWith(entrance);
  document.documentElement.classList.remove('verifying');
  document.title = 'Mandarin journal';
  showAccess();
  access.append(exit);
  gate.textContent = message;
  reload.hidden = false;
  exit.hidden = !canSignOut;
}

function check() {
  signal.throwIfAborted();
  if (Clerk.session?.id !== clerkSession.id || (session && localStorage.getItem(activeKey) !== session.view)) {
    closeView('Sign-in changed. Reload to continue.');
    signal.throwIfAborted();
  }
}

async function request(path, init = {}) {
  check();
  const token = await clerkSession.getToken();
  check();
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bearer ' + token);
  if (session) headers.set('X-Journal-View', session.view);
  if (path === '/api/reader-lookup') headers.set('X-Journal-Request', crypto.randomUUID());
  const response = await fetch(path, {
    ...init, headers, mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
  });
  check();
  if (response.status === 401 || response.status === 403) {
    const message = response.status === 403 && !session
      ? 'This account doesn’t have journal access. Contact the person who invited you, then reload.'
      : 'Access changed. Reload to sign in again.';
    closeView(message, { canSignOut: true });
    signal.throwIfAborted();
  }
  return response;
}

async function signOut() {
  closeView('Signing out…');
  reload.hidden = true;
  try {
    // Close other tabs before waiting on the network. An old document
    // finishing startup cannot overwrite a newer tab's view.
    if (session && localStorage.getItem(activeKey) === session.view)
      localStorage.setItem(activeKey, 'closed:' + session.view);
    const token = await clerkSession.getToken();
    const response = await fetch('/api/sign-out', {
      method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'X-Journal-Session': clerkSession.id },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok && response.status !== 403) throw new Error();
    await Clerk.signOut({ sessionId: clerkSession.id });
    restart();
  } catch {
    gate.textContent = 'Could not finish signing out.';
    exit.textContent = 'Retry sign-out';
    exit.hidden = false;
  }
}
exit.onclick = signOut;

async function page(path) {
  const response = await request(path);
  if (!response.ok) throw new Error('Screen unavailable');
  const html = new DOMParser().parseFromString(await response.text(), 'text/html');
  check();
  // Run only the expected entry point, after the authenticated shell is in
  // place. The local first-paint script reads unscoped browser storage.
  for (const script of html.querySelectorAll('script')) script.remove();
  return html;
}

async function stylesheet(node) {
  if (node.tagName === 'STYLE') {
    document.head.append(node);
  } else if (['/dev-notes.css', '/model-activity.css'].includes(node.getAttribute('href'))) {
    if (!session.operator) return;
    const response = await request(node.getAttribute('href'));
    if (!response.ok) throw new Error('Operator stylesheet unavailable');
    const style = document.createElement('style');
    style.id = node.id;
    style.textContent = await response.text();
    document.head.append(style);
  } else {
    await new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = node.getAttribute('href');
      link.onload = resolve;
      link.onerror = reject;
      document.head.append(link);
    });
  }
}

async function mount(html, controls) {
  await Promise.all([...html.head.querySelectorAll('style, link[rel=stylesheet]')].map(stylesheet));
  check();
  document.title = html.title;
  controls.append(exit);
  exit.hidden = false;
  document.body.replaceWith(html.body);
}

async function showJournal() {
  const html = await page('/api/screen');
  for (const form of html.querySelectorAll('form')) form.autocomplete = 'off';
  const activity = html.querySelector('a[href="/operator/activity"]');
  if (session.operator && activity) activity.href = '/?operator=activity';
  else activity?.remove();
  await mount(html, html.querySelector('.home-header'));
}

async function showActivity() {
  const html = await page('/operator/activity');
  html.querySelector('a[href="/operator/dictionary"]').href = '/?operator=dictionary';
  await mount(html, html.querySelector('.toolbar'));
  await operatorModule('model-activity.js');
}

async function showDictionary() {
  // Keep searches out of the browser's navigation history.
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', '/?operator=dictionary');
  const html = await page('/operator/dictionary?' + params);
  const back = document.createElement('a');
  back.href = '/?operator=activity';
  back.textContent = '← Model activity';
  html.querySelector('main').prepend(back);
  await mount(html, html.querySelector('nav'));
  document.querySelector('form').autocomplete = 'off';
  document.querySelector('form').onsubmit = event => {
    event.preventDefault();
    search(new URLSearchParams(new FormData(event.target)));
  };
  for (const a of document.querySelectorAll('nav a')) {
    const query = new URL(a.href).searchParams;
    a.href = '/?operator=dictionary';
    a.onclick = event => {
      event.preventDefault();
      search(query);
    };
  }
  function search(query) {
    history.replaceState(null, '', '/?operator=dictionary#' + query);
    location.reload();
  }
}

function showPhoto() {
  const path = attachmentUrl(location.hash.slice(1));
  if (!path) throw new Error('Invalid screenshot');
  const viewer = document.createElement('body');
  viewer.id = 'photo';
  const image = document.createElement('img');
  image.alt = 'Screenshot';
  viewer.append(exit, image);
  exit.hidden = false;
  document.body.replaceWith(viewer);
  showScreenshot(image, path);
}

async function identity() {
  const result = await (await request('/api/view', { signal: AbortSignal.timeout(15000) })).json();
  check();
  if (!result.view || result.sid !== clerkSession.id || (session && result.view !== session.view)) {
    closeView('Sign-in changed. Reload to continue.');
    signal.throwIfAborted();
  }
  return result;
}

function watchSession() {
  function mask() {
    verification++;
    document.documentElement.classList.add('verifying');
  }
  async function resume() {
    if (document.hidden || signal.aborted) return;
    const attempt = ++verification;
    try {
      await identity();
      if (attempt === verification) document.documentElement.classList.remove('verifying');
    } catch {
      if (attempt === verification && !signal.aborted)
        closeView('Could not verify access. Reload to retry.', { keepDrafts: true });
    }
  }
  Clerk.addListener(() => {
    if (!signal.aborted && Clerk.session?.id !== clerkSession.id) closeView('Sign-in changed. Reload to continue.');
  });
  addEventListener('storage', event => {
    if ((event.key === activeKey || event.key === null) && localStorage.getItem(activeKey) !== session.view)
      closeView('Sign-in changed. Reload to continue.');
  }, { signal });
  // A frozen document can miss the storage event altogether.
  document.addEventListener('freeze', mask, { signal });
  document.addEventListener('resume', resume, { signal });
  addEventListener('pagehide', mask, { signal });
  addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  document.addEventListener('visibilitychange', () => document.hidden ? mask() : resume(), { signal });
  addEventListener('focus', resume, { signal });
  if (document.hidden) mask();
}

async function boot() {
  const initial = localStorage.getItem(activeKey);
  const invitation = new URLSearchParams(location.search).get('__clerk_ticket');
  await Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
  clerkSession = Clerk.session;
  if (!clerkSession) {
    forgetDrafts();
    showAccess();
    const options = { routing: 'hash', forceRedirectUrl: location.origin };
    if (invitation) {
      // Clerk reads and verifies the ticket from the URL during sign-up.
      Clerk.mountSignUp(gate, { ...options, signInUrl: location.origin });
    } else {
      if (location.search === '?photo' || location.search.startsWith('?operator=') ||
          (location.hash && !location.hash.startsWith('#/')))
        history.replaceState(null, '', '/');
      Clerk.mountSignIn(gate, options);
    }
    return;
  }
  if (invitation) return location.replace('/');
  const { view, operator } = await identity();
  const current = localStorage.getItem(activeKey);
  if (current === 'closed:' + view) return signOut();
  if (current !== initial && current !== view) return closeView('Sign-in changed. Reload to continue.');
  forgetDrafts(view);
  localStorage.setItem(activeKey, view);
  const startup = {};
  bindSession({ view, operator, signal, request, startup });
  watchSession();
  check();
  const query = new URLSearchParams(location.search);
  if (query.has('photo')) return showPhoto();
  if (operator && query.get('operator') === 'activity') return showActivity();
  if (operator && query.get('operator') === 'dictionary') return showDictionary();
  if (query.has('operator')) history.replaceState(null, '', '/');
  // Discover the app's imports while fetching the authenticated markup and CSS.
  startup.screen = showJournal();
  // Opening a past attempt can skip reconciliation of the current deck.
  // Let the app check for a pending action before choosing that request.
  if (!location.hash.startsWith('#practice/attempt')) {
    startup.state = requestState();
    // load() handles a failed request with the usual in-page retry, even
    // when it fails before the module or the screen finishes loading.
    startup.state.catch(() => {});
  }
  return Promise.all([startup.screen, import('./app.js')]);
}

addEventListener('DOMContentLoaded', () => {
  boot().catch(() => {
    if (!signal.aborted) closeView('Could not open the journal. Reload to retry.',
      { keepDrafts: true, canSignOut: !!clerkSession });
  });
});
