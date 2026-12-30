import { expect } from '@playwright/test';
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { fixtureTest as test } from './isolated-fixture.mjs';

const focus = { x: .08, y: .12, width: .42, height: .38 };

async function photo(page, base, width, height) {
  const [color, label, detail] = width === 1600 ? ['#165452', '本月预算', '¥ 2,500']
    : width === 600 ? ['#832c23', '今日菜单', '饺子   ¥ 18']
    : width === 450 ? ['#1b4882', '高铁', '08:15'] : ['#b33919', '茶', ''];
  const sign = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300">
    <rect width="600" height="300" fill="${color}"/>
    <rect x="15" y="15" width="570" height="270" rx="12" stroke="white" stroke-width="3" fill="none"/>
    <g fill="white" font-family="sans-serif">
      <text x="69" y="124" font-size="54">${label}</text>
      <text x="69" y="230" font-size="72">${detail}</text>
    </g></svg>`;
  const data = await sharp(Buffer.from(sign)).resize(width, height, { fit: 'contain', background: color }).jpeg().toBuffer();
  const upload = await page.request.post(base + '/api/attachments', { data, headers: { 'content-type': 'image/jpeg' } });
  await expect(upload).toBeOK();
  return (await upload.json()).attachmentId;
}

async function send(page, base, action) {
  const id = crypto.randomUUID();
  await expect(await page.request.post(base + '/api/action', { data: { id, ...action } })).toBeOK();
  return id;
}

async function checkMark(container) {
  const image = container.locator('img');
  const mark = container.locator('.photo-mark');
  await expect(mark).toBeVisible();
  const bounds = await image.boundingBox();
  const area = await mark.boundingBox();
  expect(area.x - bounds.x).toBeCloseTo(bounds.width * focus.x, 0);
  expect(area.y - bounds.y).toBeCloseTo(bounds.height * focus.y, 0);
  expect(area.width).toBeCloseTo(bounds.width * focus.width, 0);
  expect(area.height).toBeCloseTo(bounds.height * focus.height, 0);
}

test('History opens the original with its mark and keeps Stash and keyboard position',
  { tag: ['@chrome-phone', '@webkit-phone'] }, async ({ page, fixtureURL, isMobile }, info) => {
    const keep = { type: 'capture', captureKind: 'photo', captureIntent: 'keep', focus };
    await send(page, fixtureURL, { ...keep, text: 'Small stamp', attachmentId: await photo(page, fixtureURL, 60, 40) });
    await send(page, fixtureURL, { ...keep, text: 'Train times', attachmentId: await photo(page, fixtureURL, 450, 1500) });
    const threadId = await send(page, fixtureURL, { type: 'newThread', title: 'New chat', quick: true });
    await send(page, fixtureURL, { type: 'chat', threadId, target: 'thread', source: 'New chat', expectedLastTurnId: null,
      message: 'What is on the menu?', attachmentId: await photo(page, fixtureURL, 600, 450) });
    await send(page, fixtureURL, { type: 'closeQuickChat', threadId });
    const question = 'What does 本月预算 mean?';
    await send(page, fixtureURL, { ...keep, captureIntent: 'custom', question, text: 'At work',
      attachmentId: await photo(page, fixtureURL, 1600, 600) });

    const originals = [];
    page.on('request', r => { if (/\/api\/attachments\/[a-f0-9]+$/.test(r.url())) originals.push(r.url()); });
    await page.goto(fixtureURL);
    const row = text => page.locator('.history-entry').filter({ hasText: text });
    for (const text of [question, 'menu', 'Train times', 'Small stamp']) {
      const image = row(text).locator('img');
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
      expect(await image.evaluate(img => Math.max(img.naturalWidth, img.naturalHeight))).toBeLessThanOrEqual(128);
    }
    expect(originals).toEqual([]);
    const preview = page.locator('.history-photo');
    const capture = async name => {
      if (isMobile && name !== 'viewer') await page.locator('#history-title').evaluate(el => el.scrollIntoView());
      await page.screenshot({ path: info.outputPath(name + '.png'), scale: 'css' });
    };
    await capture('closed');
    const original = Promise.withResolvers();
    await page.route(/\/api\/attachments\/[a-f0-9]+$/, async route => {
      await original.promise;
      await route.continue();
    }, { times: 1 });
    await row(question).click();
    await expect(preview).toBeDisabled();
    const reserved = await preview.boundingBox();
    original.resolve();
    await checkMark(preview);
    expect((await preview.boundingBox()).height).toBeCloseTo(reserved.height, 0);
    await capture('open');
    await row(question).click();
    await page.addStyleTag({ content: ':root { font-size: 135% }' });
    await page.locator('#stash-phrase').click();
    const draft = page.locator('#word-text');
    await draft.fill('My unfinished note');
    for (const text of ['Small stamp', 'Train times', question]) {
      if (isMobile) await row(text).tap();
      else await row(text).press('Enter');
      // The previous photo stays visible while the next save loads.
      await expect(row(text)).toHaveAttribute('aria-expanded', 'true');
      await expect(preview).toHaveAttribute('data-history-key', await row(text).getAttribute('data-history-key'));
      await checkMark(preview);
      const picture = await preview.locator('img').boundingBox();
      const panel = await preview.boundingBox();
      expect(picture.x + picture.width).toBeLessThanOrEqual(panel.x + panel.width + 1);
    }
    await capture('enlarged');
    await expect(preview).toHaveAccessibleName(/本月预算.*View full size/);
    await preview.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const scroll = () => page.evaluate(() => scrollY);
    const top = await scroll();
    if (isMobile) await preview.tap();
    else await preview.press('Enter');
    const dialog = page.getByRole('dialog', { name: /本月预算/ });
    await checkMark(dialog);
    await capture('viewer');
    await dialog.getByRole('button', { name: 'Actual size' }).click();
    expect((await dialog.locator('img').boundingBox()).width).toBe(1600);
    await checkMark(dialog);
    if (isMobile) await dialog.getByRole('button', { name: 'Close' }).tap();
    else {
      await page.keyboard.press('Tab');
      const stage = dialog.getByRole('region');
      await expect(stage).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => stage.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
      await page.keyboard.press('Escape');
    }
    await expect(dialog).toHaveCount(0);
    await expect(preview).toBeFocused();
    await expect(row(question)).toHaveAttribute('aria-expanded', 'true');
    await expect(draft).toHaveValue('My unfinished note');
    await expect.poll(scroll).toBeCloseTo(top, 0);
    await page.getByRole('link', { name: 'Reopen question' }).click();
    await expect(page.locator('#tutor-history .selected-exchange')).toContainText(question);
  });

test('a page of photos waits for visibility, not for bytes, and missing photos keep their captions',
  async ({ page, fixtureURL }, info) => {
    for (let i = 0; i < 15; i++) {
      const attachmentId = await photo(page, fixtureURL, 1200 + i, 800);
      await send(page, fixtureURL, { type: 'capture', captureKind: 'photo', captureIntent: 'keep',
        text: 'Photo number ' + i, attachmentId });
    }
    const gate = Promise.withResolvers();
    const requests = [];
    await page.route('**/api/attachments/**', async route => {
      requests.push(route.request().url());
      await gate.promise;
      await route.continue();
    });
    await page.goto(fixtureURL);
    const rows = page.locator('.history-entry');
    await expect(rows).toHaveCount(15);
    await expect(rows.first()).toContainText('Photo number');
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    const positions = () => rows.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
    const before = await positions();
    gate.resolve();
    const visible = page.locator('.history-thumbnail').filter({ visible: true });
    await expect.poll(() => visible.evaluateAll(images => images.filter(img =>
      img.getBoundingClientRect().top < innerHeight && !img.naturalWidth).length)).toBe(0);
    expect(requests.length).toBeLessThan(15);
    expect(requests.every(url => url.endsWith('?thumbnail'))).toBe(true);
    expect(await positions()).toEqual(before);
    const sizes = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(r => r.name.includes('/api/attachments/')).map(r => r.encodedBodySize));
    await writeFile(info.outputPath('thumbnail-bytes.json'), JSON.stringify(sizes));

    await page.route('**/api/attachments/**', route => route.fulfill({ status: 404 }));
    await page.reload();
    await expect(rows.first().locator('img')).toHaveCSS('visibility', 'hidden');
    await rows.first().click();
    await expect(page.locator('.history-preview')).toContainText('Photo unavailable');
    await expect(rows.first()).toContainText('Photo number');
    await expect(page.locator('.history-preview a')).toHaveCount(0);
  });
