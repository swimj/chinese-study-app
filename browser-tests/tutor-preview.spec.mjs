import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

async function home(page, url) {
  await page.goto(url);
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
}

test('the first preview stays with its exchange while the learner writes and sends another question', { tag: ['@chrome-phone', '@webkit-phone'] }, async ({ page, fixtureURL, isMobile }, info) => {
  await home(page, fixtureURL);
  await page.locator('#stash-question').click();
  const field = page.locator('#word-text');
  const preview = page.locator('#tutor-preview');
  await field.fill('How do I use 透透气?');
  await field.press('Enter');
  await field.fill('How do I use 散场?');
  await expect(preview).toContainText('透透气');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('How do I use 散场?');
  await expect(page.locator('#tutor')).toBeHidden();
  await expect(page.locator('#capture-submit')).toBeEnabled();
  await page.locator('#capture-submit').click({ trial: true });
  await page.screenshot({ path: info.outputPath('first-preview.png') });
  await field.press('Enter');
  await expect(page.locator('#tutor-history .message').last()).toContainText('散场');
  await expect(preview).toContainText('透透气');
  await expect(field).toBeFocused();
  if (isMobile) await preview.tap();
  else await preview.click();
  const highlighted = page.locator('#tutor-history .selected-exchange');
  await expect(highlighted).toContainText('透透气');
  await expect(highlighted).toBeInViewport();
  if (isMobile) {
    const top = (await highlighted.boundingBox()).y;
    expect(top).toBeGreaterThanOrEqual((await page.locator('#tutor-messages').boundingBox()).y);
  }
  await expect(isMobile ? highlighted : page.locator('#tutor-draft')).toBeFocused();
  await expect(preview).toBeHidden();
  await highlighted.getByRole('button', { name: 'Follow up' }).click();
  await expect(page.locator('#tutor-context-label')).toContainText('How do I use 透透气?');
  await expect(page.locator('#tutor-draft')).toBeFocused();
  await page.locator('#tutor-back').click();
  await expect(page.locator('#tutor')).toBeHidden();
});

test('read waiting questions before tapping to answer the older one', {
  tag: ['@phone-only', '@chrome-phone', '@webkit-phone'],
}, async ({ page, fixtureURL }) => {
  await home(page, fixtureURL);
  await page.locator('#stash-anything').tap();
  const field = page.locator('#word-text');
  const selected = page.locator('#tutor-history .selected-exchange');
  const draft = page.locator('#tutor-draft');
  const questions = page.locator('#tutor-questions');
  const toggle = page.locator('#tutor-toggle');
  const back = page.locator('#tutor-back');
  async function stash(text) {
    await field.fill(text);
    const saved = page.waitForRequest(req => req.url().endsWith('/api/action') && req.postDataJSON().type === 'capture');
    await field.press('Enter');
    await expect(page.locator('#tutor-preview')).toContainText('particular expression');
    return (await saved).postDataJSON().id;
  }
  const first = await stash('A fragment of an old song');
  await toggle.tap();
  await expect(selected).toBeFocused();
  await expect(questions).toHaveText('View question');
  await questions.tap();
  await expect(selected).toBeFocused();
  await back.tap();
  await expect(toggle).toBeFocused();

  await stash('A fragment of a poem');
  await page.locator('#tutor-preview').tap();
  await expect(selected).toBeFocused();
  await expect(draft).toHaveAccessibleName(/poem/);
  await expect(questions).toHaveText('Next question');
  // Next cycles from the last View/Next selection, independently of previews.
  for (let i = 0; i < 2; i++) {
    await questions.tap();
    await expect(selected).toBeFocused();
    if ((await draft.getAttribute('placeholder')).includes('old song')) break;
  }
  await expect(draft).toHaveAccessibleName(/old song/);
  await draft.tap();
  await expect(draft).toBeFocused();
  await draft.fill('The last line');
  const sent = page.waitForRequest(req => req.url().endsWith('/api/action') && req.postDataJSON().type === 'tutor');
  await page.locator('#tutor-form button[type=submit]').tap();
  expect((await sent).postDataJSON().captureQuestionId).toBe(first);
});

