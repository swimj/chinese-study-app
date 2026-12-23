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
    const visits = [];
    await page.route('**/api/action', route => {
      const action = route.request().postDataJSON();
      if (action.type === 'readingPosition') {
        visits.push(action);
        // Keep interception active across reload. Removing the route can
        // let Chrome complete the first request before the page unloads.
        if (visits.length === 1) return;
      }
      return route.continue();
    });
    await page.goto(fixtureURL + '/#practice');
    await page.getByRole('link', { name: 'this reading' }).click();
    await expect.poll(() => visits.length).toBe(1);
    await page.goBack();
    await expect(page.getByRole('textbox', { name: 'Your reply' })).toBeVisible();
    const [original] = visits;
    await page.reload();
    await expect.poll(() => visits.length).toBe(2);
    expect(visits[1]).toEqual(original);
    await expect.poll(async () => {
      const state = await (await page.request.get(fixtureURL + '/api/state')).json();
      return state.reading.positions[original.documentId];
    }).toBe(original.paragraphId);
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

function paragraph(page, id) {
  return page.locator('.reader-prose').filter({ has: page.locator('[data-annotation-block="' + id + '"]') });
}

// Put this paragraph just across the reader's tracking line. Native wheel
// distances differ across engines and mobile WebKit has no mouse wheel.
async function scrollToParagraph(page, id) {
  return paragraph(page, id).evaluate(row => {
    const scroller = row.closest('.reader-scroll');
    const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
    const deltaY = row.getBoundingClientRect().top - line + 10;
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY }));
    const scrolled = new Promise(resolve => scroller.addEventListener('scroll', resolve, { once: true }));
    scroller.scrollTop += deltaY;
    const top = scroller.scrollTop;
    return scrolled.then(() => top);
  });
}

function savedPosition(page, paragraphId) {
  return page.waitForResponse(response => response.url().endsWith('/api/action') &&
    response.request().postDataJSON().paragraphId === paragraphId);
}

fixtureTest('reload from Home resumes where scrolling saved the bookmark', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL);
  await page.getByRole('link', { name: /^Read 河边的报刊亭/ }).click();
  await expect(paragraph(page, 'key')).toBeFocused();
  const saved = savedPosition(page, 'clock');
  await scrollToParagraph(page, 'clock');
  const state = await (await saved).json();
  expect(state.reading.positions['riverside-kiosk']).toBe('clock');
  await page.reload();
  await expect(paragraph(page, 'clock')).toBeFocused();
  await expect(paragraph(page, 'clock')).toBeInViewport();
  await expect(page.locator('.reader-home')).toHaveText('←Home');
});

for (const failure of ['stalled', 'failed']) {
  fixtureTest('reload on an old Home link recovers progress after a save has ' + failure, async ({ page, fixtureURL }) => {
    const attempted = Promise.withResolvers();
    await page.route('**/api/action', route => {
      if (route.request().postDataJSON().paragraphId !== 'clock') return route.continue();
      attempted.resolve();
      if (failure === 'failed') return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    });
    await page.goto(fixtureURL + '/#read/source/riverside-kiosk%2Fkey');
    await expect(paragraph(page, 'key')).toBeFocused();
    const result = failure === 'failed' ? savedPosition(page, 'clock') : attempted.promise;
    await scrollToParagraph(page, 'clock');
    await result;
    await page.reload();
    await expect(paragraph(page, 'clock')).toBeFocused();
    const state = await (await page.request.get(fixtureURL + '/api/state')).json();
    expect(state.reading.positions['riverside-kiosk']).toBe('key');
  });
}

