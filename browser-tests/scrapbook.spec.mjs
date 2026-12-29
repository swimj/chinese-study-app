import { expect } from '@playwright/test';
import { buildScrapbook } from '../public/scrapbook.js';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('Existing saved-item addresses still open one scrolling collection with full details and both activity views', { tag: '@chrome-phone' }, async ({ page, fixtureURL, request, isMobile }, info) => {
  const state = await (await request.get(fixtureURL + '/api/state')).json();
  const groups = buildScrapbook(state);
  await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1',
    JSON.stringify({ scrapView: { x: -7000, y: 8000, s: .3 } })));
  await page.goto(fixtureURL);
  await page.evaluate(() => { location.hash = 'scrapbook'; });
  await expect(page).toHaveURL(fixtureURL + '/#scrapbook');
  await expect(page.locator('.cluster-title')).toHaveText(groups.map(group => group.title));
  await expect(page.locator('.scrap')).toHaveCount(groups.flatMap(group => group.scraps).length);
  await expect(page.locator('.scrap-word .example').first()).toBeVisible();
  await expect(page.locator('.scrap-word .translation').first()).toBeVisible();
  await expect(page.locator('a[href^="#saved"], [data-zoom]')).toHaveCount(0);
  await expect(page.locator('.cluster-title').first()).toBeInViewport();
  await page.screenshot({ path: info.outputPath('scrapbook.png'), scale: 'css' });

  if (!isMobile) await page.setViewportSize({ width: 800, height: 760 });
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  await page.locator('.word-head strong').first().evaluate(el => { el.textContent = 'longword'.repeat(24); });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  const activity = page.locator('#activity-disclosure summary');
  await activity.click();
  await expect(page.locator('#activity-list li').first()).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await activity.click();
  await page.getByText('Developer tools', { exact: true }).click();
  await page.getByRole('link', { name: 'Model activity' }).click();
  await expect(page.getByRole('heading', { name: 'Model activity' })).toBeVisible();
});

test('old List and archive addresses share the Scrapbook and Back returns directly', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#saved');
  const group = page.locator('[data-key="read:after-the-show"]');
  const title = group.locator('.cluster-title');
  await expect(title).toBeVisible();
  await group.locator('.board-more').press('Enter');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(group).toHaveCount(0);
  await expect(page.locator('.cluster-title:focus')).toBeInViewport();

  await page.goto(fixtureURL + '/#saved/archive');
  const summary = page.locator('#board-archive summary');
  await expect(summary).toBeFocused();
  await expect(summary).toBeInViewport();
  await page.reload();
  await expect(summary).toBeFocused();
  await page.getByRole('button', { name: 'Restore 散场以后' }).click();
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();
  await page.goBack();
  await expect(page).toHaveURL(fixtureURL + '/#saved');
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeInViewport();

  await title.click();
  await expect(page.locator('#room-actions button').first()).toBeVisible();
  await page.goBack();
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport();
  const loose = page.locator('.cluster-loose');
  const word = loose.locator('.scrap-holder').filter({ hasText: '屠龙之技' });
  await word.locator('.board-more').press('Enter');
  await page.getByRole('button', { name: 'Delete from saved items' }).click();
  await expect(word).toHaveCount(0);
  await expect(loose.locator('.cluster-title')).toBeFocused();
});

test('pointing supports keyboard selection and cancellation without following a link', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  if (!isMobile) await page.setViewportSize({ width: 800, height: 760 });
  await page.goto(fixtureURL + '/#scrapbook');
  await expect(page.locator('.scrap').first()).toBeVisible();
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  await page.locator('#tutor-toggle').click();
  const point = page.locator('#tutor-point');
  await point.press('Enter');
  await expect(page.locator('.scrap').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(point).toBeFocused();
  await expect(point).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#tutor-context')).toBeHidden();
  await point.press('Enter');
  const word = page.locator('.scrap-word').first();
  await expect(word).toHaveAttribute('tabindex', '0');
  await word.focus();
  await expect(word).toBeInViewport();
  await page.screenshot({ path: info.outputPath('pointing.png'), scale: 'css' });
  await page.keyboard.press('Enter');
  await expect(page.locator('#tutor-context')).toContainText(await word.locator('strong').textContent());
  await expect(page.locator('#tutor-draft')).toBeFocused();
  await expect(page).toHaveURL(fixtureURL + '/#scrapbook');
});

test('piece links survive reload and a missing piece keeps the learner in the Scrapbook', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL);
  await page.locator('.history-entry').filter({ hasText: '屠龙之技' }).click();
  const words = page.locator('.history-words li');
  const standalone = words.filter({ hasText: '分心' });
  await expect(standalone).toContainText('fēnxīn');
  await expect(standalone.locator('a')).toHaveCount(0);
  await words.filter({ hasText: '屠龙之技' }).locator('a[href^="#scrapbook/piece/"]').click();
  const focused = page.locator('.scrap:focus');
  await expect(focused).toBeInViewport();
  const key = await focused.evaluate(el => el.closest('[data-piece]').dataset.piece);
  await page.reload();
  await expect(focused).toBeInViewport();
  expect(await focused.evaluate(el => el.closest('[data-piece]').dataset.piece)).toBe(key);
  await page.goto(fixtureURL + '/#scrapbook/piece/saved%3Amissing');
  await expect(page.getByRole('alert')).toHaveText(/This piece is no longer in your saved items/);
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeFocused();
});

test('a note update keeps focus without scrolling back to the deep link', async ({ page, request, fixtureURL }) => {
  const state = await (await request.get(fixtureURL + '/api/state')).json();
  const note = { id: 'waiting', kind: 'Note', title: 'A saved line', detail: 'A tutor note', triage: { status: 'pending' } };
  state.saved.push(note);
  const update = Promise.withResolvers();
  let first = true;
  await page.route('**/api/state', async route => {
    if (!first) await update.promise;
    first = false;
    await route.fulfill({ json: state });
  });
  await page.goto(fixtureURL + '/#scrapbook/piece/saved%3Awaiting');
  const target = page.locator('[data-piece="saved:waiting"] .scrap');
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(target).not.toBeInViewport();
  note.triage = { status: 'failed' };
  update.resolve();
  await expect(target.getByRole('button', { name: 'Retry note review' })).toBeEnabled();
  await expect(target).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
