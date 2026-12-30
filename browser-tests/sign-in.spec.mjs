import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fixtureTest as test } from './isolated-fixture.mjs';

const asset = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
const issuer = 'https://clerk.fixture.invalid';
const shell = (await asset('sign-in.html')).replaceAll('ISSUER', issuer).replaceAll('PUBLISHABLE', 'fixture');
const identity = account => ({ sid: 'session-' + account, view: 'view-' + account, operator: account === 'Ada' });
const clerk = `
  const who = localStorage.getItem('fixture-user');
  window.Clerk = {
    load: async () => {}, addListener: listener => { window.notifyClerk = listener; },
    session: who && { id: 'session-' + who, getToken: async () => 'token-' + who },
    signOut: async () => localStorage.removeItem('fixture-user'),
    mountSignUp: (host, options) => {
      if (new URLSearchParams(location.search).get('__clerk_ticket') !== 'fixture-ticket') throw new Error();
      const button = document.createElement('button');
      button.textContent = 'Accept invitation';
      button.onclick = () => { localStorage.setItem('fixture-user', 'Bo'); location.replace(options.forceRedirectUrl); };
      host.append(button);
    },
    mountSignIn: host => {
      for (const name of ['Ada', 'Bo']) {
        const button = document.createElement('button');
        button.textContent = 'Sign in ' + name;
        button.onclick = () => { localStorage.setItem('fixture-user', name); location.reload(); };
        host.append(button);
      }
    },
  };
`;

// Exercise the browser boundary against the existing offline Journal fixture.
// The PostgreSQL scenarios exercise actual server authorization separately.
async function mockAccess(page, fixtureURL, screenReady) {
  const failures = [];
  const context = page.context();
  await context.route('**/*', async route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin === issuer) return route.fulfill({ contentType: 'text/javascript',
      headers: { 'Access-Control-Allow-Origin': '*' }, body: pathname.endsWith('/clerk.browser.js') ? clerk : '' });
    if (origin !== fixtureURL) {
      failures.push('Unexpected ' + request.resourceType() + ' request to ' + origin);
      return route.abort();
    }
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell });
    if (/^\/(sign-in\.(css|js)|session\.js)$/.test(pathname))
      return route.fulfill({ contentType: pathname.endsWith('js') ? 'text/javascript' : 'text/css',
        body: await asset(pathname.slice(1)) });
    const headers = await request.allHeaders();
    const account = /^Bearer token-(Ada|Bo)$/.exec(headers.authorization)?.[1];
    const { operator, view } = identity(account);
    const tools = /^\/(?:api\/)?(?:operator|dev-notes|model-activity|preparation-story|html2canvas)/.test(pathname);
    if (tools || pathname.startsWith('/api/')) {
      if (!account || (tools && !operator) ||
          (pathname === '/api/sign-out' ? headers['x-journal-session'] !== 'session-' + account :
            pathname !== '/api/view' && headers['x-journal-view'] !== view)) {
        failures.push(pathname);
        return route.fulfill({ status: 403 });
      }
      if (pathname === '/api/view') return route.fulfill({ json: identity(account) });
      if (pathname === '/api/sign-out') return route.fulfill({ status: 204 });
      if (pathname === '/api/screen') {
        await screenReady;
        const response = await route.fetch({ url: fixtureURL });
        return route.fulfill({ response });
      }
    }
    return route.continue();
  });
  return failures;
}

async function signIn(page, fixtureURL) {
  const failures = await mockAccess(page, fixtureURL);
  await page.goto(fixtureURL);
  await page.getByRole('button', { name: 'Sign in Ada' }).click();
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  return failures;
}

test.use({ devNotes: true });

test('reload goes straight to the journal unless access needs attention', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 480, height: 720 });
  const failures = await signIn(page, fixtureURL);
  const pending = Promise.withResolvers();
  await page.route('**/api/view', async route => {
    await pending.promise;
    await route.fulfill({ json: identity('Ada') });
  }, { times: 1 });
  const checking = page.waitForRequest('**/api/view');
  await page.reload();
  await checking;
  const opening = page.getByRole('progressbar', { name: 'Opening journal' });
  await expect(page.locator('#access')).toBeHidden();
  await expect(opening).toHaveCSS('opacity', '1');
  await expect(page.locator('.journal')).toHaveCount(0);
  pending.resolve();
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  await expect(opening).toHaveCount(0);

  await page.route('**/api/view', route => route.fulfill({ status: 403 }), { times: 1 });
  await page.reload();
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await expect(page.locator('#gate')).toContainText('This account doesn’t have journal access');
  await expect(opening).toHaveCount(0);
  await expect(page.locator('#exit')).toBeVisible();
  await page.getByRole('button', { name: 'Reload' }).press('Enter');
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  expect(failures).toEqual([]);
});

