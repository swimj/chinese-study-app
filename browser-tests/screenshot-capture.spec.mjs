import { expect, test } from '@playwright/test';
import { screenshot, transferScreenshot } from './screenshots.mjs';

function captureRequest(request) {
  return request.method() === 'POST' && request.url().endsWith('/api/action')
    && request.postDataJSON().type === 'capture';
}

test('keyboard attachment sends a normalized JPEG and reopens the tutor screenshot after reload', async ({ page, request }, info) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto('/');
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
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
  await expect(page.locator('#new-quick-chat')).toBeEnabled();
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

  const originalImage = await preview.getAttribute('src');
  const button = page.locator('#capture-submit');
  const failure = page.locator('#stash-failure');
  const retry = failure.getByRole('button', { name: 'Retry' });
  const upload = Promise.withResolvers();
  const save = Promise.withResolvers();
  let uploads = 0;
  await page.route('**/api/attachments', async route => {
    if (++uploads === 1) return route.fulfill({ status: 503, json: { error: 'Upload unavailable. Try again.' } });
    await upload.promise;
    return route.continue();
  });
  await note.press('Enter');
  await expect(failure).toContainText('Upload unavailable. Try again.');
  await expect(preview).toHaveAttribute('src', originalImage);
  await expect(note).toHaveValue(message);

  const attempts = [];
  await page.route('**/api/action', async route => {
    if (!captureRequest(route.request())) return route.continue();
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      await save.promise;
      return route.fulfill({ status: 503, json: { error: 'Tutor unavailable. Try again.' } });
    }
    if (attempts.length === 2) return route.fulfill({ status: 400, json: { error: 'Please send this draft again.' } });
    return route.continue();
  });
  await retry.focus();
  const frame = await button.boundingBox();
  const imageFrame = await preview.boundingBox();
  await page.keyboard.press('Enter');
  try {
    await expect(button).toHaveAttribute('data-waiting', '');
    await expect(button).toBeFocused();
    await expect(note).not.toBeEditable();
    expect(await button.boundingBox()).toEqual(frame);
    expect(await preview.boundingBox()).toEqual(imageFrame);
    await expect(preview).toHaveAttribute('src', originalImage);
    await button.press('Enter');
    const saving = page.waitForRequest(captureRequest);
    upload.resolve();
    await saving;
    await expect(button).toHaveAttribute('data-waiting', '');
    await expect(page.locator('.capture .turn-progress')).toHaveCount(0);
    expect(await button.boundingBox()).toEqual(frame);
    expect(await preview.boundingBox()).toEqual(imageFrame);
    await expect(preview).toHaveAttribute('src', originalImage);
  } finally {
    upload.resolve();
    save.resolve();
  }
  await expect(failure).toContainText('Tutor unavailable. Try again.');
  await expect(preview).toHaveAttribute('src', originalImage);
  await expect(note).toHaveValue(message);
  await retry.click();
  await expect(note).toBeEditable();
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(preview).toHaveAttribute('src', originalImage);
  await expect(note).toHaveValue(message);
  await expect(context).toHaveValue(source);
  await note.fill(message + '谢谢！');

  const captured = page.waitForRequest(captureRequest);
  await note.press('Enter');
  const edited = (await captured).postDataJSON();
  expect(edited).toMatchObject({
    type: 'capture', text: message + '谢谢！', context: source, attachmentId: attempts[0].attachmentId,
  });
  expect(edited.id).not.toBe(attempts[0].id);
  expect(uploads).toBe(2);
  await page.locator('#tutor-preview').click();
  await expect(page.getByRole('link', { name: 'Open screenshot in a new tab' }).last()).toBeVisible();
});
