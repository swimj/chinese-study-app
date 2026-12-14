import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { fixtureTest as test } from './isolated-fixture.mjs';

const shortcut = 'Control+Shift+y';
const bubble = page => page.getByRole('button', { name: 'Add developer note' });
const note = page => page.getByRole('textbox', { name: 'Developer note' });

test('the default journal has no shortcut, bubble or renderer', async ({ page, fixtureURL }) => {
  const assets = [];
  page.on('request', request => {
    if (/dev-notes|html2canvas/.test(request.url())) assets.push(request.url());
  });
  await page.goto(fixtureURL + '/#chat');
  const composer = page.locator('#chat-draft');
  await expect(composer).toBeVisible();
  await composer.focus();
  await page.keyboard.press(shortcut);
  await expect(composer).toBeFocused();
  await expect(page.locator('#dev-note-bubble')).toHaveCount(0);
  expect(assets).toEqual([]);
});

test.describe('developer mode', () => {
  test.use({ devNotes: true });

  test('save and cancel preserve a practice answer and its focus', async ({ page, request, fixtureURL, isMobile }, info) => {
    await page.goto(fixtureURL + '/#practice');
    await page.getByRole('button', { name: 'Review missed exercises' }).click();
    const answer = page.locator('#practice-body').getByRole('textbox');
    await answer.fill('只');
    if (isMobile) {
      await expect(bubble(page)).toBeHidden();
      await page.keyboard.press(shortcut);
      await expect(note(page)).toBeHidden();
      return;
    }
    const state = await (await request.get(fixtureURL + '/api/state')).json();
    const posts = [];
    page.on('request', req => {
      if (req.method() === 'POST') posts.push(new URL(req.url()).pathname);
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
    expect(posts).toEqual(['/api/dev-notes/screenshots', '/api/dev-notes']);
    const { notes } = await (await request.get(fixtureURL + '/api/dev-notes?after=0')).json();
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

  test('a renderer failure still saves the open paragraph and visible Tutor turns', async ({ page, fixtureURL, request, isMobile }) => {
    test.skip(isMobile, 'Desktop shortcut');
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
    const { notes } = await (await request.get(fixtureURL + '/api/dev-notes')).json();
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
    let uploadAttempted = false;
    await page.route('**/api/dev-notes/screenshots', route => {
      uploadAttempted = true;
      return route.abort();
    });
    await bubble(page).click();
    await note(page).fill('A long note '.repeat(220));
    await page.screenshot({ path: info.outputPath('enlarged.png') });
    await note(page).press('Enter');
    await expect(note(page)).toBeHidden();
    expect(uploadAttempted).toBe(true);
    const { notes } = await (await request.get(fixtureURL + '/api/dev-notes')).json();
    expect(notes[0]).not.toHaveProperty('attachmentId');
  });
});
