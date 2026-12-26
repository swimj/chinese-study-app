import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

const birds = '阳台上有什么鸟？';
const music = '演唱会结束以后呢？';

async function newChat(page) {
  const button = page.getByRole('button', { name: 'New chat', exact: true });
  const created = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/action')
    && req.postDataJSON().type === 'newThread');
  await button.click();
  const id = (await created).postDataJSON().id;
  const href = '#chat/thread/' + id;
  const panel = page.locator('[data-quick-window]').filter({ has: page.locator('a[href="' + href + '"]') });
  const draft = panel.getByRole('textbox');
  await expect(draft).toBeFocused();
  const tab = page.locator('[data-quick-tab="' + id + '"]');
  return { id, href, panel, draft, tab };
}

function waitForClose(page) {
  return page.waitForResponse(res => res.url().endsWith('/api/action')
    && res.request().postDataJSON().type === 'closeQuickChat');
}

async function closeBeforeReceipt(page, chat, button) {
  const held = Promise.withResolvers();
  const started = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type === 'closeQuickChat') {
      started.resolve(action);
      await held.promise;
    }
    await route.continue();
  });
  try {
    await button.click();
    expect(await started.promise).toMatchObject({ threadId: chat.id });
    expect(await chat.panel.count()).toBe(0);
    expect(await chat.tab.count()).toBe(0);
    await expect(page.locator('#new-quick-chat')).toBeFocused();
  } finally {
    held.resolve();
  }
}

async function send(field, message) {
  await field.fill(message);
  await field.press('Enter');
}

async function resizeChat(page, chat, wider, taller) {
  const grip = await chat.panel.getByTitle('Drag to resize').boundingBox();
  const x = Math.round(grip.x + grip.width / 2);
  const y = Math.round(grip.y + grip.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - wider, y - taller, { steps: 5 });
  await page.mouse.up();
  return chat.panel.boundingBox();
}

