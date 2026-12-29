import { expect, test } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

const paragraph = '今天我们一起练习写中文。';
const threeLines = Array(3).fill(paragraph).join('\n');
const long = Array(18).fill(paragraph).join('\n');
const height = field => field.evaluate(el => el.clientHeight);

async function growsAndScrolls(field) {
  await expect(field).toBeVisible();
  const compact = await height(field);
  await field.fill(threeLines);
  await expect.poll(() => height(field)).toBeGreaterThan(compact);
  const middle = await height(field);
  await field.fill(long);
  await expect.poll(() => height(field)).toBeGreaterThan(middle);
  const capped = await height(field);
  const lineHeight = await field.evaluate(el => parseFloat(getComputedStyle(el).lineHeight));
  const maximumLines = await field.getAttribute('id') === 'reader-pasted-text' ? 12 : 7;
  expect(capped).toBeLessThanOrEqual(Math.ceil(maximumLines * lineHeight));
  await field.fill(long + '\n' + long);
  expect(await height(field)).toBe(capped);
  expect(await field.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0;
  })).toBe(true);
  await field.fill('');
  await expect.poll(() => height(field)).toBe(compact);
  return { compact, capped };
}

async function forceFallback(page) {
  // Exercise the non-native path even as more engines ship field-sizing.
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (...args) => args[0] !== 'field-sizing' && supports(...args);
  });
}

for (const surface of ['tutor', 'chat']) {
  fixtureTest(surface + ' grows, keeps IME Enter local and resets on send', async ({ page, fixtureURL }, info) => {
    // Make room for the chat's four lines before its viewport cap takes effect.
    if (surface === 'chat') await page.setViewportSize({ width: 1440, height: 1440 });
    await page.goto(fixtureURL);
    await expect(page.locator('#new-quick-chat')).toBeEnabled();
    if (surface === 'tutor') {
      await page.locator('#stash-question').click();
      await page.locator('#tutor-toggle').click();
    } else await page.locator('#new-quick-chat').click();
    const field = page.locator(surface === 'chat' ? '.quick-window:visible textarea' : '#tutor-draft');
    const { compact } = await growsAndScrolls(field);

    await field.fill(paragraph);
    await field.press('Shift+Enter');
    await expect(field).toHaveValue(paragraph + '\n');
    await field.press('End');
    await page.keyboard.insertText(paragraph);
    const message = await field.inputValue();
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      expect(await field.evaluate((el, flags) => el.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', bubbles: true, cancelable: true, ...flags,
      })), ime)).toBe(true);
      await expect(field).toHaveValue(message);
    }

    await field.fill(long);
    if (surface === 'tutor') {
      const log = page.locator('#tutor-messages');
      await expect(log).toBeInViewport();
      expect(await log.evaluate(el => {
        el.scrollTop = 0;
        el.scrollTop = el.scrollHeight;
        return el.clientHeight >= 48 && el.scrollTop > 0;
      })).toBe(true);
      await page.screenshot({ path: info.outputPath('tutor.png') });
    }

    const posted = page.waitForRequest(req => req.url().endsWith('/api/action') && req.method() === 'POST');
    await field.press('Enter');
    expect((await posted).postDataJSON()).toMatchObject({ type: surface, message: long });
    await expect(field).toHaveValue('');
    await expect.poll(() => height(field)).toBe(compact);
  });
}