test('Home loads state and modules alongside the verified screen and consumes state once', async ({ page, fixtureURL }) => {
  const screen = Promise.withResolvers();
  const failures = await mockAccess(page, fixtureURL, screen.promise);
  page.on('pageerror', error => failures.push(error.message));
  await page.goto(fixtureURL);
  const states = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/state') states.push(request.url());
  });
  const state = page.waitForResponse('**/api/state');
  const module = page.waitForResponse('**/annotations.js');
  await page.getByRole('button', { name: 'Sign in Ada' }).click();
  await Promise.all([state, module]);
  await expect(page.locator('.journal')).toHaveCount(0);
  screen.resolve();
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('散场');
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(fixtureURL + '/');
  await expect(page.locator('#word-text')).toHaveValue('散场');
  expect(states).toEqual([fixtureURL + '/api/state']);

  await expect(page.locator('#dev-note-bubble')).toBeAttached();
  await page.evaluate(() => history.replaceState(null, '', '/#practice/attempt/missing'));
  await page.reload();
  await expect.poll(() => states.at(-1)).toBe(fixtureURL + '/api/state?view=attempt');
  expect(states).toHaveLength(2);
  expect(failures).toEqual([]);
});

test('an early state failure still offers a fresh request through Retry', async ({ page, fixtureURL }) => {
  const failures = await mockAccess(page, fixtureURL);
  page.on('pageerror', error => failures.push(error.message));
  await page.route('**/api/state', route => route.abort(), { times: 1 });
  await page.goto(fixtureURL);
  await page.getByRole('button', { name: 'Sign in Bo' }).click();
  await page.locator('#retry').click();
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  expect(failures).toEqual([]);
});

test('an invitation opens signup in the Journal and access still requires an enabled account', async ({ page, fixtureURL }) => {
  const failures = await mockAccess(page, fixtureURL);
  const invite = fixtureURL + '/?__clerk_ticket=fixture-ticket&__clerk_status=sign_up&redirect_url=https://other.invalid';
  await page.route('**/api/view', route => route.fulfill({ status: 403 }));
  await page.goto(invite);
  await expect(page.getByRole('heading', { name: 'Mandarin journal' })).toBeVisible();
  await page.getByRole('button', { name: 'Accept invitation' }).press('Enter');
  await expect(page).toHaveURL(fixtureURL + '/');
  await expect(page.locator('#gate')).toContainText('Contact the person who invited you');
  await expect(page.locator('.journal')).toHaveCount(0);

  await page.unroute('**/api/view');
  await page.route('**/api/view', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.locator('#reload').click();
  await expect(page.locator('#gate')).toContainText('Couldn’t check your invitation');
  await expect(page.locator('#exit')).toBeVisible();
  await page.locator('#reload').click();
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  await page.goto(invite);
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  await expect(page).toHaveURL(fixtureURL + '/');
  await page.locator('#exit').click();
  await expect(page.getByRole('button', { name: 'Sign in Bo' })).toBeVisible();
  expect(failures).toEqual([]);
});

test('a returning draft stays in its tab and signing out closes all views before a late reply', async ({ page, fixtureURL }) => {
  const failures = await signIn(page, fixtureURL);
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await expect(page.locator('#exit')).toBeInViewport();
  await page.locator('#stash-phrase').click();
  const field = page.locator('#word-text');
  await field.fill('Ada private draft');
  await page.reload();
  await expect(field).toHaveValue('Ada private draft');

  const other = await page.context().newPage();
  await other.goto(fixtureURL);
  await expect(other.locator('#new-quick-chat')).toBeEnabled();
  await other.locator('#stash-question').click();
  await expect(other.locator('#word-text')).toHaveValue('');
  const snapshot = await (await page.request.get(fixtureURL + '/api/state')).json();
  const gate = Promise.withResolvers();
  const sent = Promise.withResolvers();
  await other.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type !== 'capture') return route.fallback();
    sent.resolve();
    await gate.promise;
    const tutor = [...snapshot.tutor, { id: action.id, role: 'user', text: action.text },
      { id: 'late', role: 'assistant', text: 'Private reply' }];
    await route.fulfill({ json: { ...snapshot, tutor, captureResult: { id: action.id, kind: 'tutor' } } })
      .catch(() => {}); // The view may have already cancelled the request.
  });
  await other.locator('#word-text').fill('Ada private question');
  await other.locator('#word-text').press('Enter');
  await sent.promise;
  await other.locator('#keep-stashing').click();
  await expect(other.locator('#history-stashes')).toContainText('Ada private question');
  other.on('pageerror', error => failures.push(error.name));
  await page.bringToFront();
  await page.locator('#exit').press('Enter');
  await page.getByRole('button', { name: 'Sign in Bo' }).click();
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  gate.resolve();
  await expect(other.locator('#gate')).toContainText('Sign-in changed');
  await expect(other.locator('.journal')).toHaveCount(0);
  await expect(page.locator('#dev-note-bubble')).toHaveCount(0);
  await expect(page.getByText('Model activity')).toHaveCount(0);
  await expect(page.locator('.developer-tools')).toHaveCount(0);
  await expect(page.getByText('Invitations')).toHaveCount(0);
  await page.locator('#stash-phrase').click();
  await expect(field).toHaveValue('');
  for (const tab of [page, other]) {
    expect(await tab.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('Ada private');
    await expect(tab.locator('body')).not.toContainText('Private reply');
  }
  expect(failures).toEqual([]);
});