test('a quick chat remembers its size until reset and fits the available desktop', async ({ page, fixtureURL, isMobile }, info) => {
  test.skip(isMobile, 'Phone chats fill the screen.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(fixtureURL);
  const chat = await newChat(page);
  await send(chat.draft, birds);
  const log = chat.panel.getByRole('log');
  await expect(log).toContainText('麻雀');
  await send(chat.draft, '我还想在窗台上放一点鸟食。');
  await expect(log).toContainText('栏杆');
  await chat.draft.fill('它们每天都会来吗？');
  const reset = chat.panel.getByRole('button', { name: 'Reset size' });
  await expect(reset).toBeHidden();
  const standard = await chat.panel.boundingBox();
  const tall = await resizeChat(page, chat, 0, 130);
  expect(tall.height).toBeCloseTo(standard.height + 130, 0);
  expect(tall.width).toBeCloseTo(standard.width, 0);
  const large = await resizeChat(page, chat, 180, 0);
  expect(large.width).toBeCloseTo(standard.width + 180, 0);
  expect(large.height).toBeCloseTo(tall.height, 0);
  expect(large.y + large.height).toBeCloseTo(standard.y + standard.height, 0);
  await expect(reset).toBeVisible();
  await chat.tab.click();
  await chat.tab.click();
  const reopened = await chat.panel.boundingBox();
  expect(reopened.width).toBeCloseTo(large.width, 0);
  expect(reopened.height).toBeCloseTo(large.height, 0);

  const peer = await newChat(page);
  await send(peer.draft, music);
  await expect(peer.panel.getByRole('log')).toContainText('最后一首歌');
  expect((await peer.panel.boundingBox()).width).toBeCloseTo(standard.width, 0);
  await expect(peer.panel.getByRole('button', { name: 'Reset size' })).toBeHidden();
  await page.screenshot({ path: info.outputPath('rail-resized.png') });
  await peer.tab.click();
  const limit = await resizeChat(page, chat, 400, 350);
  expect(limit.width).toBeCloseTo(1440 * .55, 0);
  expect(limit.height).toBeCloseTo(900 * .70, 0);

  await reset.press('Enter');
  await expect(reset).toBeHidden();
  await expect(chat.draft).toBeFocused();
  await expect(chat.draft).toHaveValue('它们每天都会来吗？');
  const restored = await chat.panel.boundingBox();
  expect(restored.width).toBeCloseTo(standard.width, 0);
  expect(restored.height).toBeCloseTo(standard.height, 0);
  await peer.tab.click();
  await page.screenshot({ path: info.outputPath('rail-reset.png') });
});

test('resized chats share the bar as the viewport shrinks', async ({ page, fixtureURL, isMobile }, info) => {
  test.skip(isMobile, 'Phone shows one chat.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(fixtureURL);
  const chat = await newChat(page);
  await send(chat.draft, '我们上一次去湖边看见的鸟，今天又飞回来了吗？');
  await expect(chat.panel.getByRole('log')).toContainText('麻雀');
  await resizeChat(page, chat, 510, 400);
  await newChat(page);
  const third = await newChat(page);
  await send(third.draft, music);
  await expect(third.panel.getByRole('log')).toContainText('最后一首歌');
  await resizeChat(page, third, 190, 140);
  await page.locator('#tutor-toggle').click();
  async function checkLayout(count) {
    const panels = page.locator('[data-quick-window]:visible');
    await expect(panels).toHaveCount(count);
    const bar = await page.locator('#new-quick-chat').boundingBox();
    const tutor = await page.locator('#tutor').boundingBox();
    let right = 0;
    for (const panel of await panels.all()) {
      const box = await panel.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(right);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
      expect(box.height).toBeLessThanOrEqual(page.viewportSize().height * .70 + 1);
      right = box.x + box.width;
      await expect(panel.getByRole('textbox')).toBeInViewport();
    }
    expect(right).toBeLessThanOrEqual(tutor.x + 1);
  }
  await checkLayout(3);
  // The tutor has squeezed the shelf. A small outward drag must not shrink the chat further.
  const squeezed = await third.panel.boundingBox();
  const wider = await resizeChat(page, third, 30, 0);
  expect(wider.width).toBeGreaterThanOrEqual(squeezed.width - .5);
  await chat.draft.focus();
  await page.setViewportSize({ width: 850, height: 640 });
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await checkLayout(2);
  const reset = chat.panel.getByRole('button', { name: 'Reset size' });
  await expect(reset).toBeInViewport();
  await page.screenshot({ path: info.outputPath('rail-resized-narrow.png') });
  await reset.press('Enter');
  await expect(reset).toBeHidden();
  await expect(chat.draft).toBeFocused();
  expect((await chat.panel.boundingBox()).height).toBeCloseTo(640 * .31, 0);
  await expect(third.panel.getByRole('button', { name: 'Reset size' })).toBeVisible();

  await page.locator('#tutor-toggle').click();
  await third.draft.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chat.panel).toBeHidden();
  await expect(third.panel.getByTitle('Drag to resize')).toBeHidden();
  await expect(third.panel.getByRole('button', { name: 'Reset size' })).toBeHidden();
  expect((await third.panel.boundingBox()).width).toBeCloseTo(390, 0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(third.panel.getByRole('button', { name: 'Reset size' })).toBeVisible();
  await page.reload();
  await expect(third.panel).toBeVisible();
  await expect(third.panel.getByRole('button', { name: 'Reset size' })).toBeHidden();
});

test('two quick chats keep their replies and drafts while Talk stays on its own topic', async ({ page, fixtureURL, request, isMobile }, info) => {
  test.skip(isMobile, 'Phone shows one full-screen conversation at a time.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(fixtureURL + '/#chat');
  const picker = page.locator('#thread-picker');
  await expect(picker).toBeEnabled();
  const original = await picker.inputValue();
  const first = await newChat(page);
  const second = await newChat(page);
  await expect(first.panel).toBeVisible();

  // Deliver the second reply while the first send is outstanding.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const outgoing = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/api/action')
    && req.postDataJSON().message === birds);
  await page.route('**/api/action', async route => {
    if (route.request().postDataJSON().message === birds) await held;
    await route.continue();
  });
  try {
    await send(first.draft, birds);
    expect((await outgoing).postDataJSON().threadId).toBe(first.id);
    await send(second.draft, music);
    await expect(second.panel).toContainText('最后一首歌');
    await expect(first.panel).not.toContainText(music);
  } finally {
    release();
  }
  await expect(first.panel).toContainText('麻雀');
  await expect(second.panel).not.toContainText(birds);
  await expect(picker).toHaveValue(original);
  await expect(page.locator('#chat-history')).not.toContainText(music);

  // The real journal returns the same persisted turns that the learner sees.
  for (const [chat, text] of [[first, birds], [second, music]]) {
    const thread = await (await request.get(fixtureURL + '/api/threads/' + chat.id)).json();
    expect(thread.turns.map(turn => turn.role)).toEqual(['user', 'assistant']);
    expect(thread.turns[0].text).toBe(text);
    await expect(chat.panel).toContainText(thread.turns[1].text);
  }
  await page.locator('[data-page="chat"] a.room-home').click();
  await page.locator('#tutor-toggle').click();
  const tutor = page.locator('#tutor-body');
  await expect(tutor).toBeVisible();
  const [a, b, t] = await Promise.all([first.panel.boundingBox(), second.panel.boundingBox(), tutor.boundingBox()]);
  expect(Math.max(a.width, b.width)).toBeLessThanOrEqual(481);
  expect(Math.max(a.height, b.height)).toBeLessThanOrEqual(301);
  expect(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1).toBe(true);
  expect(Math.max(a.x + a.width, b.x + b.width)).toBeLessThanOrEqual(t.x + 1);
  expect(t.height).toBeGreaterThan(450);
  await page.screenshot({ path: info.outputPath('rail-desktop.png') });
  await page.locator('#tutor-toggle').click();

  await second.draft.fill('下一次呢？');
  await page.reload();
  const tab = page.locator('[data-quick-tab]').filter({ hasText: music });
  await expect(tab).toBeVisible();
  if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
  await expect(second.draft).toHaveValue('下一次呢？');
  await expect(second.panel).toContainText('最后一首歌');
  await second.panel.getByRole('link', { name: 'Open in Talk' }).click();
  await expect(page).toHaveURL(fixtureURL + '/' + second.href);
  await expect(picker).toHaveValue(second.id);
  await expect(page.locator('#chat-history')).toContainText(music);
  await send(page.locator('#chat-draft'), '大家一起哼歌。');
  await expect(page.locator('#chat-history')).toContainText('演出还没完');
});

test('phone tabs open a full screen and return to the room, including picking a tutor source', { tag: ['@phone-only', '@webkit-phone'] }, async ({ page, fixtureURL }, info) => {
  await page.goto(fixtureURL + '/#scrapbook');
  const chat = await newChat(page);
  await send(chat.draft, birds);
  await expect(chat.panel).toContainText('麻雀');
  const { width, height } = page.viewportSize();
  const box = await chat.panel.boundingBox();
  await expect(chat.panel.getByTitle('Drag to resize')).toBeHidden();
  await expect(chat.panel.getByRole('button', { name: 'Reset size' })).toBeHidden();
  expect(box.width).toBeGreaterThan(width * .94);
  expect(box.height).toBeGreaterThan(height * .85);
  await page.screenshot({ path: info.outputPath('rail-phone-chat.png') });
  await chat.panel.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(fixtureURL + '/#scrapbook');
  await expect(chat.panel).toBeHidden();
  const tab = page.locator('[data-quick-tab]').filter({ hasText: birds });
  await expect(tab).toBeVisible();
  await page.screenshot({ path: info.outputPath('rail-phone-tabs.png') });

  await page.locator('#tutor-toggle').click();
  await page.getByRole('button', { name: 'Point to something' }).click();
  await page.locator('#saved-items .scrap').first().tap();
  await expect(page.locator('#tutor-context')).toBeVisible();
  await expect(page.locator('#tutor-draft')).toBeFocused();
  await page.screenshot({ path: info.outputPath('rail-phone-tutor.png') });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await tab.click();
  await expect(chat.panel).toContainText(birds);
  await expect(chat.panel).toContainText('麻雀');
});

test('closing an unsent chat deletes it even when there is a draft', { tag: '@chrome-phone' }, async ({ page, fixtureURL, request, isMobile }) => {
  await page.goto(fixtureURL + '/#chat');
  // A minimized chat must keep its place on the bar even if creation needs a retry.
  const failCreate = async route => {
    if (route.request().postDataJSON().type === 'newThread') await route.abort();
    else await route.continue();
  };
  await page.route('**/api/action', failCreate);
  const chat = await newChat(page);
  await expect(chat.panel.getByRole('button', { name: 'Retry' })).toBeVisible();
  await chat.panel.getByRole('button', { name: isMobile ? 'Back' : 'Minimize Untitled chat' }).click();
  await page.locator('[data-quick-tab="' + chat.id + '"]').click();
  await page.unroute('**/api/action', failCreate);
  await chat.panel.getByRole('button', { name: 'Retry' }).click();
  const endpoint = fixtureURL + '/api/threads/' + chat.id;
  await expect.poll(async () => (await request.get(endpoint)).status()).toBe(200);
  await chat.draft.fill(birds);
  const title = await chat.panel.getByRole('heading').textContent();
  await closeBeforeReceipt(page, chat, chat.panel.getByRole('button', { name: 'Close ' + title, exact: true }));
  await expect(chat.panel).toBeHidden();
  await expect.poll(async () => (await request.get(endpoint)).status()).toBe(404);

  await page.reload();
  const picker = page.getByLabel('Topic', { exact: true });
  await expect(picker).toBeEnabled();
  await expect(picker.locator('option[value="' + chat.id + '"]')).toHaveCount(0);
  await expect(page.locator('[data-quick-tab="' + chat.id + '"]')).toBeHidden();
  await expect(page.getByRole('button', { name: 'New chat', exact: true })).toBeVisible();
});

test('an empty chat closed elsewhere leaves a rejected first message available as a draft', async ({ page, fixtureURL, request }) => {
  await page.goto(fixtureURL + '/#chat');
  const chat = await newChat(page);
  await expect(chat.panel.getByRole('link', { name: 'Open in Talk' })).toBeVisible();
  const closed = await request.post(fixtureURL + '/api/action', { data: {
    type: 'closeQuickChat', id: crypto.randomUUID(), threadId: chat.id,
  } });
  expect(closed.ok()).toBe(true);
  await send(chat.draft, birds);
  const resume = page.getByRole('button', { name: 'Resume draft' });
  await expect(resume).toBeVisible();
  await expect(chat.panel).toBeHidden();
  await page.reload();
  await resume.click();
  await expect(page.locator('[data-quick-window]:visible textarea')).toHaveValue(birds);
  await expect(page.locator('[data-quick-tab="' + chat.id + '"]')).toBeHidden();
});

async function closeDuringSend(page, chat, close) {
  const held = Promise.withResolvers();
  const started = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    if (route.request().postDataJSON().message === birds) {
      started.resolve();
      await held.promise;
    }
    await route.continue();
  });
  const closed = waitForClose(page);
  try {
    await send(chat.draft, birds);
    await started.promise;
    await close();
    expect(await chat.panel.count()).toBe(0);
    expect(await chat.tab.count()).toBe(0);
  } finally {
    held.resolve();
  }
  expect((await closed).ok()).toBe(true);
}

