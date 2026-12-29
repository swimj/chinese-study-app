import { expect, test } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest('Home shows a bar for the reading underway and the Library shows its percentage', async ({ page, request, fixtureURL }) => {
  const response = await request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'readingPosition', documentId: 'after-the-show', paragraphId: 'street',
  } });
  await expect(response).toBeOK();
  const { reading } = await response.json();
  const inProgress = reading.documents.find(doc => doc.id === 'riverside-kiosk');
  const percent = inProgress.progress.percent;

  await page.goto(fixtureURL);
  const tile = page.locator('#wall-read').filter({ hasText: '河边的报刊亭' });
  const bar = tile.getByRole('progressbar', { name: 'Reading progress' });
  await expect(tile).toHaveAttribute('href', '#read/source/riverside-kiosk');
  await expect(tile).toContainText(percent + '% read');
  await expect(tile).toContainText('Continue reading');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuenow', String(percent));
  await expect(bar).toHaveAttribute('aria-valuetext', percent + '% read');

  await page.getByRole('link', { name: 'Library', exact: true }).click();
  const list = page.getByRole('list', { name: 'Readings' });
  const entry = list.getByRole('link', { name: '河边的报刊亭 In progress · ' + percent + '%', exact: true });
  await expect(entry).toBeVisible();
  await expect(list.getByRole('progressbar')).toHaveCount(0);
  await expect(list.getByRole('link', { name: /散场以后.*Finished/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /戏台上的红毯.*Not started/ })).toBeVisible();

  await entry.press('Enter');
  await expect(page).toHaveURL(/#read\/library\/riverside-kiosk$/);

  const finish = await request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'return',
  } });
  await expect(finish).toBeOK();
  await page.goto(fixtureURL);
  const latest = page.getByRole('link', { name: 'Read 戏台上的红毯', exact: true });
  await expect(latest).toBeVisible();
  await expect(latest.getByRole('progressbar', { includeHidden: true })).toBeHidden();
});

fixtureTest.describe('returning to a bookmarked reading', () => {
  fixtureTest.use({ fixtureDeck: 'legacy-reading' });

  fixtureTest('Home banks the old bookmark and fades the new stretch while the tile stays open', async ({ page, fixtureURL }, info) => {
    await page.clock.install();
    await page.goto(fixtureURL);
    const tile = page.locator('.home-room--read');
    const read = tile.getByRole('link', { name: /^Read 河边的报刊亭/ });
    const bar = read.getByRole('progressbar', { name: 'Reading progress' });
    const recent = bar.locator('.home-reading-recent');
    const fill = bar.locator('.home-reading-fill');
    await expect(bar).toBeVisible();
    await expect(recent).toBeHidden();
    const banked = (await fill.boundingBox()).width;

    const visit = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.type === 'readingPosition');
    await read.press('Enter');
    await visit;
    const home = page.locator('#rail-home');
    await home.click();
    await expect(page).toHaveURL(fixtureURL + '/');
    await expect(bar).toBeVisible();
    await expect(recent).toBeHidden();

    // Follow a passage link and save it from the reader's bookmark control.
    await page.goto(fixtureURL + '/#read/source/riverside-kiosk%2Fumbrellas');
    const saved = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.setBookmark);
    await page.getByRole('button', { name: 'Set bookmark' }).click();
    const state = await (await saved).json();
    const { percent } = state.reading.documents.find(doc => doc.id === 'riverside-kiosk').progress;
    await home.click();
    await expect(bar).toHaveAttribute('aria-valuetext', percent + '% read');
    await expect(recent).toBeVisible();
    await expect(recent).toHaveCSS('opacity', '1');
    const filled = await fill.boundingBox();
    const tip = await recent.boundingBox();
    expect(Math.abs(tip.x - (filled.x + banked))).toBeLessThan(1);
    expect(Math.abs((tip.x + tip.width) - (filled.x + filled.width))).toBeLessThan(1);
    await tile.screenshot({ path: info.outputPath('read-sitting.png') });

    await page.clock.fastForward(18 * 60 * 60 * 1000);
    expect(Number(await recent.evaluate(el => getComputedStyle(el).opacity))).toBeCloseTo(0.5, 2);
    await page.clock.fastForward(6 * 60 * 60 * 1000 + 1000);
    await expect(recent).toBeHidden();
    expect((await fill.boundingBox()).width).toBe(filled.width);
    await tile.screenshot({ path: info.outputPath('read-sitting-faded.png') });
  });
});

