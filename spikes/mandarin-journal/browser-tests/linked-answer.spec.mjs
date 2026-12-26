import { expect, test } from '@playwright/test';

const yesterday = { id: 'yesterday', kind: 'recall', prompt: 'How do you say yesterday?', answer: '昨天' };
const today = { id: 'today', kind: 'recall', prompt: 'How do you say today?', answer: '今天' };
const tomorrow = { id: 'tomorrow', kind: 'recall', prompt: 'How do you say tomorrow?', answer: '明天' };
const morning = { id: 'morning', kind: 'recall', prompt: 'How do you say tomorrow morning?' };
const activeSession = { spentMinutes: 1, waiting: false, ended: false };
const attemptHref = id => '#practice/attempt/' + id;
const correctAttempt = (card, id = `answered-${card.id}`) => ({
  id, card, answer: card.answer, result: { correct: true, feedback: card.answer },
});

async function journalFixture(page, request, practice) {
  const full = await (await request.get('/api/state')).json();
  full.settings.timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  full.practiceRevision = 40;
  full.practice = { mode: 'Daily mix', daily: { targetSeconds: 600, spentSeconds: 60 }, card: null, done: false, session: null, ...practice };
  full.attempts = [];
  const fullReads = [];
  await page.route(url => url.pathname === '/api/state', route => {
    fullReads.push(new URL(route.request().url()).search);
    return route.fulfill({ json: full });
  });
  const compact = { revision: full.practiceRevision, practice: full.practice, attempts: [], notice: '', observations: [] };
  await page.route(url => url.pathname === '/api/practice', route => route.fulfill({ json: compact }));
  return { full, fullReads, compact };
}

async function feedbackReads(page, records, revision, respond) {
  const reads = [];
  await page.route(url => url.pathname === '/api/practice/attempt', async route => {
    expect(route.request().method()).toBe('GET');
    const id = new URL(route.request().url()).searchParams.get('attemptId');
    reads.push(id);
    const attempt = records.find(record => record.id === id);
    if (!attempt) return route.fulfill({ status: 404, json: { error: 'This practice answer could not be found.' } });
    const payload = { revision, attempt };
    if (respond) return respond(route, payload);
    return route.fulfill({ json: payload });
  });
  return reads;
}

test('opens a linked answer without changing the current exercise or its draft', async ({ page, request }) => {
  const { full, fullReads, compact } = await journalFixture(page, request, { card: tomorrow, session: activeSession });
  const history = [correctAttempt(yesterday), correctAttempt(today)];
  const reads = await feedbackReads(page, history, 42);
  const writes = [];
  await page.route('**/api/action', route => {
    const action = route.request().postDataJSON();
    writes.push(action);
    if (action.type === 'answer') {
      expect(action).toMatchObject({ cardId: tomorrow.id, answer: '明天' });
      const attempt = correctAttempt(tomorrow, action.id);
      history.push(attempt);
      const practice = { ...full.practice, result: attempt.result };
      return route.fulfill({ json: Object.assign(compact, { revision: 41, practice, attempts: [attempt] }) });
    }
    expect(action).toMatchObject({ type: 'next', cardId: tomorrow.id });
    const practice = { ...full.practice, card: morning };
    // The compact response has the latest answer only. Older records never enter the bootstrap state.
    return route.fulfill({ json: Object.assign(compact, { revision: 42, practice, attempts: [history.at(-1)] }) });
  });

  await page.goto('/#practice');
  const answer = page.getByRole('textbox', { name: 'Your answer' });
  await answer.fill('明天');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await page.getByRole('button', { name: 'Continue →', exact: true }).click();
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  await answer.fill('明天早');

  const [oldest] = history;
  await page.goto('/' + attemptHref(oldest.id));
  const detail = page.locator('#attempt-detail');
  await expect(detail.locator('.prompt')).toHaveText(yesterday.prompt);
  await expect(detail.getByRole('link', { name: /Older|Newer/ })).toHaveCount(0);

  await detail.getByRole('link', { name: /Return to current practice/ }).click();
  await expect(page).toHaveURL('/#practice');
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  await expect(answer).toHaveValue('明天早');
  expect(reads).toEqual([oldest.id]);
  expect(fullReads).toEqual(['']);
  expect(writes.map(({ type }) => type)).toEqual(['answer', 'next']);
});

