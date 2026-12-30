import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';
import { mockHistory, waitForBookmark } from './history-fixture.mjs';

test('History sits beside Stash and follows the compact offers as Home narrows', async ({ page, fixtureSnapshot, fixtureURL }, info) => {
  const response = await page.request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'capture', captureKind: 'question', text: 'How do I suggest another day?',
  } });
  await expect(response).toBeOK();
  // The fixture replays its week in seconds. Spread it over local days for the return view.
  const state = await fixtureSnapshot();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  for (const piece of state.saved) piece.savedAt = yesterday.toISOString();
  await mockHistory(page, state);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  await expect(page.locator('#history-entries h3')).toHaveText(['Today', 'Yesterday']);
  await page.screenshot({ path: info.outputPath('return.png') });
  const home = page.getByRole('region', { name: 'Mandarin journal' });
  const practice = home.getByRole('link', { name: /^Practice / });
  const read = home.locator('#wall-read');
  const chatRoom = home.locator('a[href="#chat"]');
  const scrapbook = home.getByRole('link', { name: 'Scrapbook', exact: true });
  await expect(practice).toHaveAttribute('href', '#practice');
  await expect(read).toHaveAttribute('href', /^#read\//);
  await expect(chatRoom).toHaveCount(0);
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
  await expect(home.locator('.history-preview [data-reading-preview]')).not.toBeEmpty();
  const bookmark = waitForBookmark(page);
  await home.locator('.history-preview').getByRole('link', { name: 'Continue reading' }).click();
  await expect(page.locator('.reader-scroll')).toBeVisible();
  await bookmark;
});

test('a word without another source can be read in History without leaving Stash', async ({ page, fixtureSnapshot, fixtureURL }) => {
  const state = await fixtureSnapshot();
  for (const piece of state.saved) piece.savedAt = '2020-01-01T00:00:00Z';
  state.saved.push({ kind: 'Word', id: 'standalone', title: '散步', detail: 'sànbù · take a walk',
    word: { pinyin: 'sànbù', meaning: 'take a walk' }, savedAt: new Date().toISOString() });
  await mockHistory(page, state);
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
  await expect(page.locator('.history-entry:focus, .history-words li:focus')).toContainText('我昨天有去超市');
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
  await expect(page.locator('#capture-image')).toBeVisible();
  await expectHomeFits(page, frame);
  await page.locator('#word-text').fill('On the train');
  await page.screenshot({ path: info.outputPath('photo.png') });
  await page.locator('#stash-back').click();
  await expect(page.locator('#stash-photo')).toBeFocused();
  await expectHomeFits(page, frame);
  await page.locator('#stash-photo').press('Enter');
  await expect(page.locator('#word-text')).toHaveValue('On the train');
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
    await expect(saved).toBeFocused();
    await expect(saved).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.history-preview a')).toHaveCount(0);
    await expect(input).toHaveValue('明天怎么样？');
  });
});