test('a question remains reachable after its preview fades, with no permanent badge', async ({ page, fixtureURL }) => {
  await home(page, fixtureURL);
  await page.locator('#stash-anything').click();
  const field = page.locator('#word-text');
  const preview = page.locator('#tutor-preview');
  const tab = page.locator('#tutor-toggle');
  await expect(tab).toBeHidden();
  await page.clock.install();
  await field.fill('A fragment of an old song');
  await field.press('Enter');
  await expect(preview).toContainText('particular expression');
  // Expiring the inline preview during the next save would move Practice.
  await page.locator('#stash-back').click();
  await page.locator('#stash-phrase').click();
  await field.fill('我们改天再去吧。');
  const gate = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    await gate.promise;
    await route.continue();
  }, { times: 1 });
  const practice = page.locator('#wall-practice');
  const before = await practice.boundingBox();
  await page.locator('#stash-keep').press('Enter');
  try {
    await page.clock.runFor(9000);
    expect(await practice.boundingBox()).toEqual(before);
  } finally { gate.resolve(); }
  await expect(page.locator('#stash-receipt a')).toBeVisible();
  await expect(preview).toBeHidden();
  await expect(tab).toHaveAccessibleName('Tutor has a question');
  await tab.press('Enter');
  await expect(page.locator('#tutor-draft')).toHaveAttribute('placeholder', /A fragment of an old song/);
  await page.locator('#tutor-back').click();
  await expect(tab).toHaveAccessibleName('Tutor has a question');
  await tab.click();
  await page.locator('#tutor-questions').click();
  await expect(page.locator('.selected-exchange')).toContainText('particular expression');
});

test('an exchange uses the Stash column and leaves History in place', async ({ page, fixtureURL, isMobile }) => {
  test.skip(isMobile, 'The phone opens Tutor full screen.');
  await home(page, fixtureURL);
  await page.locator('#stash-question').click();
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  for (const width of [1440, 1024, 790]) {
    await page.setViewportSize({ width, height: 900 });
    const history = page.locator('#history-title');
    const closed = await history.boundingBox();
    const stash = await page.locator('.capture').boundingBox();
    await page.locator('#tutor-toggle').click();
    await expect(page.locator('.capture')).toBeHidden();
    const tutor = await page.locator('#tutor').boundingBox();
    expect(tutor.width).toBeCloseTo(stash.width, 0);
    expect(tutor.x + tutor.width).toBeLessThan(closed.x);
    expect(await history.boundingBox()).toEqual(closed);
    await page.locator('#tutor-back').click();
    expect(await history.boundingBox()).toEqual(closed);
  }
});

test('a resizable question uses the margin before shortening the reading', async ({ page, fixtureURL, isMobile }, info) => {
  test.skip(isMobile, 'The phone opens Tutor full screen.');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(fixtureURL + '/#read/library/after-the-show');
  const opening = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="opening"]');
  await expect(opening).toContainText('演唱会散场了');
  const closed = await opening.boundingBox();
  await page.locator('#tutor-toggle').click();
  const field = page.locator('#tutor-draft');
  await field.fill('What does 散场 mean in 演唱会散场了?');
  await field.press('Enter');
  await expect(page.locator('#tutor-history .message').last()).toContainText('sànchǎng');
  const panel = page.locator('#tutor');
  const passage = page.locator('.reader-scroll:visible');
  const beside = async () => {
    const box = await passage.boundingBox();
    const window = await panel.boundingBox();
    expect(box.y + box.height).toBeGreaterThan(window.y + 100);
    const shifted = await opening.boundingBox();
    expect(shifted.x + shifted.width).toBeLessThan(window.x);
    expect(shifted).toEqual({ ...closed, x: shifted.x });
  };
  await beside();
  const before = await panel.boundingBox();
  const grip = await panel.locator('.quick-resize').boundingBox();
  await page.mouse.move(grip.x + 5, grip.y + 5);
  await page.mouse.down();
  await page.mouse.move(grip.x - 50, grip.y - 50);
  await page.mouse.up();
  expect((await panel.boundingBox()).height).toBeGreaterThan(before.height);
  await expect.poll(async () => {
    const box = await passage.boundingBox();
    return box.y + box.height;
  }).toBeLessThanOrEqual((await panel.boundingBox()).y + 1);
  expect(await opening.boundingBox()).toEqual(closed);
  await panel.locator('.quick-reset').click();
  await expect.poll(() => panel.boundingBox()).toEqual(before);
  await page.screenshot({ path: info.outputPath('reader-question.png') });
  await field.fill('And after a play?');
  await field.press('Escape');
  await page.locator('#tutor-toggle').click();
  await expect(field).toHaveValue('And after a play?');
  await beside();
  await field.press('Escape');
  expect(await opening.boundingBox()).toEqual(closed);
});

test('a direct question about tone can be picked up from the seal', async ({ page, fixtureURL }) => {
  await home(page, fixtureURL);
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('你可真行');
  await page.locator('#capture-submit').click();
  await page.getByText('What tone does this have?').click();
  await page.locator('#stash-confirm').click();
  await expect(page.locator('#tutor-preview')).toContainText('What happened');
  await page.getByRole('button', { name: 'Tutor has a question' }).click();
  await expect(page.locator('#tutor-context')).toBeHidden();
  await expect(page.locator('.selected-exchange')).toContainText('praise or a dig');
  await page.locator('#tutor-back').click();
  await expect(page.locator('#tutor-toggle')).toBeHidden();
});