test('a tutor-credited slip shows the original and fix beside Correct and on the linked answer', { tag: '@chrome-phone' }, async ({ page, request, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 390 : 560, height: 800 });
  const card = { id: 'meeting', kind: 'recall', prompt: '我们____。', answer: '之所以把会议改到线上，是因为有几位同事没法来办公室' };
  const answer = '之所以把会议改成线上形式是因为某些同时来不了办公室';
  const fix = '同时 should be 同事 here.';
  const result = { correct: true, feedback: card.answer + '\n' + fix };
  const attempt = { id: 'credited', card, answer, result, gradeSource: 'tutor' };
  const { full, compact } = await journalFixture(page, request, { card, session: activeSession, result });
  full.attempts = compact.attempts = [attempt];
  await feedbackReads(page, [attempt], 41);
  await page.route('**/api/action', route => {
    expect(route.request().postDataJSON().type).toBe('next');
    const practice = { ...full.practice, card: tomorrow, result: null };
    return route.fulfill({ json: Object.assign(compact, { revision: 41, practice }) });
  });
  await page.goto('/#practice');
  await page.addStyleTag({ content: ':root { font-size: 150%; }' });
  for (const section of ['#practice-body', '#attempt-detail']) {
    const view = page.locator(section);
    await expect(view.getByText('Correct', { exact: true })).toBeVisible();
    await expect(view.locator('.answer-text')).toContainText(answer);
    await expect(view.locator('.answer-text')).toBeVisible();
    await expect(view.locator('.result')).toContainText(fix);
    await expect(view.locator('.result')).toBeVisible();
    expect(await view.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (section === '#practice-body') {
      const next = view.getByRole('button', { name: 'Continue →', exact: true });
      await expect(next).toHaveAccessibleDescription(`Correct. You wrote “${answer}”. ${fix} Another option “${card.answer}”.`);
      await next.press('Enter');
      await expect(view.locator('.prompt')).toHaveText(tomorrow.prompt);
      await page.goto('/' + attemptHref(attempt.id));
    }
  }
});

test('a late feedback read cannot replace a flag committed while the page opens', async ({ page, request }) => {
  const attempt = correctAttempt(today);
  const { full, compact } = await journalFixture(page, request, {
    card: today, session: activeSession, result: attempt.result,
  });
  full.attempts = [attempt];
  const opening = Promise.withResolvers();
  const release = Promise.withResolvers();
  await feedbackReads(page, [attempt], full.practiceRevision, async (route, payload) => {
    opening.resolve();
    await release.promise;
    await route.fulfill({ json: payload });
  });
  await page.route('**/api/action', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ type: 'flagExercise', attemptId: attempt.id });
    await opening.promise;
    await route.fulfill({ json: { ...compact, revision: full.practiceRevision + 1,
      attempts: [{ ...attempt, flagged: new Date().toISOString() }] } });
  });
  await page.goto('/#practice');
  await page.getByRole('button', { name: 'Flag as a bad exercise' }).click();
  await page.goto('/' + attemptHref(attempt.id));
  await opening.promise;
  await expect(page.locator('#wrap-practice')).toBeEnabled(); // The foreground action has completed.
  release.resolve();
  await expect(page.locator('#attempt-detail .flagged')).toBeVisible();
});

