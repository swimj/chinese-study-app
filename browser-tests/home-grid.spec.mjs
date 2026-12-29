import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('History sits beside Stash and follows the compact offers as Home narrows', async ({ page, fixtureURL }, info) => {
  const response = await page.request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'capture', captureKind: 'question', text: 'How do I suggest another day?',
  } });
  await expect(response).toBeOK();
  // The fixture replays its week in seconds. Spread it over local days for the return view.
  await page.route('**/api/state', async route => {
    const state = await (await route.fetch()).json();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    for (const piece of state.saved) piece.savedAt = yesterday.toISOString();
    await route.fulfill({ json: state });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  await expect(page.locator('#history-entries h3')).toHaveText(['Today', 'Yesterday']);
  await page.screenshot({ path: info.outputPath('return.png') });
  const home = page.getByRole('region', { name: 'Mandarin journal' });
  const practice = home.getByRole('link', { name: /^Practice / });
  const read = home.locator('#wall-read');
  const talk = home.getByRole('link', { name: 'Talk', exact: true });
  const scrapbook = home.getByRole('link', { name: 'Scrapbook', exact: true });
  await expect(practice).toHaveAttribute('href', '#practice');
  await expect(read).toHaveAttribute('href', /^#read\//);
  await expect(talk).toHaveCount(0);
  await expect(scrapbook).toHaveCount(0);
  await expect(home.getByRole('heading', { name: 'History' })).toBeVisible();

  const columns = () => home.locator('.home-grid').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(columns).toBe(2);
  const box = selector => home.locator(selector).boundingBox();
  const capture = await box('.capture');
  const history = await box('#home-history');
  const ticket = await box('#wall-practice');
  const reading = await box('.home-room--read');
  expect(ticket.y).toBeGreaterThan(capture.y + capture.height);
  expect(reading.y).toBeGreaterThan(ticket.y);
  expect(history.x).toBeGreaterThan(capture.x + capture.width);
  expect(history.y).toBeLessThan(ticket.y);
  expect((await box('#history-title')).y).toBeCloseTo((await box('#word-heading')).y, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(columns).toBe(1);
  await page.screenshot({ path: info.outputPath('phone.png'), fullPage: true });
  expect((await box('.home-room--read')).y).toBeGreaterThan((await box('#wall-practice')).y);
  await page.setViewportSize({ width: 320, height: 680 });
  await expect.poll(columns).toBe(1);

  await home.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await home.locator('.history-entry[data-history-key^="#read/"]').first().click();
  await expect(home.locator('.history-preview p')).not.toBeEmpty();
  await home.locator('.history-preview a').click();
  await expect(page.locator('.reader-scroll')).toBeVisible();
});

test('a word without another source can be read in History without leaving Stash', async ({ page, fixtureURL }) => {
  await page.route('**/api/state', async route => {
    const state = await (await route.fetch()).json();
    state.saved.push({ kind: 'Word', id: 'standalone', title: '散步', detail: 'sànbù · take a walk',
      word: { pinyin: 'sànbù', meaning: 'take a walk' }, savedAt: new Date().toISOString() });
    await route.fulfill({ json: state });
  });
  await page.goto(fixtureURL);
  await page.locator('#stash-word').click();
  const field = page.locator('#word-text');
  await field.fill('改天');
  await page.locator('.history-entry').filter({ hasText: '散步' }).press('Enter');
  await expect(page.locator('.history-preview')).toHaveText('sànbù · take a walk');
  await expect(page.locator('.history-preview a')).toHaveCount(0);
  await expect(field).toHaveValue('改天');
});

test('narrow or short windows scroll the page for long Stash flows', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('我昨天有去超市');
  await page.locator('#capture-submit').click();
  await expect(page.locator('#stash-suggestion')).toBeVisible();
  for (const [width, height] of [[1023, 768], [1440, 767]]) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(height);
    const overflow = await page.locator('.capture-body').evaluate(body => body.scrollHeight - body.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});

async function expectHomeFits(page, initialFrame) {
  const frame = await page.locator('.capture').evaluate(el => {
    const { x, y, width } = el.getBoundingClientRect();
    return { x, top: y + scrollY, width };
  });
  if (initialFrame) expect(frame).toEqual(initialFrame);
  expect(await page.locator('.capture-body').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  return frame;
}

test('Stash holds its place through keyboard choices, guided replies and a receipt', async ({ page, fixtureURL }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  const frame = await expectHomeFits(page);
  await page.screenshot({ path: info.outputPath('home.png') });

  const back = page.locator('#stash-back');
  for (const kind of ['word', 'question', 'anything']) {
    const choice = page.locator('#stash-' + kind);
    await choice.press('Enter');
    await expect(page.locator('#word-text')).toBeFocused();
    await expectHomeFits(page, frame);
    if (kind === 'anything') {
      await page.locator('#word-text').fill('竟然');
      await page.locator('#word-next').click();
      await expect(page.locator('#word-context')).toBeFocused();
      await expectHomeFits(page, frame);
      await back.click();
      await page.locator('#word-text').clear();
    }
    await back.click();
    await expect(choice).toBeFocused();
    await expectHomeFits(page, frame);
  }

  await page.locator('#stash-phrase').press('Enter');
  await page.locator('#word-text').fill('我昨天有去超市');
  await expectHomeFits(page, frame);
  await page.locator('#capture-submit').click();
  await expect(page.locator('#stash-suggestion')).toBeVisible();
  await expectHomeFits(page, frame);
  await page.screenshot({ path: info.outputPath('guide.png') });
  await page.getByText('Check my understanding').click();
  await expect(page.locator('#stash-response')).toBeFocused();
  await expectHomeFits(page, frame);
  await back.click();
  await expect(page.locator('#stash-actions')).toBeVisible();
  await expectHomeFits(page, frame);
  await back.click();
  await expectHomeFits(page, frame);
  await page.locator('#stash-keep').click();
  const receipt = page.locator('#stash-receipt a');
  await expect(receipt).toBeVisible();
  await expect(page.locator('#tutor')).toBeHidden();
  await expectHomeFits(page, frame);
  await back.click();
  await expect(page.locator('#stash-phrase')).toBeFocused();
  await expectHomeFits(page, frame);
  await receipt.click();
  await expect(page.locator('.scrap:focus')).toContainText('我昨天有去超市');
});

test('a tall photo and actions stay in the page flow with enlarged text', async ({ page, fixtureURL }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  const frame = await expectHomeFits(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#stash-photo').press('Enter');
  await (await chooser).setFiles('test/river-postcard.jpg');
  await expect(page.locator('.photo-point')).toBeVisible();
  await expectHomeFits(page, frame);
  await page.locator('.photo-point').press('Enter');
  await expect(page.locator('.photo-mark')).toBeVisible();
  await page.screenshot({ path: info.outputPath('photo.png') });
  await page.locator('#stash-back').click();
  await expect(page.locator('#stash-photo')).toBeFocused();
  await expectHomeFits(page, frame);
  await page.locator('#stash-photo').press('Enter');
  await expect(page.locator('.photo-mark')).toBeVisible();
  await expectHomeFits(page, frame);

  await page.addStyleTag({ content: ':root { font-size: 150% }' });
  await page.locator('#capture-submit').focus();
  await expect(page.locator('#capture-submit')).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.capture-body').evaluate(body => body.scrollTop)).toBe(0);
  await expectHomeFits(page);
  await page.screenshot({ path: info.outputPath('photo-actions.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectHomeFits(page);
});

test.describe('first visit', () => {
  test.use({ fixtureDeck: 'first-visit' });
  test('the first quiet save opens the record and returns to the next draft', async ({ page, fixtureURL }, info) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(fixtureURL);
    await expect(page.locator('#home-welcome')).toBeVisible();
    await expect(page.locator('#history-title')).toBeHidden();
    await page.screenshot({ path: info.outputPath('first-visit.png') });
    await page.locator('#stash-phrase').press('Enter');
    const input = page.locator('#word-text');
    await input.fill('我们改天再去吧。');
    await page.locator('#stash-keep').press('Enter');
    const saved = page.locator('.history-entry');
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText('我们改天再去吧。');
    await expect(page.locator('#home-welcome')).toBeHidden();
    await input.fill('明天怎么样？');
    await saved.press('Enter');
    await page.locator('.history-preview a').press('Enter');
    await expect(page.locator('.scrap:focus')).toContainText('我们改天再去吧。');
    await page.goBack();
    await expect(saved).toBeFocused();
    await expect(input).toHaveValue('明天怎么样？');
  });
});

test('expanded History keeps focus and place across updates and navigation', async ({ page, fixtureURL }, info) => {
  const state = await (await page.request.get(fixtureURL + '/api/state')).json();
  const old = new Date();
  old.setDate(old.getDate() - 8);
  const title = '在河边的报刊亭等朋友的时候，忽然想起来上一次来看报纸已经是很久以前的事了。';
  state.reading.documents.find(doc => doc.id === 'riverside-kiosk').title = title;
  for (let i = 0; i < 24; i++) {
    state.saved.push({ kind: 'Note', id: 'saved-' + i, title: 'A line from a friend ' + i,
      detail: '我们改天再去吧。', savedAt: old.toISOString() });
  }
  state.undatedQuestions = { tutor: true, chat: true };
  const update = Promise.withResolvers();
  const waiting = state.saved.at(-1);
  waiting.triage = { status: 'pending' };
  let first = true;
  await page.route('**/api/state', async route => {
    if (!first) await update.promise;
    first = false;
    await route.fulfill({ json: state });
  });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  await page.addStyleTag({ content: ':root { font-size: 150% }' });
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expectHomeFits(page);
    await page.screenshot({ path: info.outputPath('long-' + width + '.png'), fullPage: true });
  }
  const earlier = page.locator('#history-earlier');
  await earlier.press('Enter');
  const entry = page.locator('.history-entry').nth(15);
  await expect(entry).toBeFocused();
  await expect(entry).toBeInViewport();
  await expect(page.locator('#history-undated a')).toHaveCount(2);
  waiting.triage = { status: 'failed' };
  state.saved[0].title = 'Background update';
  update.resolve();
  await expect(page.locator('#history-entries')).toContainText('Background update');
  await expect(entry).toBeFocused();
  const top = await page.evaluate(() => scrollY);
  await entry.press('Enter');
  await page.locator('.history-preview a').press('Enter');
  await expect(page.locator('.scrap:focus')).toBeVisible();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(entry).toBeFocused();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(top, 0);
});
