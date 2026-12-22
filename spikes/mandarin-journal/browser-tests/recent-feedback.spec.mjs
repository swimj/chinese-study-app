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
  full.practice = { mode: 'Daily mix', daily: { targetSeconds: 600, spentSeconds: 60 }, card: null, done: false, session: null, latestFeedbackId: null, reviewFeedbackUntil: null, ...practice };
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
    const index = records.findIndex(attempt => attempt.id === id);
    if (index === -1) return route.fulfill({ status: 404, json: { error: 'This practice answer could not be found.' } });
    const payload = {
      revision,
      attempt: records[index],
      olderId: records[index - 1]?.id ?? null,
      newerId: records[index + 1]?.id ?? null,
    };
    if (respond) return respond(route, payload);
    return route.fulfill({ json: payload });
  });
  return reads;
}

test('pages recent feedback without changing the current exercise or its draft', async ({ page, request }) => {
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
      const practice = { ...full.practice, result: attempt.result, latestFeedbackId: attempt.id };
      return route.fulfill({ json: Object.assign(compact, { revision: 41, practice, attempts: [attempt] }) });
    }
    expect(action).toMatchObject({ type: 'next', cardId: tomorrow.id });
    const practice = { ...full.practice, card: morning, latestFeedbackId: history.at(-1).id };
    // The compact response has the latest answer only. Older records never enter the bootstrap state.
    return route.fulfill({ json: Object.assign(compact, { revision: 42, practice, attempts: [history.at(-1)] }) });
  });

  await page.goto('/#practice');
  const answer = page.getByRole('textbox', { name: 'Your answer' });
  const recent = page.getByRole('link', { name: 'Recent feedback', exact: true });
  await expect(recent).toHaveCount(0);
  await answer.fill('明天');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await page.getByRole('button', { name: 'Continue →', exact: true }).click();
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  await answer.fill('明天早');

  const [oldest, middle, latest] = history;
  await expect(recent).toHaveAttribute('href', attemptHref(latest.id));
  await recent.click();
  const detail = page.locator('#attempt-detail');
  const older = detail.getByRole('link', { name: 'Older', exact: true });
  const newer = detail.getByRole('link', { name: 'Newer', exact: true });
  await expect(page).toHaveURL('/' + attemptHref(latest.id));
  await expect(detail.locator('.prompt')).toHaveText(tomorrow.prompt);
  await expect(newer).toHaveCount(0);
  await expect(older).toHaveAttribute('href', attemptHref(middle.id));
  await older.click();
  await expect(page).toHaveURL('/' + attemptHref(middle.id));
  await expect(detail.locator('.prompt')).toHaveText(today.prompt);
  await expect(newer).toHaveAttribute('href', attemptHref(latest.id));
  await expect(older).toHaveAttribute('href', attemptHref(oldest.id));
  await older.click();
  await expect(detail.locator('.prompt')).toHaveText(yesterday.prompt);
  await expect(older).toHaveCount(0);
  await expect(newer).toHaveAttribute('href', attemptHref(middle.id));

  await page.goBack();
  await expect(page).toHaveURL('/' + attemptHref(middle.id));
  await expect(detail.locator('.prompt')).toHaveText(today.prompt);
  await page.goForward();
  await expect(page).toHaveURL('/' + attemptHref(oldest.id));
  await expect(detail.locator('.prompt')).toHaveText(yesterday.prompt);
  await newer.click();
  await expect(detail.locator('.prompt')).toHaveText(today.prompt);

  await detail.getByRole('link', { name: /Return to current practice/ }).click();
  await expect(page).toHaveURL('/#practice');
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  await expect(answer).toHaveValue('明天早');
  expect(reads.slice(0, 3)).toEqual([latest.id, middle.id, oldest.id]);
  expect(fullReads).toEqual(['']);
  expect(writes.map(({ type }) => type)).toEqual(['answer', 'next']);
});

