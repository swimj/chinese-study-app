import { expect, test } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

// Hold each response until we've inspected the previous paint. The excerpt
// arrives in a separate request and used to move Home a second time.
async function hold(page, pattern) {
  const gate = Promise.withResolvers();
  await page.route(pattern, async route => {
    await gate.promise;
    await route.continue();
  }, { times: 1 });
  return gate.resolve;
}

const rail = ['#chat-rail', '#new-quick-chat', '#tutor-toggle'];
const home = [
  '.home-header', '.home-stamp', '.home-room--practice', '.home-room--read',
  '.history-heading nav', '#wall-talk', '.home-room--read .home-room-action',
  '.capture', '#stash-choices', ...rail,
];

async function snapshot(page, selectors) {
  const boxes = await page.evaluate(selectors => selectors.map(selector => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return { x, y, width, height };
  }), selectors);
  const visible = page.locator('body *:visible');
  const elements = await visible.elementHandles();
  return async () => {
    const lost = await visible.evaluateAll((now, before) =>
      before.filter(el => !now.includes(el)).map(el => el.id || el.outerHTML.slice(0, 100)), elements);
    expect(lost, 'Loading elements that disappeared').toEqual([]);
    for (const [index, selector] of selectors.entries()) {
      const actual = await page.locator(selector).boundingBox();
      expect(actual, selector).not.toBeNull();
      for (const key of ['x', 'y', 'width', 'height']) {
        expect(Math.abs(actual[key] - boxes[index][key]), selector + ' ' + key).toBeLessThanOrEqual(1);
      }
    }
  };
}

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test('Home fills its first layout at ' + width + '×' + height, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const start = await hold(page, '**/app.js');
    const load = await hold(page, '**/api/state');
    const preview = await hold(page, /\/api\/reading\/.*\?preview=/);
    const requested = page.waitForRequest('**/api/state');
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.locator('#chat-rail')).toBeVisible();
    await expect(page.locator('.masthead')).toBeHidden();
    const checkShell = await snapshot(page, home);
    start();
    await requested;
    await checkShell();
    await expect(page.locator('#home-history')).toBeHidden();
    const checkLoading = await snapshot(page, home);
    await page.screenshot({ path: info.outputPath('loading.png'), fullPage: true });
    load();
    await expect(page.locator('.home-reading-progress')).toBeVisible();
    await expect(page.locator('#wall-read .offer-detail')).toBeEmpty();
    await checkLoading();
    const checkProgress = await snapshot(page, ['.home-reading-progress']);
    preview();
    await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
    await checkProgress();
    await checkLoading();
    await page.screenshot({ path: info.outputPath('loaded.png'), fullPage: true });
  });
}

// Sample each room's controls once. Home above checks the shared rail at both widths.
for (const [view, width, height, controls, ready] of [
  ['practice', 390, 844, ['.room-home', 'h1'], '#practice-body .prompt'],
  ['read', 390, 844, ['.reader-home', '.reader-return'], '#room-actions button'],
  ['chat', 1440, 900, ['.room-home', 'h1', '.thread-tools'], '#chat-form'],
  ['scrapbook', 1440, 900, ['.room-home', 'h1'], '.scrap'],
]) {
  test(view + ' controls stay put at ' + width + '×' + height, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const load = await hold(page, '**/api/state');
    await page.goto('/#' + view);
    const room = '[data-page="' + view + '"] ';
    await expect(page.locator(room + controls[0])).toBeVisible();
    await expect(page.locator(room + ready).first()).toBeHidden();
    const check = await snapshot(page, [...rail, ...controls.map(selector => room + selector)]);
    await page.screenshot({ path: info.outputPath(view + '-loading.png') });
    load();
    await expect(page.locator(room + ready).first()).toBeVisible();
    await check();
    await page.screenshot({ path: info.outputPath(view + '-loaded.png') });
  });
}

test('Home keeps its frame through a failed load and Retry', async ({ page }) => {
  await page.route('**/api/state', route =>
    route.fulfill({ status: 503, json: { error: 'Try again later.' } }), { times: 1 });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Try again later.');
  const frame = await page.locator('.capture').boundingBox();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  await expect(page.getByRole('alert')).toBeHidden();
  expect(await page.locator('.capture').boundingBox()).toEqual(frame);
});

fixtureTest('Long offers and empty rooms share the same slots on a phone', async ({ page, fixtureURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const empty of [false, true]) {
    const gate = Promise.withResolvers();
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state = await response.json();
      if (empty) {
        state.saved = [];
        state.historyExchanges = [];
        state.undatedQuestions = {};
        state.threads.forEach(t => { t.hasTurns = false; });
        state.reading.positions = {};
        state.reading.bookmarkedAt = {};
        state.tutor = [];
        state.wordIntakes = [];
        state.board.archivedGroups = [...state.threads.map(t => 'chat:' + t.id),
          ...state.reading.documents.map(d => 'read:' + d.id)];
      } else {
        // Force more than two lines even with narrow fallback glyphs.
        const title = 'A very long title for a reading or a conversation '.repeat(5);
        state.threads.find(t => t.id === state.activeThreadId).title = title;
        state.reading.documents.find(d => d.id === 'riverside-kiosk').title = title;
        state.saved.at(-1).title = title;
        state.quickChats = state.threads.map(({ id, title }) => ({ id, title }));
      }
      await gate.promise;
      await route.fulfill({ response, json: state });
    }, { times: 1 });
    await page.goto(fixtureURL);
    const check = await snapshot(page, home);
    gate.resolve();
    await expect(page.locator('#new-quick-chat')).toBeEnabled();
    await expect(page.locator('#notice')).toBeHidden();
    if (empty) {
      await expect(page.locator('#wall-read')).toContainText('Bring a reading');
      await expect(page.locator('.home-reading-progress')).toBeHidden();
      await expect(page.locator('#home-welcome')).toBeVisible();
      await expect(page.locator('#history-title')).toBeHidden();
    } else {
      await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
      await expect(page.locator('#quick-shelf .quick-tab')).toBeVisible();
      const title = page.locator('#wall-read .offer');
      await expect(title).toHaveCSS('overflow-y', 'auto');
      expect(await title.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
      expect(await title.evaluate(el => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
      })).toBeGreaterThan(0);
      await expect(page.locator('#history-entries')).toContainText('A very long title');
    }
    await check();
  }
});

test('A returning tab opens with the Tutor column and waits for the right draft controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({
    tutorOpen: true, stashHome: false, stashKind: 'word', wordDraft: '值得', chatDrafts: { closed: '明天呢？' },
  })));
  const start = await hold(page, '**/app.js');
  const load = await hold(page, '**/api/state');
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#tutor')).toBeVisible();
  await expect(page.locator('#stash-choices')).toBeHidden();
  await expect(page.locator('#new-quick-chat')).toBeHidden();
  const check = await snapshot(page, ['.home-header', '#tutor', '#tutor-toggle', '#chat-rail']);
  start();
  await expect(page.locator('#word-text')).toBeVisible();
  await expect(page.locator('#new-quick-chat')).toBeHidden();
  await check();
  load();
  await expect(page.getByRole('button', { name: 'Resume draft' })).toBeVisible();
  await expect(page.locator('#word-text')).toHaveValue('值得');
  await check();
});