test('closing while the first message is sending keeps the exchange in Talk', async ({ page, fixtureURL, request }) => {
  await page.goto(fixtureURL + '/#chat');
  const chat = await newChat(page);
  await closeDuringSend(page, chat, () => chat.panel.getByRole('button', { name: 'Close Untitled chat' }).click());
  const thread = await (await request.get(fixtureURL + '/api/threads/' + chat.id)).json();
  expect(thread.turns.map(turn => turn.role)).toEqual(['user', 'assistant']);
  expect(thread.turns[0].text).toBe(birds);
  await page.reload();
  await expect(page.locator('#thread-picker option[value="' + chat.id + '"]')).toHaveText(birds);
  await expect(page.locator('[data-quick-tab="' + chat.id + '"]')).toBeHidden();
});

test('a send rejected after closing returns the submitted message to Talk', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#chat');
  const chat = await newChat(page);
  const draft = page.locator('#chat-draft');
  await closeDuringSend(page, chat, async () => {
    // Advance the conversation in Talk before the quick chat's send reaches the server.
    await chat.panel.getByRole('link', { name: 'Open in Talk' }).click();
    await expect(page.locator('#thread-picker')).toHaveValue(chat.id);
    await send(draft, music);
    await expect(page.locator('#chat-history')).toContainText('最后一首歌');
    await draft.fill('下一次呢？');
    await page.locator('.quick-tab-row .chat-dismiss').click();
    await expect(draft).toHaveValue('');
  });
  await expect(draft).toHaveValue(birds);
  await expect(chat.tab).toHaveCount(0);
});