fixtureTest('Home draws a sub-percent advance inside the earned fill', async ({ page, fixtureURL }) => {
  // Exercise the minimum sliver both with ample banked progress and near the start of a book.
  await page.setViewportSize({ width: 320, height: 680 });
  for (const [start, end] of [[50, 50.1], [0, 1]]) {
    await page.route('**/api/state', async route => {
      const response = await route.fetch();
      const state = await response.json();
      const reading = state.reading;
      const doc = reading.documents.find(d => d.id === 'riverside-kiosk');
      reading.bookmarkedAt[doc.id] = new Date().toISOString();
      Object.assign(doc.progress, { percent: Math.round(end), exactPercent: end, sittingStartPercent: start });
      await route.fulfill({ response, json: state });
    });
    await page.goto(fixtureURL);
    await page.addStyleTag({ content: ':root { font-size: 150%; }' });
    const bar = page.getByRole('progressbar', { name: 'Reading progress' });
    const recent = bar.locator('.home-reading-recent');
    await expect(recent).toBeVisible();
    const track = await bar.boundingBox();
    const fill = await bar.locator('.home-reading-fill').boundingBox();
    const tip = await recent.boundingBox();
    expect(Math.abs(fill.width - track.width * end / 100)).toBeLessThan(0.1);
    expect(tip.width).toBeCloseTo(Math.min(2, fill.width), 1);
    expect(tip.x + tip.width).toBeCloseTo(fill.x + fill.width, 1);
    await page.unroute('**/api/state');
  }
});

test('open from the library, look up a word, and restore the bookmark on reload', async ({ page }) => {
  const bodies = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/reading/') && !url.search) bodies.push(url.pathname);
  });
  await page.goto('/#library');
  const entry = page.locator('#library-reading-after-the-show');
  await expect(entry).toBeVisible();
  expect(bodies).toEqual([]);
  await entry.click();
  const opening = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="opening"]');
  await expect(opening).toContainText('演唱会散场了');
  expect(bodies).toEqual(['/api/reading/after-the-show']);

  const shortcut = page.getByRole('button', { name: 'Look up 散场', exact: true });
  const lookup = page.waitForResponse(r => new URL(r.url()).pathname === '/api/reader-lookup');
  await shortcut.focus();
  await shortcut.press('Enter');
  const answer = await (await lookup).json();
  expect(answer.answer.span).toBe('散场');
  await expect(page.locator('.an-gloss')).toContainText(answer.answer.gloss);
  await page.getByRole('button', { name: 'Close lookup' }).click();

  // A direct paragraph link in the same document reuses the mounted text.
  await page.evaluate(() => { location.hash = 'read/library/after-the-show%2Fstreet'; });
  const street = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="street"]');
  await expect(street.locator('..')).toBeFocused();
  const bookmark = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.setBookmark);
  await page.getByRole('button', { name: 'Set bookmark' }).click();
  const saved = await (await bookmark).json();
  expect(saved.reading.positions['after-the-show']).toBe('street');
  expect(bodies).toHaveLength(1);
  await expect(page).toHaveURL(/#read\/library\/after-the-show$/);
  await page.reload();
  await expect(street.locator('..')).toBeFocused();
  expect(bodies).toHaveLength(2);
});

