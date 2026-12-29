import test from 'node:test';
import { expect } from '@playwright/test';
import { createConnection } from '../storage/connections.ts';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';
import { clerkFixture, email } from './clerk.mjs';

test('the invitation opens an empty Home and access changes close and restore that same journal', async t => {
  const clerk = clerkFixture();
  const app = await hostedJournal(t, {}, undefined, { zone: 'Asia/Taipei', invitations: clerk.invitations });
  const operator = await app.openPage();
  await operator.getByText('Developer tools', { exact: true }).click();
  await operator.getByRole('link', { name: 'Invitations' }).click();
  await operator.getByLabel('Email address').fill(email('New'));
  await operator.getByRole('button', { name: 'Send invitation' }).click();
  await expect(operator.getByText('Pending', { exact: true })).toBeVisible();

  const page = await app.openPage({ who: 'New', signup: clerk.accept, viewport: { width: 390, height: 844 } });
  await page.getByRole('button', { name: 'Accept invitation' }).press('Enter');
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
  await expect(page).toHaveURL(app.origin + '/');
  await expect(page.locator('#history-entries')).toBeEmpty();
  await expect(page.locator('.developer-tools')).toHaveCount(0);
  expect((await (await app.account('New')).state()).settings.timeZone).toBe('Asia/Taipei');
  expect(app.calls()).toEqual([]);
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('我们改天再去吧。');
  await page.locator('#stash-keep').click();
  await expect(page.locator('#stash-receipt a')).toBeVisible();

  operator.on('dialog', dialog => dialog.accept());
  await operator.getByRole('button', { name: 'Refresh' }).click();
  await operator.getByRole('button', { name: 'Turn access off for ' + email('New') }).press('Enter');
  await expect(page.locator('#gate')).toContainText('Access changed');
  await expect(page.locator('.journal')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#gate')).toContainText('doesn’t have journal access');
  await operator.getByRole('button', { name: 'Turn access on for ' + email('New') }).click();
  await expect(operator.getByText('Joined', { exact: true })).toBeVisible();
  await page.locator('#reload').click();
  await expect(page.locator('.history-entry')).toContainText('我们改天再去吧。', { timeout: 10_000 });
});

test('a phone can reopen the ChatGPT original and see its review from History', async t => {
  const app = await hostedJournal(t, {}, undefined, { models: 'off' });
  const { token } = await createConnection(app.pools.migrator, app.ids.A, 'save_learning_moment');
  const response = await fetch(app.origin + '/api/tutor-mcp/moments', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ id: crypto.randomUUID(), title: 'Talking about rain', forms: ['又', '再'],
      learnerQuote: '昨天再下雨了。', difficulty: 'It already happened.', explicitSave: true }),
  });
  expect(response.status).toBe(200);
  await eventually('completed review', async () => (await app.state()).saved[0]?.triage?.status === 'done');
  const page = await app.openPage({ viewport: { width: 390, height: 844 } });
  const original = (await app.state()).saved[0];
  await page.locator('.history-entry').filter({ hasText: original.title }).click();
  const list = page.locator('.history-preview');
  await expect(list.getByText('External tutor · ChatGPT', { exact: true })).toBeVisible();
  await expect(list.locator('.external-quote')).toContainText('昨天再下雨了。');
  await expect(list.locator('.external-triage')).toContainText('Noticed correction · 又');
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test('reopen a photo and a circled follow-up, look up a word and resume reading at ' + viewport.width, async t => {
    const app = await hostedJournal(t, {}, undefined, { models: 'off', release: 'v1' });
    const page = await app.openPage({ viewport });
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#stash-photo').click();
    await (await chooser).setFiles('test/river-postcard.jpg');
    await page.locator('#word-text').fill('Beside the river');
    await page.locator('#stash-keep').click();
    await page.locator('#stash-receipt a').click();
    await page.reload();
    const photo = page.locator('.history-photo img').first();
    await expect(photo).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    const explore = page.getByRole('button', { name: 'Explore this photo' });
    const session = page.locator('#photo-session');
    await explore.click();
    await session.locator('.photo-pencil').click();
    await session.locator('.photo-point').press('Enter');
    await expect(session.locator('.photo-attachment .photo-mark')).toBeVisible();
    await session.getByRole('button', { name: 'Send follow-up' }).click();
    await expect(session.locator('.photo-marked .photo-mark')).toBeVisible();
    await page.reload();
    await explore.click();
    await expect(session.locator('.photo-marked .photo-mark')).toBeVisible();
    await page.locator('#photo-done').click();

    await page.goto(new URL('/#library', page.url()).href);
    await page.locator('#library-reading-after-the-show').click();
    const shortcut = page.getByRole('button', { name: 'Look up 散场', exact: true });
    const lookup = page.waitForResponse(r => r.url().endsWith('/api/reader-lookup'));
    await shortcut.press('Enter');
    const { answer } = await (await lookup).json();
    expect(answer.span).toBe('散场');
    await expect(page.locator('.an-gloss')).toContainText(answer.gloss);
    await page.getByRole('button', { name: 'Close lookup' }).click();
    await page.evaluate(() => { location.hash = 'read/library/after-the-show%2Fstreet'; });
    const street = page.locator('[data-annotation-owner="after-the-show"][data-annotation-block="street"]');
    await expect(street.locator('..')).toBeFocused();
    const bookmark = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.setBookmark);
    await page.getByRole('button', { name: 'Set bookmark' }).click();
    expect((await (await bookmark).json()).reading.positions['after-the-show']).toBe('street');
    await expect(page).toHaveURL(/#read\/library\/after-the-show$/);
    await page.reload();
    await expect(street.locator('..')).toBeFocused();
  });

  test('switch accounts during a reply in another tab at ' + viewport.width, async t => {
    const gate = Promise.withResolvers();
    const app = await hostedJournal(t, { chat: () => gate.promise });
    const page = await app.openPage({ viewport });
    await page.locator('#stash-phrase').click();
    const field = page.locator('#word-text');
    await field.fill('Private draft');
    await page.reload();
    await expect(field).toHaveValue('Private draft');
    const chat = await page.context().newPage();
    await chat.goto(page.url());
    await chat.locator('#new-quick-chat').click();
    const panel = chat.locator('[data-quick-window]:visible');
    const draft = panel.getByRole('textbox');
    await draft.fill('你今天做什么？');
    const thread = await panel.getAttribute('data-quick-window');
    await draft.press('Enter');
    await eventually('chat received', () => app.calls('chat').length);
    await page.bringToFront();
    await page.locator('#exit').press('Enter');
    await page.getByRole('button', { name: 'Sign in B' }).click();
    await page.locator('#stash-phrase').click();
    await expect(field).toHaveValue('');
    await expect(page.locator('#dev-note-bubble')).toHaveCount(0);
    await expect(page.getByText('Model activity')).toHaveCount(0);
    await expect(chat.locator('#gate')).toContainText('Sign-in changed');
    gate.resolve('今天我去图书馆。');
    const sender = await app.account('A', 2);
    await eventually('a saved reply only for A', async () =>
      (await sender.json('/api/threads/' + thread)).turns.at(-1)?.text === '今天我去图书馆。');
    expect((await (await app.account('B')).request('/api/threads/' + thread)).status).toBe(404);
    for (const tab of [page, chat]) {
      expect(await tab.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('Private draft');
      await expect(tab.locator('body')).not.toContainText('今天我去图书馆。');
    }
  });
}
