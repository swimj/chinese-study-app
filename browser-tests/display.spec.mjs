import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('hidden practice and Tutor history only report display when opened', async ({ page, request, fixtureURL }) => {
  const { practice, tutor } = await (await request.get(fixtureURL + '/api/state')).json();
  const receipt = { kind: 'card', session: practice.session.id, id: practice.card.id };
  const reply = { kind: 'tutor', id: tutor.at(-1).id };
  const seen = [];
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/display' && response.ok())
      seen.push(...response.request().postDataJSON());
  });
  await page.goto(fixtureURL);
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  await expect(page.locator('#tutor')).toBeHidden();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(seen).not.toContainEqual(receipt);
  expect(seen).not.toContainEqual(reply);
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  await expect(page.locator('#tutor-history .message').last()).toBeInViewport();
  await expect.poll(() => seen).toContainEqual(reply);
  expect(seen).not.toContainEqual(receipt);
  await page.locator('#tutor-back').click();
  await page.evaluate(() => { location.hash = '#practice'; });
  await expect(page.locator('#active-practice .prompt')).toBeVisible();
  await expect.poll(() => seen).toContainEqual(receipt);
});
