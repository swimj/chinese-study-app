import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';
import { screenshot, transferScreenshot } from './screenshots.mjs';

const question = 'How do I use 透透气?';
const field = page => page.locator('#tutor-draft');
const about = page => page.locator('#tutor-context-label');
const back = page => page.locator('#tutor-back').click();
const open = page => page.locator('#tutor-toggle').click();
const follow = page => page.locator('.capture-follow-up');
const state = async page => (await page.request.get(new URL('/api/state', page.url()).href)).json();

test.beforeEach(async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 375, height: 760 } : { width: 1280, height: 850 });
});

async function capture(page, text) {
  const input = page.locator('#word-text');
  await input.fill(text);
  const done = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON().type === 'capture');
  await input.press('Enter');
  expect((await done).ok()).toBe(true);
  await expect(page.locator('#thread-picker')).toBeEnabled();
}

async function preview(page, url) {
  await page.goto(url);
  await expect(page.locator('#thread-picker')).toBeEnabled();
  await page.locator('#stash-question').click();
  await capture(page, question);
  await page.locator('#tutor-preview').click();
  await expect(page.locator('.selected-exchange')).toContainText('透透气');
  await expect(about(page)).toBeHidden();
}

async function send(page, message) {
  const sent = page.waitForRequest(r => r.url().endsWith('/api/action') && r.postDataJSON().type === 'tutor');
  await field(page).fill(message);
  await field(page).press('Enter');
  const action = (await sent).postDataJSON();
  await expect(page.locator('#tutor-history .out').last()).toContainText(message);
  return action;
}

async function sendPair(page, selected, room) {
  await expect(about(page)).toHaveText('About ' + selected.sourceLabel);
  const first = await send(page, 'Could you explain this?');
  expect(first).toMatchObject(selected);
  await expect(about(page)).toBeHidden();
  const second = await send(page, 'Why?');
  expect(second).toMatchObject(room);
  expect(second.referenceId).toBeUndefined();
  expect(second.sourceLabel).toBe(room.sourceLabel);
}

const home = { surface: 'home', source: 'Journal' };

test('reading a preview leaves later questions under Journal, including the saved turn', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }) => {
  await preview(page, fixtureURL);
  const indoors = await send(page, 'Does it work indoors?');
  expect(indoors).toMatchObject(home);
  expect(indoors.sourceLabel).toBeUndefined();
  if (isMobile) await back(page);
  for (const word of ['报备', '鸟食', '分心', '挪', '散场']) await capture(page, 'How do I use ' + word + '?');
  if (isMobile) await open(page);
  const action = await send(page, 'Can a meeting 散场?');
  expect(action).toMatchObject(home);
  expect(action.sourceLabel).toBeUndefined();
  const pair = (await state(page)).tutor.slice(-2);
  expect(pair[0]).toMatchObject({ id: action.id, text: action.message });
  for (const turn of pair) {
    expect(turn.source).toBe('Journal');
    expect(turn.sourceLabel).toBeUndefined();
  }
});

test('Follow up attaches the completed exchange once', async ({ page, fixtureURL }) => {
  await preview(page, fixtureURL);
  const reply = (await state(page)).tutor.at(-1);
  await follow(page).last().click();
  await sendPair(page, { surface: 'home', sourceLabel: question, source: question + '\nTutor: ' + reply.text }, home);
});

test('Discuss reflection returns to the conversation on the second send', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#chat');
  const summary = page.locator('.reflection-summary').last();
  await summary.locator('summary').click();
  await summary.getByText('Discuss reflection').click();
  const { reflections, chat, threads, activeThreadId } = await state(page);
  const reflection = reflections.findLast(r => r.threadId === activeThreadId);
  const { title } = threads.find(t => t.id === activeThreadId);
  await sendPair(page, { surface: 'chat', sourceLabel: 'this reflection', referenceId: reflection.id, source: reflection.overview },
    { surface: 'chat', sourceLabel: title, source: [title, ...chat.slice(-2).map(m => m.text)].join('\n') });
});

test('Point to something attaches one scrapbook piece once', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL + '/#scrapbook');
  await open(page);
  await field(page).fill('Tell me about this');
  await expect(about(page)).toBeHidden();
  await page.locator('#tutor-point').click();
  const piece = page.locator('#saved-items .scrap').first();
  const title = await piece.evaluate(el => el.closest('.cluster').querySelector('.cluster-title').textContent);
  const text = (await piece.innerText()).replace(/\s+/g, ' ').trim();
  await piece.click();
  const lead = (await piece.locator('q, mark, strong').first().textContent()).trim();
  const label = lead.length > 24 ? lead.slice(0, 23) + '…' : lead;
  await sendPair(page, { surface: 'home', sourceLabel: label, source: [title, text].filter(Boolean).join('\n') },
    { surface: 'home', source: 'Scrapbook' });
  await expect(page.locator('.asked')).toHaveCount(0);
});

