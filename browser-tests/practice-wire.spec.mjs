import { expect, test } from '@playwright/test';

test('Continue cancels a pending hook poll and resumes conditional polling for the next card', async ({ page, request }) => {
  const full = await (await request.get('/api/state')).json();
  full.history.zone = full.settings.timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const card = { id: 'recall', kind: 'recall', prompt: 'How do you say tomorrow?' };
  const result = { outcome: 'revealed', correct: false, feedback: '明天', hook: { status: 'pending' } };
  const attempt = { id: 'reveal', card, answer: '', result };
  // Make the pending-card response match the settled server revision, so the
  // browser can poll the actual endpoint for its unchanged response.
  const settledRevision = full.practiceRevision;
  full.practiceRevision = settledRevision - 1;
  full.practice = { mode: 'Daily mix', card, result };
  full.attempts = [attempt];
  const next = { revision: settledRevision, practice: { mode: 'Daily mix', card: null, session: { waiting: true, spentMinutes: 1 } },
    attempts: [attempt], notice: '', observations: [] };
  const ready = { ...next, revision: settledRevision + 1, practice: { ...next.practice,
    card: { ...card, id: 'next', prompt: 'How do you say yesterday?' }, session: { ...next.practice.session, waiting: false } } };

  let fullReads = 0;
  await page.route('**/api/state', route => {
    fullReads++;
    return route.fulfill({ json: full });
  });
  const finishAction = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ type: 'next', cardId: card.id });
    await finishAction.promise;
    await route.fulfill({ json: next });
  });
  const releaseStale = Promise.withResolvers();
  const revisions = [];
  await page.route('**/api/practice?*', async route => {
    revisions.push(new URL(route.request().url()).searchParams.get('revision'));
    if (revisions.length === 1) {
      await releaseStale.promise;
      await route.abort();
    } else if (revisions.length === 2) await route.continue();
    else await route.fulfill({ json: ready });
  });
  // Observe cancellation of fetch itself, even on engines that postpone their
  // network failure event until Playwright releases the intercepted request.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.pollStarts = 0;
    window.cancelledPolls = 0;
    window.fetch = async (...args) => {
      const poll = String(args[0]).startsWith('/api/practice?');
      if (poll) window.pollStarts++;
      try { return await fetch(...args); }
      catch (err) {
        if (poll && err.name === 'AbortError') window.cancelledPolls++;
        throw err;
      }
    };
  });
  await page.clock.install();
  await page.goto('/#practice');
  await expect(page.locator('.reveal-hook .practice-wait .sr')).toHaveText('Preparing a memory hook…');
  await expect.poll(() => revisions).toEqual([String(full.practiceRevision)]);
  await page.locator('.practice-next').click();
  await expect(page.locator('.turn-working')).toBeVisible();
  releaseStale.resolve();
  await expect.poll(() => page.evaluate(() => window.cancelledPolls)).toBe(1);
  await page.clock.fastForward(2000);
  expect(await page.evaluate(() => window.pollStarts)).toBe(1);
  const unchanged = page.waitForResponse(response => new URL(response.url()).pathname === '/api/practice');
  finishAction.resolve();
  await expect(page.locator('.session-waiting')).toBeVisible();
  await expect(page.locator('.session-waiting .practice-wait .sr')).toHaveText('Preparing the next exercise…');
  expect((await unchanged).status()).toBe(304);
  await expect(page.locator('#practice-body .prompt')).toHaveText(ready.practice.card.prompt);
  expect(revisions).toEqual([full.practiceRevision, next.revision, next.revision].map(String));
  expect(fullReads).toBe(1);

  Object.assign(full, { practiceRevision: ready.revision, practice: ready.practice });
  full.history.entries.unshift({ key: 'saved:new', label: 'Saved', time: Date.now(), text: 'Finished the fixture exercise.' });
  await page.evaluate(() => { location.hash = 'home'; });
  await expect(page.locator('#history-entries')).toContainText('Finished the fixture exercise.');
  expect(fullReads).toBe(2);
});

