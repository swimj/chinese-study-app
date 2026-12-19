import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.use({ fixtureDeck: 'saved-lesson' });
const sentence = '每条反馈都有人跟进，才能形成闭环。';

fixtureTest('the lesson reveals its target immediately and its reading on demand', async ({ page, fixtureURL, isMobile }, info) => {
  await page.goto(fixtureURL + '/#practice');
  const intro = page.getByRole('region', { name: 'Introduction' });
  const advance = intro.getByRole('button', { name: 'Continue' });
  const chinese = intro.locator('.beat-chinese');
  const toggle = intro.getByRole('button', { name: 'Pinyin for ' + sentence });
  const reading = intro.locator('[lang="zh-Latn-pinyin"]');
  await advance.click();
  await expect(chinese.locator('mark')).toHaveText('形成闭环');
  await expect(reading).toBeHidden();
  await advance.click();
  await page.reload();
  await expect(chinese.locator('mark')).toHaveText('形成闭环');
  const translation = intro.locator('.beat-translation');
  await expect(translation).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const before = await translation.boundingBox();
  if (isMobile) await toggle.tap();
  else {
    await expect(toggle).toHaveCSS('opacity', '0');
    await chinese.hover();
  }
  await expect(reading).toBeVisible();
  await expect(toggle).toHaveAccessibleDescription(/xíngchéng bìhuán/);
  expect(await translation.boundingBox()).toEqual(before);
  await page.screenshot({ path: info.outputPath('lesson.png') });
  if (isMobile) await toggle.tap();
  else await translation.hover();
  await expect(reading).toBeHidden();
  if (!isMobile) {
    await chinese.hover();
    await page.keyboard.press('Escape');
    await expect(reading).toBeHidden();
    await translation.hover();
    await advance.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveCSS('opacity', '1');
  }
  await toggle.press('Space');
  await expect(reading).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reading).toBeHidden();
  if (!isMobile) await page.setViewportSize({ width: 560, height: 850 });
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  const enlarged = await translation.boundingBox();
  if (isMobile) await toggle.tap();
  else await toggle.press('Enter');
  await expect(reading).toBeVisible();
  expect(await translation.boundingBox()).toEqual(enlarged);
  expect(await intro.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await intro.screenshot({ path: info.outputPath('lesson-enlarged.png') });
});

fixtureTest('tap, keyboard and selection lookups use only the original Chinese sentence', async ({ page, fixtureURL, isMobile }) => {
  await page.goto(fixtureURL + '/#practice');
  const intro = page.getByRole('region', { name: 'Introduction' });
  await intro.getByRole('button', { name: 'Continue' }).click();
  const chinese = intro.locator('.beat-chinese');
  const mark = chinese.locator('mark');
  const start = sentence.indexOf('形成闭环');
  const toolbar = page.getByRole('group', { name: 'Passage actions' });
  async function lookup(gesture, kind, start, end) {
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/reader-lookup');
    await gesture();
    const response = await pending;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({
      source: { kind: 'practice', cardId: 'feedback-loop', part: 'teaching-1-0' },
      text: sentence, kind, start, end,
    });
    await toolbar.getByRole('button', { name: 'Close lookup' }).click();
  }

  const point = await mark.evaluate(el => {
    const range = document.createRange();
    range.setStart(el.firstChild, 1);
    range.setEnd(el.firstChild, 2);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await lookup(() => isMobile ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y),
    'tap', start + 1, start + 2);
  if (isMobile) await expect(intro.locator('[lang="zh-Latn-pinyin"]')).toBeHidden();

  const key = chinese.getByRole('button', { name: /^Look up / });
  await key.focus();
  for (const glyph of sentence.slice(0, start).matchAll(/\p{Script=Han}/gu)) await page.keyboard.press('ArrowRight');
  await expect(key).toHaveAccessibleName('Look up 形');
  await lookup(() => key.press('Enter'), 'tap', start, start + 1);

  await mark.evaluate(el => {
    const before = el.previousSibling;
    window.getSelection().setBaseAndExtent(before, before.length - 1, el.firstChild, 4);
  });
  await lookup(() => toolbar.getByRole('button', { name: 'Look up', exact: true }).click(), 'selection', start - 1, start + 4);
});