test('loads a bookmarked reveal, updates its hook, and keeps late feedback off the new route', async ({ page, request }) => {
  const { fullReads } = await journalFixture(page, request, { card: morning, session: activeSession });
  const oldest = correctAttempt(yesterday);
  const reveal = { id: 'revealed-today', card: today, answer: '', result: {
    outcome: 'revealed', correct: false, feedback: today.answer, hook: { status: 'pending' },
  } };
  const latest = correctAttempt(tomorrow);
  const hookRead = Promise.withResolvers();
  const finishHook = Promise.withResolvers();
  const oldRead = Promise.withResolvers();
  const finishOld = Promise.withResolvers();
  let revealReads = 0;
  await feedbackReads(page, [oldest, reveal, latest], 40, async (route, payload) => {
    if (payload.attempt === oldest) {
      oldRead.resolve();
      await finishOld.promise;
    }
    if (payload.attempt === reveal && ++revealReads > 1) {
      hookRead.resolve();
      await finishHook.promise;
      payload.revision++;
      payload.attempt = { ...reveal, result: { ...reveal.result, hook: { status: 'ready', text: 'A memory hook for today.' } } };
    }
    return route.fulfill({ json: payload });
  });
  const writes = [];
  await page.route('**/api/action', route => {
    writes.push(route.request().postDataJSON());
    return route.abort();
  });
  await page.addInitScript(() => {
    const fetch = window.fetch;
    // Let the stale request finish even if the browser client tries to abort it.
    window.fetch = (resource, options) => String(resource).startsWith('/api/practice/attempt?')
      ? fetch(resource, { ...options, signal: undefined }) : fetch(resource, options);
  });
  await page.clock.install();
  await page.goto('/' + attemptHref(reveal.id));
  const detail = page.locator('#attempt-detail');
  const hook = detail.locator('.reveal-hook');
  const back = detail.getByRole('link', { name: /Return to current practice/ });
  await expect(hook.locator('.practice-wait .sr')).toHaveText('Preparing a memory hook…');
  await back.focus();
  await page.clock.fastForward(900);
  await hookRead.promise;
  finishHook.resolve();
  await expect(hook).toHaveText('A memory hook for today.');
  await expect(back).toBeFocused();

  await page.goto('/' + attemptHref(oldest.id));
  await oldRead.promise;
  await page.goBack();
  await expect(page).toHaveURL('/' + attemptHref(reveal.id));
  await expect(detail.locator('.prompt')).toHaveText(today.prompt);
  const stale = page.waitForResponse(response => new URL(response.url()).searchParams.get('attemptId') === oldest.id);
  finishOld.resolve();
  await (await stale).finished();
  await page.clock.runFor(32);
  await expect(detail.locator('.prompt')).toHaveText(today.prompt);
  await expect(hook).toHaveText('A memory hook for today.');
  expect(fullReads).toEqual(['?view=attempt']);
  expect(writes).toEqual([]);
});

test('Home offers a fresh session on the next day after a wrapped session', async ({ page, request }) => {
  const { full, compact } = await journalFixture(page, request, {
    done: true, session: { ...activeSession, ended: true, spentMinutes: 5, exercises: 2 },
  });
  const writes = [];
  await page.route('**/api/action', route => {
    writes.push(route.request().postDataJSON());
    const practice = { ...full.practice, card: morning, done: false, session: activeSession };
    return route.fulfill({ json: { ...full, practiceRevision: 43, practice } });
  });
  await page.goto('/#home');
  const ticket = page.locator('#wall-practice');
  await expect(ticket).toContainText('Revisit your session');
  await ticket.click();
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Practice again' })).toBeVisible();
  expect(writes).toEqual([]);
  // The server hides yesterday's finished deck on the next practice day.
  full.practice = compact.practice = { ...full.practice, done: false, session: null };
  await page.getByRole('link', { name: 'Back home' }).click();
  await expect(ticket).toContainText('Start a session');
  await ticket.click();
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  expect(writes).toMatchObject([{ type: 'practice', mode: 'Daily mix' }]);
  expect(writes[0]).not.toHaveProperty('continue');
});

