import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.describe('return to typed recall', () => {
  fixtureTest.use({ fixtureDeck: 'keyboard' });

  for (const submit of ['Enter twice', 'Check answer']) {
    fixtureTest(submit + ' records one answer while a Reader save is outstanding', async ({ page, fixtureURL }) => {
      const practice = page.locator('#active-practice');
      const answer = practice.getByRole('textbox', { name: 'Your answer' });
      await page.goto(fixtureURL + '/#practice');
      await practice.getByRole('button', { name: 'Review missed exercises' }).click();
      await answer.fill('让人觉得');

      const position = Promise.withResolvers();
      const grade = Promise.withResolvers();
      const answers = [];
      await page.route('**/api/action', async route => {
        const action = route.request().postDataJSON();
        if (action.type === 'readingPosition') return position.resolve(route);
        if (action.type === 'answer') {
          answers.push(action);
          await grade.promise;
        }
        await route.continue();
      });
      await page.goto(fixtureURL + '/#read/source/after-the-show');
      const held = await position.promise;
      await page.goBack();
      await expect(answer).toHaveValue('让人觉得');
      if (submit === 'Enter twice') {
        await answer.press('Enter');
        await page.keyboard.press('Enter');
      } else await practice.getByRole('button', { name: submit }).click();
      grade.resolve();
      await expect(practice.locator('.feedback')).toContainText('Correct');
      await held.continue();
      expect(answers).toHaveLength(1);
      const state = await (await page.request.get(fixtureURL + '/api/state')).json();
      expect(state.attempts.filter(a => a.id === answers[0].id)).toHaveLength(1);
    });
  }
});

fixtureTest.describe('automatic save recovery', () => {
  fixtureTest.use({ fixtureDeck: 'saved-expression' });

  fixtureTest('Send reply works after a failed save and the Reader retries it in the background', async ({ page, fixtureURL }) => {
    let offline = true;
    const visits = [];
    await page.route('**/api/action', route => {
      const action = route.request().postDataJSON();
      if (action.type === 'readingPosition') {
        visits.push(action);
        if (offline) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
      }
      return route.continue();
    });
    await page.goto(fixtureURL + '/#practice');
    const failed = page.waitForResponse(r => r.status() === 503);
    await page.getByRole('link', { name: 'this reading' }).click();
    await failed;
    await page.goBack();
    await page.getByRole('textbox', { name: 'Your reply' }).fill('附近的居民。');
    await page.getByRole('button', { name: 'Send reply' }).click();
    const next = page.locator('#practice-body .practice-next');
    await expect(next).toBeVisible();
    offline = false;
    await expect(page.locator('[title="Go to saved place"]')).toBeEnabled();
    expect(visits.length).toBeGreaterThan(1);
    expect(visits.at(-1)).toEqual(visits[0]);
    const { documentId, paragraphId } = visits[0];
    const state = await (await page.request.get(fixtureURL + '/api/state')).json();
    expect(state.reading.positions[documentId]).toBe(paragraphId);
    await expect(next).toBeVisible();
  });

  fixtureTest('reload in practice replays the interrupted visit with its original ID', async ({ page, fixtureURL }) => {
    const interrupted = Promise.withResolvers();
    await page.route('**/api/action', route => {
      const action = route.request().postDataJSON();
      if (action.type === 'readingPosition') return interrupted.resolve(route);
      return route.continue();
    });
    await page.goto(fixtureURL + '/#practice');
    await page.getByRole('link', { name: 'this reading' }).click();
    const held = await interrupted.promise;
    await page.goBack();
    await expect(page.getByRole('textbox', { name: 'Your reply' })).toBeVisible();
    await page.unroute('**/api/action');
    const replay = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON().type === 'readingPosition');
    await page.reload();
    const response = await replay;
    const original = held.request().postDataJSON();
    expect(response.request().postDataJSON()).toEqual(original);
    expect(response.ok()).toBe(true);
    const state = await (await page.request.get(fixtureURL + '/api/state')).json();
    expect(state.reading.positions[original.documentId]).toBe(original.paragraphId);
  });
});

fixtureTest('an explicit bookmark still offers Retry and confirms only after success', async ({ page, fixtureURL }) => {
  const bookmarks = [];
  await page.route('**/api/action', route => {
    const action = route.request().postDataJSON();
    if (action.setBookmark) {
      bookmarks.push(action);
      if (bookmarks.length === 1) return route.fulfill({ status: 503, json: { error: 'Try again' } });
    }
    return route.continue();
  });
  await page.goto(fixtureURL + '/#read/library/after-the-show%2Fstreet');
  await page.getByRole('button', { name: 'Set bookmark' }).click();
  await expect(page.locator('#error-message')).toHaveText('Try again');
  await expect(page.locator('.bookmark-status')).toBeEmpty();
  await page.locator('#retry').click();
  await expect(page.locator('.bookmark-status')).toHaveText('Bookmark set');
  await expect(page).toHaveURL(/#read\/library\/after-the-show$/);
  expect(bookmarks).toEqual([bookmarks[0], bookmarks[0]]);
  const state = await (await page.request.get(fixtureURL + '/api/state')).json();
  expect(state.reading.positions['after-the-show']).toBe('street');
});
