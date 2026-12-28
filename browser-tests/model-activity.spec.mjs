import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'Asia/Tokyo' });

test('the activity display zone follows the operator through lookups, traces, views and reloads', async ({ page, request }, info) => {
  const report = await (await request.get('/api/operator/activity?hours=24')).json();
  const startedAt = '2026-01-01T02:03:04.000Z';
  const action = {
    id: 'read', actionId: 'read', label: 'Read', phase: 'foreground', startedAt,
    finishedAt: '2026-01-01T02:03:04.250Z', callCount: 1, knownUsd: 0, unpriced: 0,
  };
  report.since = '2026-01-01T01:00:00.000Z';
  const later = {
    ...action, id: 'save', actionId: 'save', label: 'Save', callCount: 0,
    startedAt: '2026-01-01T05:01:00.000Z', finishedAt: '2026-01-01T05:01:00.100Z',
  };
  report.actions = [later, action];
  report.calls = [{ ...action, id: 'call', actionLabel: 'Read', label: 'Decision', inputTokens: 5, outputTokens: 3, costUsd: 0 }];
  report.summary = { ...report.summary, actions: 2, calls: 1 };
  const timings = { decisionSaveMs: 0, decisionMs: 211, modelMs: 211, serverMs: 250 };
  const stages = Object.fromEntries(Object.entries(timings).map(([key, ms]) => [key, { count: 1, median: ms, p90: ms }]));
  report.lookupLatency = {
    count: 1, routes: [{ route: 'Dictionary', count: 1, stages }], stages,
    slowest: [{ route: 'Dictionary', actionId: action.id, startedAt, timings, calls: [] }],
  };
  const requests = [];
  await page.route('**/api/operator/activity**', route => {
    const url = new URL(route.request().url());
    requests.push(url.pathname + url.search);
    return route.fulfill({ json: url.pathname.endsWith('/read') ? { action, spans: [] } : report });
  });
  await page.goto('/operator/activity');
  const zone = page.getByRole('combobox', { name: 'Time zone' });
  await expect(zone).toHaveValue('UTC');
  await expect(zone.locator('option').nth(1)).toHaveText('Asia/Tokyo (this device)');
  await expect(page.locator('#since')).toContainText('01:00:00 UTC');
  await page.getByRole('combobox', { name: 'Order' }).selectOption('duration');
  const rows = page.locator('#ledger button');
  await expect(rows).toHaveText(['Read', 'Save']);
  await page.getByText('Slowest lookups by server time').press('Enter');
  const breakdown = page.locator('.lookup-result .lookup-timings');
  await expect(breakdown.locator('div').filter({ hasText: 'Decision save wait' }).locator('dd')).toHaveText('0 ms');
  await expect(breakdown.locator('div').filter({ hasText: 'Decision model' }).locator('dd')).toHaveText('211 ms');
  await expect(breakdown.locator('div').filter({ hasText: 'Context save wait' }).locator('dd')).toHaveText('—');
  const lookup = page.locator('#lookup-slowest-list button');
  await lookup.click();
  const trace = page.locator('.action-trace .byline');
  await expect(trace).toContainText('02:03:04 UTC');

  await zone.selectOption('America/New_York');
  await expect(page.locator('#since')).toContainText(/31 Dec 2025.*20:00:00 America\/New_York/);
  await expect(lookup).toHaveAccessibleName(/View action trace for Dictionary, 31 Dec 2025.*21:03:04 America\/New_York/);
  await expect(page.locator('.lookup-result > time')).toHaveAttribute('datetime', startedAt);
  await expect(trace).toContainText('21:03:04 America/New_York');
  await expect(rows).toHaveText(['Read', 'Save']);
  await expect(page.locator('#ledger')).toContainText('250 ms');
  expect(requests).toEqual(['/api/operator/activity?hours=24', '/api/operator/activity/read']);

  async function expectLocalStart() {
    await expect(page.locator('#ledger thead')).toContainText('Start (America/New_York)');
    await expect(page.locator('#ledger td[data-label="Start (America/New_York)"]').first()).toHaveText(/31 Dec 2025.*21:03:04/);
  }
  await expectLocalStart();
  await page.getByRole('button', { name: 'Model calls' }).click();
  await expectLocalStart();
  await page.getByRole('button', { name: 'Decision' }).click();
  await expect(page.locator('#ledger .byline')).toContainText('21:03:04 America/New_York');
  await page.reload();
  await expect(zone).toHaveValue('America/New_York');
  await expect(page.locator('#since')).toContainText('20:00:00 America/New_York');
  await page.setViewportSize({ width: 650, height: 900 });
  await page.addStyleTag({ content: ':root { font-size: 150% !important; }' });
  await page.locator('#lookup-route').selectOption('Dictionary');
  const wait = page.locator('#lookup-stages tr').filter({ hasText: 'Decision save wait' });
  await expect(wait.locator('td')).toHaveText(['1', '0 ms', '0 ms']);
  await page.locator('#lookup-latency-data').screenshot({ path: info.outputPath('lookup-timings.png') });
});