test('recovery waits for a saved answer to finish grading before starting a new deck', async ({ page, request }) => {
  const { full, compact } = await journalFixture(page, request, {
    pendingRecall: { id: 'saved', answer: '今天' },
  });
  const writes = [];
  await page.route('**/api/action', route => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...full, practiceRevision: 42, practice: { card: morning, session: activeSession } } });
  });
  await page.goto('/#practice');
  await expect(page.locator('.session-waiting')).toContainText('Checking your answer');
  expect(writes).toEqual([]);
  compact.revision++;
  delete compact.practice.pendingRecall;
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  expect(writes).toMatchObject([{ type: 'practice', mode: 'Daily mix' }]);
});

test('a missing attempt bookmark still gives an active learner a way back', async ({ page, request }) => {
  const { fullReads } = await journalFixture(page, request, { card: morning, session: activeSession });
  const reads = await feedbackReads(page, [], 40);
  await page.goto('/' + attemptHref('missing'));
  const detail = page.locator('#attempt-detail');
  await expect(detail).toContainText('This practice answer could not be found.');
  expect(fullReads).toEqual(['?view=attempt']);
  await detail.getByRole('link', { name: /Return to current practice/ }).click();
  await expect(page).toHaveURL('/#practice');
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  expect(reads).toEqual(['missing']);
  expect(fullReads).toEqual(['?view=attempt', '']);
});

test('reads the fixture’s recorded feedback by keyboard at enlarged text sizes', { tag: '@chrome-phone' }, async ({ page, request }, testInfo) => {
  const { attempts } = await (await request.get('/api/state')).json();
  const latest = attempts.at(-1);
  await page.setViewportSize({ width: testInfo.project.name.endsWith('-phone') ? 390 : 560, height: 800 });
  await page.goto('/' + attemptHref(latest.id));
  await page.addStyleTag({ content: ':root { font-size: 150%; }' });
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  const detail = page.locator('#attempt-detail');
  await expect(detail.locator('.prompt')).toContainText(latest.card.prompt);
  const back = detail.getByRole('link', { name: /Return to current practice/ });
  await back.focus();
  await expect(back).toBeInViewport();
  expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await detail.screenshot({ path: testInfo.outputPath('linked-answer.png') });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/#practice');
});

for (const legacy of [true, false]) {
  test((legacy ? 'saved' : 'new') + ' reminder reads the same in practice and on its answer page', { tag: '@chrome-phone' }, async ({ page, request, isMobile }, info) => {
    if (!isMobile) {
      await page.setViewportSize({ width: 900, height: 800 });
      await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({ tutorOpen: true })));
    }
    const form = '抽屉';
    const prompt = legacy ? form : 'Finding the keys in the desk drawer';
    const reminder = legacy ? { form, context: '钥匙在抽屉里。', meaning: 'Drawer.' }
      : { form, meaning: '抽屉 means “drawer.” 钥匙在抽屉里。 The keys are in the drawer.' };
    const card = { id: 'drawer', kind: 'reminder', prompt, reminder,
      choices: ['Good reminder', "I've got this"], answerReading: { form, pinyin: 'chōuti' } };
    const { full } = await journalFixture(page, request, { card, session: activeSession });
    await feedbackReads(page, [{ id: 'earlier', card, answer: 'Good reminder', result: { correct: null, feedback: '' } }], full.practiceRevision);
    await page.goto('/#practice');
    await page.addStyleTag({ content: ':root { font-size: 150%; }' });
    for (const section of ['#active-practice', '#attempt-detail']) {
      if (section === '#attempt-detail') await page.goto('/' + attemptHref('earlier'));
      const content = page.locator(section + ' .reminder-content');
      await expect(content.locator('.prompt')).toContainText(prompt);
      if (!legacy) await expect(content.locator('.prompt')).not.toContainText(form);
      await expect(content.locator('.sub')).toHaveCount(legacy ? 1 : 0);
      if (legacy) await expect(content.locator('.sub')).toContainText(reminder.context);
      await expect(content.locator('.reminder-meaning')).toContainText(legacy ? 'Drawer.' : 'The keys are in the drawer.');
      const toggle = content.getByRole('button', { name: 'Pinyin for ' + form });
      if (!isMobile) {
        await toggle.hover();
        await expect(toggle).toHaveAccessibleDescription('chōuti');
        await page.mouse.move(0, 0);
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      }
      await toggle.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(await content.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await content.screenshot({ path: info.outputPath(section.slice(1) + '.png') });
    }
  });
}

