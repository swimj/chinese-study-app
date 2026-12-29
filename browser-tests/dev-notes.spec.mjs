import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { fixtureTest as test } from './isolated-fixture.mjs';

const shortcut = 'Control+Shift+y';
const bubble = page => page.getByRole('button', { name: 'Add developer note' });
const note = page => page.getByRole('textbox', { name: 'Developer note' });

async function savedNotes(request, fixtureURL, count = 1) {
  const read = async () => (await (await request.get(fixtureURL + '/api/dev-notes?after=0')).json()).notes;
  await expect.poll(async () => (await read()).length, { timeout: 15000 }).toBe(count);
  return read();
}

const queued = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('mandarin-journal-dev-notes');
  open.onsuccess = () => {
    const db = open.result;
    const request = db.transaction('notes').objectStore('notes').getAll();
    request.onsuccess = () => resolve(request.result.map(({ note, jpeg }) => ({ ...note, bytes: jpeg?.size })));
    request.onerror = () => reject(request.error);
    db.close();
  };
  open.onerror = () => reject(open.error);
}));

test('the default journal has no shortcut, bubble or renderer', async ({ page, fixtureURL }) => {
  const assets = [];
  page.on('request', request => {
    if (/dev-notes|html2canvas/.test(request.url())) assets.push(request.url());
  });
  await page.goto(fixtureURL);
  await page.locator('#new-quick-chat').click();
  const composer = page.locator('.quick-window textarea');
  await expect(composer).toBeVisible();
  await composer.focus();
  await page.keyboard.press(shortcut);
  await expect(composer).toBeFocused();
  await expect(page.locator('#dev-note-bubble')).toHaveCount(0);
  expect(assets).toEqual([]);
});