fixtureTest('a quick chat leaves space beside the passage and keeps its draft on Home', async ({ page, fixtureURL }) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await page.goto(fixtureURL + '/#read/library/riverside-kiosk');
  const passage = page.locator('.reader-scroll');
  await expect(page.locator('.reader-prose').first()).toBeVisible();
  const tools = page.getByRole('group', { name: 'Reading tools' });
  const home = page.getByRole('link', { name: 'Home', exact: true });
  await passage.evaluate(el => { el.scrollTop = el.scrollHeight / 2; });
  await expect(page.locator('.reader-library')).toBeInViewport();
  await expect(home).toBeInViewport();
  const top = await passage.evaluate(el => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  await expect(tools.getByRole('button')).toHaveCount(2);
  const chat = page.locator('#new-quick-chat');
  await chat.press('Enter');
  const panel = page.locator('.quick-window:visible');
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/#read\//);
  await expect.poll(async () => {
    const box = await passage.boundingBox();
    return box.y + box.height;
  }).toBeGreaterThan((await panel.boundingBox()).y + 100);
  const prose = await page.locator('.reader-prose').first().boundingBox();
  expect(prose.x + prose.width).toBeLessThan((await panel.boundingBox()).x);
  expect(await passage.evaluate(el => el.scrollTop)).toBe(top);
  await panel.locator('textarea').fill('报刊亭是什么？');
  await home.press('Enter');
  await expect(home).toHaveAttribute('aria-current', 'page');
  await expect(panel.locator('textarea')).toHaveValue('报刊亭是什么？');
  await page.goBack();
  await expect(passage).toBeVisible();
  await expect(page.locator('.quick-tab')).toHaveCount(1);
  await expect(panel.locator('textarea')).toHaveValue('报刊亭是什么？');
  await page.setViewportSize({ width: 390, height: 844 });
  await home.click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#wall-title')).toBeVisible();
  await page.locator('.quick-tab').click();
  await expect(panel.locator('textarea')).toHaveValue('报刊亭是什么？');

  await home.click();
  await page.locator('#tutor-toggle').click();
  await page.locator('#tutor-draft').fill('How do I say this?');
  await home.click();
  await page.locator('#new-quick-chat').click();
  await page.addStyleTag({ content: ':root { font-size: 150% }' });
  await expect(page.locator('#quick-overflow-toggle')).toBeVisible();
  const tab = page.locator('#quick-shelf .quick-tab');
  expect((await tab.boundingBox()).width).toBeGreaterThanOrEqual(44);
  await tab.click();
  await expect(panel).toBeHidden();
  await expect(home).toBeInViewport();
});