test('invalid or unavailable browser storage falls back to UTC', async ({ page }) => {
  await page.goto('/operator/activity');
  await page.evaluate(() => localStorage.setItem('model-activity.timeZone', 'not-a-zone'));
  await page.reload();
  const since = page.locator('#since');
  await expect(since).toHaveText(/ UTC$/);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage blocked'); } });
  });
  await page.reload();
  await expect(since).toHaveText(/ UTC$/);
  await page.getByRole('combobox', { name: 'Time zone' }).selectOption('Asia/Tokyo');
  await expect(since).toHaveText(/ Asia\/Tokyo$/);
  await page.reload();
  await expect(since).toHaveText(/ UTC$/);
});

test('ordering and Show more use whole entries even with a session and trace open', async ({ page, request }) => {
  const report = await (await request.get('/api/operator/activity?hours=24')).json();
  const instant = n => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
  const action = { id: 'card', actionId: 'card', label: 'Next practice card', phase: 'foreground',
    startedAt: instant(0), finishedAt: instant(1), callCount: 0, knownUsd: 0, unpriced: 0 };
  const session = { kind: 'session', label: 'Daily mix', id: 'daily', startedAt: instant(0),
    latestAt: instant(45), finishedAt: instant(46), answered: 23, lookups: 7, callCount: 3, knownUsd: 0.02, unpriced: 1 };
  report.actions = [session, ...Array.from({ length: 13 }, (_, i) => ({
    ...action, id: String(i), actionId: String(i), label: 'Other ' + i, startedAt: instant(i + 1), finishedAt: instant(i + 2),
  }))];
  report.summary.actions = 400;
  report.truncatedActions = true;
  await page.route('**/api/operator/activity**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path.endsWith('/daily') ? { actions: [action] } : path.endsWith('/card') ? { action, spans: [] } : report });
  });
  await page.goto('/operator/activity');
  const first = page.locator('#ledger .ledger-item').first();
  await expect(first).toContainText('Daily mix session');
  await expect(first).toContainText('46m 0s');
  await expect(first).toContainText('$0.02 + unknown');
  await expect(page.locator('#row-count')).toContainText('Showing 12 of 14 entries');
  await expect(page.locator('#row-count')).toContainText('newest 250 actions');
  for (const order of ['duration', 'spend', 'calls']) {
    await page.locator('#order').selectOption(order);
    await expect(first).toContainText('Daily mix session');
  }
  await first.getByRole('button').press('Enter');
  await page.getByRole('button', { name: 'Next practice card' }).press('Enter');
  await expect(page.locator('#ledger .byline')).toContainText('UTC');
  await page.getByRole('button', { name: 'Show more' }).press('Enter');
  await expect(page.locator('#ledger .ledger-item button').nth(12)).toBeFocused();
  await expect(page.locator('#row-count')).toContainText('Showing 14 of 14 entries');
  await expect(page.locator('#ledger .byline')).toContainText('UTC');
});