test('expanded History keeps focus and place across updates and navigation', async ({ page, fixtureSnapshot, fixtureURL }, info) => {
  const state = await fixtureSnapshot();
  const old = new Date();
  old.setDate(old.getDate() - 8);
  const title = '在河边的报刊亭等朋友的时候，忽然想起来上一次来看报纸已经是很久以前的事了。';
  state.reading.documents.find(doc => doc.id === 'riverside-kiosk').title = title;
  for (let i = 0; i < 24; i++) {
    state.saved.push({ kind: 'Note', id: 'saved-' + i, title: 'A line from a friend ' + i,
      detail: '我们改天再去吧。', savedAt: old.toISOString(),
      reference: { kind: 'reading', id: 'riverside-kiosk/opening' } });
  }
  state.undatedQuestions = { tutor: true, chat: true };
  state.undatedChatIds = [state.activeThreadId];
  const update = Promise.withResolvers();
  const waiting = state.saved.at(-1);
  waiting.triage = { status: 'pending' };
  const response = await mockHistory(page, state, () => update.promise);
  // A reader visit saves a position. Keep the synthetic long title in that
  // response too, so the rows above the return link stay the same height.
  await page.route('**/api/action', route => route.request().postDataJSON().type === 'readingPosition'
    ? route.fulfill({ json: response() }) : route.continue());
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
  await expect(page.locator('#history-undated a:visible')).toHaveCount(1);
  await expect(page.locator('#history-undated').getByRole('button', { name: /chats/i })).toHaveAttribute('aria-expanded', 'false');
  waiting.triage = { status: 'failed' };
  // Change a visible note. The earliest word may be inside a closed day.
  state.saved.find(item => item.id === 'saved-0').title = 'Background update';
  update.resolve();
  await expect(page.locator('#history-entries')).toContainText('Background update');
  await expect(entry).toBeFocused();
  await entry.press('Enter');
  await expect(page.locator('.history-preview')).toContainText('我们改天再去吧。');
  const source = page.locator('.history-preview a');
  await source.focus();
  const top = await page.evaluate(() => scrollY);
  const offset = (await source.boundingBox()).y;
  await source.press('Enter');
  await expect(page.locator('.reader-scroll')).toBeVisible();
  await page.goBack();
  await expect(entry).toHaveAttribute('aria-expanded', 'true');
  await expect(source).toBeFocused();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(top, 0);
  expect((await source.boundingBox()).y).toBeCloseTo(offset, 0);
});

