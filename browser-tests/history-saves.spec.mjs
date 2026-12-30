import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { fixtureTest as test } from './isolated-fixture.mjs';
import { mockHistory, waitForBookmark } from './history-fixture.mjs';

const address = id => '/#home/save/' + encodeURIComponent('saved:' + id);
const openRow = '.history-entry[aria-expanded="true"]';

test('a saved passage returns to the reading or the day that opened it', { tag: '@chrome-phone' },
  async ({ page, fixtureSnapshot, fixtureURL, isMobile }, info) => {
    const response = await page.request.post(fixtureURL + '/api/action', { data: {
      type: 'captureReading', id: crypto.randomUUID(), note: 'When the audience leaves',
      anchor: { surface: 'read', ownerId: 'after-the-show', startId: 'opening', endId: 'opening',
        startOffset: 3, endOffset: 5, quote: '散场' },
    } });
    await expect(response).toBeOK();
    const state = await fixtureSnapshot();
    const passage = state.annotationThreads.at(-1);
    const at = new Date().setHours(0, 0, 0, 0);
    const when = seconds => new Date(at + seconds * 1000).toISOString();
    passage.capturedAt = when(10);
    state.historyWords['annotation:' + passage.id] = { pinyin: 'sànchǎng', meaning: 'the show ends' };
    const kiosk = state.annotationThreads.find(n => n.anchor.quote === '旧报刊亭');
    kiosk.capturedAt = when(9);
    state.historyWords['annotation:' + kiosk.id] = { pinyin: 'jiù bàokāntíng', meaning: 'old newsstand' };
    state.reading.bookmarkedAt['riverside-kiosk'] = new Date().toISOString();
    // The visiting bookmark stays above the day before and after Back.
    for (const entry of state.historyExchanges) entry.at = when(-86400);
    state.board.archivedGroups = ['read:riverside-kiosk'];
    const day = state.saved.find(s => s.title === '分心');
    day.savedAt = when(8);
    state.saved.push({ kind: 'Message', id: 'chat', title: '散步', savedAt: when(7), source: '我想去散步。',
      message: { author: 'learner', sentence: '我想去散步。', source: {
        kind: 'chat', threadId: state.activeThreadId, messageId: state.chat[0].id,
      } } });
    state.historyWords['saved:chat'] = { pinyin: 'sànbù', meaning: 'take a walk' };
    for (const item of state.saved) if (![day, state.saved.at(-1)].includes(item)) item.savedAt = when(-86400);
    await mockHistory(page, state);
    if (!isMobile) await page.setViewportSize({ width: 1440, height: 1180 });
    await page.goto(fixtureURL);
    const history = page.locator('#history-entries');
    const reading = history.locator('.history-entry').filter({ hasText: '河边的报刊亭' });
    const dayRow = history.locator('.history-entry').filter({ hasText: /旧报刊亭.*4 words/ });
    const capture = async name => {
      if (isMobile) await page.locator('#history-title').evaluate(el => el.scrollIntoView());
      else await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath(name + '.png'), scale: 'css' });
    };
    if (isMobile) await reading.tap();
    else await reading.press('Enter');
    const detail = history.locator('.history-preview');
    await expect(detail.locator('[data-reading-preview]')).not.toBeEmpty();
    await expect(detail).toContainText('冲得发白');
    await expect(detail).toContainText('Why 什么人');
    await expect(detail).toContainText('old newsstand');
    await expect(detail.getByRole('link', { name: /Open passage/ })).toHaveCount(3);
    await capture('saved-reading');
    await dayRow.press('Enter');
    await expect(detail.locator('small')).toHaveText(['散场以后', '河边的报刊亭']);
    await expect(detail).toContainText('You in chat');
    await expect(detail).toContainText('old newsstand');
    await capture('saved-day');
    for (const row of [dayRow, reading]) {
      if (row === reading) await reading.press('Enter');
      // Both rows offer the same link. Wait for the selected detail.
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      const source = detail.getByRole('link', { name: 'Open passage · 旧报刊亭' });
      await source.evaluate(el => el.scrollIntoView({ block: 'center' }));
      const y = (await source.boundingBox()).y;
      const bookmark = waitForBookmark(page);
      if (isMobile) await source.tap();
      else await source.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Saved passage' })).toContainText('旧报刊亭');
      await page.goBack();
      await bookmark;
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(source).toBeFocused();
      // A bookmark acknowledgement can replace the link during Back.
      // Measure the focused, visible link in the same browser turn.
      await expect.poll(() => source.evaluate(el =>
        el === document.activeElement && el.checkVisibility() ? el.getBoundingClientRect().y : Infinity
      )).toBeCloseTo(y, 0);
    }
    for (let i = 0; i < 47; i++) state.annotationThreads.push({ ...kiosk, id: 'extra-' + i, capturedAt: when(20 + i) });
    await page.reload();
    const start = await reading.evaluate(button => {
      const start = performance.now();
      button.click();
      return start;
    });
    const elapsed = await detail.locator('.history-more').evaluate(el => {
      el.getBoundingClientRect();
      return performance.now();
    }) - start;
    await writeFile(info.outputPath('open-50.json'), JSON.stringify({ milliseconds: elapsed }));
    await expect(detail.getByRole('link', { name: 'Continue reading' })).toBeVisible();
    await expect(detail.getByRole('link', { name: /Open passage/ })).toHaveCount(3);
    await detail.locator('.history-more > summary').press('Enter');
    await expect(detail.getByRole('link', { name: /Open passage/ })).toHaveCount(50);
    await page.addStyleTag({ content: ':root { font-size: 150% }' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
    await page.screenshot({ path: info.outputPath('reading-large.png'), scale: 'css' });
  });