test('tab return and cache restore keep the open Tutor, scroll and draft without rechecking', async ({ page, fixtureURL }) => {
  const failures = await signIn(page, fixtureURL);
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  const field = page.locator('#tutor-draft');
  const draft = 'Why use 只是 here?\n'.repeat(20);
  await field.fill(draft);
  await field.blur();
  const position = await field.evaluate(el => {
    el.scrollTop = 40;
    return el.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  page.on('request', request => {
    if (request.isNavigationRequest() || request.url().endsWith('/api/view')) failures.push(request.url());
  });

  // Headless browsers don't consistently hide background tabs or cache pages.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    document.dispatchEvent(new Event('freeze'));
  });
  expect(await field.isVisible()).toBe(true);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('resume'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    window.notifyClerk();
  });
  expect(await field.isVisible()).toBe(true);
  await expect(field).toHaveValue(draft);
  await expect(field).toHaveJSProperty('scrollTop', position);
  expect(failures).toEqual([]);
});

test('returning offline leaves the journal open and a send offers Retry', async ({ page, fixtureURL, context }) => {
  const failures = await signIn(page, fixtureURL);
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  const field = page.locator('#tutor-draft');
  await field.fill('Why use 只是 here?');
  const other = await context.newPage();
  await other.bringToFront();
  await page.route('**/api/**', route => {
    if (route.request().url().endsWith('/api/view')) failures.push('Rechecked access offline');
    return route.abort();
  });
  await context.setOffline(true);
  await page.bringToFront();
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    window.notifyClerk();
  });
  await expect(field).toHaveValue('Why use 只是 here?');
  await field.press('Enter');
  await expect(page.locator('#tutor-turn')).toContainText('Retry to recover');
  await expect(page.locator('#tutor-turn [data-turn-retry]')).toBeEnabled();
  expect(failures).toEqual([]);
});

test('the next action after session expiry asks for sign-in', async ({ page, fixtureURL }) => {
  const failures = await signIn(page, fixtureURL);
  await page.locator('#stash-question').click();
  await page.locator('#word-text').fill('Why use 只是 here?');
  await page.route('**/api/action', route => route.fulfill({ status: 401 }));
  await page.locator('#word-text').press('Enter');
  await expect(page.locator('#gate')).toContainText('Reload to sign in again');
  await expect(page.locator('.journal')).toHaveCount(0);
  expect(failures).toEqual([]);
});

test('Clerk reporting a different sign-in closes the journal', async ({ page, fixtureURL }) => {
  const failures = await signIn(page, fixtureURL);
  await page.evaluate(() => {
    Clerk.session = { id: 'session-Bo' };
    window.notifyClerk();
  });
  await expect(page.locator('#gate')).toContainText('Sign-in changed');
  await expect(page.locator('.journal')).toHaveCount(0);
  expect(failures).toEqual([]);
});