test('leaving unchanged practice picks up an unrelated journal edit', async ({ page, request }) => {
  const full = await (await request.get('/api/state')).json();
  full.history.zone = full.settings.timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  full.practice = { mode: 'Daily mix', card: null, session: { waiting: true, spentMinutes: 1 } };
  await page.route('**/api/state', route => route.fulfill({ json: full }));
  const unchanged = page.waitForResponse(response => new URL(response.url()).pathname === '/api/practice');
  await page.goto('/#practice');
  await expect(page.locator('.session-waiting')).toBeVisible();
  full.revision++;
  full.history.entries.unshift({ key: 'saved:new', label: 'Saved', time: Date.now(), text: 'Added elsewhere while practicing.' });
  const poll = await unchanged;
  expect(poll.status()).toBe(304);
  expect(new URL(poll.url()).searchParams.get('revision')).toBe(String(full.practiceRevision));
  await page.evaluate(() => { location.hash = 'home'; });
  await expect(page.locator('#history-entries')).toContainText('Added elsewhere while practicing.');
});

test('leaving during an answer restores the full journal for the destination and its historical links', async ({ page, request }) => {
  const full = await (await request.get('/api/state')).json();
  full.history.zone = full.settings.timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const card = { id: 'recall', kind: 'recall', prompt: 'How do you say tomorrow?' };
  const older = { id: 'older', card: { ...card, id: 'yesterday', prompt: 'How do you say yesterday?', answer: '昨天' },
    answer: '昨天', result: { correct: true, feedback: '昨天' } };
  full.practiceRevision = 20;
  full.practice = { mode: 'Daily mix', card };
  full.attempts = [];
  await page.route('**/api/state', route => route.fulfill({ json: full }));
  let historicalReads = 0;
  await page.route('**/api/practice/attempt?*', route => {
    historicalReads++;
    expect(new URL(route.request().url()).searchParams.get('attemptId')).toBe(older.id);
    return route.fulfill({ json: { revision: full.practiceRevision, attempt: older } });
  });
  const finishAction = Promise.withResolvers();
  await page.route('**/api/action', async route => {
    const answer = route.request().postDataJSON();
    expect(answer).toMatchObject({ type: 'answer', answer: '明天', cardId: card.id });
    await finishAction.promise;
    const result = { correct: true, feedback: '明天' };
    const attempt = { id: answer.id, card, result, answer: '明天' };
    full.practiceRevision++;
    full.practice.result = result;
    full.attempts.push(attempt);
    const row = { key: 'saved:new', label: 'Saved', time: Date.now(), text: 'Review yesterday.' };
    full.history.entries.unshift(row);
    await page.route(url => url.pathname === '/api/history' && url.searchParams.get('open') === row.key,
      route => route.fulfill({ json: { ...full.history, detail: { ...row, save: {
        key: row.key, title: row.text, href: '#practice/attempt/' + older.id, action: 'Open answer',
      } } } }));
    await route.fulfill({ json: { revision: full.practiceRevision, practice: full.practice, attempts: [attempt], notice: '', observations: [] } });
  });
  await page.clock.install();
  await page.goto('/#practice');
  await page.getByRole('textbox', { name: 'Your answer' }).fill('明天');
  await page.getByRole('button', { name: 'Check answer' }).click();
  await expect(page.locator('.turn-working')).toBeVisible();
  await page.clock.fastForward(15_000);
  await expect(page.locator('.turn-working')).toBeVisible();
  await page.evaluate(() => { location.hash = 'home'; });
  await expect(page.locator('[data-page="home"]')).toBeVisible();
  finishAction.resolve();
  await page.locator('.history-entry').filter({ hasText: 'Review yesterday.' }).click();
  const earlier = page.getByRole('link', { name: 'Open answer' });
  await expect(earlier).toBeVisible();
  await earlier.click();
  await expect(page.locator('#attempt-detail .prompt')).toHaveText(older.card.prompt);
  expect(historicalReads).toBe(1);
});
