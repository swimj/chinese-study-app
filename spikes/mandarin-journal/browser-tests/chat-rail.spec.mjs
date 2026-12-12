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
  return { id, href, panel, draft };
}

async function send(field, message) {
  await field.fill(message);
  await field.press('Enter');
}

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

test('phone tabs open a full screen and return to the room, including picking a tutor source', async ({ page, fixtureURL, isMobile }, info) => {
  test.skip(!isMobile, 'Use the phone project for the mobile journey.');
  await page.goto(fixtureURL + '/#scrapbook');
  const chat = await newChat(page);
  await send(chat.draft, birds);
  await expect(chat.panel).toContainText('麻雀');
  const { width, height } = page.viewportSize();
  const box = await chat.panel.boundingBox();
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
  await page.locator('#scrap-world .scrap').first().click();
  await expect(page.locator('#tutor-context')).toBeVisible();
  await expect(page.locator('#tutor-draft')).toBeFocused();
  await page.screenshot({ path: info.outputPath('rail-phone-tutor.png') });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await tab.click();
  await expect(chat.panel).toContainText(birds);
  await expect(chat.panel).toContainText('麻雀');
});

test('a streamed tutor reply is readable before the committed turn arrives', async ({ page, fixtureURL }) => {
  // The offline tutor is fast. Hold its real final receipt while forwarding
  // the provisional text to the production stream reader.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const response = await fetch(input, options);
      if (!String(input).endsWith('/api/action') || JSON.parse(options.body).type !== 'tutor'
        || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) return response;
      const lines = (await response.text()).trimEnd().split('\n');
      const receipt = lines.pop();
      window.tutorPreview = lines.map(line => JSON.parse(line).text).join('');
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        start(controller) {
          for (const line of lines) controller.enqueue(encoder.encode(line + '\n'));
          window.finishTutorTurn = () => {
            controller.enqueue(encoder.encode(receipt + '\n'));
            controller.close();
          };
        },
      }), { headers: response.headers });
    };
  });
  await page.goto(fixtureURL + '/#chat');
  await page.locator('#tutor-toggle').click();
  const message = '我该怎么说？';
  await send(page.locator('#tutor-draft'), message);
  await expect.poll(() => page.evaluate(() => typeof window.finishTutorTurn)).toBe('function');
  const preview = page.locator('#tutor-turn [data-preview]');
  const streamed = await page.evaluate(() => window.tutorPreview);
  expect(streamed.trim().length).toBeGreaterThan(0);
  await expect(preview).toHaveText(streamed);
  await expect(page.locator('#tutor-history')).not.toContainText(message);
  await page.evaluate(() => window.finishTutorTurn());
  await expect(page.locator('#tutor-history')).toContainText(message);
  await expect(page.locator('#tutor-history')).toContainText(streamed);
  await expect(page.locator('#tutor-turn')).toBeHidden();
});