for (const link of ['passage', 'margin note']) {
  fixtureTest(link + ' survives reload until reading ahead, without navigating away', async ({ page, fixtureURL }) => {
    const state = await (await page.request.get(fixtureURL + '/api/state')).json();
    const note = state.annotationThreads.find(t => t.anchor.quote === '旧报刊亭');
    const panel = page.getByRole('dialog', { name: 'Margin note' });
    const passage = link === 'passage';
    const target = passage ? '#read/library/riverside-kiosk%2Fopening' : '#read/annotation/' + encodeURIComponent(note.id);
    const back = passage ? 'Library' : 'Home';
    const origin = fixtureURL + (passage ? '/#library' : '/#home');
    await page.goto(origin);
    await page.goto(fixtureURL + '/' + target);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(paragraph(page, 'opening')).toBeInViewport();
      if (!passage) await expect(panel).toContainText(note.anchor.quote);
      await expect(passage ? paragraph(page, 'opening') : panel).toBeFocused();
      await expect(page).toHaveURL(fixtureURL + '/' + target);
      await expect(page.locator('.reader-home')).toHaveText('←' + back);
    }
    const saved = savedPosition(page, 'clock');
    const top = await scrollToParagraph(page, 'clock');
    await expect(page).toHaveURL(fixtureURL + '/#read/' + (passage ? 'library' : 'source') + '/riverside-kiosk');
    expect((await saved).ok()).toBe(true);
    await expect(passage ? paragraph(page, 'opening') : panel).toBeFocused();
    expect(await page.locator('.reader-scroll').evaluate(el => el.scrollTop)).toBe(top);
    await expect(page.locator('.reader-home')).toHaveText('←' + back);
    await page.reload();
    await expect(paragraph(page, 'clock')).toBeFocused();
    await expect(panel).toBeHidden();
    await expect(page.locator('.reader-home')).toHaveText('←' + back);
    await page.goBack();
    await expect(page).toHaveURL(origin);
  });
}

fixtureTest('rereading leaves the passage link intact until Set bookmark moves back', async ({ page, fixtureURL }) => {
  await expect(await page.request.post(fixtureURL + '/api/action', { data: {
    id: crypto.randomUUID(), type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'clock',
  } })).toBeOK();
  const target = fixtureURL + '/#read/library/riverside-kiosk%2Fopening';
  await page.goto(target);
  await expect(paragraph(page, 'opening')).toBeFocused();
  await scrollToParagraph(page, 'umbrellas');
  await expect(page).toHaveURL(target);
  await page.getByRole('button', { name: 'Go to bookmark' }).click();
  await expect(paragraph(page, 'clock')).toBeFocused();
  await scrollToParagraph(page, 'key');
  await expect(page).toHaveURL(target);
  await page.getByRole('button', { name: 'Set bookmark' }).click();
  await expect(page.locator('.bookmark-status')).toHaveText('Bookmark set');
  await page.reload();
  await expect(paragraph(page, 'key')).toBeFocused();
});

fixtureTest('reading on preserves an outstanding lookup at the new paragraph', async ({ page, fixtureURL }) => {
  const lookup = Promise.withResolvers();
  await page.route('**/api/reader-lookup', route => lookup.resolve(route));
  await page.goto(fixtureURL + '/#read/source/riverside-kiosk%2Fumbrellas');
  const row = paragraph(page, 'umbrellas');
  await expect(row).toBeFocused();
  await row.getByRole('button', { name: /^Look up/ }).press('Enter');
  const request = await lookup.promise;
  await expect(page.locator('.an-gloss')).toHaveText('Looking up…');
  await scrollToParagraph(page, 'umbrellas');
  await expect(page).toHaveURL(/#read\/source\/riverside-kiosk$/);
  await request.fulfill({ json: { start: 0, end: 3, answer: { gloss: 'the next day' } } });
  await expect(page.locator('.an-gloss')).toHaveText('the next day');
});

fixtureTest('an outstanding Set bookmark confirms after reading on, and the later save leaves another reading alone',
  async ({ page, fixtureURL }) => {
    const manual = Promise.withResolvers();
    const automatic = Promise.withResolvers();
    await page.route('**/api/action', route => {
      const action = route.request().postDataJSON();
      if (action.setBookmark) return manual.resolve(route);
      if (action.paragraphId === 'clock') return automatic.resolve(route);
      return route.continue();
    });
    await page.goto(fixtureURL + '/#read/library/riverside-kiosk%2Fkey');
    await expect(paragraph(page, 'key')).toBeFocused();
    await page.getByRole('button', { name: 'Set bookmark' }).click();
    const held = await manual.promise;
    await scrollToParagraph(page, 'clock');
    await expect(page).toHaveURL(/#read\/library\/riverside-kiosk$/);
    await held.continue();
    await expect(page.locator('.bookmark-status')).toHaveText('Bookmark set');
    const late = await automatic.promise;
    const other = fixtureURL + '/#read/source/after-the-show%2Fstreet';
    await page.goto(other);
    await expect(paragraph(page, 'street')).toBeFocused();
    const visit = savedPosition(page, 'opening');
    await late.continue();
    await visit;
    await expect(page).toHaveURL(other);
  });
