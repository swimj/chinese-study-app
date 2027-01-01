import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';
import { mockHistory } from './history-fixture.mjs';

async function save(page, url, fields) {
  const id = crypto.randomUUID();
  const response = await page.request.post(url + '/api/action', { data: { id, ...fields } });
  await expect(response).toBeOK();
  return id;
}

test('Tutor links select the original, preserve a draft and close with Back', { tag: '@chrome-phone' }, async ({ page, fixtureSnapshot, fixtureURL, isMobile }, info) => {
  const original = 'How do I use 透透气?';
  const id = await save(page, fixtureURL, { type: 'capture', captureKind: 'question', text: original });
  const later = await save(page, fixtureURL, { type: 'capture', captureKind: 'anything', text: 'A fragment of an old song' });
  // Make the second question older than the first page without sending a
  // pageful of chat messages. Reload has to rebuild this far into History.
  const state = await fixtureSnapshot();
  state.historyExchanges.find(entry => entry.id === later).at = '2024-05-01T12:00:00Z';
  for (let i = 0; i < 18; i++) {
    state.saved.push({ id: 'extra-' + i, kind: 'Note', title: 'Earlier note ' + i,
      detail: '我来看看。', savedAt: '2024-05-02T12:00:00Z' });
  }
  await mockHistory(page, state);
  await page.goto(fixtureURL);
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  const draft = page.locator('#tutor-draft');
  const exchange = page.locator('#tutor-history .selected-exchange');
  const row = id => page.locator('.history-entry[data-history-key="#home/exchange/' + id + '"]');
  const reopen = page.getByRole('link', { name: 'Reopen question' });
  await row(id).press('Enter');
  await expect(page.locator('.history-preview p')).toContainText('透透气');
  await expect(page).toHaveURL(fixtureURL + '/');
  await expect(draft).toBeHidden();
  await reopen.press('Escape');
  await expect(row(id)).toBeFocused();
  await expect(row(id)).toHaveAttribute('aria-expanded', 'false');
  await row(id).click();
  await reopen.click();
  await expect(exchange).toContainText(original);
  if (!isMobile) {
    await expect(row(id)).toHaveAttribute('aria-current', 'true');
    await expect(reopen).toBeHidden();
    await expect(page.locator('#tutor-history .message:visible')).toHaveCount(2);
  }
  await expect(exchange).toBeInViewport();
  await expect(isMobile ? exchange : draft).toBeFocused();
  await expect(draft).toHaveAttribute('placeholder', 'Message tutor…');
  await page.screenshot({ path: info.outputPath('exchange.png') });
  await draft.fill('A draft for later');
  await page.goBack();
  await expect(draft).toBeHidden();
  await expect(row(id)).toBeFocused();
  await expect(row(later)).toHaveCount(0);
  await page.locator('#history-earlier').click();
  await row(later).click();
  await expect(row(id)).toHaveAttribute('aria-expanded', 'false');
  await reopen.focus();
  const top = await page.evaluate(() => window.scrollY);
  await reopen.press('Enter');
  await expect(exchange).toContainText('A fragment');
  await expect(isMobile ? exchange : draft).toBeFocused();
  await expect(draft).toHaveValue('A draft for later');
  await page.reload();
  await expect(exchange).toContainText('A fragment');
  await expect(draft).toHaveValue('A draft for later');
  await draft.fill('');
  await page.locator('#tutor-back').click();
  await expect(page).toHaveURL(fixtureURL + '/');
  await expect(row(later)).toBeFocused();
  await expect(row(later)).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(top, 0);
  await page.goForward();
  await expect(draft).toBeVisible();
  await expect(draft).toHaveAttribute('placeholder', /Reply about A fragment/);
});

test('Chat links find a later turn in a closed chat and keep both drafts', { tag: '@chrome-phone' }, async ({ page, fixtureURL }) => {
  const threadId = await save(page, fixtureURL, { type: 'newThread', title: 'New chat', quick: true });
  const send = { type: 'chat', threadId, target: 'thread', source: 'New chat' };
  const first = await save(page, fixtureURL, { ...send, message: '阳台上有什么鸟？', expectedLastTurnId: null });
  const detail = await (await page.request.get(fixtureURL + '/api/threads/' + threadId)).json();
  const message = '我还想在窗台上放一点鸟食。';
  const line = await save(page, fixtureURL, { ...send, message, expectedLastTurnId: detail.lastTurnId });
  await save(page, fixtureURL, { type: 'closeQuickChat', threadId });
  await page.goto(fixtureURL);
  await page.locator('#new-quick-chat').click();
  const original = page.locator('.quick-window:visible');
  const initial = await original.getAttribute('data-quick-window');
  await original.getByRole('textbox').fill('Original thread draft');
  await original.locator('.window-close').click();
  await page.locator('.history-entry[data-history-key="#chat/line/' + first + '"]').click();
  await page.getByRole('link', { name: 'Resume chat' }).click();
  const chat = page.locator('[data-quick-window="' + threadId + '"]');
  const marked = id => chat.locator('.quick-line.linked').filter({ has: page.locator('[data-annotation-block="' + id + '"]') });
  await expect(marked(first)).toBeFocused();
  await page.goto(fixtureURL + '/#chat/line/' + line);
  const selected = marked(line);
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAttribute('aria-current', 'location');
  await expect(selected).toContainText(message);
  await expect(selected).toBeInViewport();
  const draft = chat.getByRole('textbox');
  await expect(draft).toHaveValue('');
  await draft.fill('Another draft');
  await page.reload();
  await expect(selected).toBeFocused();
  await expect(draft).toHaveValue('Another draft');
  await page.goto(fixtureURL + '/#chat/thread/' + initial);
  await expect(page.locator('[data-quick-window="' + initial + '"] textarea')).toHaveValue('Original thread draft');
  await page.goto(fixtureURL + '/#chat/line/missing');
  await expect(page.locator('#error-message')).toContainText('could not be found');
  await expect(page.locator('#wall-title')).toBeVisible();
});