async function ask(page, url) {
  await page.goto(url + '/#practice');
  await page.locator('#practice-body').getByRole('button', { name: '只是', exact: true }).click();
  await page.getByRole('button', { name: 'Ask the tutor about this answer' }).click();
  await expect(about(page)).toHaveText('About your practice answer');
}

test('Ask attaches the attempt once, then only the current prompt', async ({ page, fixtureURL }) => {
  await ask(page, fixtureURL);
  const { attempts, practice } = await state(page);
  const attempt = attempts.findLast(a => a.card.id === practice.card.id);
  const prompt = practice.card.prompt;
  await sendPair(page, { surface: 'practice', sourceLabel: 'your practice answer', referenceId: attempt.id,
    source: [prompt, attempt.answer, attempt.result.feedback].join('\n') }, { surface: 'practice', source: prompt });
});

test('A linked answer describes the included answer after × and sends that attempt', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  if (!isMobile) await page.setViewportSize({ width: 800, height: 820 });
  await page.goto(fixtureURL + '/#practice');
  await page.addStyleTag({ content: ':root { font-size: 125% }' });
  const read = page.waitForResponse(r => r.url().includes('/api/practice/attempt?'));
  await page.goto(fixtureURL + '/#practice/attempt/' + (await state(page)).attempts.at(-1).id);
  const { attempt } = await (await read).json();
  await page.getByRole('button', { name: 'Ask the tutor about this answer' }).press('Enter');
  const cue = page.locator('#tutor-feedback-context');
  await expect(cue).toBeHidden();
  await page.locator('#clear-context').press('Enter');
  await expect(about(page)).toBeHidden();
  await expect(field(page)).toBeFocused();
  await expect(cue).toBeInViewport();
  await expect(field(page)).toHaveAccessibleDescription('Includes this practice answer and feedback');
  await page.locator('#tutor').screenshot({ path: info.outputPath('feedback.png') });
  const action = await send(page, 'Why?');
  expect(action).toMatchObject({ surface: 'practice', referenceId: attempt.id, source: attempt.card.prompt });
  expect(action.sourceLabel).toBeUndefined();
  const saved = (await state(page)).tutor.at(-2);
  expect(saved.reference).toMatchObject({ kind: 'attempt', id: attempt.id });
  expect(JSON.parse(saved.source).learnerAnswer).toBe(attempt.answer);
  await back(page);
  await page.getByRole('link', { name: /Return to current practice/ }).click();
  await open(page);
  await page.locator('#tutor-history a[href="#practice/attempt/' + attempt.id + '"]').first().click();
  await expect(page).toHaveURL(fixtureURL + '/#practice/attempt/' + attempt.id);
  await expect(page.locator('#attempt-detail .prompt')).toContainText(attempt.card.prompt);
});

async function attach(page) {
  await transferScreenshot(field(page), await screenshot(page, 480, 150), 'paste');
  await expect(page.locator('#tutor-form img')).toBeVisible();
}

for (const draft of ['empty', 'text', 'image']) {
  test('new card, room and capture · ' + draft + ' draft', async ({ page, fixtureURL }) => {
    await ask(page, fixtureURL);
    if (draft === 'text') await field(page).fill('My question');
    if (draft === 'image') await attach(page);
    async function checkDraft() {
      await open(page);
      if (draft === 'empty') await expect(about(page)).toBeHidden();
      else {
        await expect(about(page)).toHaveText('About your practice answer');
        if (draft === 'text') await expect(field(page)).toHaveValue('My question');
        else await expect(page.locator('#tutor-form img')).toBeVisible();
      }
    }
    await back(page);
    await page.locator('#practice-body .practice-next').click();
    await expect(page.locator('#practice-body .prompt mark')).toHaveText('分心');
    await checkDraft();
    await back(page);
    // Give the empty composer a fresh selection for each transition.
    if (draft === 'empty') {
      await page.goto(fixtureURL + '/#practice/attempt/' + (await state(page)).attempts.at(-1).id);
      await page.getByRole('button', { name: 'Ask the tutor about this answer' }).click();
      await back(page);
    }
    await page.goto(fixtureURL + '/#home');
    await expect(page.locator('#stash-question')).toBeVisible();
    await checkDraft();
    await back(page);
    await page.locator('#stash-question').click();
    if (draft === 'empty') {
      await capture(page, question);
      await page.locator('#tutor-preview').click();
      await follow(page).last().click();
      await back(page);
    }
    await capture(page, 'How do I use 散场?');
    await expect(page.locator('#word-text')).toBeFocused();
    await checkDraft();
  });
}

test('expiry leaves the waiting Home question available for automatic reply', async ({ page, fixtureURL }) => {
  await preview(page, fixtureURL);
  await back(page);
  await page.locator('#stash-free').click();
  await capture(page, 'A fragment of an old song');
  await open(page);
  await expect(field(page)).toHaveAccessibleName(/Reply about A fragment/);
  await follow(page).last().click();
  await expect(about(page)).toHaveText('About ' + question);
  await back(page);
  await page.locator('#wall-talk').click();
  await expect(page.locator('#chat-draft')).toBeVisible();
  await page.goto(fixtureURL + '/#home');
  await expect(page.locator('#wall-talk')).toBeVisible();
  await open(page);
  await expect(about(page)).toBeHidden();
  await expect(field(page)).toHaveAccessibleName(/Reply about A fragment/);
  await expect(page.locator('#tutor-questions')).toBeVisible();
});