test('long originals, old and undated destinations, retries and a review that finishes in place', async ({ page, fixtureSnapshot, fixtureURL }, info) => {
  const state = await fixtureSnapshot();
  const savedAt = '2020-01-01T00:00:00Z';
  const note = { id: 'original', title: 'Talking about rain', kind: 'Note', source: 'External tutor · ChatGPT',
    detail: '“昨天再下雨了。”\n\nChatGPT feedback · Use 又 for something that already happened.',
    triage: { status: 'failed' }, savedAt };
  const word = { id: 'rain', kind: 'Word', title: '又', word: { meaning: 'again' } };
  const intake = { id: 'rain-intake', externalNoteId: note.id, status: 'failed' };
  const line = { kind: 'Note', id: 'line', title: 'A long line', detail: '改天再去吧。'.repeat(100) + '明天见。' };
  for (let i = 0; i < 20; i++) state.saved.push({ kind: 'Note', id: 'later-' + i, title: 'Another line ' + i, savedAt: '2022-04-12T12:00Z' });
  state.saved.push(note, line);
  state.wordIntakes.push(intake);
  const done = { status: 'done', corrections: ['再 → 又'], material: true, words: [{ form: '又', intakeId: intake.id }],
    reason: 'You were describing a second rainy day in the past.' };
  const actions = [];
  const response = await mockHistory(page, state);
  await page.route('**/api/action', route => {
    const action = route.request().postDataJSON();
    actions.push(action);
    if (action.type === 'retryExternalTriage') note.triage = { status: 'pending' };
    if (action.type === 'retryWord') intake.status = 'pending';
    return route.fulfill({ json: response() });
  });
  await page.goto(fixtureURL + address(note.id));
  const row = page.locator(openRow);
  const preview = page.locator('.history-preview');
  const outcome = preview.locator('.external-triage');
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
  await preview.getByRole('button', { name: 'Retry note review' }).press('Enter');
  await expect(outcome).toContainText('Checking');
  await expect(outcome).toBeFocused();
  note.triage = done;
  await preview.getByRole('button', { name: 'Retry word intake' }).press('Enter');
  await expect(outcome).toContainText('Preparing');
  expect(actions.filter(a => a.type.startsWith('retry'))).toMatchObject([
    { type: 'retryExternalTriage', noteId: note.id }, { type: 'retryWord', intakeId: intake.id },
  ]);
  await expect(outcome).toBeFocused();
  intake.status = 'ready';
  intake.savedIds = [word.id];
  state.saved.push(word);
  const destination = outcome.getByRole('link', { name: '又' });
  await expect(destination).toBeVisible();
  await expect(outcome).toBeFocused();
  await expect(preview).toContainText(done.reason);
  await destination.press('Enter');
  await expect(row).toContainText('又');
  await page.reload();
  await expect(row).toBeFocused();
  await preview.getByRole('link', { name: /Original tutor note/ }).click();
  await expect(row).toContainText(note.title);
  await page.reload();
  await expect(row).toBeFocused();
  await expect(preview.locator('a[href*="scrapbook"], button')).toHaveCount(0);
  note.savedAt = new Date().toISOString();
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.reload();
  await expect(outcome).toContainText('再 → 又');
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath('saved-note.png') });
  note.detail += '\n' + line.detail;
  await page.reload();
  await preview.locator('summary').press('Enter');
  await expect(preview.locator('.external-quote')).toContainText('明天见。');
  await page.getByRole('link', { name: 'Undated saves' }).click();
  await page.locator('.history-entry').filter({ hasText: line.title }).click();
  await preview.locator('summary').press('Enter');
  await expect(preview.locator('details p')).toHaveText(line.detail);
  state.board.deletedPieces.push({ kind: 'saved', pieceId: note.id });
  await page.reload();
  await page.goto(fixtureURL + address(note.id));
  await expect(page.locator('#history-entries')).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.locator('#notice')).toBeHidden();
  await expect(page).toHaveURL(fixtureURL + '/');
  await page.goto(fixtureURL + address('missing'));
  await expect(page).toHaveURL(fixtureURL + '/');
});