test.describe('older journals', () => {
  test.use({ fixtureDeck: 'old-chats' });

  test('undated chats and History resume in place, including a long mixed chat', { tag: '@chrome-phone' },
    async ({ page, fixtureURL, isMobile }, info) => {
      const activate = control => isMobile ? control.tap() : control.press('Enter');
      if (!isMobile) await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(fixtureURL + '/#chat');
      await expect(page).toHaveURL(fixtureURL + '/');
      await expect(page.locator('#new-quick-chat')).toBeEnabled();
      await expect(page.locator('.quick-tab')).toHaveCount(0);
      const toggle = page.locator('#history-undated button');
      await activate(toggle);
      const list = page.getByRole('list', { name: 'Undated chats' });
      await expect(list.getByRole('link')).toHaveText(['坐火车去上海', '周末的打算', '去菜市场']);
      await list.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: info.outputPath('undated-chats.png'), scale: 'css' });
      await activate(list.getByRole('link', { name: '坐火车去上海' }));
      const train = page.getByRole('region', { name: '坐火车去上海' });
      await expect(train.getByRole('log')).toContainText('买好了');
      await train.getByRole('textbox').fill('明天见！');
      await activate(train.locator('.window-close'));
      await expect(page).toHaveURL(fixtureURL + '/');
      await activate(page.locator('#stash-word'));
      await page.locator('#word-text').fill('水果');
      const row = page.locator('[data-history-key="#chat/line/morning"]');
      await activate(row);
      const resume = page.getByRole('link', { name: 'Resume chat' });
      await resume.evaluate(el => el.scrollIntoView({ block: 'center' }));
      const top = await page.evaluate(() => scrollY);
      await activate(resume);
      const market = page.getByRole('region', { name: '去菜市场' });
      const line = market.locator('.quick-line.linked');
      await expect(line).toBeFocused();
      await expect(line).toContainText('菜市场几点开门');
      await expect(line).toBeInViewport();
      await page.screenshot({ path: info.outputPath('resumed-chat.png'), scale: 'css' });
      await activate(market.locator('.window-close'));
      await expect(page).toHaveURL(fixtureURL + '/');
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#word-text')).toHaveValue('水果');
      await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(top, 0);
      await page.goForward();
      await expect(line).toBeFocused();
      await market.getByRole('textbox').fill('那我明天去看看。');
      await market.getByRole('textbox').press('Enter');
      await expect(market.getByRole('log')).toContainText('那我明天去看看。');
      await page.goto(fixtureURL + '/#chat/line/gone');
      await expect(page.locator('#error-message')).toContainText('could not be found');
      await expect(page).toHaveURL(fixtureURL + '/');
      await expect(page.locator('[data-quick-tab="removed"]')).toHaveCount(0);
    });

  test('a new tab and a reload locate the exact message and its discussion', async ({ page, fixtureURL }) => {
    const anchor = { surface: 'chat', ownerId: 'market', startId: 'fruit', endId: 'fruit',
      startOffset: 4, endOffset: 6, quote: '新鲜' };
    const id = await save(page, fixtureURL, { type: 'annotationPost', anchor, askTutor: false, message: 'Fresh produce' });
    await page.goto(fixtureURL + '/#chat/annotation/' + id);
    const panel = page.locator('#annotation-panel');
    await expect(panel).toContainText('Fresh produce');
    await page.keyboard.press('Escape');
    await page.locator('.quick-line.linked .an-marker').press('Enter');
    await expect(panel).toBeVisible();
    const other = await page.context().newPage();
    await other.goto(fixtureURL + '/#chat/line/fruit');
    await other.addStyleTag({ content: ':root { font-size: 150% }' });
    const line = other.locator('.quick-line.linked');
    await expect(line).toContainText('新鲜的水果');
    await expect(line).toBeInViewport();
    await other.reload();
    await expect(line).toBeFocused();
    await expect(line).toBeInViewport();
    await other.close();
  });
});
