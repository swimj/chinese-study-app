import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test.beforeEach(async ({ page, fixtureURL, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 1024 });
  await page.goto(fixtureURL);
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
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

test('a line stays in place until its receipt, including a lost response and reload', { tag: '@chrome-phone' }, async ({ page, isMobile }) => {
  const field = page.locator('#word-text');
  const keep = page.locator('#stash-keep');
  const text = '我们改天再去吧。';
  await page.locator('#stash-phrase').click();
  await field.fill(text);
  const positions = () => page.locator('#word-heading, #word-text, #stash-keep, #wall-practice')
    .evaluateAll(items => items.map(el => el.getBoundingClientRect().toJSON()));
  const before = await positions();
  const gate = Promise.withResolvers();
  const actions = [];
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type !== 'capture') return route.continue();
    actions.push(action);
    if (actions.length === 1) {
      await gate.promise;
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  if (isMobile) await keep.tap();
  else await keep.press('Enter');
  try {
    await expect(keep).toHaveAttribute('data-waiting', '');
    await expect(page.locator('#stash-wait')).toHaveText('Saving…');
    await expect(field).not.toBeEditable();
    await expect(field).toHaveValue(text);
    await keep.press('Enter');
    expect(await positions()).toEqual(before);
    await page.getByRole('link', { name: 'Library', exact: true }).click();
    await page.getByRole('link', { name: 'Home', exact: true }).click();
    await expect(keep).toHaveAttribute('data-waiting', '');
    await expect(field).toHaveValue(text);
  } finally { gate.resolve(); }
  await expect(page.locator('#stash-failure button')).toBeVisible();
  await page.reload();
  await expect(page.locator('#stash-receipt a')).toBeVisible();
  await expect(field).toHaveValue('');
  expect(actions).toHaveLength(2);
  expect(actions[1]).toEqual(actions[0]);
  await expect(page.locator('.history-entry').filter({ hasText: text })).toHaveCount(1);
});

test('a confirmed Stash link opens import and returns focus to the empty field', async ({ page }) => {
  await page.locator('#stash-anything').click();
  const field = page.locator('#word-text');
  const url = 'https://example.org/reading';
  await field.fill(url);
  await field.press('Enter');
  await expect(page.locator('#reader-url')).toHaveValue(url);
  await page.locator('#close-import').click();
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
});

test('defer a photo, reopen its original from History and return to Explore on the next visit', { tag: '@chrome-phone' }, async ({ page, fixtureURL }, info) => {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#stash-photo').press('Enter');
  await (await chooser).setFiles('test/river-postcard.jpg');
  // Chrome can defer idle JPEG encoding past the usual five-second assertion.
  await expect(page.locator('#capture-image-status')).toHaveText('Screenshot attached.', { timeout: 10_000 });
  await expect(page.locator('#word-text')).toHaveAttribute('placeholder', 'Anything to add?');
  await expect(page.locator('.photo-point')).toBeHidden();
  await page.screenshot({ path: info.outputPath('photo.png'), scale: 'css' });
  const saved = await submit(page, page.locator('#stash-keep'));
  expect(saved.action).toMatchObject({ captureKind: 'photo', text: '', photoPath: 'later' });
  await expect(page.locator('.photo-return')).toHaveCount(0);
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  await page.locator('#stash-receipt a').click();
  const path = '/api/attachments/' + saved.action.attachmentId;
  const photo = page.locator('.history-photo');
  const row = page.locator('.history-entry[aria-expanded="true"]');
  await expect(photo.locator('.photo-mark')).toBeHidden();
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
  await expect(page).toHaveURL(fixtureURL + '/#home/save/saved%3A' + saved.action.id);
  await expect(row).toBeFocused();
  await expect(photo.locator('img')).toHaveAttribute('src', path);
  await photo.click();
  await expect(page.locator('.history-viewer img')).toHaveAttribute('src', path);
  await page.locator('.history-viewer').press('Escape');
  await row.click();
  await expect(page.locator('.history-entry:focus')).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  const invitation = page.locator('.photo-return');
  await expect(invitation).toContainText('预算');
  await expect(page.locator('.history-entry[data-history-key="saved:' + saved.action.id + '"]')).toHaveCount(0);
  await invitation.locator('.photo-resume').click();
  await expect(page.locator('.photo-session')).toContainText('预算');
  await expect(invitation).toHaveCount(0);
  await page.locator('#photo-done').click();
  await expect(page.locator('.history-entry[data-history-key="saved:' + saved.action.id + '"]')).toBeFocused();
});

test('a steady photo submission, marked follow-up and word link survive reopening', { tag: '@chrome-phone' }, async ({ page, isMobile }, info) => {
  await page.locator('#capture-file').setInputFiles('test/river-postcard.jpg');
  await page.locator('#word-text').fill('Found by the road');
  const gate = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    if (route.request().postDataJSON().photoPath) await gate.promise;
    await route.continue();
  });
  const original = await page.locator('#capture-image').getAttribute('src');
  const frame = await page.locator('#capture-preview').boundingBox();
  await page.locator('#capture-submit').click();
  try {
    await expect(page.locator('#word-form')).toHaveAttribute('data-waiting', 'explore');
    await expect(page.locator('.turn-progress')).toHaveCount(0);
    expect(await page.locator('#capture-preview').boundingBox()).toEqual(frame);
    await expect(page.locator('.capture-body img:visible')).toHaveCount(1);
  } finally { gate.resolve(); }
  const session = page.locator('#photo-session');
  await expect(session.locator('.photo-pencil img')).toHaveAttribute('src', original);
  await expect(session.locator('.photo-term')).toBeVisible();
  await page.screenshot({ path: info.outputPath('explore.png'), scale: 'css' });
  await session.locator('.photo-pencil').click();
  await expect(session.locator('img:visible')).toHaveCount(1);
  const point = session.locator('.photo-point');
  if (isMobile) await point.tap();
  else {
    await point.press('ArrowRight');
    await point.press('Shift+ArrowDown');
    await point.press('Enter');
  }
  await expect(session.locator('.photo-attachment .photo-mark')).toBeVisible();
  await session.getByRole('button', { name: 'Send follow-up' }).click();
  await expect(session.locator('.photo-marked .photo-mark')).toBeVisible();
  await session.locator('.photo-term').last().click();
  await session.getByRole('button', { name: 'Learn 预算 with this photo' }).click();
  await expect(session.getByRole('button', { name: 'Unlink' })).toBeVisible();
  await page.locator('#photo-done').click();
  await page.reload();
  await page.locator('.history-entry').filter({ hasText: '预算' }).first().click();
  await expect(page.locator('.history-words .history-photo .photo-mark')).toBeVisible();
  await page.locator('.history-entry').filter({ hasText: 'Found by the road' }).click();
  await page.getByRole('button', { name: 'Open 预算 with this photo' }).click();
  await expect(session.locator('.photo-marked .photo-mark')).toBeVisible();
  await expect(session.getByRole('button', { name: 'Unlink' })).toBeVisible();
});

