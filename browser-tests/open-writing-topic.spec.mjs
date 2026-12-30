import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.use({ fixtureDeck: 'open-writing' });

fixtureTest('saves a topic preference from writing feedback and keeps practice moving', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  if (!isMobile) {
    await page.setViewportSize({ width: 900, height: 740 });
    await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({ tutorOpen: true })));
  }
  const submitted = [];
  const releaseSave = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    submitted.push(action);
    if (action.type === 'lessOfThisTopic') await releaseSave.promise;
    await route.continue();
  });
  const practice = page.locator('#active-practice');
  const prompt = practice.locator('.exercise .prompt');
  const actions = practice.locator('.feedback-actions');
  const reply = practice.getByRole('textbox', { name: 'Your reply' });
  const less = actions.getByRole('button', { name: 'Less of this topic' });
  const next = actions.getByRole('button', { name: /Continue|Finish session/ });
  const saved = actions.getByText('Topic preference saved', { exact: true });

  try {
    await page.goto(fixtureURL + '/#practice');
    await page.addStyleTag({ content: ':root { font-size: 150%; }' });
    await expect(reply).toBeVisible();
    const writingPrompt = await prompt.textContent();
    await expect(less).toHaveCount(0);
    await reply.fill('那半杯茶让我觉得刚有人回来过。');
    await reply.press('ControlOrMeta+Enter');

    await expect(less).toBeEnabled();
    await expect(next).toBeFocused();
    expect(await actions.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await practice.screenshot({ path: info.outputPath('topic-action.png') });

    await less.press('Enter');
    await expect(less).toBeDisabled();
    await page.keyboard.press('Enter');
    releaseSave.resolve();
    await expect(saved).toBeVisible();
    await expect(less).toHaveCount(0);
    await expect(next).toBeFocused();
    await expect(next).toHaveAccessibleDescription('Topic preference saved');
    const writes = submitted.filter(action => action.type === 'lessOfThisTopic');
    expect(writes).toMatchObject([{ attemptId: submitted.find(action => action.type === 'answer').id }]);
    expect(await actions.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await practice.screenshot({ path: info.outputPath('topic-saved.png') });

    await page.keyboard.press('Space');
    await expect.poll(() => submitted.filter(action => action.type === 'next')).toHaveLength(1);
    await expect(prompt).toBeVisible();
    await expect(prompt).not.toHaveText(writingPrompt);
    await expect(less).toHaveCount(0);

    await page.goto(fixtureURL + '/#practice/attempt/' + writes[0].attemptId);
    const earlier = page.locator('#attempt-detail');
    await expect(earlier.locator('.prompt')).toHaveText(writingPrompt);
    await expect(earlier.getByText('Topic preference saved', { exact: true })).toBeVisible();
  } finally {
    releaseSave.resolve();
  }
});

fixtureTest('reload recovers a lost topic preference reply for an earlier answer', async ({ page, fixtureURL, fixtureSnapshot }) => {
  const reply = page.getByRole('textbox', { name: 'Your reply' });
  const practice = page.locator('#active-practice');
  await page.goto(fixtureURL + '/#practice');
  await reply.fill('那半杯茶让我觉得刚有人回来过。');
  await reply.press('ControlOrMeta+Enter');
  await practice.locator('.practice-next').click();
  await reply.fill('我在等麻雀。');
  await reply.press('ControlOrMeta+Enter');
  await expect(practice.locator('.practice-next')).toBeEnabled();
  const [first, latest] = (await fixtureSnapshot()).attempts;
  const other = await page.context().newPage();
  await other.goto(fixtureURL + '/#practice');
  await expect(other.locator('#active-practice .feedback')).toContainText(latest.answer);
  await other.close();

  const writes = [];
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type !== 'lessOfThisTopic') return route.continue();
    writes.push(action);
    if (writes.length > 1) return route.continue();
    const response = await route.fetch();
    expect((await response.json()).attempts.map(a => a.id)).toEqual([first.id, latest.id]);
    await route.abort();
  });
  await page.goto(fixtureURL + '/#practice/attempt/' + first.id);
  const earlier = page.locator('#attempt-detail');
  const lost = page.waitForEvent('requestfailed', r => r.url().endsWith('/api/action'));
  await earlier.getByRole('button', { name: 'Less of this topic' }).click();
  await lost;
  await page.reload();
  await expect(earlier.locator('.topic-preference-saved')).toBeVisible();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toEqual(writes[0]);
  expect((await fixtureSnapshot()).attempts.map(a => !!a.topicPreference)).toEqual([true, false]);
});
