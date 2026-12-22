import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test.use({ fixtureDeck: 'preparation' });

test('a scheduled pair opens in place, with a rejected draft, protected answers and the original calls', async ({ page, fixtureURL }, info) => {
  const requests = [];
  page.on('request', r => {
    if (r.url().includes('/api/')) requests.push([r.method(), new URL(r.url()).pathname]);
  });
  await page.goto(fixtureURL + '/operator/activity');
  const opener = page.getByRole('button', { name: /Scheduled reviews/ });
  const row = opener.locator('xpath=ancestor::tr');
  await expect(row).toContainText('3');
  const cost = await row.locator('td').last().innerText();
  expect(requests).toEqual([['GET', '/api/operator/activity']]);
  await opener.focus();
  await page.keyboard.press('Enter');
  const trace = page.getByRole('region', { name: 'Action detail' });
  const cards = trace.locator('.preparation-card');
  await expect(cards).toHaveCount(2);
  expect(requests.slice(1)).toEqual([['GET', '/api/operator/activity/' + await opener.getAttribute('data-action')]]);
  await expect(trace).toContainText('Both ready');
  await expect(trace).toContainText(/Finished in \d/);
  await trace.screenshot({ path: info.outputPath('finished-trace.png'), scale: 'css' });
  await expect(trace).toContainText('1 after a retry');
  await expect(trace).toContainText('3 model calls');
  await expect(trace).toContainText(cost + ' estimated model spend');
  await expect(trace.locator('.preparation')).not.toContainText('$');
  await expect(cards.first()).toContainText(/due \d{4}-\d\d-\d\d/);
  await expect(cards.first()).toContainText('Attempt 1 · Accepted');
  const retry = cards.last();
  await expect(retry).toContainText('Attempt 1 · Rejected');
  await expect(retry).toContainText('Call #4 completed');
  await expect(retry).toContainText('Attempt 2 · Accepted');
  await expect(retry.getByText('Prompt From memory: stairs.')).toBeVisible();
  const writing = retry.locator('.prepared-exercise').getByText(/Writer practiceGen-v\d+ · Written/);
  await expect(writing).toBeVisible();
  await expect(writing.locator('time')).toHaveAttribute('datetime', /T.*Z$/);
  expect(await retry.innerText()).not.toContain('楼梯');
  const reason = retry.getByText('The exercise repeated a previous prompt');
  await expect(reason).toBeHidden();
  await retry.getByText('Rejection reason and draft').press('Space');
  await expect(reason).toBeVisible();
  await retry.getByText('Full draft').press('Enter');
  await expect(retry.locator('pre')).toContainText('"kind": "recall"');
  await expect(retry.getByText('Prompt stairs.', { exact: true })).toBeVisible();
  await retry.getByText('Rejection reason and draft').press('Enter');
  await retry.getByText('Show expected answer').press('Enter');
  await expect(retry.locator('.prepared-exercise').getByText('Expected answer 楼梯')).toBeVisible();
  await retry.getByText('Explanation and source').press('Enter');
  await expect(retry.locator('.prepared-exercise').getByText('Explanation 楼梯: stairs')).toBeVisible();
  const timeline = trace.getByRole('list', { name: 'Action timeline' });
  await expect(timeline).toBeHidden();
  await page.getByLabel('Time zone').selectOption('America/New_York');
  await expect(retry.locator('time').first()).toContainText('America/New_York');
  await expect(writing).toContainText('America/New_York');
  await expect(reason).toBeHidden();
  await trace.getByText('Show call details').press('Enter');
  await expect(timeline.locator('.trace-row')).toHaveCount(6);
  await expect(timeline).toContainText('inside #3');
  await expect(timeline).toContainText('gpt-5.4-mini');
  await expect(timeline).toContainText('100 in');
  await expect(timeline).toContainText('estimated');
  await timeline.getByText('Accounting details').first().press('Enter');
  await expect(timeline.getByText(/USD per million/).first()).toBeVisible();
  expect(requests.length).toBe(2);

  await page.setViewportSize({ width: info.project.name.includes('phone') ? 375 : 860, height: 900 });
  await trace.screenshot({ path: info.outputPath('preparation.png') });
  await page.addStyleTag({ content: ':root {font-size: 150%;}' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(retry.getByText('Show expected answer')).toBeVisible();
  await page.getByRole('button', { name: 'Model calls' }).click();
  const call = page.locator('#ledger tr.ledger-item').filter({ hasText: 'Scheduled reviews' }).getByRole('button').nth(1);
  await call.press('Enter');
  await expect(timeline.locator('[aria-current=true]')).toBeVisible();
  await expect(timeline.locator('[aria-current=true]')).toContainText('#4 Write review');
  await call.press('Enter');
  await expect(trace).toHaveCount(0);
  await page.getByRole('button', { name: 'App actions' }).click();
  await page.getByRole('button', { name: 'Curate practice · started manually' }).last().press('Enter');
  await expect(trace).toContainText('Try the expression in a new situation.');
  await expect(trace).toContainText('Prompt restore.');
  await expect(timeline).toBeHidden();
});

test('reopening keeps the run result while display, answer and replay receipts change', async ({ page, request, fixtureURL }) => {
  const act = async data => {
    const response = await request.post(fixtureURL + '/api/action', {
      data: { ...data, id: crypto.randomUUID() }, headers: { Origin: fixtureURL },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).practice;
  };
  const { card, session } = await act({ type: 'practice', mode: 'Daily mix' });
  await page.goto(fixtureURL + '/operator/activity');
  const row = page.getByRole('button', { name: /Scheduled reviews/ });
  const first = page.locator('.preparation-card').first();
  const since = first.locator('.since-then');
  const reopen = async () => {
    await row.click();
    await row.click();
    await expect(page.locator('.preparation h3')).toHaveText('Both ready · 1 after a retry');
  };
  await row.click();
  await expect(since).toContainText('Assigned');
  await expect(since).toContainText('Display not recorded');
  await expect(since).not.toContainText(/Shown|Answered/);
  const display = await request.post(fixtureURL + '/api/display', {
    data: [{ kind: 'card', session: session.id, id: card.id }], headers: { Origin: fixtureURL },
  });
  expect(display.ok()).toBe(true);
  await reopen();
  await expect(since).toContainText('Shown');
  await expect(since).not.toContainText('Answered');
  await expect(first.getByText('Expected answer 窗台')).toBeHidden();
  await act({ type: 'answer', cardId: card.id, answer: 'PRIVATE RESPONSE' });
  await reopen();
  await expect(since).toContainText('Answered');
  await expect(first.getByText('Expected answer 窗台')).toBeVisible();
  await expect(first).not.toContainText('PRIVATE RESPONSE');
  await page.getByLabel('Time zone').selectOption('Asia/Tokyo');
  await expect(since.locator('time')).toHaveText([/Asia\/Tokyo/, /Asia\/Tokyo/, /Asia\/Tokyo/]);
  const replay = await act({ type: 'practice', mode: 'Past mistakes' });
  expect(replay.card.id).toBe(card.id);
  await reopen();
  const later = since.getByText(/Past mistakes/);
  await expect(later).toContainText('Display not recorded');
  await expect(later).not.toContainText(/Shown|Answered/);
});

test('older, interrupted, withdrawn and failed preparations explain gaps above the timeline', async ({ page, fixtureURL }) => {
  // Reproduce partial historical responses without racing a live retry.
  let failed = false;
  await page.route('**/api/operator/activity/*', async route => {
    const trace = await (await route.fetch()).json();
    if (failed) trace.preparation = { failure: 'Comparison unavailable', cards: [], others: [] };
    else {
      const [first, second] = trace.preparation.cards;
      Object.assign(first, { status: 'invalidated', detail: 'Withdrawn form' });
      first.attempts[0].uncertain = true;
      const retry = second.attempts.pop();
      trace.spans.find(s => s.id === retry.jobId).outcome = 'interrupted';
      Object.assign(second, { status: 'selected', result: 'incomplete', exercises: [], unmatched: [retry.jobId] });
    }
    await route.fulfill({ json: trace });
  });
  await page.goto(fixtureURL + '/operator/activity');
  await page.getByRole('button', { name: /Scheduled reviews/ }).click();
  const story = page.locator('.preparation');
  await expect(story).toContainText('1 of 2 ready');
  await expect(story).toContainText('uncertain match by order');
  await expect(story).toContainText('Withdrawn form');
  await expect(story).toContainText('windowsill.');
  await expect(story).toContainText('Writer job interrupted');
  await expect(page.locator('.action-trace')).toContainText('Interrupted ·');
  await expect(story).toContainText('No retry result recorded');
  failed = true;
  await page.getByRole('button', { name: /Curate practice/ }).first().click();
  await expect(story).toContainText('Comparison failed');
  await expect(page.locator('.action-trace')).toContainText('Failed after');
  await expect(story).toContainText('Comparison unavailable');
  await expect(page.getByText('Show call details')).toBeVisible();
});
