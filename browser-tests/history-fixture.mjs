import { expect } from '@playwright/test';
import { historyView } from '../test/history-view.mjs';

// The reader can be visible while the fixture server is still saving the visit.
export function waitForBookmark(page) {
  return page.waitForResponse(response => response.url().endsWith('/api/action') &&
    response.request().postDataJSON()?.type === 'readingPosition');
}

// Exercise the same projection for the first response, actions and later reads.
// Keep the editable inputs in the test process, including unpublished changes.
export async function mockHistory(page, state, beforeProgress) {
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  state.settings.timeZone = zone;
  function response() {
    return { revision: 1, practiceRevision: 1, ...historyView(state) };
  }
  await page.route('**/api/state', route => route.fulfill({ json: response() }));
  // A visit can update the bookmark even after the learner has gone Back.
  await page.route('**/api/action', async route => {
    if (route.request().postDataJSON().type !== 'readingPosition') return route.continue();
    const saved = await route.fetch();
    await expect(saved).toBeOK();
    const { reading } = await saved.json();
    state.reading.bookmarkedAt = reading.bookmarkedAt;
    await route.fulfill({ json: { ...response(), reading } });
  });
  await page.route(url => url.pathname === '/api/history', async route => {
    const params = new URL(route.request().url()).searchParams;
    const progress = params.has('progress');
    if (progress) await beforeProgress?.();
    await route.fulfill({ json: historyView(state, route.request().url()) });
  });
  return response;
}