fixtureTest('the margin and All questions keep their own drafts and the passage link', { tag: '@chrome-phone' },
  async ({ page, fixtureURL, isMobile }) => {
    await page.goto(fixtureURL + '/#read/library/after-the-show');
    const broad = page.locator('#tutor-draft');
    const margin = page.locator('.an-input');
    const close = page.locator('#tutor-back');
    const ask = page.locator('#tutor-toggle');
    const log = page.locator('#tutor-history');
    const marker = page.locator('.reader-passage .an-marker:visible').first();
    await expect(page.locator('.reader-prose').first()).toBeVisible();
    await ask.click();
    await broad.fill('Why is everyone waiting?');
    await close.click();
    const shortcut = page.getByRole('button', { name: 'Look up 散场', exact: true });
    await shortcut.press('Enter');
    await page.locator('.an-with-note').click();
    await margin.fill('A note I am still writing');
    await page.keyboard.press('Escape');
    await shortcut.press('Enter');
    await expect(page.locator('.an-gloss')).not.toHaveText('Looking up…');
    await page.locator('.an-compose').click();
    await margin.fill('What does 散场 mean here?');
    await page.locator('.an-form .an-ask').click();
    await expect(page.locator('.an-entry')).toHaveCount(2);
    await margin.fill('Could I say it after a play?');
    const all = page.locator('.an-all-questions');
    if (isMobile) await all.tap();
    else await all.press('Enter');
    await expect(broad).toHaveValue('Why is everyone waiting?');
    await expect(log).toContainText('What does 散场 mean here?');
    await broad.press('Enter');
    await expect(log.locator('.message')).toHaveCount(4);
    await close.click();
    await marker.click();
    await expect(margin).toHaveValue('Could I say it after a play?');
    await page.keyboard.press('Escape');
    await ask.click();
    await expect(log).toContainText('Why is everyone waiting?');
    await expect(log).not.toContainText('Why 什么人');
    await log.getByRole('link', { name: /散场/ }).first().click();
    await expect(margin).toHaveValue('Could I say it after a play?');
    await expect(page.locator('.an-entry')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await shortcut.press('Enter');
    await page.locator('.an-with-note').click();
    await expect(margin).toHaveValue('A note I am still writing');
  });

fixtureTest('Library keeps a short first view and clears a run of readings in place', { tag: '@chrome-phone' },
  async ({ page, request, fixtureURL, isMobile }, info) => {
    const titles = '雨后的老街 春日散步 青岛的海风 小城的早市 山里的茶园 末班车 从上海到杭州 海边的家 走进故宫 城市的声音 一碗牛肉面 剧场里的夏天 一路向北 十年后的书店 清晨的公园 上海的春天 桂花开了 小巷里的理发店 图书馆的一天 过年的味道 看海的人 候鸟的旅行 北京的胡同 看一场京剧 我家的阳台 今天吃什么 胡同里的猫 地铁上的故事 远方的朋友 夜市里的小吃 回乡的路 纸上的春天 茶馆里的午后 沿着西湖慢慢走 一个人的火车旅行 今天的菜市场 为什么年轻人喜欢在周末去山里徒步'.split(' ');
    for (const [index, title] of titles.entries()) {
      const response = await request.post(fixtureURL + '/api/action', { data: {
        id: crypto.randomUUID(), type: 'importReading', url: 'https://example.org/story/' + index,
        pastedText: title + '\n每天早上，我们都到这儿来。\n附近有一家很小的书店，店里养了一只猫。',
      } });
      await expect(response).toBeOK();
    }
    await page.goto(fixtureURL + '/#library');
    const checks = page.locator('#library-readings').getByRole('checkbox');
    const activate = control => isMobile ? control.tap() : control.press('Enter');
    const select = async control => {
      await control.evaluate(el => el.scrollIntoView({ block: 'center' }));
      if (isMobile) await control.tap();
      else await control.press('Space');
    };
    const shot = name => page.screenshot({ path: info.outputPath('library-' + name + '.png'), scale: 'css' });
    await expect(checks).toHaveCount(5);
    await expect(checks.first()).toHaveAccessibleName('Select 河边的报刊亭');
    await shot('next');
    await activate(page.getByRole('button', { name: 'All', exact: true }));
    await expect(checks).toHaveCount(40);
    await shot('all');
    const neighbor = await checks.nth(20).getAttribute('id');
    await checks.nth(10).evaluate(el => el.scrollIntoView({ block: 'center' }));
    const top = (await checks.nth(10).boundingBox()).y;
    await select(checks.nth(10));
    expect((await checks.nth(10).boundingBox()).y).toBe(top);
    for (let i = 11; i < 20; i++) await select(checks.nth(i));
    await expect(page.locator('#library-count')).toHaveText('10 selected');
    await shot('selection');
    const move = page.locator('#library-move');
    if (!isMobile) {
      await checks.nth(19).press('Enter');
      await expect(move).toBeFocused();
    }
    await activate(move);
    await expect(checks).toHaveCount(30);
    await expect(page.locator('#' + neighbor)).toBeFocused();
    await expect(page.locator('#' + neighbor)).toBeInViewport();
    await page.reload();
    await activate(page.getByRole('button', { name: 'Archived', exact: true }));
    await expect(checks).toHaveCount(10);
    const firstArchived = page.locator('#library-readings a').first();
    await activate(firstArchived);
    await expect(page.locator('.reader-disposition')).toHaveText('Archived');
    await shot('archived-reader');
    await activate(page.locator('.reader-library'));
    await expect(page.locator('#library-views [value=archived]')).toHaveAttribute('aria-pressed', 'true');
    await select(checks.first());
    await expect(move).toHaveText('Restore');
    await activate(move);
    await expect(checks).toHaveCount(9);
    await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
    await select(checks.first());
    await shot('enlarged');
    await activate(page.locator('#library-delete'));
    await expect(page.locator('#library-cancel')).toBeFocused();
    await shot('confirmation');
    await page.keyboard.press('Escape');
    await expect(checks.first()).toBeChecked();
    await activate(page.locator('#library-delete'));
    await activate(page.locator('#library-confirm-delete'));
    await expect(checks).toHaveCount(8);
    await expect(checks.first()).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