test('a thumbnail and its new-tab original both require the current session', async ({ page, fixtureURL, request }) => {
  const jpeg = await readFile(new URL('../test/river-postcard.jpg', import.meta.url));
  const uploaded = await request.post(fixtureURL + '/api/attachments', { data: jpeg, headers: { 'Content-Type': 'image/jpeg' } });
  const { attachmentId } = await uploaded.json();
  await request.post(fixtureURL + '/api/action', { data: { type: 'capture', id: crypto.randomUUID(),
    captureKind: 'photo', captureIntent: 'keep', attachmentId, text: 'Postcard' } });
  const failures = await signIn(page, fixtureURL);
  const row = page.locator('.history-entry').filter({ hasText: 'Postcard' });
  await expect(row.locator('img')).toHaveAttribute('src', /^blob:/);
  await row.click();
  await page.locator('.history-photo').click();
  const viewer = page.locator('.history-viewer img');
  await expect(viewer).toHaveAttribute('src', /^blob:/);
  const photo = await page.context().newPage();
  await photo.goto(fixtureURL + '/?photo#' + attachmentId);
  await photo.bringToFront();
  await expect(photo.locator('#photo img')).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => photo.locator('#photo img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await photo.locator('#exit').click();
  await expect(page.locator('#gate')).toContainText('Sign-in changed');
  await expect(viewer).toHaveCount(0);
  await expect(row).toHaveCount(0);
  expect(failures).toEqual([]);
});

test('the operator can save a developer note and open both private reports', { tag: '@chrome-phone' }, async ({ page, fixtureURL, request, isMobile }, info) => {
  const failures = await signIn(page, fixtureURL);
  if (!isMobile) {
    await page.locator('#dev-note-bubble').click();
    await page.locator('#dev-note-text').fill('Inspect spacing');
    await page.locator('#dev-note-text').press('Enter');
    await expect(page.locator('#dev-note')).toBeHidden();
    const { notes } = await (await request.get(fixtureURL + '/api/dev-notes')).json();
    expect(notes[0].text).toBe('Inspect spacing');
  }
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('我们改天再去吧。');
  await page.locator('#stash-keep').click();
  await page.locator('#stash-receipt a').click();
  await expect(page.locator('.history-entry:focus')).toContainText('我们改天再去吧。');
  await page.addStyleTag({ content: 'html:root { font-size: 125% }' });
  await page.getByText('Developer tools', { exact: true }).press('Enter');
  await expect(page.getByRole('link', { name: 'Model activity' })).toHaveAttribute('href', '/?operator=activity');
  const activity = page.getByRole('link', { name: 'Model activity' });
  await activity.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('operator-tools.png'), scale: 'css' });
  await activity.click();
  await page.getByRole('link', { name: 'Reader dictionary' }).click();
  const search = page.getByRole('searchbox');
  await search.fill('你好');
  await search.press('Enter');
  await expect(page.locator('pre')).toBeVisible();
  await expect(search).toHaveValue('你好');
  expect(failures).toEqual([]);
});

