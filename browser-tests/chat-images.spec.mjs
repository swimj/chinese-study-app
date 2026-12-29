import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';
import { screenshot, transferScreenshot } from './screenshots.mjs';

async function open(page, url) {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto(url);
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await expect(page.locator('#thread-picker')).toBeEnabled();
  return screenshot(page, 760, 320);
}

async function attach(page, form, file) {
  const picker = page.waitForEvent('filechooser');
  await form.getByRole('button', { name: 'Add image' }).press('Enter');
  await (await picker).setFiles(file);
  await expect(form.getByRole('img', { name: 'Attached image' })).toBeVisible();
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
}

test('an existing quick chat keeps an image through a conflicting turn, reload and Open conversation', async ({ page, fixtureURL, request }, info) => {
  const file = await open(page, fixtureURL);
  const state = async () => (await request.get(fixtureURL + '/api/state')).json();
  const before = await state();
  await page.locator('#new-quick-chat').click();
  const panel = page.locator('[data-quick-window]:visible');
  const field = panel.getByRole('textbox');
  const log = panel.getByRole('log');
  await field.fill('阳台上有什么鸟？');
  await field.press('Enter');
  await expect(log).toContainText('麻雀');
  const id = await panel.getAttribute('data-quick-window');
  const thread = async () => (await request.get(fixtureURL + '/api/threads/' + id)).json();
  await attach(page, panel.locator('form'), file);
  await panel.getByRole('button', { name: 'Remove image' }).press('Enter');
  await expect(field).toBeFocused();
  await transferScreenshot(field, file, 'paste');
  const preview = panel.getByRole('img', { name: 'Attached image' });
  await expect(preview).toBeVisible();
  await field.fill('你看！');
  await panel.screenshot({ path: info.outputPath('quick-image.png') });
  const other = await request.post(fixtureURL + '/api/action', { data: {
    type: 'chat', id: crypto.randomUUID(), target: 'thread', threadId: id,
    expectedLastTurnId: (await thread()).lastTurnId, message: '两只鸟', source: '',
  } });
  expect(other.ok()).toBeTruthy();
  await field.press('Enter');
  await expect(log).toContainText('两只鸟');
  await expect(field).toHaveValue('你看！');
  await expect(preview).toBeVisible();
  await field.press('Enter');
  await expect(log).toContainText('图片收到了');
  const sent = (await thread()).turns.at(-2);
  expect(sent.text).toBe('你看！');
  const href = '/api/attachments/' + sent.attachmentId;
  await page.reload();
  await expect(log.locator('.message-attachment')).toHaveAttribute('href', href);
  await panel.getByRole('link', { name: 'Open conversation' }).click();
  await expect(page.locator('#chat-history .message-attachment')).toHaveAttribute('href', href);
  await attach(page, page.locator('#chat-form'), file);
  await page.locator('#chat-draft').press('Enter');
  await expect(page.locator('#chat-history .message-attachment')).toHaveCount(2);
  const after = await state();
  expect(after.tutor).toEqual(before.tutor);
  expect(after.saved).toEqual(before.saved);
});

test('an image-only quick draft stays in its window and the sent picture survives closing', async ({ page, fixtureURL, request }, info) => {
  const file = await open(page, fixtureURL);
  await page.setViewportSize({ width: 900, height: 800 });
  await page.locator('#new-quick-chat').click();
  const first = page.locator('[data-quick-window]').last();
  await attach(page, first.locator('form'), file);
  const id = await first.getAttribute('data-quick-window');
  const original = page.locator('[data-quick-window="' + id + '"]');
  await page.locator('#new-quick-chat').click();
  await expect(page.locator('[data-quick-window]:visible')).toHaveCount(2);
  await expect(original.locator('.draft-image img')).toBeVisible();
  await expect(page.locator('[data-quick-window]:visible .draft-image img:visible')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('two-chats.png') });
  await original.getByRole('textbox').press('Enter');
  await expect(original.getByRole('log')).toContainText('图片收到了');
  const closed = page.waitForResponse(res => res.url().endsWith('/api/action') && res.request().postDataJSON().type === 'closeQuickChat');
  await original.getByRole('button', { name: 'Close Shared image' }).click();
  await closed;
  const detail = await (await request.get(fixtureURL + '/api/threads/' + id)).json();
  expect(detail.turns[0]).toMatchObject({ text: '', attachmentId: expect.stringMatching(/^[a-f0-9]{64}$/) });
});

test('Tutor keeps a pasted image and note across upload failure and lost receipt', async ({ page, fixtureURL }, info) => {
  const file = await open(page, fixtureURL);
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  const field = page.locator('#tutor-draft');
  const form = page.locator('#tutor-form');
  await field.fill('第二行呢？');
  await transferScreenshot(field, file, 'paste');
  await expect(form.locator('img')).toBeVisible();
  await page.route('**/api/attachments', route => route.abort(), { times: 1 });
  await field.press('Enter');
  await expect(form).toContainText('Upload failed');
  await expect(field).toHaveValue('第二行呢？');
  await expect(form.locator('img')).toBeVisible();
  const draft = await field.boundingBox();
  const preview = await form.locator('img').boundingBox();
  expect(draft.width).toBeGreaterThan(150);
  expect(draft.y).toBeGreaterThanOrEqual(preview.y + preview.height);
  await form.screenshot({ path: info.outputPath('tutor-retry.png') });
  const sends = [];
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type === 'tutor') {
      sends.push(action);
      if (sends.length === 1) {
        await route.fetch();
        return route.abort();
      }
    }
    return route.continue();
  });
  await form.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('#tutor-turn img')).toBeVisible();
  await page.locator('#tutor-turn').getByRole('button', { name: 'Retry' }).click();
  const sent = page.locator('#tutor-history .message').filter({ hasText: '第二行呢？' });
  await expect(sent).toHaveCount(1);
  expect(sends).toHaveLength(2);
  expect(sends[1]).toEqual(sends[0]);
  await page.reload();
  await expect(sent.locator('img')).toBeVisible();
  const opened = page.waitForEvent('popup');
  await sent.getByRole('link', { name: 'Open screenshot in a new tab' }).click();
  const tab = await opened;
  await expect(tab).toHaveURL(fixtureURL + '/api/attachments/' + sends[0].attachmentId);
  await tab.close();
});

test('Tutor accepts an image alone as the answer to a capture question', async ({ page, fixtureURL }) => {
  const file = await open(page, fixtureURL);
  await page.locator('#stash-anything').click();
  const field = page.locator('#word-text');
  await field.fill('A fragment of an old song');
  await field.press('Enter');
  await expect(page.locator('#tutor-preview')).toBeVisible();
  await page.locator('#tutor-preview').click();
  await expect(page.locator('#tutor-draft')).toHaveAttribute('placeholder', /Reply about/);
  await attach(page, page.locator('#tutor-form'), file);
  await page.locator('#tutor-draft').press('Enter');
  await expect(page.locator('#tutor-history .message').last()).toContainText('本月预算');
  await expect(page.locator('#tutor-history .message-attachment').last()).toBeVisible();
});
