import { expect, test } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest('Home shows a bar for the reading underway and the Library shows its percentage', async ({ page, request, fixtureURL }) => {
  const response = await request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'readingPosition', documentId: 'after-the-show', paragraphId: 'street',
  } });
  await expect(response).toBeOK();
  const { reading } = await response.json();
  const inProgress = reading.documents.find(doc => doc.id === 'riverside-kiosk');
  const percent = inProgress.progress.percent;

  await page.goto(fixtureURL);
  const tile = page.locator('#wall-read').filter({ hasText: '河边的报刊亭' });
  const bar = tile.getByRole('progressbar', { name: 'Reading progress' });
  await expect(tile).toHaveAttribute('href', '#read/source/riverside-kiosk');
  await expect(tile).toContainText(percent + '% read');
  await expect(tile).toContainText('Continue reading');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuenow', String(percent));
  await expect(bar).toHaveAttribute('aria-valuetext', percent + '% read');

  await page.getByRole('link', { name: 'Library', exact: true }).click();
  const list = page.getByRole('list', { name: 'Readings' });
  const entry = list.getByRole('link', { name: '河边的报刊亭 In progress · ' + percent + '%', exact: true });
  await expect(entry).toBeVisible();
  await expect(list.getByRole('progressbar')).toHaveCount(0);
  await expect(list.getByRole('link', { name: /散场以后.*Finished/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /戏台上的红毯.*Not started/ })).toBeVisible();

  await entry.press('Enter');
  await expect(page).toHaveURL(/#read\/library\/riverside-kiosk$/);

  const finish = await request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'return',
  } });
  await expect(finish).toBeOK();
  await page.goto(fixtureURL);
  const latest = page.getByRole('link', { name: 'Read 戏台上的红毯', exact: true });
  await expect(latest).toBeVisible();
  await expect(latest.getByRole('progressbar', { includeHidden: true })).toBeHidden();
});

fixtureTest.describe('returning to a bookmarked reading', () => {
  fixtureTest.use({ fixtureDeck: 'legacy-reading' });

  fixtureTest('Home banks the old bookmark and fades the new stretch while the tile stays open', async ({ page, fixtureURL }, info) => {
    await page.clock.install();
    await page.goto(fixtureURL);
    const tile = page.locator('.home-room--read');
    const read = tile.getByRole('link', { name: /^Read 河边的报刊亭/ });
    const bar = read.getByRole('progressbar', { name: 'Reading progress' });
    const recent = bar.locator('.home-reading-recent');
    const fill = bar.locator('.home-reading-fill');
    await expect(bar).toBeVisible();
    await expect(recent).toBeHidden();
    const banked = (await fill.boundingBox()).width;

    const visit = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.type === 'readingPosition');
    await read.press('Enter');
    await visit;
    const home = page.locator('.reader-home');
    await home.click();
    await expect(page).toHaveURL(fixtureURL + '/');
    await expect(bar).toBeVisible();
    await expect(recent).toBeHidden();

    // Follow a passage link and save it from the reader's bookmark control.
    await page.goto(fixtureURL + '/#read/source/riverside-kiosk%2Fumbrellas');
    const saved = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.setBookmark);
    await page.getByRole('button', { name: 'Set bookmark' }).click();
    const state = await (await saved).json();
    const { percent } = state.reading.documents.find(doc => doc.id === 'riverside-kiosk').progress;
    await home.click();
    await expect(bar).toHaveAttribute('aria-valuetext', percent + '% read');
    await expect(recent).toBeVisible();
    await expect(recent).toHaveCSS('opacity', '1');
    const filled = await fill.boundingBox();
    const tip = await recent.boundingBox();
    expect(Math.abs(tip.x - (filled.x + banked))).toBeLessThan(1);
    expect(Math.abs((tip.x + tip.width) - (filled.x + filled.width))).toBeLessThan(1);
    await tile.screenshot({ path: info.outputPath('read-sitting.png') });

    await page.clock.fastForward(18 * 60 * 60 * 1000);
    expect(Number(await recent.evaluate(el => getComputedStyle(el).opacity))).toBeCloseTo(0.5, 2);
    await page.clock.fastForward(6 * 60 * 60 * 1000 + 1000);
    await expect(recent).toBeHidden();
    expect((await fill.boundingBox()).width).toBe(filled.width);
    await tile.screenshot({ path: info.outputPath('read-sitting-faded.png') });
  });
});

fixtureTest('Home draws a sub-percent advance inside the earned fill', async ({ page, fixtureURL }) => {
  // Exercise the minimum sliver both with ample banked progress and near the start of a book.
  await page.setViewportSize({ width: 320, height: 680 });
  for (const [start, end] of [[50, 50.1], [0, 1]]) {
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state = await response.json();
      const reading = state.reading;
      const doc = reading.documents.find(d => d.id === 'riverside-kiosk');
      reading.bookmarkedAt[doc.id] = new Date().toISOString();
      Object.assign(doc.progress, { percent: Math.round(end), exactPercent: end, sittingStartPercent: start });
      await route.fulfill({ response, json: state });
    });
    await page.goto(fixtureURL);
    await page.addStyleTag({ content: ':root { font-size: 150%; }' });
    const bar = page.getByRole('progressbar', { name: 'Reading progress' });
    const recent = bar.locator('.home-reading-recent');
    await expect(recent).toBeVisible();
    const track = await bar.boundingBox();
    const fill = await bar.locator('.home-reading-fill').boundingBox();
    const tip = await recent.boundingBox();
    expect(Math.abs(fill.width - track.width * end / 100)).toBeLessThan(0.1);
    expect(tip.width).toBeCloseTo(Math.min(2, fill.width), 1);
    expect(tip.x + tip.width).toBeCloseTo(fill.x + fill.width, 1);
    await page.unroute('**/api/state');
  }
});

test('open from the library, look up a word, and restore the bookmark on reload', async ({ page }) => {
  const bodies = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/reading/') && !url.search) bodies.push(url.pathname);
  });
  await page.goto('/#library');
  const entry = page.locator('#library-reading-after-the-show');
  await expect(entry).toBeVisible();
  expect(bodies).toEqual([]);
  await entry.click();
  const opening = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="opening"]');
  await expect(opening).toContainText('演唱会散场了');
  expect(bodies).toEqual(['/api/reading/after-the-show']);

  const shortcut = page.getByRole('button', { name: 'Look up 散场', exact: true });
  const lookup = page.waitForResponse(r => new URL(r.url()).pathname === '/api/reader-lookup');
  await shortcut.focus();
  await shortcut.press('Enter');
  const answer = await (await lookup).json();
  expect(answer.answer.span).toBe('散场');
  await expect(page.locator('.an-gloss')).toContainText(answer.answer.gloss);
  await page.getByRole('button', { name: 'Close lookup' }).click();

  // A direct paragraph link in the same document reuses the mounted text.
  await page.evaluate(() => { location.hash = 'read/library/after-the-show%2Fstreet'; });
  const street = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="street"]');
  await expect(street.locator('..')).toBeFocused();
  const bookmark = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.setBookmark);
  await page.getByRole('button', { name: 'Set bookmark' }).click();
  const saved = await (await bookmark).json();
  expect(saved.reading.positions['after-the-show']).toBe('street');
  expect(bodies).toHaveLength(1);
  await expect(page).toHaveURL(/#read\/library\/after-the-show$/);
  await page.reload();
  await expect(street.locator('..')).toBeFocused();
  expect(bodies).toHaveLength(2);
});
