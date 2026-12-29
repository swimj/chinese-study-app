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
  await field.fill('透透气');
  await page.locator('#stash-context').click();
  await page.locator('#word-context').fill('on the train');
  await page.locator('#stash-back').click();
  await expect(choices.first()).toBeVisible();
  await page.locator('#stash-word').press('Enter');
  await expect(field).toHaveValue('透透气');
  const saved = await submit(page, page.locator('#capture-submit'));
  expect(saved.action).toMatchObject({ captureKind: 'word', context: 'on the train', text: '透透气' });
  expect(saved.result.kind).toBe('word');
  const preview = page.locator('#tutor-preview');
  await expect(preview).toContainText('透透气');
  await expect(preview).not.toContainText('Looking into');
  await preview.press('Enter');
  await expect(page.locator('#tutor-history .selected-exchange')).toContainText('透透气');
});

test('point at a photo and reopen the original from History and the legacy address', { tag: '@chrome-phone' }, async ({ page, fixtureURL }, info) => {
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
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  await page.locator('#stash-receipt a').click();
  const path = '/api/attachments/' + saved.action.attachmentId;
  const photo = page.locator('.history-photo');
  const row = page.locator('.history-entry[aria-expanded="true"]');
  await expect(photo.locator('.photo-mark')).toBeVisible();
  await expect(row).toBeFocused();
  await expect(photo).toBeInViewport();

  // Reopen the link with the thumbnail still in flight.
  const image = Promise.withResolvers();
  await page.route(fixtureURL + path, async route => {
    await image.promise;
    await route.continue();
  }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(row).toBeFocused();
  image.resolve();
  await photo.locator('img').evaluate(img => img.decode());
  await expect(row).toBeFocused();
  await expect(photo.locator('img')).toBeInViewport();
  await page.goto(fixtureURL + '/#scrapbook/piece/saved%3A' + saved.action.id);
  const legacy = page.locator('#saved-items .saved-photo');
  await expect(legacy).toHaveAttribute('href', path);
  await expect(legacy.locator('..')).toBeFocused();
  const opened = page.waitForEvent('popup');
  await legacy.click();
  const original = await opened;
  await expect(original).toHaveURL(fixtureURL + path);
  await original.close();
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
