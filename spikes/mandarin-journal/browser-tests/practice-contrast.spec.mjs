import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.use({ fixtureDeck: 'contrast-lesson' });

fixtureTest('a contrast has its own feedback on both sides of Continue', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  await page.goto(fixtureURL + '/#practice');
  const body = page.locator('#practice-body');
  const know = body.getByRole('button', { name: 'I already know this' });
  const advance = body.locator('.teaching-next');
  await expect(know).toBeVisible();
  await advance.click();
  await expect(body.locator('.beat-chinese mark')).toHaveText(['只', '只是']);
  await page.evaluate(() => document.fonts.ready);
  // The fixed chat rail must not cover the action when the lesson grows.
  await expect.poll(() => know.evaluate(button => {
    const rect = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })).toBe(true);
  await page.screenshot({ path: info.outputPath('contrast-lesson.png') });
  // In this tiny pool there are no spacers, so the quiz can close the session now.
  await advance.click();
  await expect(body.locator('.options button')).toHaveText(['只', '只是']);
  await expect(know).toBeVisible();
  await page.screenshot({ path: info.outputPath('contrast-quiz.png') });
  if (!isMobile) await page.setViewportSize({ width: 560, height: 850 });
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  await body.locator('summary').click();
  await expect(body.locator('details button')).toHaveCount(2);
  expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  if (isMobile) await know.tap();
  else await page.keyboard.press('k');
  await expect(know).toHaveCount(0);
  await page.reload();
  await expect(body).not.toContainText('房租');
});

fixtureTest('the learner can move on from the first example', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#practice');
  const body = page.locator('#practice-body');
  await expect(body.locator('.beat-chinese')).toHaveCount(1);
  await body.getByRole('button', { name: 'I already know this' }).click();
  await expect(body.locator('.teaching')).toHaveCount(0);
  await expect(body).not.toContainText('房租');
});
