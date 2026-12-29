import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

async function save(page, url, fields) {
  const id = crypto.randomUUID();
  const response = await page.request.post(url + '/api/action', { data: { id, ...fields } });
  await expect(response).toBeOK();
  return id;
}

test('Tutor links select the original, preserve a draft and close with Back', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  const original = 'How do I use 透透气?';
  const id = await save(page, fixtureURL, { type: 'capture', captureKind: 'question', text: original });
  const later = await save(page, fixtureURL, { type: 'capture', captureKind: 'anything', text: 'A fragment of an old song' });
  // Make the second question older than the first page without sending a
  // pageful of chat messages. Reload has to rebuild this far into History.
  await page.route('**/api/state', async route => {
    const state = await (await route.fetch()).json();
    state.historyExchanges.find(entry => entry.id === later).at = '2024-05-01T12:00:00Z';
    for (let i = 0; i < 18; i++) {
      state.saved.push({ id: 'extra-' + i, kind: 'Note', title: 'Earlier note ' + i,
        detail: '我来看看。', savedAt: '2024-05-02T12:00:00Z' });
    }
    await route.fulfill({ json: state });
  });
  await page.goto(fixtureURL);
  await expect(page.locator('#thread-picker')).toBeEnabled();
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

test('Chat links find a later turn in a closed quick chat and keep both drafts', { tag: '@chrome-phone' }, async ({ page, fixtureURL }) => {
  const threadId = await save(page, fixtureURL, { type: 'newThread', title: 'New chat', quick: true });
  const send = { type: 'chat', threadId, target: 'thread', source: 'New chat' };
  const first = await save(page, fixtureURL, { ...send, message: '阳台上有什么鸟？', expectedLastTurnId: null });
  const detail = await (await page.request.get(fixtureURL + '/api/threads/' + threadId)).json();
  const message = '我还想在窗台上放一点鸟食。';
  const line = await save(page, fixtureURL, { ...send, message, expectedLastTurnId: detail.lastTurnId });
  await save(page, fixtureURL, { type: 'closeQuickChat', threadId });
  await page.goto(fixtureURL + '/#chat');
  const picker = page.locator('#thread-picker');
  await expect(picker).toBeEnabled();
  const initial = await picker.inputValue();
  const draft = page.locator('#chat-draft');
  await draft.fill('Original thread draft');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.locator('.history-entry[data-history-key="#chat/line/' + first + '"]').click();
  await page.getByRole('link', { name: 'Resume chat' }).click();
  await expect(page.locator('#chat-line-' + first)).toBeFocused();
  await page.goto(fixtureURL + '/#chat/line/' + line);
  const selected = page.locator('#chat-line-' + line);
  await expect(selected).toBeFocused();
  await expect(selected).toContainText(message);
  await expect(selected).toBeInViewport();
  await expect(picker).toHaveValue(threadId);
  await expect(draft).toHaveValue('');
  await draft.fill('Another draft');
  await page.reload();
  await expect(selected).toBeFocused();
  await expect(draft).toHaveValue('Another draft');
  await picker.selectOption(initial);
  await expect(draft).toHaveValue('Original thread draft');
  await page.goto(fixtureURL + '/#chat/line/missing');
  await expect(page.locator('#error-message')).toContainText('This message could not be found.');
  await expect(picker).toBeEnabled();
});