test('past writing stays readable without offering a topic preference', { tag: '@chrome-phone' }, async ({ page, request, isMobile }) => {
  const attempt = {
    id: 'answered-writing', card: { id: 'writing', kind: 'open', format: 'question',
      prompt: '你平时怎么记下要买的东西？', choices: [], answer: '我会列个清单。' },
    answer: '我在手机上记下来。', result: { correct: null, landed: true, feedback: '记下来 works well here.' },
  };
  await journalFixture(page, request, { card: tomorrow, session: activeSession });
  await feedbackReads(page, [attempt], 40);
  if (!isMobile) await page.setViewportSize({ width: 600, height: 800 });
  await page.goto('/#practice');
  await page.addStyleTag({ content: 'html:root { font-size: 150% !important; }' });
  await page.goto('/' + attemptHref(attempt.id));
  const detail = page.locator('#attempt-detail');
  for (const text of [attempt.card.prompt, attempt.answer, attempt.result.feedback]) await expect(detail).toContainText(text);
  await expect(detail.getByRole('button', { name: 'Less of this topic' })).toHaveCount(0);
  await expect(detail.getByRole('link', { name: /Return to current practice/ })).toBeVisible();
});

test('a linked answer picks up tutor feedback as soon as it is written', async ({ page, request }) => {
  await journalFixture(page, request, { card: morning, session: activeSession });
  const attempt = { id: 'unsettled', card: today, answer: '明天', pendingFeedback: true,
    result: { correct: false, feedback: '今天' } };
  const records = [attempt];
  await feedbackReads(page, records, 40);
  await page.goto('/' + attemptHref(attempt.id));
  const detail = page.locator('#attempt-detail');
  // The feedback also contains keyboard shortcuts for looking up Han characters.
  const feedback = () => detail.locator('.result').evaluate(el => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('[data-lookup-ignore]').forEach(node => node.remove());
    return copy.textContent;
  });
  await expect.poll(feedback).toBe('今天');
  records[0] = { ...attempt, pendingFeedback: false, result: { correct: false, feedback: '今天 means today.' } };
  await expect.poll(feedback).toBe('今天 means today.');
  await expect(detail.getByRole('link', { name: /Older|Newer/ })).toHaveCount(0);
});

