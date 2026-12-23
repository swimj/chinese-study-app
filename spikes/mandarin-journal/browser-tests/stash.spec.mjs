import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test.beforeEach(async ({ page, fixtureURL, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 1024 });
  await page.goto(fixtureURL);
  await expect(page.locator('#thread-picker')).toBeEnabled();
});

async function submit(page, button) {
  const result = page.waitForResponse(response => response.url().endsWith('/api/action')
    && response.request().postDataJSON().type === 'capture');
  await button.click();
  const response = await result;
  expect(response.ok()).toBe(true);
  return { action: response.request().postDataJSON(), result: (await response.json()).captureResult };
}

test('five equal choices, a resumable word draft and an explicit save', async ({ page }, info) => {
  const choices = page.locator('#stash-choices button');
  await expect(choices).toHaveCount(5);
  await expect(page.locator('#word-form textarea:visible, #word-form [type=submit]:visible')).toHaveCount(0);
  const sizes = await choices.evaluateAll(buttons => buttons.map(button => [button.offsetWidth, button.offsetHeight]));
  for (const [width, height] of sizes) {
    expect(Math.abs(width - sizes[0][0])).toBeLessThanOrEqual(1);
    expect(height).toBe(sizes[0][1]);
  }
  await page.locator('.capture').evaluate(element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: info.outputPath('choices.png') });
  await page.locator('#stash-word').press('Enter');
  const field = page.locator('#word-text');
  await expect(field).toBeFocused();
  await expect(page.locator('#capture-submit')).toBeHidden();
  await field.fill('竟然');
  await page.locator('#stash-context').click();
  await page.locator('#word-context').fill('on the train');
  await page.locator('#stash-back').click();
  await expect(choices.first()).toBeVisible();
  await page.locator('#stash-word').press('Enter');
  await expect(field).toHaveValue('竟然');
  const saved = await submit(page, page.locator('#capture-submit'));
  expect(saved.action).toMatchObject({ captureKind: 'word', context: 'on the train', text: '竟然' });
  expect(saved.result.kind).toBe('word');
});

test('a line can go straight to the Scrapbook without opening a conversation', async ({ page }) => {
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('你可真行');
  const saved = await submit(page, page.locator('#stash-keep'));
  expect(saved.result.kind).toBe('kept');
  await expect(page.locator('#tutor')).toBeHidden();
  await page.locator('#stash-receipt a').click();
  await expect(page.getByText('你可真行', { exact: true }).first()).toBeVisible();
});

test('a tailored question can be asked in one tap', async ({ page }, info) => {
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('你可真行');
  await page.locator('#capture-submit').click();
  const suggestion = page.locator('#stash-suggestion');
  await expect(suggestion).toHaveText('What does 可 add here?');
  await page.locator('.capture').evaluate(element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: info.outputPath('phrase.png') });
  const sent = await submit(page, suggestion);
  expect(sent.action).toMatchObject({ captureIntent: 'custom', question: 'What does 可 add here?' });
  expect(sent.result.kind).toBe('tutor');
});

test('a sentence invites an interpretation before showing the answer', async ({ page }) => {
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('我昨天有去超市');
  await page.locator('#capture-submit').click();
  await expect(page.getByText('Check my wording')).toBeVisible();
  await page.getByText('Check my understanding').click();
  await expect(page.locator('#stash-confirm')).toHaveText('Show meaning');
  await page.locator('#stash-response').fill('I did go yesterday');
  await page.locator('#stash-back').click();
  await page.getByText('Check my understanding').click();
  await expect(page.locator('#stash-response')).toHaveValue('I did go yesterday');
  const sent = await submit(page, page.locator('#stash-confirm'));
  expect(sent.action).toMatchObject({ captureIntent: 'understanding', response: 'I did go yesterday' });
});

test('slow suggestions leave the buttons alone and cannot interrupt free input', async ({ page }) => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await page.route('**/api/capture-guide', async route => {
    await waiting;
    await route.fulfill({ json: { actions: ['tone', 'explain'], suggestion: 'Why use 有?' } });
  });
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('我昨天有去超市');
  await page.locator('#capture-submit').click();
  await expect(page.getByText('Check my wording')).toBeVisible();
  await expect(page.locator('.stash-dash')).toBeVisible();
  await page.getByText('Something else…').click();
  await expect(page.locator('#stash-confirm')).toBeHidden();
  await page.locator('#stash-response').fill('Why 有?');
  await page.locator('#stash-free').click();
  const late = page.waitForResponse('**/api/capture-guide');
  release();
  await late;
  await expect(page.locator('#stash-guide')).toBeHidden();
  await expect(page.locator('#word-text')).toHaveValue('我昨天有去超市\nWhy 有?');
  await page.locator('#word-next').click();
  const free = await submit(page, page.locator('#capture-submit'));
  expect(free.action.captureKind).toBe('anything');
  expect(free.action.captureIntent).toBeUndefined();
});

test('point at a photo and reopen the original from the Scrapbook List', async ({ page, fixtureURL }, info) => {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#stash-photo').press('Enter');
  await (await chooser).setFiles('test/river-postcard.jpg');
  const point = page.locator('.photo-point');
  await expect(point).toBeVisible();
  await point.press('Enter');
  await point.press('ArrowRight');
  await point.press('Shift+ArrowDown');
  await expect(page.locator('#photo-focus .photo-mark')).toBeVisible();
  await page.locator('.capture').evaluate(element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: info.outputPath('photo.png'), scale: 'css' });
  const saved = await submit(page, page.locator('#stash-keep'));
  expect(saved.action).toMatchObject({ captureKind: 'photo', text: '', focus: {
    x: expect.closeTo(.44), y: expect.closeTo(.41), width: expect.closeTo(.16), height: expect.closeTo(.18),
  } });
  await page.locator('#stash-receipt a').click();
  const path = '/api/attachments/' + saved.action.attachmentId;
  const photo = page.locator('#scrap-world .saved-photo');
  await expect(photo.locator('.photo-mark')).toBeVisible();
  await expect(photo).toHaveAttribute('href', path);
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  await page.locator('#dock-menu summary').press('Enter');
  const menu = page.locator('#dock-menu nav');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('radio')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('scrapbook-menu.png'), scale: 'css' });
  await menu.getByRole('link', { name: 'List', exact: true }).press('Enter');
  const listed = page.locator('#saved-items .saved-photo');
  await expect(listed.locator('.photo-mark')).toBeVisible();
  await expect(listed).toHaveAttribute('href', path);
  const opened = page.waitForEvent('popup');
  // Entering List refreshes progress and can replace the initial link.
  // Click re-resolves the locator during scrolling if that happens.
  await listed.click();
  const original = await opened;
  await expect(original).toHaveURL(fixtureURL + path);
  await original.close();
  await page.screenshot({ path: info.outputPath('scrapbook-list.png'), scale: 'css' });
});

test('point and ask about the situation in the whole picture', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#stash-photo').click();
  await (await chooser).setFiles('test/river-postcard.jpg');
  await page.locator('.photo-point').click();
  await page.locator('#word-text').fill('Found by the road');
  await page.locator('#capture-submit').click();
  await expect(page.getByText('Help me read this')).toBeVisible();
  const sent = await submit(page, page.getByText('Help me make sense of this'));
  expect(sent.action).toMatchObject({ captureKind: 'photo', captureIntent: 'sense', focus: expect.any(Object) });
  expect(sent.result.kind).toBe('tutor');
});