test('a closed chat stays in Talk across browsers and stays off the bar after another turn', { tag: '@chrome-phone' }, async ({ page, browser, fixtureURL, request, isMobile }) => {
  await page.goto(fixtureURL + '/#chat');
  const chat = await newChat(page);
  await send(chat.draft, birds);
  await expect(chat.panel.getByRole('log')).toContainText('麻雀');
  const other = await browser.newPage({ viewport: page.viewportSize() });
  const otherTab = other.locator('[data-quick-tab="' + chat.id + '"]');
  try {
    await other.goto(fixtureURL + '/#chat');
    await otherTab.click();
    await expect(other.locator('[data-quick-window="' + chat.id + '"]')).toBeVisible();

    const tab = page.locator('[data-quick-tab="' + chat.id + '"]');
    await chat.panel.getByRole('button', { name: isMobile ? 'Back' : 'Minimize ' + birds, exact: true }).click();
    await expect(chat.panel).toBeHidden();
    await expect(tab).toBeVisible();
    const row = page.locator('#quick-shelf .quick-tab-row').filter({ has: tab });
    await closeBeforeReceipt(page, chat, row.getByRole('button', { name: 'Close ' + birds, exact: true }));
    await expect(tab).toBeHidden();
    await expect.poll(async () => {
      const state = await (await request.get(fixtureURL + '/api/state')).json();
      return state.quickChats.some(entry => entry.id === chat.id);
    }).toBe(false);

    await page.reload();
    const picker = page.getByLabel('Topic', { exact: true });
    await expect(picker.locator('option[value="' + chat.id + '"]')).toHaveText(birds);
    await expect(tab).toBeHidden();

    // This browser had the window open when the first browser closed it.
    await other.reload();
    await expect(otherTab).toBeHidden();
    await other.getByLabel('Topic', { exact: true }).selectOption(chat.id);
    const log = other.getByRole('log', { name: 'Casual conversation' });
    await expect(log).toContainText(birds);
    await expect(log).toContainText('麻雀');
    const followUp = '小鸟都飞到哪儿去了？';
    await send(other.locator('#chat-draft'), followUp);
    await expect(log).toContainText(followUp);
    await expect(other.locator('[data-quick-tab="' + chat.id + '"]')).toBeHidden();

    await page.reload();
    await picker.selectOption(chat.id);
    await expect(page.getByRole('log', { name: 'Casual conversation' })).toContainText(followUp);
    await expect(tab).toBeHidden();
  } finally {
    await other.close();
  }
});

