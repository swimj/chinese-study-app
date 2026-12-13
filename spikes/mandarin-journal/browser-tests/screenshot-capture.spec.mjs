import { expect, test } from '@playwright/test';

async function screenshot(page, width, height) {
  const bytes = await page.evaluate(async ({ width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fffbf2';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#20342d';
    context.font = '48px sans-serif';
    context.fillText('请问，去火车站怎么走？', 24, 72);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await png.arrayBuffer()));
  }, { width, height });
  return { name: 'test-screenshot.png', mimeType: 'image/png', buffer: Buffer.from(bytes) };
}

async function transferScreenshot(field, { name, mimeType, buffer }, kind) {
  await field.evaluate((element, { name, mimeType, bytes, kind }) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
    const event = kind === 'paste'
      ? new Event('paste', { bubbles: true, cancelable: true })
      : new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true });
    // Firefox supplies its own empty clipboard for constructed ClipboardEvents.
    // Give the simulated paste the same file list a system paste hands to the form.
    if (kind === 'paste') Object.defineProperty(event, 'clipboardData', { value: transfer });
    element.dispatchEvent(event);
  }, { name, mimeType, bytes: [...buffer], kind });
}

function captureRequest(request) {
  return request.method() === 'POST' && request.url().endsWith('/api/action')
    && request.postDataJSON().type === 'capture';
}

test('keyboard attachment sends a normalized JPEG and reopens the tutor screenshot after reload', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto('/');
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await expect(page.locator('#thread-picker')).toBeEnabled();
  await page.locator('#stash-anything').click();
  const attach = page.getByRole('button', { name: 'Attach screenshot', exact: true });
  const picker = page.waitForEvent('filechooser');
  await attach.press('Enter');
  await (await picker).setFiles(await screenshot(page, 2400, 1200));
  const preview = page.getByRole('img', { name: 'Attached screenshot' });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate(img => [img.naturalWidth, img.naturalHeight])).toEqual([1600, 800]);
  const note = page.getByRole('textbox', { name: 'Note or question about the screenshot' });
  await expect(note).toBeFocused();
  await expect(note).toHaveValue('');
  const replace = page.getByRole('button', { name: 'Replace screenshot', exact: true });
  await expect(replace.locator('svg')).toBeVisible();
  await note.fill('A note about the new picture');
  const replacement = page.waitForEvent('filechooser');
  await replace.press('Enter');
  await (await replacement).setFiles(await screenshot(page, 2000, 1500));
  await expect.poll(() => preview.evaluate(img => [img.naturalWidth, img.naturalHeight])).toEqual([1600, 1200]);
  await expect(note).toHaveValue('A note about the new picture');
  await note.fill('');
  const card = page.getByRole('region', { name: 'Stash anything' });
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await card.screenshot({ path: info.outputPath('phone-screenshot-composer.png') });

  const uploaded = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/attachments'));
  const captured = page.waitForRequest(captureRequest);
  await note.press('Enter');
  const upload = await uploaded;
  expect(upload.headers()['content-type']).toBe('image/jpeg');
  const action = (await captured).postDataJSON();
  expect(action).toEqual({ id: expect.any(String), type: 'capture', captureKind: 'anything', text: '', attachmentId: expect.stringMatching(/^[0-9a-f]{64}$/) });
  const stored = await request.get('/api/attachments/' + action.attachmentId);
  expect(stored.ok()).toBe(true);
  const bytes = await stored.body();
  expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  expect(bytes.length).toBeLessThan(1024 * 1024);

  const thumbnail = page.getByRole('link', { name: 'Open screenshot in a new tab' }).last();
  await page.locator('#tutor-preview').click();
  await expect(thumbnail).toBeVisible();
  await expect(thumbnail).toHaveAttribute('href', '/api/attachments/' + action.attachmentId);
  await expect.poll(() => thumbnail.locator('img').evaluate(img => img.naturalWidth)).toBe(1600);
  await page.reload();
  await expect(thumbnail).toBeVisible();
  await expect.poll(() => thumbnail.locator('img').evaluate(img => img.naturalWidth)).toBe(1600);
  const opened = page.waitForEvent('popup');
  await thumbnail.click();
  const imageTab = await opened;
  await expect(imageTab).toHaveURL(new RegExp('/api/attachments/' + action.attachmentId + '$'));
  await imageTab.close();
});

