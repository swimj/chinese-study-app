import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test.use({ fixtureDeck: 'wrap-recall' });

test('a checkpoint leaves the draft focused, pauses outside Practice and resumes after reload', async ({ page, fixtureURL }) => {
  const answer = page.getByRole('textbox', { name: 'Your answer' });
  const spent = async () => (await (await page.request.get(fixtureURL + '/api/practice')).json()).practice.daily.spentSeconds;
  const checkpoint = () => page.waitForResponse(r => r.url().endsWith('/api/practice/time') && r.status() === 204);
  const first = checkpoint();
  await page.goto(fixtureURL + '/#practice');
  await answer.fill('分');
  await first;
  await expect(answer).toBeFocused();
  await expect(answer).toHaveValue('分');
  expect(await spent()).toBeGreaterThan(4);
  const leaving = checkpoint();
  await page.evaluate(() => { location.hash = 'library'; });
  const last = (await leaving).request().postDataJSON();
  await expect(answer).toBeHidden();
  const paused = await spent();
  await page.waitForTimeout(500);
  await page.evaluate(() => { location.hash = 'practice'; });
  await expect(answer).toHaveValue('分');
  await page.locator('#tutor-toggle').click();
  await page.locator('#tutor-draft').fill('Why?');
  const saved = checkpoint();
  await page.evaluate(() => { location.hash = 'home'; });
  const next = (await saved).request().postDataJSON();
  expect(next.startMs - last.endMs).toBeGreaterThanOrEqual(450);
  const resumed = await spent();
  expect(resumed).toBeGreaterThan(paused);
  expect(resumed - paused).toBeCloseTo((next.endMs - next.startMs) / 1000);
  await page.goto(fixtureURL + '/#practice');
  await expect(answer).toHaveValue('分');
  await page.reload();
  await expect(answer).toHaveValue('分');
  expect(await spent()).toBeGreaterThanOrEqual(resumed);
});

test('blur and visibility changes pause the clock, and Tutor input breaks idle', async ({ page, fixtureURL }) => {
  const reports = [];
  await page.route('**/api/practice/time', route => {
    reports.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.clock.install();
  await page.goto(fixtureURL + '/#practice');
  await expect(page.getByRole('textbox', { name: 'Your answer' })).toBeVisible();
  await page.clock.fastForward(2000);
  // Headless engines don't consistently change focus when switching tabs.
  const focus = focused => page.evaluate(value => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => value });
    window.dispatchEvent(new Event(value ? 'focus' : 'blur'));
  }, focused);
  const visible = shown => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: value ? 'visible' : 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, shown);
  await focus(false);
  await expect.poll(() => reports.length).toBe(1);
  await visible(false);
  await focus(true);
  await page.clock.fastForward(60_000);
  await visible(true);
  await page.locator('#tutor-toggle').click();
  await page.clock.fastForward(180_000);
  await expect.poll(() => reports.length).toBe(2);
  expect(reports[1].startMs - reports[0].endMs).toBeGreaterThanOrEqual(60_000);
  await page.locator('#tutor-draft').fill('Why?');
  await page.clock.fastForward(6000);
  await expect.poll(() => reports.length).toBe(3);
  expect(reports[2].startMs - reports[1].endMs).toBeGreaterThanOrEqual(59_000);
  expect(reports[2].endMs - reports[2].startMs).toBeGreaterThanOrEqual(6000);
});