test('overflow promotes an older chat and its next send still checks the last turn', { tag: '@chrome-phone' }, async ({ page, fixtureURL, request, isMobile }, info) => {
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
  const directCount = isMobile ? 1 : 3;
  const actionURL = fixtureURL + '/api/action';
  const older = crypto.randomUUID();
  const endpoint = fixtureURL + '/api/threads/' + older;
  const seeded = await request.post(actionURL, { data: { id: older, type: 'newThread', title: 'New chat', quick: true } });
  expect(seeded.ok()).toBe(true);
  const started = await request.post(actionURL, { data: {
    id: crypto.randomUUID(), type: 'chat', target: 'thread', threadId: older, expectedLastTurnId: null,
    source: 'New chat', message: birds,
  } });
  expect(started.ok()).toBe(true);
  const before = await (await request.get(endpoint)).json();

  const emptyChats = [];
  for (let index = 0; index <= directCount; index++) {
    const id = crypto.randomUUID();
    const title = ['我们上一次去湖边看见的鸟，今天又飞回来了吗？', '在车站', '做晚饭', '下周的音乐会'][index];
    const created = await request.post(actionURL, { data: { id, type: 'newThread', title, quick: true } });
    expect(created.ok()).toBe(true);
    emptyChats.push({ id, title });
  }

  await page.goto(fixtureURL + '/#chat');
  const directTabs = page.locator('#quick-shelf [data-quick-tab]:visible');
  await expect(directTabs).toHaveCount(directCount);
  const toggle = page.locator('#quick-overflow-toggle');
  const list = page.locator('#quick-overflow-list');
  const tab = page.locator('#quick-shelf [data-quick-tab="' + older + '"]');
  await expect(toggle).toContainText('+2');
  await expect(tab).toBeHidden();
  await toggle.click();
  await expect(list).toBeVisible();
  await toggle.click();
  await expect(list).toBeHidden();
  await toggle.click();
  await list.getByRole('button', { name: birds, exact: true }).click();
  await expect(list).toBeHidden();
  const panel = page.locator('[data-quick-window="' + older + '"]');
  const log = panel.getByRole('log');
  const draft = panel.getByRole('textbox');
  await expect(log).toContainText(birds);
  await expect(log).toContainText('麻雀');
  await expect(tab).toBeVisible();
  // The disclosure also works above an open window, including the full-screen phone chat.
  await toggle.click();
  const folded = list.getByRole('button', { name: emptyChats[0].title, exact: true });
  await expect(folded).toBeInViewport();
  await page.screenshot({ path: info.outputPath('chat-overflow.png') });
  await folded.press('Escape');
  await expect(list).toBeHidden();
  await expect(toggle).toBeFocused();
  const minimize = panel.getByRole('button', { name: isMobile ? 'Back' : 'Minimize ' + birds, exact: true });
  await minimize.click();
  await expect(tab).toBeVisible();
  await expect(directTabs).toHaveCount(directCount);
  const refreshed = page.waitForResponse(res => res.url() === endpoint && res.ok());
  await tab.click();
  await refreshed;

  const external = '今天在湖边看见两只鸟。';
  const advanced = await request.post(actionURL, { data: {
    id: crypto.randomUUID(), type: 'chat', target: 'thread', threadId: older, expectedLastTurnId: before.lastTurnId,
    source: birds, message: external,
  } });
  expect(advanced.ok()).toBe(true);
  const own = '我们明天早上再去看看。';
  const stale = page.waitForRequest(req => req.url() === actionURL && req.method() === 'POST'
    && req.postDataJSON().message === own);
  await send(draft, own);
  expect((await stale).postDataJSON()).toMatchObject({ threadId: older, expectedLastTurnId: before.lastTurnId });
  await expect(log).toContainText(external);
  await expect(log).not.toContainText(own);
  await expect(draft).toHaveValue(own);
  await panel.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(log).toContainText(own);

  await minimize.click();
  await expect(tab).toBeVisible();
  await toggle.click();
  const empty = emptyChats[0];
  await list.getByRole('button', { name: 'Close ' + empty.title, exact: true }).click();
  await expect(toggle).toContainText('+1');
  await expect(list.locator('.quick-tab')).toBeFocused();
  await expect.poll(async () => (await request.get(fixtureURL + '/api/threads/' + empty.id)).status()).toBe(404);
});