async function holdTutor(page) {
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type !== 'tutor') return route.continue();
    held.resolve(action);
    const rejection = await release.promise;
    return rejection ? route.fulfill(rejection) : route.continue();
  }, { times: 1 });
  await field(page).fill('Does it work indoors?');
  await field(page).press('Enter');
  await expect(about(page)).toBeHidden();
  return { action: await held.promise, release: release.resolve };
}

test('an arriving answer leaves a newer selection alone', async ({ page, fixtureURL }) => {
  await preview(page, fixtureURL);
  const { release } = await holdTutor(page);
  await follow(page).last().click();
  release();
  await expect(page.locator('#tutor-history .out').last()).toContainText('Does it work indoors?');
  await expect(about(page)).toHaveText('About ' + question);
});

for (const reload of [false, true]) {
  test('recover one attached message after a lost receipt ' + (reload ? 'on reload' : 'with Retry'), async ({ page, fixtureURL }) => {
    await preview(page, fixtureURL);
    await follow(page).last().click();
    const sends = [];
    await page.route('**/api/action', async route => {
      const action = route.request().postDataJSON();
      if (action.type === 'tutor') {
        sends.push(action);
        if (sends.length === 1) {
          expect((await route.fetch()).ok()).toBe(true);
          return route.abort();
        }
      }
      return route.continue();
    });
    await field(page).fill('Does it work indoors?');
    await field(page).press('Enter');
    const retry = page.locator('#tutor-turn [data-turn-retry]');
    await expect(retry).toBeVisible();
    await expect(about(page)).toBeHidden();
    if (reload) await page.reload();
    else await retry.click();
    await expect.poll(() => sends.length).toBe(2);
    await expect(page.locator('#thread-picker')).toBeEnabled();
    expect(sends[1]).toEqual(sends[0]);
    const records = (await state(page)).tutor.filter(t => t.text === sends[0].message);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: sends[0].id, sourceLabel: question, source: sends[0].source });
    await expect(about(page)).toBeHidden();
  });
}

for (const retarget of [false, true]) {
  test('rejection recovers text and image ' + (retarget ? 'under the newer target' : 'with the original subject'), async ({ page, fixtureURL }) => {
    await preview(page, fixtureURL);
    await back(page);
    const next = 'How do I use 散场?';
    await capture(page, next);
    await open(page);
    await follow(page).nth(-2).click();
    await expect(about(page)).toHaveText('About ' + question);
    await attach(page);
    const { release, action } = await holdTutor(page);
    if (retarget) await follow(page).last().click();
    await field(page).fill('Another thought');
    release({ status: 409, json: { error: 'The conversation changed.' } });
    await expect(page.locator('#error-message')).toHaveText('The conversation changed.');
    await expect(field(page)).toHaveValue('Does it work indoors?\nAnother thought');
    await expect(page.locator('#tutor-form img')).toBeVisible();
    await expect(about(page)).toHaveText('About ' + (retarget ? next : question));
    const resent = await send(page, 'Does it work indoors?\nAnother thought');
    expect(resent.attachmentId).toBe(action.attachmentId);
    expect(resent.sourceLabel).toBe(retarget ? next : question);
  });
}

test('changing the destination during upload leaves the draft unsent', async ({ page, fixtureURL }) => {
  await preview(page, fixtureURL);
  await follow(page).last().click();
  await attach(page);
  const upload = Promise.withResolvers();
  await page.route('**/api/attachments', async route => {
    await upload.promise;
    await route.continue();
  });
  await field(page).fill('My photo');
  await field(page).press('Enter');
  await expect(page.locator('#tutor-form .draft-image')).toContainText('Uploading image');
  await expect(about(page)).toHaveText('About ' + question);
  await page.locator('#clear-context').click();
  upload.resolve();
  await expect(page.locator('#tutor-form .draft-image')).toContainText('Image attached.');
  await expect(field(page)).toHaveValue('My photo');
  await expect(about(page)).toBeHidden();
  expect((await state(page)).tutor.some(t => t.text === 'My photo')).toBe(false);
});

test('rejection respects a newer Reply to a waiting question', async ({ page, fixtureURL }) => {
  await preview(page, fixtureURL);
  await back(page);
  await page.locator('#stash-free').click();
  await capture(page, 'A fragment of an old song');
  await open(page);
  await follow(page).last().click();
  const { release } = await holdTutor(page);
  await page.locator('#tutor-history').getByRole('button', { name: 'Reply', exact: true }).last().click();
  release({ status: 409, json: { error: 'The conversation changed.' } });
  await expect(field(page)).toHaveValue('Does it work indoors?');
  await expect(field(page)).toHaveAccessibleName(/Reply about A fragment/);
  await expect(about(page)).toBeHidden();
});
