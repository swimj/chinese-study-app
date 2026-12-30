import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

async function openRefresh(page, fixtureURL) {
  await page.goto(fixtureURL + '/#practice');
  const body = page.locator('#practice-body');
  await body.getByRole('button', { name: '只是', exact: true }).click();
  await body.locator('.practice-next').click();
  await expect(body.locator('.prompt mark')).toHaveText('分心');
  return body.getByRole('button', { name: 'Not worth studying' });
}

// Commit the first removal but withhold the HTTP response. Subsequent requests reach the real receipt.
async function holdRemoval(page) {
  const committed = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  const requests = [];
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    if (action.type !== 'withdrawAdmission') return route.continue();
    requests.push(action);
    if (requests.length > 1) return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    committed.resolve();
    await release.promise;
    await route.fulfill({ response });
    delivered.resolve();
  });
  return { committed: committed.promise, requests, release() { release.resolve(); return delivered.promise; } };
}

test('a lost removal offers Retry, then a late response cannot undo newer practice', async ({ page, fixtureURL }) => {
  await page.clock.install();
  const remove = await openRefresh(page, fixtureURL);
  const held = await holdRemoval(page);
  await remove.click();
  await held.committed;
  await expect(remove).toBeVisible();
  const retry = page.locator('#practice-body [data-turn-retry]');
  await page.clock.fastForward(8000);
  await expect(retry).toBeHidden();
  await page.clock.fastForward(2000);
  await expect(retry).toBeVisible();
  await retry.click();
  const undo = page.locator('#undo-removal');
  await expect(undo).toBeFocused();
  expect(held.requests).toHaveLength(2);
  expect(held.requests[1]).toEqual(held.requests[0]);
  await undo.click();
  await expect(page.locator('#session-message')).toHaveText('Undid removal of 分心.');
  await held.release();
  await page.clock.fastForward(1000);
  await expect(undo).toBeHidden();
  await expect(page.locator('#session-message')).toHaveText('Undid removal of 分心.');
});

test('reload recovers a committed removal with the same ID', async ({ page, fixtureURL }) => {
  const remove = await openRefresh(page, fixtureURL);
  const held = await holdRemoval(page);
  await remove.click();
  await held.committed;
  await page.reload();
  await expect.poll(() => held.requests.length).toBe(2);
  expect(held.requests[1]).toEqual(held.requests[0]);
  await expect(page.locator('#undo-removal')).toBeEnabled();
  await held.release();
  await page.locator('#undo-removal').click();
  await expect(page.locator('#session-message')).toHaveText('Undid removal of 分心.');
});

test('Flag updates just the linked answer and survives a reload', async ({ page, fixtureURL, fixtureSnapshot }) => {
  const { attempts } = await fixtureSnapshot();
  const id = attempts.at(-2).id;
  await page.goto(fixtureURL + '/#practice/attempt/' + id);
  const detail = page.locator('#attempt-detail');
  const response = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON().type === 'flagExercise');
  await detail.getByRole('button', { name: 'Flag as a bad exercise' }).click();
  const view = await (await response).json();
  expect(view.attempts.map(a => a.id)).toEqual([id, attempts.at(-1).id]);
  await expect(detail.locator('.flagged')).toBeVisible();
  await page.reload();
  await expect(detail.locator('.flagged')).toBeVisible();
  await page.goto(fixtureURL + '/#practice/attempt/' + attempts.at(-1).id);
  await expect(detail.getByRole('button', { name: 'Flag as a bad exercise' })).toBeVisible();
});

test('removal and Undo preserve Tutor and refresh History on exit', async ({ page, request, fixtureURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const remove = await openRefresh(page, fixtureURL);
  await page.locator('#tutor-toggle').click();
  const draft = page.locator('#tutor-draft');
  await draft.fill('Try another example');
  const history = await page.locator('#tutor-history').textContent();
  for (const undo of [false, true]) {
    const note = undo ? 'Saved before restoring' : 'Saved before removing';
    // An independent edit reveals a stale History even though the word stays saved.
    await expect(await request.post(fixtureURL + '/api/action', { data: {
      id: crypto.randomUUID(), type: 'capture', captureKind: 'phrase', captureIntent: 'keep', text: note,
    } })).toBeOK();
    await (undo ? page.locator('#undo-removal') : remove).click();
    await expect(page.locator('#session-message')).toContainText(undo ? 'Undid removal of 分心' : 'Removed 分心 from practice');
    await expect(draft).toHaveValue('Try another example');
    expect(await page.locator('#tutor-history').textContent()).toBe(history);
    await expect(page.locator('#history-entries')).not.toContainText(note);
    await page.evaluate(() => { location.hash = 'home'; });
    await expect(page.locator('#history-entries')).toContainText(note);
    const words = page.locator('.history-entry').filter({ hasText: '屠龙之技' });
    await words.click();
    await expect(page.locator('.history-preview')).toContainText('分心');
    if (!undo) {
      await words.press('Escape');
      await page.evaluate(() => { location.hash = 'practice'; });
    }
  }
});

test.describe('interrupted practice in an older tab', () => {
  test.use({ fixtureDeck: 'keyboard' });

  test('reload replays only confirmed actions after another tab moves on', async ({ page, fixtureURL, fixtureSnapshot }) => {
    let { practice } = await fixtureSnapshot();
    async function act(type, fields) {
      const data = { id: crypto.randomUUID(), type, cardId: practice.card.id, ...fields };
      const response = await page.request.post(fixtureURL + '/api/action', { data, headers: { Origin: fixtureURL } });
      expect(response.ok()).toBe(true);
      ({ practice } = await response.json());
      return data;
    }
    const reveal = await act('reveal');
    await act('next');
    const answer = await act('answer', { answer: '只是' });
    await act('next');
    const check = await act('refreshChoice', { choice: 'checked' });
    await act('next');
    await act('next'); // Lesson
    const read = await act('reveal'); // Revealing a read check doesn't create an attempt.
    await act('answer', { answer: 'Knew it' });
    const stored = await fixtureSnapshot();
    const latest = stored.attempts.at(-1);
    const feedback = page.locator('#practice-body .practice-judgment');
    await page.goto(fixtureURL + '/#practice');
    await expect(feedback).toHaveText(latest.answer);

    // Restore each pending request as left in session storage before its response arrived.
    for (const pending of [reveal, answer, check, read]) {
      await page.evaluate(pending => sessionStorage.setItem(document.body.dataset.uiKey, JSON.stringify({ pending })), pending);
      const replay = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON().id === pending.id);
      await page.reload();
      const response = await replay;
      expect(response.ok()).toBe(true);
      expect(response.request().postDataJSON()).toEqual(pending);
      await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem(document.body.dataset.uiKey)).pending)).toBeUndefined();
      await expect(feedback).toHaveText(latest.answer);
    }
    expect((await fixtureSnapshot()).attempts.map(a => a.id)).toEqual(stored.attempts.map(a => a.id));
  });
});
