import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

async function home(page, url) {
  await page.goto(url);
  await expect(page.locator('#thread-picker')).toBeEnabled();
}

test('the first preview stays with its exchange while the learner writes and sends another question', async ({ page, fixtureURL }, info) => {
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
  await preview.click();
  const highlighted = page.locator('#tutor-history .selected-exchange');
  await expect(highlighted).toContainText('透透气');
  await expect(highlighted).toBeInViewport();
  await expect(preview).toBeHidden();
  await highlighted.getByRole('button', { name: 'Follow up' }).click();
  await expect(page.locator('#tutor-context-label')).toContainText('How do I use 透透气?');
  await expect(page.locator('#tutor-draft')).toBeFocused();
  await page.locator('#tutor-back').click();
  await expect(page.locator('#tutor')).toBeHidden();
});

test('a question remains reachable after its preview fades, with no permanent badge', async ({ page, fixtureURL }) => {
  await home(page, fixtureURL);
  await page.locator('#stash-anything').click();
  const field = page.locator('#word-text');
  const preview = page.locator('#tutor-preview');
  const tab = page.locator('#tutor-toggle');
  await expect(tab).toHaveAccessibleName('Open tutor');
  await page.clock.install();
  await field.fill('A fragment of an old song');
  await field.press('Enter');
  await expect(preview).toContainText('particular expression');
  await page.clock.runFor(9000);
  await expect(preview).toBeHidden();
  await expect(tab).toHaveAccessibleName('Tutor has a question');
  await tab.press('Enter');
  await expect(page.locator('#tutor-draft')).toHaveAttribute('placeholder', /A fragment of an old song/);
  await page.locator('#tutor-back').click();
  await expect(tab).toHaveAccessibleName('Open tutor');
  await tab.click();
  await page.locator('#tutor-questions').click();
  await expect(page.locator('.selected-exchange')).toContainText('particular expression');
});

test('opening and closing Tutor leaves the room entrances in place', async ({ page, fixtureURL, isMobile }) => {
  test.skip(isMobile, 'The phone opens Tutor full screen.');
  await home(page, fixtureURL);
  for (const width of [1440, 1024, 790]) {
    await page.setViewportSize({ width, height: 900 });
    await page.addStyleTag({ content: ':root { font-size: 125% }' });
    const boxes = () => page.locator('.home-room').evaluateAll(rooms => rooms.map(room => room.getBoundingClientRect().toJSON()));
    const closed = await boxes();
    await page.locator('#tutor-toggle').click();
    await expect(page.locator('#tutor-body')).toBeVisible();
    expect(await boxes()).toEqual(closed);
    const tutor = await page.locator('#tutor').boundingBox();
    expect(Math.max(...closed.map(box => box.right))).toBeLessThanOrEqual(tutor.x);
    await page.locator('#tutor-back').click();
    expect(await boxes()).toEqual(closed);
  }
});

test('the same sentence stays beside the tutor while asking about it', async ({ page, fixtureURL, isMobile }, info) => {
  test.skip(isMobile, 'The phone opens Tutor full screen.');
  await page.setViewportSize({ width: 1220, height: 860 });
  await page.goto(fixtureURL + '/#read/library/after-the-show');
  const opening = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="opening"]');
  await expect(opening).toContainText('演唱会散场了');
  const closed = await opening.boundingBox();
  await page.locator('#tutor-toggle').click();
  const field = page.locator('#tutor-draft');
  await field.fill('What does 散场 mean in 演唱会散场了?');
  await field.press('Enter');
  await expect(page.locator('#tutor-history .message').last()).toContainText('sànchǎng');
  expect(await opening.boundingBox()).toEqual(closed);
  await page.screenshot({ path: info.outputPath('reader-reserved.png') });
});

test('a background word explanation previews its final reply', async ({ page, fixtureURL }) => {
  await home(page, fixtureURL);
  await page.locator('#stash-anything').click();
  const field = page.locator('#word-text');
  await field.fill('透透气');
  await field.press('Enter');
  await page.locator('#word-context').press('Enter');
  const preview = page.locator('#tutor-preview');
  await expect(preview).toContainText('透透气');
  await expect(preview).not.toContainText('Looking into');
  await preview.press('Enter');
  await expect(page.locator('#tutor-history .selected-exchange')).toContainText('透透气');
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
  await expect(page.locator('#tutor-context-label')).toContainText('你可真行');
  await expect(page.locator('.selected-exchange')).toContainText('praise or a dig');
  await page.locator('#tutor-back').click();
  await expect(page.locator('#tutor-toggle')).toHaveAccessibleName('Open tutor');
});
