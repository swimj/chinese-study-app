import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('a card lookup opens under its session and keeps its context check and flag after advancing', { tag: '@chrome-phone' }, async ({ page, request, fixtureURL, isMobile }, info) => {
  const post = async (path, data) => {
    const response = await request.post(fixtureURL + '/api/' + path, { data, headers: { Origin: fixtureURL } });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const act = data => post('action', { id: crypto.randomUUID(), ...data });
  const { practice: { card, session }, tutor, chat, activeThreadId } = await act({ type: 'practice', mode: 'Daily mix' });
  const text = '我＿＿在这儿等人。';
  const tap = { source: { kind: 'practice', cardId: card.id, part: 'prompt' }, text, kind: 'tap', start: 4, end: 5 };
  const lookup = await post('reader-lookup', { ...tap, practiceVisit: { sessionId: session.id } });
  for (const start of [0, 3, 5, 6]) {
    await post('reader-lookup', { ...tap, start, end: start + 1, practiceVisit: { sessionId: session.id } });
  }
  for (const [kind, turns] of [['tutor', tutor], ['chat', chat]]) {
    const { id, text } = turns.find(m => /\p{Script=Han}/u.test(m.text));
    const start = text.search(/\p{Script=Han}/u);
    await post('reader-lookup', { kind: 'tap', text, start, end: start + 1,
      source: { kind, messageId: id, ...(kind === 'chat' && { threadId: activeThreadId }) } });
  }
  await post('reader-lookup', { kind: 'tap', documentId: 'riverside-kiosk', blockId: 'opening', start: 0, end: 1 });
  await act({ type: 'answer', cardId: card.id, answer: '只是' });
  await act({ type: 'next', cardId: card.id });
  await act({ type: 'wrapPractice', sessionId: session.id });
  await act({ type: 'practice', mode: 'Daily mix' });
  // Resuming keeps the same session. Use a linked answer from the earlier
  // fixture sitting for the lookup that belongs outside this session.
  const { attempts } = await (await request.get(fixtureURL + '/api/state')).json();
  const prior = attempts.find(a => a.card.prompt.startsWith('水壶'));
  await post('reader-lookup', { ...tap, source: { ...tap.source, cardId: prior.card.id },
    practiceVisit: { attemptId: prior.id }, text: prior.card.prompt, start: 0, end: 1 });
  const checked = await post('reader-lookup', { previousDecisionId: lookup.id });
  await post('reader-lookup/feedback', { id: checked.id });
  const requests = [];
  page.on('request', r => requests.push(new URL(r.url()).pathname));
  await page.goto(fixtureURL + '/operator/activity');
  const top = page.locator('#ledger tr.ledger-item');
  const opener = top.getByRole('button', { name: 'Daily mix session' });
  await expect(opener).toBeVisible();
  await expect(top.filter({ hasText: 'Daily mix session' })).toContainText('1 card answered · 5 lookups');
  for (const name of ['Tutor lookup', 'Talk lookup', 'Reader lookup', 'Practice lookup'])
    await expect(top.getByRole('button', { name, exact: true })).toHaveCount(1);
  expect(requests.filter(path => path.includes('/activity/session/'))).toHaveLength(0);
  await opener.press('Enter');
  const actions = page.getByRole('list', { name: 'Session actions, oldest first' });
  await expect(actions.getByRole('button')).toHaveText(['Prepare practice', ...Array(5).fill('Practice lookup'), 'Answer practice card',
    'Next practice card', 'Wrap up practice', 'Prepare practice', 'Check practice lookup in context', 'Flag practice lookup']);
  expect(requests).toContain('/api/operator/activity/session/' + session.id);
  const checkRows = async () => {
    const rows = await actions.locator(':scope > li').evaluateAll(items => items.map(item => {
      const { top, bottom } = item.getBoundingClientRect();
      return { top, bottom, marker: getComputedStyle(item).listStyleType };
    }));
    expect(rows).toHaveLength(12);
    for (const [index, row] of rows.entries()) {
      expect(row.marker).toBe('decimal');
      // Allow subpixel rounding at shared row edges.
      if (index) expect(row.top).toBeGreaterThanOrEqual(rows[index - 1].bottom - 0.5);
    }
  };
  await checkRows();
  await actions.locator('..').screenshot({ path: info.outputPath('long-session.png'), scale: 'css' });
  if (!isMobile) {
    await page.keyboard.press('Tab');
    await expect(actions.getByRole('button').first()).toBeFocused();
  }
  const item = actions.getByRole('button', { name: 'Practice lookup', exact: true }).first();
  await item.press('Space');
  const trace = actions.getByRole('region', { name: 'Action detail' });
  await expect(trace).toContainText('Tapped character');
  await expect(trace).toContainText('Finished in');
  await checkRows();
  await expect(trace).toContainText(text);
  await page.getByLabel('Time zone').selectOption('America/New_York');
  await expect(actions.locator('.session-line time').first()).toContainText('America/New_York');
  await expect(trace.locator('.byline')).toContainText('America/New_York');
  await top.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('session.png') });
  if (!isMobile) await page.setViewportSize({ width: 650, height: 900 });
  await page.addStyleTag({ content: ':root { font-size: 150% !important; }' });
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await item.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('lookup-enlarged.png') });
  await actions.getByRole('button', { name: 'Answer practice card' }).press('Enter');
  await expect(trace.locator('h2')).toHaveText('Answer practice card');
  await expect(item).toHaveAttribute('aria-expanded', 'false');
  await opener.press('Space');
  await expect(actions).toHaveCount(0);
});
