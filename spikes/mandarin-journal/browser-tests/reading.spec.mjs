import { expect, test } from '@playwright/test';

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