test('a tutor-credited slip shows the original and fix beside Correct and in Recent feedback', async ({ page, request, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 390 : 560, height: 800 });
  const card = { id: 'meeting', kind: 'recall', prompt: '我们____。', answer: '之所以把会议改到线上，是因为有几位同事没法来办公室' };
  const answer = '之所以把会议改成线上形式是因为某些同时来不了办公室';
  const fix = '同时 should be 同事 here.';
  const result = { correct: true, feedback: card.answer + '\n' + fix };
  const attempt = { id: 'credited', card, answer, result, gradeSource: 'tutor' };
  const { full, compact } = await journalFixture(page, request, { card, session: activeSession, result, latestFeedbackId: attempt.id });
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
      await page.getByRole('link', { name: 'Recent feedback', exact: true }).press('Enter');
    }
  }
});

test('a late feedback read cannot replace a flag committed while the page opens', async ({ page, request }) => {
  const attempt = correctAttempt(today);
  const { full, compact } = await journalFixture(page, request, {
    card: today, session: activeSession, result: attempt.result, latestFeedbackId: attempt.id,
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
  await page.locator('#recent-feedback').click();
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
  const older = detail.getByRole('link', { name: 'Older', exact: true });
  await expect(hook.locator('.practice-wait .sr')).toHaveText('Preparing a memory hook…');
  await older.focus();
  await page.clock.fastForward(900);
  await hookRead.promise;
  finishHook.resolve();
  await expect(hook).toHaveText('A memory hook for today.');
  await expect(older).toBeFocused();

  await older.click();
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

test('offers finished feedback on Home and starts more practice when explicitly requested', async ({ page, request }) => {
  const latest = correctAttempt(tomorrow);
  const expiry = Date.parse('2030-02-10T16:00:00.000Z');
  await page.clock.install({ time: new Date(expiry - 60_000) });
  const { full, fullReads, compact } = await journalFixture(page, request, {
    done: true, session: { ...activeSession, ended: true, spentMinutes: 5, exercises: 2 },
    latestFeedbackId: latest.id, reviewFeedbackUntil: expiry,
  });
  const reads = await feedbackReads(page, [latest], full.practiceRevision);
  const writes = [];
  await page.route('**/api/action', route => {
    writes.push(route.request().postDataJSON());
    const practice = { ...full.practice, card: morning, done: false, session: activeSession, reviewFeedbackUntil: null };
    Object.assign(compact, { revision: 43, practice });
    return route.fulfill({ json: { ...full, practiceRevision: 43, practice } });
  });

  await page.goto('/#home');
  const ticket = page.locator('#wall-practice');
  await expect(ticket).toContainText('Review feedback');
  await expect(ticket).toHaveAttribute('href', '#practice');
  await ticket.click();
  await expect(page).toHaveURL('/' + attemptHref(latest.id));
  const detail = page.locator('#attempt-detail');
  await expect(detail.locator('.prompt')).toHaveText(tomorrow.prompt);
  expect(reads).toEqual([latest.id]);
  expect(writes).toEqual([]);

  await page.goBack();
  await expect(ticket).toBeVisible();
  await expect(ticket).toContainText('Review feedback');
  await ticket.click();
  await detail.getByRole('button', { name: 'Keep practicing', exact: true }).click();
  await expect(page).toHaveURL('/#practice');
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  expect(writes).toMatchObject([{ type: 'practice', mode: 'Daily mix' }]);
  expect(writes[0]).not.toHaveProperty('continue');
  expect(fullReads).toEqual(['', '']);

  // Leave a freshly loaded Home ticket open across the one-hour boundary.
  const reviewReads = reads.length;
  Object.assign(compact, { revision: full.practiceRevision, practice: full.practice });
  await page.goto('/#home');
  await page.reload();
  await expect(ticket).toContainText('Review feedback');
  await page.clock.fastForward(60_001);
  await expect(ticket).toContainText('Start a session');
  await ticket.click();
  await expect(page).toHaveURL('/#practice');
  await expect(page.locator('#practice-body .prompt')).toHaveText(morning.prompt);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ type: 'practice', mode: 'Daily mix' });
  expect(writes[1]).not.toHaveProperty('continue');
  expect(reads).toHaveLength(reviewReads);
});

test('Back restores the session summary even when its feedback offer expires during review', async ({ page, request }) => {
  const latest = correctAttempt(tomorrow);
  const finished = Date.parse('2030-02-10T16:00:00Z');
  await page.clock.install({ time: new Date(finished) });
  const { full, compact } = await journalFixture(page, request, {
    card: tomorrow, result: latest.result, latestFeedbackId: latest.id, session: activeSession,
  });
  full.attempts.push(latest);
  await feedbackReads(page, [latest], full.practiceRevision + 1);
  const writes = [];
  await page.route('**/api/action', route => {
    writes.push(route.request().postDataJSON().type);
    const session = { ...activeSession, ended: true, exercises: 1 };
    const practice = { ...full.practice, done: true, card: null, result: null, session, reviewFeedbackUntil: finished + 3_600_000 };
    return route.fulfill({ json: Object.assign(compact, { revision: full.practiceRevision + 1, practice, attempts: [latest] }) });
  });
  await page.goto('/#practice');
  await page.locator('.practice-next').click();
  await page.getByRole('link', { name: 'Review feedback', exact: true }).click();
  await expect(page.locator('#attempt-detail .prompt')).toHaveText(tomorrow.prompt);
  await page.clock.fastForward(3_600_001);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  expect(writes).toEqual(['next']);
  await page.goForward();
  await expect(page.locator('#attempt-detail .prompt')).toHaveText(tomorrow.prompt);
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

test('reads the fixture’s recorded feedback by keyboard at enlarged text sizes', async ({ page, request }, testInfo) => {
  const { practice } = await (await request.get('/api/state')).json();
  const urlFor = id => '/api/practice/attempt?' + new URLSearchParams({ attemptId: id });
  const latest = await (await request.get(urlFor(practice.latestFeedbackId))).json();
  const previous = await (await request.get(urlFor(latest.olderId))).json();
  await page.setViewportSize({ width: testInfo.project.name === 'webkit-phone' ? 390 : 560, height: 800 });
  await page.goto('/' + attemptHref(latest.attempt.id));
  await page.addStyleTag({ content: ':root { font-size: 150%; }' });
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');
  const detail = page.locator('#attempt-detail');
  await detail.getByRole('link', { name: 'Older' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/' + attemptHref(previous.attempt.id));
  await expect(detail.locator('.prompt')).toContainText(previous.attempt.card.prompt);
  const next = detail.getByRole('link', { name: 'Newer' });
  await expect(next).toBeInViewport();
  expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await detail.screenshot({ path: testInfo.outputPath('recent-feedback.png') });
});

for (const legacy of [true, false]) {
  test((legacy ? 'saved' : 'new') + ' reminder reads the same in practice and recent feedback', async ({ page, request, isMobile }, info) => {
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

test('past writing stays readable without offering a topic preference', async ({ page, request, isMobile }) => {
  const attempt = {
    id: 'answered-writing', card: { id: 'writing', kind: 'open', format: 'question',
      prompt: '你平时怎么记下要买的东西？', choices: [], answer: '我会列个清单。' },
    answer: '我在手机上记下来。', result: { correct: null, landed: true, feedback: '记下来 works well here.' },
  };
  await journalFixture(page, request, { card: tomorrow, session: activeSession, latestFeedbackId: attempt.id });
  await feedbackReads(page, [attempt], 40);
  if (!isMobile) await page.setViewportSize({ width: 600, height: 800 });
  await page.goto('/#practice');
  await page.addStyleTag({ content: 'html:root { font-size: 150% !important; }' });
  await page.getByRole('link', { name: 'Recent feedback', exact: true }).click();
  const detail = page.locator('#attempt-detail');
  for (const text of [attempt.card.prompt, attempt.answer, attempt.result.feedback]) await expect(detail).toContainText(text);
  await expect(detail.getByRole('button', { name: 'Less of this topic' })).toHaveCount(0);
  await expect(detail.getByRole('link', { name: /Return to current practice/ })).toBeVisible();
});