test('operator invitations use the session, preserve failures and refresh Clerk history', { tag: '@chrome-phone' }, async ({ page, fixtureURL }, info) => {
  const failures = await signIn(page, fixtureURL);
  const rows = [
    { id: 'inv_1', email: 'mei@example.test', status: 'pending', sent: Date.UTC(2026, 7, 18, 14) },
    { id: 'inv_2', email: 'lin@example.test', status: 'accepted', sent: Date.UTC(2026, 7, 17, 12) },
    { id: 'inv_3', email: 'sam@example.test', status: 'cancelled', sent: Date.UTC(2026, 7, 10, 9) },
    { id: 'inv_4', email: 'kai@example.test', status: 'expired', sent: Date.UTC(2026, 5, 14, 6) },
  ];
  const people = [
    { id: 'person_1', email: 'lin@example.test', status: 'joined' },
    { id: 'person_2', email: 'tay@example.test', status: 'off' },
    { id: 'person_3', email: 'ava@example.test', status: 'ready' },
  ];
  const changes = [];
  let unavailable, reads = 0;
  await page.route('**/api/operator/invitations', async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    expect(headers.authorization).toBe('Bearer token-Ada');
    expect(headers['x-journal-view']).toBe('view-Ada');
    if (request.method() === 'GET') {
      reads++;
      return route.fulfill({ json: { invitations: rows, people, unavailable } });
    }
    const data = request.postDataJSON();
    changes.push(data);
    if (changes.length === 1) return route.fulfill({ status: 429, json: { error: 'Rate limit reached. Try again later.', refresh: false } });
    if (data.action === 'send') rows.unshift({ ...data, id: 'inv_5', status: 'pending', sent: Date.now() });
    if (data.action === 'cancel') rows.find(row => row.id === data.id).status = 'cancelled';
    if (data.action === 'resend') return route.fulfill({ status: 502, json: { error: 'The old link was cancelled. No replacement was sent.', refresh: true } });
    if (data.action === 'open') {
      people.find(row => row.id === data.person).status = 'joined';
      return route.fulfill({ json: { changed: true } });
    }
    return route.fulfill({ json: { sent: true, cancelled: true } });
  });
  await page.getByText('Developer tools', { exact: true }).press('Enter');
  await page.getByRole('link', { name: 'Model activity' }).press('Enter');
  const nav = page.getByRole('navigation', { name: 'Journal operator' });
  await nav.getByText('Invitations').press('Enter');
  await expect(nav.locator('[aria-current]')).toHaveText('Invitations');
  const input = page.getByLabel('Email address');
  await expect(page.getByText('Pending', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('invitations.png'), fullPage: true, scale: 'css' });
  if (!info.project.name.endsWith('-phone')) {
    await page.setViewportSize({ width: 620, height: 800 });
    await page.addStyleTag({ content: 'html:root { font-size: 125%; }' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(620);
    await page.screenshot({ path: info.outputPath('invitations-narrow.png'), fullPage: true, scale: 'css' });
  }
  await input.fill('invalid');
  await input.press('Enter');
  await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  await input.fill('test@example.test');
  await input.press('Enter');
  await expect(page.getByText(/Rate limit reached/)).toBeVisible();
  await expect(input).toHaveValue('test@example.test');
  await expect(page.locator('#refresh')).toHaveAttribute('aria-disabled', 'false');
  expect(reads).toBe(1);
  await page.getByRole('button', { name: 'Send invitation' }).evaluate(button => { button.click(); button.click(); });
  await expect(page.getByText('Invitation sent to test@example.test.')).toBeVisible();
  await expect(input).toHaveValue('');
  expect(changes).toEqual(Array(2).fill({ action: 'send', email: 'test@example.test' }));
  page.on('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Cancel for test@example.test' }).press('Enter');
  await expect(page.getByText('Invitation cancelled for test@example.test.')).toBeVisible();
  await expect(page.locator('#result')).toBeFocused();
  await expect(page.locator('#refresh')).toHaveAttribute('aria-disabled', 'false');
  await page.getByRole('button', { name: 'Send again for mei@example.test' }).press('Enter');
  await expect(page.getByText(/No replacement was sent/)).toBeVisible();
  expect(changes.slice(2)).toEqual([{ action: 'cancel', id: 'inv_5' }, { action: 'resend', id: 'inv_1', status: 'pending' }]);
  rows[1].status = 'accepted';
  rows[1].email = 'a-very-long-made-up-address-for-testing-wrapping@example.test';
  people[0].email = rows[1].email;
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  await page.setViewportSize({ width: 340, height: 700 });
  await expect(page.locator('#refresh')).toHaveAttribute('aria-disabled', 'false');
  await page.getByRole('button', { name: 'Refresh' }).press('Enter');
  await expect(page.getByText('Accepted', { exact: true })).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340);
  await page.screenshot({ path: info.outputPath('invitations-large-text.png'), fullPage: true, scale: 'css' });
  await page.getByRole('button', { name: 'Create journal for ava@example.test' }).press('Enter');
  await expect(page.getByText('Journal created for ava@example.test.')).toBeFocused();
  expect(changes.at(-1)).toEqual({ action: 'open', person: 'person_3' });
  await expect(page.getByRole('button', { name: 'Turn access off for ava@example.test' })).toBeVisible();
  people.length = 0;
  rows.length = 0;
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No invitations yet.')).toBeVisible();
  await expect(page.getByText('No learners have signed up yet.')).toBeVisible();
  await nav.getByText('Dictionary').press('Enter');
  await expect(page.getByRole('searchbox')).toBeVisible();
  unavailable = 'Invitations aren’t set up.';
  await nav.getByText('Invitations').press('Enter');
  await expect(page.getByText(unavailable)).toBeVisible();
  await expect(input).toBeHidden();
  await nav.getByText('Journal', { exact: false }).press('Enter');
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  expect(failures).toEqual([]);
});
