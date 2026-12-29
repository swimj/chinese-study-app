import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test.use({ fixtureDeck: 'first-visit' });
const standard = ['Save', 'Save with note', 'Ask'];
const actions = page => page.locator('.an-quick-actions button:visible');
const action = (page, name) => page.locator('.an-quick-actions').getByRole('button', { name, exact: true });
const panel = page => page.locator('#annotation-panel');

async function select(block, quote) {
  await block.evaluate((el, quote) => {
    const node = el.firstChild;
    const start = node.data.indexOf(quote);
    window.getSelection().setBaseAndExtent(node, start, node, start + quote.length);
  }, quote);
}

async function tapWord(block, isMobile) {
  await block.scrollIntoViewIfNeeded();
  const point = await block.evaluate(el => {
    el.scrollIntoView({ block: el.closest('.quick-log') ? 'start' : 'center' });
    const range = document.createRange();
    const start = el.firstChild.data.indexOf('车票');
    range.setStart(el.firstChild, start);
    range.setEnd(el.firstChild, start + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  const page = block.page();
  if (isMobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(page.locator('.an-term')).toHaveText('车票');
  await expect(page.locator('.an-gloss')).toHaveText('train ticket');
}

async function fits(box) {
  await expect(box).toBeVisible();
  expect(await box.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const view = window.visualViewport;
    return rect.left >= view.offsetLeft && rect.right <= view.offsetLeft + view.width + 1 &&
      rect.top >= view.offsetTop && rect.bottom <= view.offsetTop + view.height + 1 && el.scrollWidth <= el.clientWidth + 1;
  })).toBe(true);
}

test.beforeEach(async ({ page }) => {
  // Keep the server's real message validation, dictionary span and receipt.
  // The offline tutor has no authored glosses for messages.
  await page.route('**/api/reader-lookup', async route => {
    const response = await route.fetch();
    const result = await response.json();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...result, route: 'dictionary',
      answer: { gloss: 'train ticket', pinyin: 'chēpiào' } } });
  });
});

test('a quick chat keeps its own lookup, draft and margin while Talk shows the same messages',
  { tag: ['@chrome-phone', '@webkit-phone'] }, async ({ page, fixtureURL, isMobile }, info) => {
    await page.goto(fixtureURL);
    await page.locator('#new-quick-chat').click();
    const chat = page.locator('.quick-window');
    const draft = chat.locator('textarea');
    await draft.fill('车票买好了');
    await draft.press('Enter');
    const own = chat.locator('.from-you [data-annotation-block]').first();
    const partner = chat.locator('.from-partner [data-annotation-block]').first();
    await expect(partner).toContainText('车票');
    const messageId = await partner.getAttribute('data-annotation-block');
    const threadId = await chat.getAttribute('data-quick-window');
    if (!isMobile) {
      await page.goto(fixtureURL + '/#chat/thread/' + threadId);
      await expect(page.locator('#chat-history .message-text')).toHaveCount(2);
    }
    await page.addStyleTag({ content: ':root { font-size: 150% !important; }' });
    const tap = button => isMobile ? button.tap() : button.click();
    await draft.fill('明天几点？');
    await tapWord(own, isMobile);
    await expect(actions(page)).toHaveText(standard);
    await fits(page.locator('.an-quote-action'));
    await page.screenshot({ path: info.outputPath('chat-lookup.png') });
    await page.keyboard.press('Escape');
    await expect(chat).toBeVisible();
    await expect(page.locator('.an-quote-action')).toBeHidden();
    await tapWord(partner, isMobile);
    if (!isMobile) {
      const sameCopy = await partner.evaluate(el =>
        [...CSS.highlights.get('journal-lookup')].every(range => el.contains(range.startContainer)));
      expect(sameCopy).toBe(true);
    }
    await tap(action(page, 'Save with note'));
    const note = panel(page).getByRole('textbox');
    await note.fill('At the ticket counter');
    await fits(panel(page));
    await page.screenshot({ path: info.outputPath('chat-note.png') });
    await note.press('Escape');
    await expect(chat).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await tapWord(partner, isMobile);
    await tap(action(page, 'Save with note'));
    await expect(note).toHaveValue('At the ticket counter');
    await tap(panel(page).getByRole('button', { name: 'Save note' }));
    await expect(page.locator('.an-confirmation')).toHaveText('Saved');
    await expect(draft).toHaveValue('明天几点？');

    if (!isMobile) {
      const other = page.locator('#chat-history [data-annotation-block="' + messageId + '"]');
      await select(other, '车票');
      await expect(actions(page)).toHaveText(['Saved', 'Add note', 'Ask', 'Look up']);
      await page.keyboard.press('Escape');
      await expect(page.locator('#chat-history .message').last().getByRole('button', { name: /^Look up/ })).toBeFocused();
    }
    await tapWord(partner, isMobile);
    await expect(actions(page)).toHaveText(['Saved', 'Add note', 'Ask']);
    await tap(action(page, 'Ask'));
    await note.fill('What kind of ticket?');
    await tap(panel(page).getByRole('button', { name: 'Ask tutor' }));
    await expect(panel(page).locator('.an-entry')).toHaveCount(2);
    await expect(draft).toHaveValue('明天几点？');
    await page.keyboard.press('Escape');
    await expect(chat).toBeVisible();
    await tap(chat.locator('.an-marker:visible'));
    await expect(panel(page)).toContainText('What kind of ticket?');
    await page.keyboard.press('Escape');
    await tap(chat.locator('.window-close'));
    await page.goto(fixtureURL + '/#scrapbook');
    const saved = page.locator('.scrap-saved').filter({ hasText: 'At the ticket counter' });
    await expect(saved).toContainText('说到车票买好了');
    await expect(saved).toContainText('Partner in chat');
    await expect(saved).toHaveAttribute('href', '#chat/line/' + messageId);
    await page.goto(fixtureURL);
    await page.locator('.history-entry').filter({ hasText: '车票' }).filter({ hasText: 'Saved' }).click();
    const preview = page.locator('.history-preview');
    await expect(preview).toContainText('At the ticket counter');
    await expect(preview).toContainText('说到车票买好了');
    await preview.getByRole('link', { name: 'Open message' }).click();
    await expect(page.locator('#chat-line-' + messageId)).toBeFocused();
    const messages = page.locator('#chat-history .message-text');
    await tapWord(messages.first(), isMobile);
    await expect(actions(page)).toHaveText(standard);
    await page.keyboard.press('Escape');
    await tapWord(messages.last(), isMobile);
    await expect(actions(page)).toHaveText(['Saved', 'Add note', 'Ask']);
    await page.keyboard.press('Escape');
    await expect(page.locator('#chat-draft')).toHaveValue('明天几点？');
    await page.locator('#chat-line-' + messageId).getByRole('button', { name: 'Quote message' }).press('Enter');
    await expect(panel(page).locator('blockquote')).toContainText('说到车票买好了');
  });

