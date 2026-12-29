import { expect, test } from '@playwright/test';

function trackDocuments(page) {
  const documents = [];
  page.on('request', request => {
    if (request.isNavigationRequest()) documents.push(request.url());
  });
  return documents;
}

test('Home takes one history step and keeps the draft in the same document', async ({ page }) => {
  const documents = trackDocuments(page);
  await page.goto('/');
  await expect(page).toHaveURL('/');
  await page.locator('#stash-phrase').click();
  const draft = page.locator('#word-text');
  await draft.fill('我昨天有去超市');
  await page.getByRole('link', { name: 'Library', exact: true }).click();
  const library = page.getByRole('heading', { name: 'Library' });
  await expect(library).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).press('Enter');
  await expect(page).toHaveURL('/');
  const title = page.locator('#wall-title');
  await expect(title).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);

  // The masthead link is currently hidden on Home. Activating it again
  // must leave Library one Back away.
  await page.locator('.brand').evaluate(link => link.click());
  await page.goBack();
  await expect(page).toHaveURL('/#library');
  await expect(library).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL('/');
  await expect(title).toBeVisible();
  await expect(draft).toHaveValue('我昨天有去超市');
  expect(documents).toHaveLength(1);
});

test('old Home bookmarks and empty fragments are cleaned without a reload', async ({ page }) => {
  const documents = trackDocuments(page);
  await page.goto('/?source=bookmark#home');
  await expect(page.locator('#wall-title')).toBeVisible();
  await expect(page).toHaveURL('/?source=bookmark');
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  await page.locator('#tutor-draft').fill('How do I say this?');
  await page.evaluate(() => { location.hash = '#'; });
  await expect(page).toHaveURL('/?source=bookmark');
  await expect(page.locator('#tutor-draft')).toBeVisible();
  await expect(page.locator('#tutor-draft')).toHaveValue('How do I say this?');
  expect(documents).toHaveLength(1);
});

test('Home subroutes still open import and Tutor', async ({ page }) => {
  await page.goto('/#home/import');
  const dialog = page.locator('#home-import');
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL('/#home/import');
  await page.locator('#close-import').click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL('/');
  await page.goto('/#home/words/intake');
  await expect(page.locator('#tutor-draft')).toBeVisible();
  await expect(page).toHaveURL('/#home/words/intake');
});

test('opening a Home link in a new tab leaves the original room in place', async ({ page }) => {
  await page.goto('/#library');
  const home = page.getByRole('link', { name: 'Home', exact: true });
  await home.evaluate(link => { link.target = '_blank'; });
  const opened = page.waitForEvent('popup');
  await home.click();
  const tab = await opened;
  await expect(tab.locator('#wall-title')).toBeVisible();
  await expect(tab).toHaveURL('/');
  await expect(page).toHaveURL('/#library');
});

test('Model activity returns to the clean Journal address', async ({ page }) => {
  await page.goto('/operator/activity');
  await page.getByRole('link', { name: '← Journal' }).click();
  await expect(page.locator('#wall-title')).toBeVisible();
  await expect(page).toHaveURL('/');
});
