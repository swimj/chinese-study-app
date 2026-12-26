import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.use({ fixtureDeck: 'saved-expression' });

fixtureTest('reading origin follows saved writing through a Reader visit and both feedback views', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  if (!isMobile) {
    await page.setViewportSize({ width: 940, height: 800 });
    await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({ tutorOpen: true })));
  }
  await page.goto(fixtureURL + '/#practice');
  const body = page.locator('#practice-body');
  const reply = body.getByRole('textbox', { name: 'Your reply' });
  const note = body.locator('.reading-origin');
  const link = note.getByRole('link', { name: 'this reading' });
  const answer = '这张海报是给附近的居民看的。';
  await expect(note).toHaveText('You met 目标受众 in this reading.');
  await expect(body).not.toContainText('做网站');
  await body.screenshot({ path: info.outputPath('origin.png') });
  await page.addStyleTag({ content: ':root { font-size: 150%; }' });
  expect(await note.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await reply.fill(answer);
  await body.screenshot({ path: info.outputPath('origin-large.png') });
  const url = await link.getAttribute('href');
  // Capture the real pre-answer snapshot and deliver it only after feedback.
  const saved = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type !== 'readingPosition') return route.continue();
    const response = await route.fetch();
    saved.resolve(action);
    await release.promise;
    await route.fulfill({ response });
  });
  if (isMobile) await link.click();
  else {
    await reply.press('Shift+Tab');
    await expect(link).toBeFocused();
    await link.press('Enter');
  }
  await expect(page.locator('[data-page="read"]')).toContainText('第一步是了解目标受众');
  const { documentId, paragraphId } = await saved.promise;
  const resume = page.locator('[title="Go to saved place"]');
  await expect(resume).toBeDisabled();
  await page.goBack();
  await expect(reply).toHaveValue(answer);
  const next = body.locator('.practice-next');
  try {
    await reply.press('Control+Enter');
    await expect(next).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(resume).toBeEnabled();
  const state = await (await page.request.get(fixtureURL + '/api/state')).json();
  expect(state.reading.positions[documentId]).toBe(paragraphId);
  await expect(next).toBeVisible();
  await expect(link).toHaveAttribute('href', url);
  await body.screenshot({ path: info.outputPath('origin-feedback.png') });
  await next.click();
  await expect(note).toHaveText('You met 受众 in a reading.');
  await expect(note.locator('a')).toHaveCount(0);
  await page.goto(fixtureURL + '/#practice/attempt/' + state.attempts.at(-1).id);
  await expect(page.locator('#attempt-detail .reading-origin a')).toHaveAttribute('href', url);
  await page.getByRole('link', { name: /Return to current practice/ }).click();
  await reply.fill('一般是我的朋友。');
  await reply.press('ControlOrMeta+Enter');
  await next.click();
  await expect(body).toContainText('Who might visit the site?');
  await expect(note).toHaveCount(0);
});
