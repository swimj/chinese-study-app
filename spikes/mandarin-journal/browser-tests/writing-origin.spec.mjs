import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.use({ fixtureDeck: 'saved-expression' });

fixtureTest('reading origin follows saved writing through a Reader visit and both feedback views', async ({ page, fixtureURL, isMobile }, info) => {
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
  if (isMobile) await link.click();
  else {
    await reply.press('Shift+Tab');
    await expect(link).toBeFocused();
    await link.press('Enter');
  }
  await expect(page.locator('[data-page="read"]')).toContainText('第一步是了解目标受众');
  await page.goBack();
  await expect(reply).toHaveValue(answer);
  await reply.press('ControlOrMeta+Enter');
  const next = body.locator('.practice-next');
  await expect(next).toBeVisible();
  await expect(link).toHaveAttribute('href', url);
  await body.screenshot({ path: info.outputPath('origin-feedback.png') });
  await next.click();
  await expect(note).toHaveText('You met 受众 in a reading.');
  await expect(note.locator('a')).toHaveCount(0);
  await page.getByRole('link', { name: 'Recent feedback' }).click();
  await expect(page.locator('#attempt-detail .reading-origin a')).toHaveAttribute('href', url);
  await page.getByRole('link', { name: /Return to current practice/ }).click();
  await reply.fill('一般是我的朋友。');
  await reply.press('ControlOrMeta+Enter');
  await next.click();
  await expect(body).toContainText('Who might visit the site?');
  await expect(note).toHaveCount(0);
});