test.describe('developer mode', () => {
  test.use({ fixtureDeck: 'keyboard', devNotes: true });

  test('save and cancel preserve a practice answer and its focus', { tag: '@chrome-phone' }, async ({ page, request, fixtureURL, isMobile }, info) => {
    // The note describes the rendered snapshot. Reporting the browser's
    // time zone can advance the server revision after that initial read.
    const loaded = page.waitForResponse(fixtureURL + '/api/state');
    await page.goto(fixtureURL + '/#practice');
    const state = await (await loaded).json();
    const answer = page.locator('#practice-body').getByRole('textbox');
    await answer.fill('只');
    if (isMobile) {
      await expect(bubble(page)).toBeHidden();
      await page.keyboard.press(shortcut);
      await expect(note(page)).toBeHidden();
      return;
    }
    const posts = [];
    page.on('request', req => {
      // The practice card can independently confirm its first paint.
      const path = new URL(req.url()).pathname;
      if (req.method() === 'POST' && path !== '/api/display') posts.push(path);
    });
    await bubble(page).click();
    await expect(note(page)).toBeFocused();
    await note(page).fill('discard');
    await page.keyboard.press('Escape');
    await expect(answer).toBeFocused();
    expect(posts).toEqual([]);
    await page.keyboard.press(shortcut);
    await expect(note(page)).toBeFocused();
    await expect(note(page)).toHaveValue('');
    await note(page).fill('Check the cloze spacing.');
    await page.screenshot({ path: info.outputPath('practice-note.png') });
    await page.keyboard.press('Enter');
    await expect(note(page)).toBeHidden();
    await expect(answer).toBeFocused();
    await expect(answer).toHaveValue('只');
    const notes = await savedNotes(request, fixtureURL);
    expect(posts).toEqual(['/api/dev-notes/screenshots', '/api/dev-notes']);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      text: 'Check the cloze spacing.',
      context: { room: 'practice', revision: state.revision, practiceRevision: state.practiceRevision,
        practice: { cardId: state.practice.card.id, kind: state.practice.card.kind, step: 'answer' },
        capturedAt: expect.any(String), viewport: page.viewportSize() },
    });
    const image = await request.get(fixtureURL + '/api/dev-notes/screenshots/' + notes[0].attachmentId);
    expect(image.headers()['content-type']).toBe('image/jpeg');
    const bytes = await image.body();
    expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(bytes.length).toBeLessThanOrEqual(1024 * 1024);
    await writeFile(info.outputPath('rendered.jpg'), bytes);
    expect((await request.get(fixtureURL + '/api/attachments/' + notes[0].attachmentId)).status()).toBe(404);
  });

  test('a developer note on a linked answer identifies that attempt', async ({ page, request, fixtureURL, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    const { attempts } = await (await request.get(fixtureURL + '/api/state')).json();
    const earlier = attempts.at(-2);
    await page.goto(fixtureURL + '/#practice/attempt/' + earlier.id);
    await expect(page.locator('#attempt-detail .prompt')).toContainText(earlier.card.prompt);
    await bubble(page).click();
    await note(page).fill('Check the feedback on this answer.');
    await note(page).press('Enter');
    const [saved] = await savedNotes(request, fixtureURL);
    expect(saved.context.practice).toEqual({
      cardId: earlier.card.id, kind: earlier.card.kind, attemptId: earlier.id, step: 'feedback',
    });
  });

  test('a renderer failure still saves the open paragraph and visible Tutor turns', async ({ page, fixtureURL, request, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    await page.addInitScript(() => { HTMLImageElement.prototype.decode = async () => { throw new Error('decode failed'); }; });
    await page.route('**/html2canvas.js', route => route.fulfill({
      contentType: 'text/javascript', body: 'export default () => { throw new Error("render failed"); }',
    }));
    await page.goto(fixtureURL + '/#read/source/riverside-kiosk%2Fkey');
    await expect(page.locator('.reader-text[data-annotation-block="key"]')).toBeInViewport();
    await page.locator('#tutor-toggle').click();
    const draft = page.locator('#tutor-draft');
    await draft.fill('未发送');
    await bubble(page).click();
    await note(page).fill('Review this paragraph');
    await note(page).press('Enter');
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue('未发送');
    await expect(note(page)).toBeHidden();
    await expect(page.locator('#notice')).toBeHidden();
    const notes = await savedNotes(request, fixtureURL);
    expect(notes[0]).not.toHaveProperty('attachmentId');
    expect(notes[0].context.reading).toEqual({ documentId: 'riverside-kiosk', paragraphId: 'key' });
    expect(notes[0].context.turns.at(-1)).toMatchObject({ channel: 'tutor', text: expect.any(String) });
    expect(JSON.stringify(notes)).not.toContain('未发送');
  });

  test('the bubble clears an overflowing chat bar and Tutor at desktop sizes', async ({ page, fixtureURL, request, isMobile }, info) => {
    test.skip(isMobile, 'Desktop chat bar');
    for (const title of ['我们上一次去湖边看见的鸟，今天又飞回来了吗？', '在车站', '做晚饭', '下周的音乐会', '去公园']) {
      const created = await request.post(fixtureURL + '/api/action', { data: {
        id: crypto.randomUUID(), type: 'newThread', title, quick: true,
      } });
      expect(created.ok()).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(fixtureURL + '/#practice');
    await expect(bubble(page)).toBeVisible();
    await page.locator('#quick-overflow-toggle').click();
    for (const width of [1440, 1024, 800]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 });
      if (width === 800) await page.addStyleTag({ content: 'html:root { font-size: 125%; }' });
      await expect(page.locator('#quick-overflow-list')).toBeVisible();
      const b = await bubble(page).boundingBox();
      for (const id of ['chat-rail', 'quick-overflow-list', 'tutor-toggle']) {
        const other = await page.locator('#' + id).boundingBox();
        expect(b.y + b.height < other.y || b.x + b.width < other.x).toBe(true);
      }
      await page.screenshot({ path: info.outputPath('dev-notes-' + width + '.png') });
    }
    let attempts = 0;
    await page.route('**/api/dev-notes/screenshots', route => {
      attempts++;
      return attempts === 1 ? route.abort() : route.continue();
    });
    await bubble(page).click();
    await note(page).fill('A long note '.repeat(220));
    await page.screenshot({ path: info.outputPath('enlarged.png') });
    await note(page).press('Enter');
    await expect(note(page)).toBeHidden();
    const notes = await savedNotes(request, fixtureURL);
    expect(attempts).toBe(2);
    expect(notes[0].attachmentId).toMatch(/^[a-f0-9]{64}$/);
  });

  test('a slow capture and a lost note receipt never block the editor or lose the image', async ({ page, fixtureURL, request, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        original.call(this, blob => { window.finishCapture = () => callback(blob); }, ...args);
      };
    });
    const receipts = [];
    const release = Promise.withResolvers();
    await page.route('**/api/dev-notes', async route => {
      const response = await route.fetch();
      receipts.push(await response.json());
      if (receipts.length === 1) {
        await release.promise;
        await route.abort();
      } else {
        await route.fulfill({ response });
      }
    });
    await page.goto(fixtureURL);
    await page.locator('#new-quick-chat').click();
    const draft = page.locator('.quick-window textarea');
    await draft.focus();
    await bubble(page).click();
    await note(page).fill('Still rendering');
    await note(page).press('Enter');
    await expect(note(page)).toBeHidden({ timeout: 1000 });
    await expect(draft).toBeFocused();
    expect((await queued(page))[0].bytes).toBeUndefined();
    expect(receipts).toEqual([]);
    await page.waitForFunction(() => window.finishCapture !== undefined);
    await page.evaluate(() => window.finishCapture());
    await expect.poll(() => receipts.length).toBe(1);
    expect((await queued(page))[0].bytes).toBeGreaterThan(0);
    await draft.fill('继续');
    release.resolve();
    await expect.poll(() => queued(page)).toEqual([]);
    expect(receipts).toEqual([{ id: 1 }, { id: 1 }]);
    expect((await savedNotes(request, fixtureURL))[0].attachmentId).toBeTruthy();
  });

  test('offline saves survive reload and complete a text-only pagehide send', async ({ page, fixtureURL, request, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    let offline = true;
    let failures = 0;
    await page.route('**/api/dev-notes/screenshots', route => {
      if (!offline) return route.continue();
      failures++;
      return route.abort();
    });
    await page.addInitScript(() => {
      const send = window.fetch;
      window.keepalives = [];
      window.fetch = (url, options) => {
        if (options?.keepalive) window.keepalives.push(JSON.parse(options.body));
        return send(url, options);
      };
    });
    await page.goto(fixtureURL);
    await bubble(page).click();
    await note(page).fill('Saved offline');
    await page.getByRole('button', { name: 'Save ↵' }).click();
    await expect(note(page)).toBeHidden({ timeout: 1000 });
    await expect.poll(() => failures).toBeGreaterThan(0);
    const [local] = await queued(page);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    const [early] = await savedNotes(request, fixtureURL);
    const { clientId, bytes, ...observation } = local;
    expect(bytes).toBeGreaterThan(0);
    expect(early).toEqual({ ...observation, id: 1 });
    expect(await page.evaluate(() => window.keepalives)).toEqual([{ clientId, ...observation }]);
    expect(await queued(page)).toEqual([local]);
    await page.reload();
    await expect(bubble(page)).toBeVisible();
    expect(await queued(page)).toEqual([local]);
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => queued(page), { timeout: 15000 }).toEqual([]);
    const [complete] = await savedNotes(request, fixtureURL);
    expect(complete).toMatchObject({ ...early, attachmentId: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });

  test('a reload with a stalled capture drains text even when the first receipt is invalid', async ({ page, fixtureURL, request, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.toBlob = () => {};
      // Chrome can finish keepalives outside page.route during navigation.
      // Simulate a lost closing request at the source, before the page unloads.
      const send = window.fetch;
      window.fetch = (url, options) => options?.keepalive
        ? Promise.reject(new TypeError('offline')) : send(url, options);
    });
    let offline = true;
    let attempts = 0;
    await page.route('**/api/dev-notes', route => {
      if (offline) return route.abort();
      attempts++;
      if (attempts === 1) return route.fulfill({ json: {} });
      return route.continue();
    });
    await page.goto(fixtureURL);
    await bubble(page).click();
    await note(page).fill('Keep text');
    await note(page).press('Enter');
    await expect(note(page)).toBeHidden({ timeout: 1000 });
    await page.reload();
    await expect(bubble(page)).toBeVisible();
    expect((await queued(page))[0].text).toBe('Keep text');
    offline = false;
    const [saved] = await savedNotes(request, fixtureURL);
    expect(attempts).toBe(2);
    expect(saved.text).toBe('Keep text');
    expect(saved).not.toHaveProperty('attachmentId');
    await expect.poll(() => queued(page)).toEqual([]);
  });

  test('a rejected note stays queued without blocking later saves', async ({ page, fixtureURL, request, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    let rejected = 0;
    await page.route('**/api/dev-notes', route => {
      if (route.request().postDataJSON().text === 'Try again') {
        rejected++;
        return route.fulfill({ status: 503 });
      }
      return route.continue();
    });
    await page.goto(fixtureURL);
    for (const text of ['Try again', 'Deliver now']) {
      await bubble(page).click();
      await note(page).fill(text);
      await note(page).press('Enter');
      await expect(note(page)).toBeHidden();
      await expect.poll(() => rejected).toBeGreaterThan(0);
    }
    expect((await savedNotes(request, fixtureURL))[0].text).toBe('Deliver now');
    await expect.poll(() => queued(page)).toMatchObject([{ text: 'Try again' }]);
  });

  test('a storage failure leaves the note editable and unsent', async ({ page, fixtureURL, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
    await page.addInitScript(() => {
      IDBObjectStore.prototype.add = function () { throw new DOMException('Full', 'QuotaExceededError'); };
    });
    const posts = [];
    page.on('request', req => {
      if (req.url().includes('/api/dev-notes')) posts.push(req.url());
    });
    await page.goto(fixtureURL);
    await bubble(page).click();
    await note(page).fill('Still here');
    await note(page).press('Enter');
    await expect(page.locator('#dev-note [role=alert]')).toContainText('browser storage');
    await expect(note(page)).toBeFocused();
    await expect(note(page)).toHaveValue('Still here');
    await note(page).press('Escape');
    expect(posts).toEqual([]);
  });
});