const middayTest = test.extend({ fixtureDeck: 'midday', timezoneId: 'UTC' });
for (const order of ['above', 'below']) {
  middayTest(`daily words keep the exact link, place and draft through a new save and a passage visit (words ${order} chats)`,
  { tag: '@chrome-phone' }, async ({ page, fixtureSnapshot, fixtureURL, isMobile }, info) => {
    const response = await page.request.post(fixtureURL + '/api/action', { data: {
      type: 'captureReading', id: crypto.randomUUID(), note: 'When the audience leaves',
      anchor: { surface: 'read', ownerId: 'after-the-show', startId: 'opening', endId: 'opening',
        startOffset: 3, endOffset: 5, quote: '散场' },
    } });
    await expect(response).toBeOK();
    const state = await fixtureSnapshot();
    const passage = state.annotationThreads.at(-1);
    const noon = new Date(passage.capturedAt);
    await page.clock.setFixedTime(noon);
    const when = noon.getTime() + (order === 'above' ? 1 : -1) * 3_600_000;
    const words = [
      ['改天', 'gǎitiān', 'another day'], ['顺便', 'shùnbiàn', 'while you’re at it'],
      ['凑巧', 'còuqiǎo', 'by coincidence'], ['来得及', 'láidejí', 'have time to spare'],
      ['撑开', 'chēngkāi', 'open out'], ['折回去', 'zhé huíqù', 'turn back'],
      ['正好', 'zhènghǎo', 'just right'], ['敲门', 'qiāomén', 'knock on the door'],
      ['难怪', 'nánguài', 'no wonder'], ['认领', 'rènlǐng', 'claim'],
      ['闷', 'mēn', 'stuffy'], ['散步', 'sànbù', 'take a walk'],
      ['附近', 'fùjìn', 'nearby'], ['不过', 'búguò', 'however'],
      ['走廊', 'zǒuláng', 'corridor'], ['窗台', 'chuāngtái', 'windowsill'],
      ['一群', 'yì qún', 'a group'], ['随手', 'suíshǒu', 'in passing'],
      ['钥匙', 'yàoshi', 'key'], ['雨伞', 'yǔsǎn', 'umbrella'],
      ['门口', 'ménkǒu', 'doorway'], ['干脆', 'gāncuì', 'simply'],
      ['一会儿', 'yíhuìr', 'a little while'], ['借', 'jiè', 'borrow'],
    ];
    for (const item of state.saved) item.savedAt = new Date(when - 86400000).toISOString();
    passage.capturedAt = new Date(when + 5000).toISOString();
    for (const [i, [title, pinyin, meaning]] of words.entries()) {
      state.saved.push({ kind: 'Word', id: 'day-' + i, title, word: { pinyin, meaning },
        savedAt: new Date(when + (24 - i) * 1000).toISOString(),
        source: i === 2 ? '凑巧在车站遇见了老朋友。' : '' });
    }
    const pending = { id: 'pending', kind: 'Note', title: 'Waiting', triage: { status: 'pending' } };
    state.saved.push(pending);
    const growth = Promise.withResolvers();
    const update = Promise.withResolvers();
    let refresh = 0;
    await mockHistory(page, state, () => ++refresh === 1 ? growth.promise : update.promise);
    if (!isMobile) await page.setViewportSize({ width: 1280, height: 920 });
    await page.goto(fixtureURL);
    const row = page.getByRole('button', { name: /Saved.*改天.*25 words/ });
    await expect(row).toBeVisible();
    const first = page.locator('.history-entry').filter({ hasText: /Chatted|25 words/ }).first();
    await expect(first).toContainText(order === 'above' ? '25 words' : 'Chatted');
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    if (!isMobile) await page.screenshot({ path: info.outputPath('words-closed.png') });
    if (isMobile) await row.tap();
    else await row.press('Enter');
    const list = page.locator('.history-words');
    await expect(list.getByRole('listitem')).toHaveCount(25);
    await expect(list).toContainText('sànchǎng · The show ends');
    await expect(list).toContainText('When the audience leaves');
    await expect(list).toContainText('凑巧在车站');
    if (isMobile) await page.locator('#history-title').evaluate(el => el.scrollIntoView({ block: 'start' }));
    else await page.setViewportSize({ width: 1280, height: 1600 });
    await page.screenshot({ path: info.outputPath(isMobile ? 'words-phone.png' : 'words-open.png'), scale: 'css' });
    if (!isMobile) await page.setViewportSize({ width: 1280, height: 920 });
    await page.locator('#stash-word').click();
    const field = page.locator('#word-text');
    await field.fill('难得');
    const passageLink = list.getByRole('link', { name: 'Open passage · 散场' });
    await passageLink.focus();
    await passageLink.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const scroll = await page.evaluate(() => scrollY);
    // Only the dictionary judgment changes on this ordinary progress refresh.
    state.historyWords['annotation:' + passage.id] = { pinyin: 'sàn chǎng', meaning: 'disperse after a performance' };
    growth.resolve();
    await expect(list).toContainText('sàn chǎng · disperse after a performance');
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    await expect(passageLink).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBeCloseTo(scroll, 0);
    const y = (await passageLink.boundingBox()).y;
    pending.triage.status = 'failed';
    state.saved.push({ kind: 'Word', id: 'extra', title: '下次', word: { pinyin: 'xiàcì', meaning: 'next time' },
      savedAt: new Date(when + 30000).toISOString() });
    update.resolve();
    await expect(list.getByRole('listitem')).toHaveCount(26);
    await expect(passageLink).toBeFocused();
    expect((await passageLink.boundingBox()).y).toBeCloseTo(y, 0);
    if (isMobile) await passageLink.tap();
    else await passageLink.press('Enter');
    // Back during the loading placeholder cancels the visit.
    await expect(page.getByRole('dialog', { name: 'Saved passage' })).toContainText('散场');
    await expect(page).toHaveURL(/#read\/annotation\//);
    await page.goBack();
    // The opening visit can refresh the Read row after Back, replacing
    // the list. Check the final focus and position after that render.
    await expect(page.locator('#wall-read .offer')).toHaveText('散场以后');
    await expect(passageLink).toBeFocused();
    await expect(field).toHaveValue('难得');
    await expect.poll(() => passageLink.evaluate(el => el.getBoundingClientRect().y)).toBeCloseTo(y, 0);
    await page.addStyleTag({ content: ':root { font-size: 150% }' });
    await expectHomeFits(page);
    await page.screenshot({ path: info.outputPath('words-large.png'), scale: 'css' });
    await passageLink.press('Escape');
    await expect(page.getByRole('button', { name: /Saved.*26 words/ })).toBeFocused();
  });
}
