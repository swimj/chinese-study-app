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
  const tile = page.getByRole('link', { name: /^Read 河边的报刊亭/ });
  const bar = tile.getByRole('progressbar', { name: 'Reading progress' });
  await expect(tile).toHaveAttribute('href', '#read/source/riverside-kiosk%2Fkey');
  await expect(tile).not.toContainText(/\d+%|left off/);
  await expect(bar).toBeVisible();
  await expect(bar).toHaveJSProperty('position', percent / 100);
  await expect(bar).toHaveAttribute('aria-valuetext', percent + '% read');

  await page.getByRole('link', { name: 'Library', exact: true }).click();
  const list = page.getByRole('list', { name: 'Readings' });
  const entry = list.getByRole('link', { name: '河边的报刊亭 In progress · ' + percent + '%', exact: true });
  await expect(entry).toBeVisible();
  await expect(list.locator('progress')).toHaveCount(0);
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
  await expect(latest.locator('progress')).toBeHidden();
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