async function holdStreamReceipt(page, type) {
  // The offline tutor is fast. Hold its real final receipt while forwarding
  // the provisional text to the production stream reader.
  await page.evaluate(type => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const response = await fetch(input, options);
      if (!String(input).endsWith('/api/action') || JSON.parse(options.body).type !== type
        || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) return response;
      const lines = (await response.text()).trimEnd().split('\n');
      const receipt = lines.pop();
      window.streamPreview = lines.map(line => JSON.parse(line).text).join('');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        start(controller) {
          for (const line of lines) controller.enqueue(encoder.encode(line + '\n'));
          window.finishTurn = () => {
            controller.enqueue(encoder.encode(receipt + '\n'));
            controller.close();
          };
        },
      }), { headers: response.headers });
    };
  }, type);
}

test('closing during a streamed reply survives a reload before its receipt', async ({ page, fixtureURL, request }) => {
  await page.goto(fixtureURL + '/#chat');
  const chat = await newChat(page);
  await holdStreamReceipt(page, 'chat');
  await send(chat.draft, birds);
  await expect(chat.panel).toContainText('麻雀');
  await expect(chat.panel.getByRole('log')).not.toContainText('麻雀');
  await chat.draft.fill('下一次呢？');
  await chat.panel.getByRole('button', { name: 'Close Untitled chat' }).click();
  expect(await chat.panel.count()).toBe(0);
  expect(await chat.tab.count()).toBe(0);

  // The server saved the exchange, but the browser still has both actions queued.
  const closed = waitForClose(page);
  await page.reload();
  expect((await closed).ok()).toBe(true);
  await expect(chat.tab).toHaveCount(0);
  const thread = await (await request.get(fixtureURL + '/api/threads/' + chat.id)).json();
  expect(thread.turns.map(turn => turn.role)).toEqual(['user', 'assistant']);
  await page.locator('#thread-picker').selectOption(chat.id);
  await expect(page.locator('#chat-history')).toContainText('麻雀');
  await expect(page.locator('#chat-draft')).toHaveValue('');
});

