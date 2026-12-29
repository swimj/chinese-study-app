import test from 'node:test';
import { expect } from '@playwright/test';
import { createConnection } from '../storage/connections.ts';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';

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
  await page.getByRole('link', { name: 'Open saved item' }).click();
  const list = page.locator('#saved-items');
  await expect(list.getByText('External tutor · ChatGPT', { exact: true })).toBeVisible();
  await expect(list.locator('.external-quote')).toContainText('昨天再下雨了。');
  await expect(list.locator('.external-triage')).toContainText('Noticed correction · 又');
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test('keep a photo, reopen it, look up a word and resume reading at ' + viewport.width, async t => {
    const app = await hostedJournal(t, {}, undefined, { models: 'off', release: 'v1' });
    const page = await app.openPage({ viewport });
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#stash-photo').click();
    await (await chooser).setFiles('test/river-postcard.jpg');
    // The point button exists while the file is still decoding. A key
    // press at that point can submit the form instead of selecting a region.
    const point = page.locator('#photo-focus .photo-point');
    await expect(point).toBeVisible();
    await point.press('Enter');
    await expect(page.locator('#photo-focus .photo-mark')).toBeVisible();
    await page.locator('#stash-keep').click();
    await page.locator('#stash-receipt a').click();
    await page.reload();
    const photo = page.locator('.saved-photo img').first();
    await expect(photo).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('.saved-photo .photo-mark').first()).toBeVisible();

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