test('Back from a waiting question leaves a phone on the note, with the reply draft intact', async ({ page, fixtureSnapshot, fixtureURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await fixtureSnapshot();
  const intake = { id: 'bank-intake', requestId: 'bank-request', text: '行', status: 'clarify', question: 'Which sense of 行?' };
  state.wordIntakes.push(intake);
  state.tutor.push({ id: 'bank-question', role: 'assistant', wordIntakeId: intake.id, wordRequestId: intake.requestId, text: intake.question });
  const note = { id: 'bank', kind: 'Note', title: 'At the bank', savedAt: new Date().toISOString(),
    source: 'External tutor · ChatGPT', detail: 'How do I read 行?',
    triage: { status: 'done', words: [{ form: '行', intakeId: intake.id }], corrections: [] } };
  state.saved.push(note);
  await mockHistory(page, state);
  await page.goto(fixtureURL);
  await expect(page.getByRole('link', { name: 'Undated saves' })).toHaveCount(0);
  await page.locator('.history-entry').filter({ hasText: note.title }).press('Enter');
  const reply = page.locator('.history-preview').getByRole('link', { name: 'Reply to tutor' });
  await reply.press('Enter');
  const draft = page.locator('#tutor-draft');
  await expect(draft).toHaveAttribute('placeholder', 'Reply about 行…');
  await draft.fill('银行');
  await page.goBack();
  await expect(reply).toBeFocused();
  await expect(draft).toBeHidden();
  await expect(draft).toHaveValue('银行');
  note.triage = { status: 'done', words: [], corrections: [], reason: 'Keeping this for context.' };
  await page.goto(fixtureURL + address(note.id));
  await page.reload();
  await expect(page.locator('.history-preview .external-triage')).toHaveText('Saved noteKeeping this for context.');
});

test('old bookmarks open History, a margin note or plain Home', { tag: '@chrome-phone' }, async ({ page, fixtureSnapshot, fixtureURL }) => {
  const state = await fixtureSnapshot();
  for (let i = 0; i < 30; i++) {
    state.saved.unshift({ id: 'older-' + i, kind: 'Note', title: 'Earlier note ' + i, detail: '我们改天再去吧。',
      savedAt: '2020-01-01T00:00:00Z' });
  }
  const deleted = state.saved[0];
  const chat = state.historyExchanges.find(e => e.threadId);
  state.board.deletedPieces.push({ kind: 'saved', pieceId: deleted.id });
  await mockHistory(page, state);
  await page.goto(fixtureURL);
  await page.locator('.history-entry').filter({ hasText: '屠龙之技' }).click();
  const words = page.locator('.history-words li');
  const standalone = words.filter({ hasText: '分心' });
  await expect(standalone).toContainText('fēnxīn');
  await expect(standalone.locator('a')).toHaveCount(0);
  const contextual = words.filter({ hasText: '屠龙之技' });
  await expect(contextual).toContainText('他自嘲学了一身屠龙之技');
  await expect(contextual.locator('a')).toHaveCount(0);
  const saved = state.saved.find(item => item.title === '屠龙之技');
  await page.goto(fixtureURL + '/#scrapbook/piece/saved%3A' + saved.id);
  await expect(page).toHaveURL(fixtureURL + '/#home/save/saved%3A' + saved.id);
  await expect(contextual).toBeFocused();
  await page.reload();
  await expect(contextual).toBeFocused();
  await expect(contextual).toBeInViewport();
  const passage = state.annotationThreads.find(t => t.anchor.quote === '旧报刊亭');
  await Promise.all([
    waitForBookmark(page),
    page.goto(fixtureURL + '/#scrapbook/piece/annotation%3A' + passage.id),
  ]);
  const dialog = page.getByRole('dialog', { name: 'Margin note' });
  await expect(dialog).toContainText(passage.anchor.quote);
  await Promise.all([waitForBookmark(page), page.reload()]);
  await expect(dialog).toContainText(passage.anchor.quote);
  await page.goto(fixtureURL + '/#scrapbook/piece/line%3A' + chat.id);
  await expect(page.locator(openRow)).toContainText(chat.text);
  await page.reload();
  await expect(page.locator(openRow)).toContainText(chat.text);
  for (const path of ['saved', 'saved/archive', 'scrapbook', 'scrapbook/list', 'scrapbook/archive',
    'scrapbook/piece/saved%3A' + deleted.id, 'scrapbook/piece/annotation%3Amissing']) {
    await page.goto(fixtureURL + '/#' + path);
    await expect(page).toHaveURL(fixtureURL + '/');
    await expect(page.locator('.home')).toBeVisible();
    await expect(page.locator(openRow)).toHaveCount(0);
    await expect(page.locator('#notice')).toBeHidden();
  }
  await expect(page.locator('a[href^="#scrapbook"], a[href^="#saved"], [data-page="scrapbook"]')).toHaveCount(0);
});

test('Earlier entries retries without losing the open row, and an old save opens in a fresh tab',
  async ({ page, fixtureURL, context }) => {
    const ids = [];
    for (let i = 0; i < 18; i++) {
      const id = crypto.randomUUID();
      ids.push(id);
      const response = await page.request.post(fixtureURL + '/api/action', { data: {
        type: 'capture', captureKind: 'phrase', captureIntent: 'keep', text: 'Meeting a friend · ' + i, id,
      } });
      await expect(response).toBeOK();
      const state = await response.json();
      expect(state.history.entries.length).toBeLessThanOrEqual(15);
      expect(state).not.toHaveProperty('saved');
    }
    await page.goto(fixtureURL);
    const rows = page.locator('.history-entry');
    await expect(rows).toHaveCount(15);
    await rows.first().press('Enter');
    const opened = page.locator(openRow);
    await expect(opened).toBeFocused();
    const key = await opened.getAttribute('data-history-key');
    await page.route(url => url.pathname === '/api/history' && url.searchParams.has('after'),
      route => route.fulfill({ status: 503, json: { error: 'Offline' } }), { times: 1 });
    await page.locator('#history-earlier').press('Enter');
    const retry = page.getByRole('alert').getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await expect(rows).toHaveCount(15);
    await expect(opened).toHaveAttribute('data-history-key', key);
    await retry.press('Enter');
    await expect(rows.nth(15)).toBeFocused();
    await expect(opened).toHaveAttribute('data-history-key', key);
    const keys = await rows.evaluateAll(items => items.map(item => item.dataset.historyKey));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining(ids.map(id => 'saved:' + id)));
    const tab = await context.newPage();
    await tab.goto(fixtureURL + address(ids[0]));
    await expect(tab.locator(openRow)).toHaveAttribute('data-history-key', 'saved:' + ids[0]);
    await tab.locator('#stash-word').click();
    await tab.locator('#word-text').fill('银行');
    await tab.reload();
    await expect(tab.locator(openRow)).toBeFocused();
    await expect(tab.locator('#word-text')).toHaveValue('银行');
  });
