import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('legacy saved addresses support archive, restore and delete', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#saved');
  const group = page.locator('[data-key="read:after-the-show"]');
  const title = group.locator('.cluster-title');
  await group.locator('.board-more').press('Enter');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(group).toHaveCount(0);

  await page.goto(fixtureURL + '/#saved/archive');
  await page.reload();
  await page.getByRole('button', { name: 'Restore 散场以后' }).click();
  await expect(title).toBeVisible();
  await title.click();
  await expect(page.locator('#room-actions button').first()).toBeVisible();

  await page.goto(fixtureURL + '/#scrapbook');
  const word = page.locator('.scrap-holder').filter({ hasText: '屠龙之技' });
  await word.locator('.board-more').press('Enter');
  await page.getByRole('button', { name: 'Delete from saved items' }).click();
  await expect(word).toHaveCount(0);
});

test('piece links survive reload and a missing piece keeps the learner in the Scrapbook', { tag: '@chrome-phone' }, async ({ page, fixtureURL }) => {
  // Keep the word near the top of History but far down Saved items.
  const state = await (await page.request.get(fixtureURL + '/api/state')).json();
  for (let i = 0; i < 30; i++) {
    state.saved.unshift({ id: 'older-' + i, kind: 'Note', title: 'Earlier note ' + i, detail: '我们改天再去吧。',
      savedAt: '2020-01-01T00:00:00Z' });
  }
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  await page.goto(fixtureURL);
  await page.locator('.history-entry').filter({ hasText: '屠龙之技' }).click();
  const words = page.locator('.history-words li');
  const standalone = words.filter({ hasText: '分心' });
  await expect(standalone).toContainText('fēnxīn');
  await expect(standalone.locator('a')).toHaveCount(0);
  const contextual = words.filter({ hasText: '屠龙之技' });
  await expect(contextual).toContainText('他自嘲学了一身屠龙之技');
  await expect(contextual.locator('a')).toHaveCount(0);
  const saved = state.saved.find(item => item.title === '屠龙之技');
  await page.goto(fixtureURL + '/#scrapbook/piece/saved%3A' + saved.id);
  const word = page.locator('.scrap-word').filter({ hasText: '屠龙之技' });
  await expect(word).toBeFocused();
  await expect(word).toBeInViewport();
  await page.reload();
  await expect(word).toBeFocused();
  await expect(word).toBeInViewport();
  await page.goto(fixtureURL + '/#scrapbook/piece/saved%3Amissing');
  await expect(page.getByRole('alert')).toHaveText(/This piece is no longer in your saved items/);
  await expect(page.getByRole('heading', { name: 'Saved items' })).toBeFocused();
});