test('paste and drop preserve the note through file, upload and capture errors', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#thread-picker')).toBeEnabled();
  await page.locator('#stash-anything').click();
  const original = page.getByRole('textbox', { name: 'A word, a link, or a sentence', exact: true });
  const note = page.getByRole('textbox', { name: 'Note or question about the screenshot' });
  const preview = page.getByRole('img', { name: 'Attached screenshot' });
  const status = page.locator('#capture-image-status');
  const context = page.locator('#word-context');
  const message = '请问，去火车站怎么走？';
  const source = 'From a conversation about the train station.';
  const png = await screenshot(page, 480, 240);
  await original.fill(message);
  await original.press('Enter');
  await context.fill(source);
  await transferScreenshot(context, png, 'paste');
  await expect(note).toHaveValue(message);
  await expect(page.getByRole('textbox', { name: 'Context', exact: true })).toHaveValue(source);
  await expect(preview).toBeVisible();
  await page.getByRole('button', { name: 'Remove screenshot' }).click();
  await expect(preview).toBeHidden();
  await expect(context).toHaveValue(source);
  await context.press('Escape');
  await expect(original).toHaveValue(message);

  await transferScreenshot(original, png, 'drop');
  await expect(preview).toBeVisible();
  await transferScreenshot(note, { name: 'readme.txt', mimeType: 'text/plain', buffer: Buffer.from('text') }, 'drop');
  await expect(status).toHaveText('Choose an image for the screenshot.');
  await note.evaluate(element => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }));
    element.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
  });
  await expect(status).toHaveText('Choose an image under 20 MB.');
  await expect(preview).toBeVisible();
  await expect(note).toHaveValue(message);

  let uploads = 0;
  await page.route('**/api/attachments', route => {
    if (++uploads === 1) return route.fulfill({ status: 503, json: { error: 'Upload unavailable. Try again.' } });
    return route.continue();
  });
  await note.press('Enter');
  await expect(status).toHaveText('Upload unavailable. Try again.');
  await expect(preview).toBeVisible();
  await expect(note).toHaveValue(message);

  let attempts = 0;
  await page.route('**/api/action', route => {
    if (!captureRequest(route.request())) return route.continue();
    if (++attempts === 1) return route.fulfill({ status: 503, json: { error: 'Tutor unavailable. Try again.' } });
    if (attempts === 2) return route.fulfill({ status: 400, json: { error: 'Please send this draft again.' } });
    return route.continue();
  });
  await note.press('Enter');
  const pending = page.locator('.capture .turn-progress');
  await expect(pending.getByText('Tutor unavailable. Try again.')).toBeVisible();
  await expect(pending.getByRole('img', { name: 'Submitted screenshot' })).toBeVisible();
  await expect(preview).toBeHidden();
  await original.fill('A newer note');
  await pending.getByRole('button', { name: 'Retry' }).click();

  await page.getByRole('button', { name: 'Use draft · ' + message }).click();
  await expect(preview).toBeVisible();
  await expect(note).toHaveValue(message);
  await expect(page.getByRole('button', { name: 'Use draft · A newer note' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();

  const captured = page.waitForRequest(captureRequest);
  await note.press('Enter');
  expect((await captured).postDataJSON()).toMatchObject({
    type: 'capture', text: message, context: source, attachmentId: expect.any(String),
  });
  expect(uploads).toBe(2);
  await page.locator('#tutor-preview').click();
  await expect(page.getByRole('link', { name: 'Open screenshot in a new tab' }).last()).toBeVisible();
});