test('restores a wrapped draft on reveal, resize and a non-bubbling input event', async ({ page }) => {
  await forceFallback(page);
  await page.goto('/');
  await page.addStyleTag({ content: 'textarea { field-sizing: fixed !important; }' });
  const field = page.locator('#tutor-draft');
  await page.locator('#stash-question').click();
  await page.locator('#tutor-toggle').click();
  const { compact, capped } = await growsAndScrolls(field);
  await field.fill(long);
  await page.locator('#tutor-back').click();
  await page.reload();
  await page.addStyleTag({ content: 'textarea { field-sizing: fixed !important; }' });
  await page.locator('#tutor-toggle').click();
  await expect(field).toHaveValue(long);
  await expect.poll(() => height(field)).toBe(capped);
  // A definitive rejection restores the submitted message through the app’s
  // non-bubbling input event after the composer has been cleared for a new turn.
  let rejectSubmission;
  await page.route('**/api/action', async route => {
    await new Promise(resolve => { rejectSubmission = resolve; });
    await route.fulfill({ status: 400, json: { error: 'Try again.' } });
  });
  await field.press('Enter');
  await expect(field).toHaveValue('');
  await expect.poll(() => height(field)).toBe(compact);
  await expect.poll(() => Boolean(rejectSubmission)).toBe(true);
  rejectSubmission();
  await expect(field).toHaveValue(long);
  await expect.poll(() => height(field)).toBe(capped);
  await field.fill('');
  await expect.poll(() => height(field)).toBe(compact);
  await field.fill(paragraph.repeat(7));
  await field.evaluate(el => { el.style.maxWidth = '7em'; });
  await expect.poll(() => field.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
});

test('wall, context, margin, open practice and pasted articles grow inside their own forms', async ({ page, request }) => {
  const state = await (await request.get('/api/state')).json();
  const note = state.annotationThreads.find(thread => thread.anchor.surface === 'read');
  // Select an open-writing card and a reading with a paste repair in the fixture.
  state.practice.card = { id: 'writing', kind: 'open', prompt: '今天发生了什么？' };
  state.reading.documents[0].canPaste = true;
  state.reading.documents[0].sourceUrl = 'https://example.org/reading';
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  // Re-entering Practice refreshes its daily total and current card together.
  await page.route('**/api/practice', route => route.fulfill({ json: {
    revision: state.practiceRevision, practice: state.practice, attempts: state.attempts, observations: [], notice: state.notice,
  } }));
  // A reader bookmark acknowledgement also returns a full journal snapshot.
  await page.route('**/api/action', route => route.fulfill({ json: state }));
  await page.goto('/');
  const word = page.locator('#word-text');
  await page.locator('#stash-anything').click();
  await growsAndScrolls(word);
  await word.fill(paragraph);
  await word.press('Enter');
  const context = page.locator('#word-context');
  await growsAndScrolls(context);
  await context.fill(threeLines);
  await context.press('Escape');
  await word.press('Enter');
  await expect(context).toHaveValue(threeLines);

  await page.goto('/#read/annotation/' + note.id);
  await growsAndScrolls(page.locator('.an-input'));
  await page.goto('/#practice');
  await growsAndScrolls(page.locator('.practice-response textarea'));
  await page.goto('/#home/import/' + state.reading.documents[0].id);
  await growsAndScrolls(page.locator('#reader-pasted-text'));
});

test('a long reply label stays compact and dismissing the target keeps the draft', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 650 });
  const label = paragraph.repeat(12);
  await page.addInitScript(label => {
    sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({
      tutorOpen: true, tutorReply: { label, captureQuestionId: 'question' },
    }));
  }, label);
  await page.goto('/');
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  const field = page.getByRole('textbox', { name: 'Reply about ' + label, exact: true });
  await expect(field).toBeVisible();
  expect(await field.evaluate(el => el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
  await field.fill(threeLines);
  await page.getByRole('button', { name: 'Stop replying about ' + label }).click();
  const draft = page.getByRole('textbox', { name: 'Message tutor', exact: true });
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue(threeLines);
});

test('the floating tutor fits above a phone keyboard with a long source and draft', { tag: '@webkit-phone' }, async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.addInitScript(() => {
    sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({
      tutorOpen: true, tutorContext: { label: '河边的报刊亭 '.repeat(35) },
    }));
  });
  await page.goto('/#library');
  await expect(page.locator('#tutor-context')).toBeVisible();
  const field = page.locator('#tutor-draft');
  await field.fill(long);
  // iOS leaves the layout viewport tall and may pan it as the keyboard opens.
  await page.evaluate(() => {
    Object.defineProperties(visualViewport, {
      height: { value: 330, configurable: true },
      offsetTop: { value: 40, configurable: true },
    });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await page.locator('#tutor').screenshot({ path: info.outputPath('phone-tutor.png') });
  const log = await page.locator('#tutor-messages').boundingBox();
  const draft = await field.boundingBox();
  expect(log.y).toBeGreaterThanOrEqual(40);
  expect(log.height).toBeGreaterThanOrEqual(48);
  expect(draft.height).toBeLessThanOrEqual(83);
  expect(draft.y + draft.height).toBeLessThanOrEqual(370);
});