test('a new reply does not move a partially written note to another row', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL);
  await page.locator('#new-quick-chat').click();
  const chat = page.locator('.quick-window');
  const draft = chat.locator('textarea');
  await draft.fill('车票买好了');
  await draft.press('Enter');
  const shortcut = chat.getByRole('button', { name: 'Look up 车' });
  await expect(shortcut).toHaveCount(1);
  const hold = Promise.withResolvers();
  const sending = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    if (route.request().postDataJSON().type === 'chat') {
      sending.resolve();
      await hold.promise;
    }
    await route.continue();
  });
  await draft.fill('下午走吗？');
  await draft.press('Enter');
  await sending.promise;
  await draft.fill('下一条');
  await shortcut.press('Enter');
  await expect(action(page, 'Save')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  const field = panel(page).getByRole('textbox');
  await field.fill('Still typing');
  hold.resolve();
  await expect(chat.locator('.from-partner [data-annotation-block]')).toHaveCount(2);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Still typing');
  await expect(panel(page).locator('blockquote')).toHaveText('车票');
  await field.press('Control+Enter');
  await expect(shortcut).toBeFocused();
  await expect(draft).toHaveValue('下一条');
  const { saved } = await (await page.request.get(fixtureURL + '/api/state')).json();
  expect(saved).toMatchObject([{ title: '车票', detail: 'Still typing', message: { sentence: '车票买好了', author: 'learner' } }]);
});

test('Tutor supports both speakers and keeps the draft while attaching a selection', async ({ page, fixtureURL }, info) => {
  await page.goto(fixtureURL);
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  const draft = page.locator('#tutor-draft');
  await draft.fill('车票值得买吗？What does 值得 mean?');
  await draft.press('Enter');
  const turns = page.locator('#tutor-history .message-text');
  await expect(turns).toHaveCount(2);
  await draft.fill('What does that mean?');
  await tapWord(turns.first(), false);
  await expect(actions(page)).toHaveText(standard);
  await action(page, 'Save').click();
  await expect(page.locator('.an-confirmation')).toHaveText('Saved');
  await select(turns.last(), '这本书值得看吗');
  await expect(actions(page)).toHaveText([...standard, 'Look up']);
  await expect(page.locator('.an-confirmation')).toBeEmpty();
  await fits(page.locator('.an-quote-action'));
  await page.screenshot({ path: info.outputPath('tutor-phrase.png') });
  await action(page, 'Ask').click();
  await expect(page.locator('#tutor-context-label')).toHaveText('About 这本书值得看吗');
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('What does that mean?');
  await draft.press('Enter');
  await expect(turns).toHaveCount(4);
  const { tutor } = await (await page.request.get(fixtureURL + '/api/state')).json();
  expect(tutor[2].source).toContain('Selected text: 这本书值得看吗\nTutor: ');
  await page.goto(fixtureURL + '/#scrapbook');
  await page.locator('.scrap-saved').filter({ hasText: '车票' }).click();
  await expect(page.locator('.selected-exchange')).toContainText('车票值得买吗');
});