test('original tutor note preserves the lesson, draft, translation and feedback', { tag: '@webkit-phone' }, async ({ page, request, isMobile }, info) => {
  const note = { id: 'outside', kind: 'Note', title: 'Changing plans', source: 'External tutor · ChatGPT',
    detail: '“明天再去。”\n\n' + 'A sentence about changing our plans.\n'.repeat(50) + 'End.',
    triage: { status: 'done', words: [], corrections: [], reason: 'Review only' } };
  const card = { ...tomorrow, externalNoteId: note.id, hint: 'tomorrow', prompt: '我们____再去吧。',
    translation: 'Let’s go tomorrow instead.',
    teaching: ['When plans change', '今天 or 明天？'].map(text => ({ parts: [{ kind: 'note', text }] })) };
  const { full, compact } = await journalFixture(page, request, { card });
  full.saved.push(note);
  const attempt = correctAttempt(card);
  await feedbackReads(page, [attempt], full.practiceRevision + 1);
  const writes = [];
  await page.route('**/api/action', route => {
    const action = route.request().postDataJSON();
    writes.push(action.type);
    return route.fulfill({ json: { ...compact, revision: full.practiceRevision + 1, attempts: [{ ...attempt, id: action.id }],
      practice: { ...compact.practice, result: attempt.result } } });
  });
  if (!isMobile) await page.setViewportSize({ width: 560, height: 640 });
  await page.goto('/#practice');
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  const opener = page.getByRole('button', { name: 'Original tutor note' });
  const dialog = page.getByRole('dialog', { name: 'Original tutor note' });
  const close = dialog.getByRole('button', { name: 'Close' });
  const next = page.getByRole('region', { name: 'Introduction' }).getByRole('button', { name: 'Continue' });
  await next.click();
  await opener.press('Enter');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await expect(page.locator('.beat.current')).toContainText('今天 or 明天？');
  await next.click();
  const field = page.getByRole('textbox', { name: 'Your answer' });
  await field.fill('明');
  await page.getByRole('button', { name: 'Show translation' }).click();
  await opener.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const scroll = await page.evaluate(() => scrollY);
  if (isMobile) await opener.tap();
  else await opener.click();
  await expect(dialog).toContainText(note.title);
  await expect(dialog).toContainText(note.source);
  await expect(dialog).not.toContainText(note.triage.reason);
  expect(await dialog.locator('p').last().textContent()).toBe(note.detail);
  await page.screenshot({ path: info.outputPath('original-note.png') });
  await page.keyboard.press('t');
  await page.keyboard.press('r');
  const body = dialog.locator('.practice-note-body');
  expect(await body.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1;
  })).toBe(true);
  if (isMobile) await close.tap();
  else await close.click();
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scroll);
  await expect(field).toHaveValue('明');
  await expect(page.getByText(card.translation)).toBeVisible();
  expect(writes).toEqual([]);
  await field.fill(card.answer);
  await field.press('Enter');
  for (const section of ['#practice-body', '#attempt-detail']) {
    if (section === '#attempt-detail') await page.goto('/' + attemptHref(attempt.id));
    await expect(page.locator(section + ' .feedback')).toContainText('Correct');
    await opener.press('Space');
    await expect(dialog).toContainText(note.title);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  }
  expect(writes).toEqual(['answer']);
  full.board.deletedPieces.push({ kind: 'saved', pieceId: note.id });
  await page.reload();
  await expect(page.locator('#attempt-detail .feedback')).toContainText('Correct');
  await expect(opener).toHaveCount(0);
});

test('feedback keeps the sentence together and preserves tap offsets after the answer', { tag: '@webkit-phone' }, async ({ page, request, isMobile }) => {
  const card = { ...tomorrow, answerReading: { form: '明天', pinyin: 'míngtiān' } };
  const text = 'Use 明天 for tomorrow and 今天 for today.';
  const result = { correct: false, feedback: text };
  const { full } = await journalFixture(page, request, { card, result });
  full.attempts.push({ id: 'mix-up', card, answer: '今天', result });
  await page.route('**/api/reader-lookup', route => route.fulfill({ status: 404, json: { error: 'No entry' } }));
  await page.goto('/#practice');
  const explanation = page.locator('#practice-body .feedback .result');
  const toggle = explanation.getByRole('button', { name: 'Pinyin for 明天' });
  await expect(toggle).toBeVisible();
  expect((await explanation.textContent()).startsWith(text)).toBe(true);
  if (isMobile) await toggle.tap();
  else await toggle.hover();
  await expect(toggle).toHaveAccessibleDescription('míngtiān');
  if (!isMobile) await page.mouse.move(0, 0);
  await toggle.press('Escape');
  await toggle.press('Enter');
  await expect(toggle).toHaveAccessibleDescription('míngtiān');
  await explanation.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const point = await explanation.evaluate(el => {
    const tail = el.querySelector('[lang="zh"]').nextSibling;
    const start = tail.data.indexOf('今');
    const range = document.createRange();
    range.setStart(tail, start);
    range.setEnd(tail, start + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  const lookup = page.waitForRequest('**/api/reader-lookup');
  if (isMobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  const start = text.indexOf('今');
  expect((await lookup).postDataJSON()).toMatchObject({ text, kind: 'tap', start, end: start + 1,
    source: { kind: 'practice', cardId: card.id, part: 'feedback' } });
});