test('a failed close retries quietly with its original ID', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 850, height: 760 });
  await page.goto(fixtureURL + '/#chat');
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  const chat = await newChat(page);
  await expect(chat.panel.getByRole('link', { name: 'Open in Talk' })).toBeVisible();
  let first;
  const retry = Promise.withResolvers();
  const held = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type === 'closeQuickChat') {
      if (!first) {
        first = action;
        return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
      }
      retry.resolve(action);
      await held.promise;
    }
    await route.continue();
  });
  await chat.panel.getByRole('button', { name: 'Close Untitled chat' }).press('Enter');
  const retried = await retry.promise;
  const closed = waitForClose(page);
  try {
    expect(retried).toEqual(first);
    expect(await chat.panel.count()).toBe(0);
    expect(await chat.tab.count()).toBe(0);
    await expect(page.locator('#new-quick-chat')).toBeFocused();
  } finally {
    held.resolve();
  }
  expect((await closed).ok()).toBe(true);
});

test('a streamed tutor reply is readable before the committed turn arrives', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#chat');
  await holdStreamReceipt(page, 'tutor');
  await page.locator('#tutor-toggle').click();
  const message = '我该怎么说？';
  await send(page.locator('#tutor-draft'), message);
  await expect.poll(() => page.evaluate(() => typeof window.finishTurn)).toBe('function');
  const preview = page.locator('#tutor-turn [data-preview]');
  const streamed = await page.evaluate(() => window.streamPreview);
  expect(streamed.trim().length).toBeGreaterThan(0);
  await expect(preview).toHaveText(streamed);
  await expect(page.locator('#tutor-history')).not.toContainText(message);
  await page.evaluate(() => window.finishTurn());
  await expect(page.locator('#tutor-history')).toContainText(message);
  await expect(page.locator('#tutor-history')).toContainText(streamed);
  await expect(page.locator('#tutor-turn')).toBeHidden();
});