test.describe('correcting a bare word', () => {
  test.use({ fixtureDeck: 'word-senses' });

  test.beforeEach(async ({ page }) => {
    await page.locator('#stash-word').click();
    await page.locator('#word-text').fill('行');
    await submit(page, page.locator('#capture-submit'));
    await expect(page.locator('#tutor-preview')).toContainText('xíng');
    await expect(page.locator('#tutor-announcement').getByRole('button', { name: /Switch to háng · trade/ })).toBeVisible();
  });

  test('one choice updates the reply and the word in History', { tag: '@chrome-phone' }, async ({ page, isMobile }, info) => {
    const preview = page.locator('#tutor-preview');
    const choice = page.getByRole('button', { name: /Switch to háng · trade/ });
    if (!isMobile) {
      await page.setViewportSize({ width: 980, height: 850 });
      await page.addStyleTag({ content: ':root { font-size: 125% }' });
    }
    const previewChoice = page.locator('#tutor-announcement .word-switch');
    await expect(previewChoice).toBeInViewport();
    expect(await previewChoice.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('choice.png'), scale: 'css' });
    if (isMobile) {
      await preview.tap();
      await expect(page.locator('#tutor-history')).toContainText('xíng');
      await choice.tap();
      await expect(page.locator('#tutor-history')).toContainText('háng');
      await page.locator('#tutor-back').tap();
    } else {
      await page.locator('#word-text').fill('下次');
      await preview.press('Tab');
      await expect(choice).toBeFocused();
      await choice.press('Enter');
      await expect(preview).toContainText('háng');
      await expect(preview).toBeFocused();
      await expect(page.locator('#word-text')).toHaveValue('下次');
    }
    await expect(choice).toHaveCount(0);
    await page.getByRole('button', { name: /Saved.*行/ }).click();
    const words = page.locator('.history-words li');
    await expect(words).toHaveCount(1);
    await expect(words).toContainText('háng · trade');
    await expect(words).not.toContainText('xíng');
    await page.screenshot({ path: info.outputPath('corrected.png'), scale: 'css' });
  });

  test('History keeps the switch available after the preview is gone', async ({ page }) => {
    await page.reload();
    await page.getByRole('button', { name: /Saved.*行/ }).click();
    const row = page.locator('.history-words li');
    await expect(row).toContainText('xíng');
    await row.getByRole('button', { name: /Switch to háng/ }).press('Enter');
    await expect(row).toContainText('háng · trade');
    await expect(row).toBeFocused();
    await expect(row.getByRole('button')).toHaveCount(0);
  });
});