test('a newer turn in the same conversation refreshes its window and preserves both drafts', async ({ page, fixtureURL, request, isMobile }) => {
  test.skip(isMobile, 'Compare two open windows on a narrow desktop.');
  await page.setViewportSize({ width: 850, height: 760 });
  await page.goto(fixtureURL + '/#chat');
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  const picker = page.locator('#thread-picker');
  await expect(picker).toBeEnabled();
  const original = await picker.inputValue();

  const first = await newChat(page);
  const longOpener = '我想跟朋友一起去公园看看上次在湖边见到的麻雀，但是那天早上下雨了，所以我们现在还没看见它们。';
  await send(first.draft, longOpener);
  const log = first.panel.getByRole('log');
  await expect(log).toContainText('麻雀落在阳台上时');
  const peer = await newChat(page);
  const peerDraft = '演唱会在几点开始？';
  await peer.draft.fill(peerDraft);

  const endpoint = fixtureURL + '/api/threads/' + first.id;
  const before = await (await request.get(endpoint)).json();
  const tab = page.locator('[data-quick-tab="' + first.id + '"]');
  await expect(tab).toHaveAccessibleName(before.title);
  await expect(first.panel.getByRole('button', { name: 'Minimize ' + before.title })).toBeInViewport();
  await first.draft.press('Escape');
  await expect(tab).toBeFocused();
  await expect(tab).toHaveAttribute('aria-expanded', 'false');
  const refreshed = page.waitForResponse(res => res.url() === endpoint && res.ok());
  await tab.press('Enter');
  await refreshed;
  await expect(first.draft).toBeFocused();
  const sendButton = first.panel.getByRole('button', { name: 'Send' });
  await expect(sendButton).toBeInViewport();

  // Another client advances just this thread after the window has loaded it.
  const external = '今天在湖边看见两只鸟。';
  const saved = await request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'chat', target: 'thread', threadId: first.id,
    expectedLastTurnId: before.lastTurnId, source: before.title, message: external,
  } });
  expect(saved.status()).toBe(200);
  const own = '我们明天早上再去看看。';
  const rejected = page.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/api/action')
    && res.request().postDataJSON().message === own);
  await send(first.draft, own);
  const staleSend = (await rejected).request().postDataJSON();
  expect(staleSend.expectedLastTurnId).toBe(before.lastTurnId);
  // The browser consumes the error line and closes its stream. Check the same
  // request over JSON to verify the conflict status and absence of a receipt.
  const conflict = await request.post(fixtureURL + '/api/action', { data: staleSend });
  expect(conflict.status()).toBe(409);
  await expect(log).toContainText(external);
  await expect(log).not.toContainText(own);
  await expect(first.draft).toHaveValue(own);
  await expect(first.panel.getByRole('status')).toContainText('new turn');
  await expect(peer.draft).toHaveValue(peerDraft);
  await expect(peer.panel.getByRole('log')).not.toContainText(external);
  await expect(picker).toHaveValue(original);

  await sendButton.click();
  await expect(log).toContainText(own);
  const final = await (await request.get(endpoint)).json();
  expect(final.turns.filter(turn => turn.role === 'user').map(turn => turn.text)).toEqual([longOpener, external, own]);
  await expect(peer.draft).toHaveValue(peerDraft);
});
