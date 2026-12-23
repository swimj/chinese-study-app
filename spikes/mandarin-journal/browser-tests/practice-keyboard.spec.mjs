import { expect, test } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

function pressTab(page, backward = false) {
  // macOS WebKit uses Option-Tab to include links and buttons in keyboard navigation.
  const macWebKit = process.platform === 'darwin' && page.context().browser().browserType().name() === 'webkit';
  const key = backward ? 'Shift+Tab' : 'Tab';
  return page.keyboard.press(macWebKit ? 'Alt+' + key : key);
}

async function tabTo(page, target) {
  for (let tabs = 0; tabs < 25; tabs++) {
    if (await target.evaluate(el => el === document.activeElement)) return;
    await pressTab(page);
  }
  await expect(target).toBeFocused();
}

fixtureTest.use({ fixtureDeck: 'keyboard' });
fixtureTest('works through the offline fixture by keyboard', async ({ page, fixtureURL }, info) => {
  const press = key => page.keyboard.press(key);
  const practice = page.locator('#active-practice');
  const button = name => practice.getByRole('button', { name, exact: true });
  const answer = practice.getByRole('textbox', { name: 'Your answer' });
  const feedback = practice.locator('.feedback');
  const options = practice.locator('.options');

  await page.goto(fixtureURL);
  const open = page.locator('#wall-practice');
  await tabTo(page, open);
  await press('Enter');
  await expect(practice.locator('.prompt')).toContainText('空荡荡的车站');
  await expect(practice.getByText(/Review missed exercises|Recent feedback|Review feedback/)).toHaveCount(0);
  expect(await dispatchKey(practice.locator('.prompt'), 'm')).toBe(true);
  await expect(practice.locator('.prompt')).toContainText('空荡荡的车站');
  await tabTo(page, answer);
  await page.keyboard.type('rang4 ren2 jue2 de5');
  await expect(answer).toHaveValue('rang4 ren2 jue2 de5');
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    await dispatchKey(answer, 'r', ime);
    await dispatchKey(answer, 'Enter', ime);
    await expect(answer).toBeFocused();
    await expect(answer).toHaveValue('rang4 ren2 jue2 de5');
  }
  await press('ControlOrMeta+a');
  await press('Backspace');
  await page.keyboard.insertText('让人觉得');
  await press('Enter');
  await expect(feedback).toContainText('Correct');
  await press('Space');
  await expect(practice.locator('.prompt')).toContainText('我＿＿在这儿等人');
  const removals = practice.locator('.practice-removal-choices');
  const removalMenu = removals.locator('summary');
  await expect(removalMenu).toHaveAttribute('aria-keyshortcuts', 'N');
  await press('n');
  await expect(button('Not worth studying · 只')).toBeFocused();
  await press('n');
  await expect(button('Not worth studying · 只是')).toBeFocused();
  await press('n');
  await expect(button('Not worth studying · 才刚')).toBeFocused();
  await pressTab(page, true);
  await pressTab(page, true);
  await pressTab(page, true);
  await expect(removalMenu).toBeFocused();
  await press('Space');
  await expect(removals).not.toHaveAttribute('open', '');

  await expect(options.getByRole('button').first()).toHaveAttribute('aria-keyshortcuts', '1');
  await expect(options.getByRole('button').last()).toHaveAttribute('aria-keyshortcuts', '2');
  await press('1');
  await expect(feedback).toContainText('Correct');
  await expect(feedback.locator('.result')).toContainText('只是');

  await press('a');
  const draft = page.getByRole('textbox', { name: 'Message tutor' });
  await expect(draft).toBeFocused();
  await expect(page.locator('#tutor-context')).toContainText('About your practice answer');
  await page.keyboard.type('m1 a');
  await expect(draft).toHaveValue('m1 a');
  await expect(feedback).toContainText('只是');
  await press('Escape');
  await expect(button('Ask the tutor about this answer')).toBeFocused();
  await press('f');
  await expect(feedback).toContainText('Flagged · won’t count');

  await press('n');
  await expect(button('Not worth studying · 只')).toBeFocused();
  await press('n');
  await expect(button('Not worth studying · 只是')).toBeFocused();
  await press('Enter');
  await expect(practice.locator('#session-message')).toContainText('Removed 只是 from practice.');
  await expect(button('Undo')).toBeFocused();
  await press('u');
  await expect(button('Undo')).toBeHidden();
  await expect(practice.locator('#practice-body .prompt')).toBeFocused();
  await expect(practice.locator('#session-message')).not.toContainText('Removed 只是');

  await expect(button('Refresh my memory')).toHaveAttribute('aria-keyshortcuts', '3');
  await practice.screenshot({ path: info.outputPath('refresh-choice.png') });
  await press('3');
  await expect(practice.locator('.refresher-note')).toContainText('means to get distracted');
  await press('Space');

  const introduction = practice.getByRole('region', { name: 'Introduction' });
  async function lesson(count) {
    for (let beats = 1; beats <= count; beats++) {
      await expect(introduction.getByRole('listitem')).toHaveCount(beats);
      await press('Space');
    }
  }
  await lesson(5);
  await expect(practice.locator('.reminder-content .prompt')).toContainText('屠龙之技');
  await press('1');
  await expect(feedback.locator('.practice-judgment')).toHaveText('Good reminder');
  await press('Space');
  await expect(answer).toBeFocused();
  await page.keyboard.insertText('分心');
  await press('Enter');
  await expect(feedback).toContainText('Correct');
  await press('Space');

  await expect(answer).toBeFocused();
  await page.keyboard.insertText('透透气');
  await press('Enter');
  await expect(feedback).toContainText('Correct');
  await press('Space');

  await lesson(7);
  await expect(practice.locator('.read-check')).toContainText('Read check');
  await expect(practice.locator('.read-answer')).toHaveCount(0);
  await press('r');
  await expect(practice.locator('.read-answer')).toContainText('A group of people.');
  await press('2');
  await expect(feedback.locator('.practice-judgment')).toHaveText("Didn't know");
  await press('Space');

  await expect(answer).toBeFocused();
  await expect(practice.locator('.prompt')).toContainText('Train ticket');
  await page.keyboard.insertText('车票');
  await press('Enter');
  await expect(feedback).toContainText('Correct');
  await press('Space');
  await expect(answer).toBeFocused();

  await expect(practice.locator('.prompt')).toContainText('Notify someone for the record');
  await tabTo(page, button('Show me'));
  await press('r');
  await expect(feedback).toContainText('Revealed');
  await expect(feedback.locator('.answer-text')).toContainText('报备');
  await expect(feedback.locator('.reveal-hook')).toContainText('the guard penciling');
  await press('s');
  await expect(button('Skip for today')).toBeHidden();
  await expect(practice.locator('#session-message')).toHaveText('Skipped for today.');
  await press('Space');
});

fixtureTest.describe('lesson recall', () => {
  fixtureTest.use({ fixtureDeck: 'correction-lesson' });

  fixtureTest('steps through the comparison, wraps up and resumes the recall on reload', async ({ page, fixtureURL, isMobile }, info) => {
    await page.goto(fixtureURL);
    await page.locator('#wall-practice').click();
    const practice = page.locator('#active-practice');
    const introduction = practice.getByRole('region', { name: 'Introduction' });
    await expect(introduction).toContainText('看待得那么绝对');
    const advance = introduction.getByRole('button', { name: 'Continue' });
    await advance.click();
    await expect(introduction).toContainText('我觉得不能把下乡这件事看得太绝对');
    await expect(introduction.locator('mark')).toHaveText(['把', '看得太绝对']);
    await expect(introduction).not.toContainText('你怎么看待');
    await advance.press('Space');
    const comparison = introduction.getByRole('listitem').nth(2);
    await expect(comparison.locator('p').first()).toHaveText(/Keep 把…看得太绝对.*Use 看待/);
    await expect(comparison).toContainText('你怎么看待下乡这件事？');
    await expect(comparison).toContainText('How do you see');
    await expect(comparison.locator('mark')).toHaveCount(0);
    await expect(introduction.locator('.pinyin-toggle')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('correction-contrast.png'), fullPage: true });
    if (!isMobile) await page.setViewportSize({ width: 600, height: 800 });
    await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
    expect(await introduction.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await introduction.screenshot({ path: info.outputPath('correction-enlarged.png') });
    await page.reload();
    await expect(comparison).toBeVisible();
    await practice.getByRole('button', { name: 'Wrap up' }).click();
    await expect(practice.getByText('Wrapping up', { exact: true })).toBeVisible();
    await expect(comparison).toBeVisible();
    await advance.click();
    await expect(introduction).toBeHidden();
    const prompt = practice.locator('.prompt');
    await expect(prompt).toContainText('孩子该不该用手机');
    await page.reload();
    await expect(prompt).toContainText('孩子该不该用手机');
    const answer = practice.getByRole('textbox', { name: 'Your answer' });
    await answer.fill('把这件事看得太绝对');
    await answer.press('Enter');
    await practice.getByRole('button', { name: /Finish session/ }).click();
    await expect(practice.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  });
});

fixtureTest.describe('wrap up on an unanswered recall', () => {
  fixtureTest.use({ fixtureDeck: 'wrap-recall' });

  fixtureTest('keeps a typed answer and open translation through wrap-up and reload', async ({ page, fixtureURL }) => {
    await page.goto(fixtureURL + '/#practice');
    const practice = page.locator('#active-practice');
    const answer = practice.getByRole('textbox', { name: 'Your answer' });
    await answer.fill('分');
    await practice.getByRole('button', { name: 'Show translation' }).click();
    await practice.getByRole('button', { name: 'Wrap up' }).click();
    async function expectDraft() {
      await expect(practice.getByText('Wrapping up', { exact: true })).toBeVisible();
      await expect(answer).toHaveValue('分');
      await expect(practice.locator('#practice-translation')).toHaveText('I get distracted easily.');
      await expect(practice.locator('#practice-translation')).toBeVisible();
    }
    await expectDraft();
    await page.reload();
    await expectDraft();
    await answer.fill('分心');
    await answer.press('Enter');
    await practice.getByRole('button', { name: /Finish session/ }).click();
    await expect(practice.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  });
});

fixtureTest.describe('daily practice target', () => {
  fixtureTest.use({ fixtureDeck: 'daily-target' });

  fixtureTest('meets the target, wraps and returns, then reaches the tutor’s end', async ({ page, fixtureURL }, info) => {
    const practice = page.locator('#active-practice');
    const button = name => practice.getByRole('button', { name, exact: true });
    const meter = practice.getByRole('progressbar', { name: 'Daily practice target' });
    await page.clock.install();
    await page.goto(fixtureURL + '/#practice');
    await expect(meter).toHaveAttribute('aria-valuetext', '1 min to target');
    await expect(button('修复')).toBeEnabled();
    await page.screenshot({ path: info.outputPath('before-target.png') });
    // Both the server and browser need a real second of practice.
    await page.waitForTimeout(1100);

    await button('修复').press('Enter');
    await practice.getByRole('button', { name: /Continue/ }).press('Enter');
    await expect(button('Step out for some air.')).toBeVisible();
    await expect(meter).toHaveAttribute('aria-valuetext', 'Daily target met');
    expect(await meter.evaluate(el => el.position)).toBe(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('target-met.png') });

    await tabTo(page, button('Wrap up'));
    await page.keyboard.press('Enter');
    await expect(practice.getByText('Wrapping up', { exact: true })).toBeVisible();
    await button('Step out for some air.').click();
    await practice.getByRole('button', { name: /Finish session/ }).click();
    await expect(practice.getByRole('heading', { name: 'Session complete' })).toBeFocused();
    await page.reload();
    await expect(practice.getByRole('heading', { name: 'Session complete' })).toBeVisible();
    await practice.getByRole('link', { name: 'Back home' }).click();
    await expect(page.locator('#wall-practice')).toContainText('Revisit your session');
    await page.locator('#wall-practice').click();
    await button('Practice again').click();
    await expect(meter).toHaveAttribute('aria-valuetext', 'Daily target met');
    await button('观众往出口走，还有人哼着最后一首歌。').click();
    await practice.getByRole('button', { name: /Continue|Finish session/ }).click();

    const heading = practice.getByRole('heading', { name: 'Good time for a break' });
    await expect(heading).toBeFocused();
    await expect(heading).toHaveAccessibleDescription(/You’ve finished the practice I had ready.*what I saw today/);
    await expect(practice.getByText(/min of practice today/)).toBeVisible();
    await expect(button('Practice again')).toHaveCount(0);
    const library = practice.getByRole('link', { name: 'Open Library' });
    await expect(library).toBeVisible();
    await page.screenshot({ path: info.outputPath('practice-break.png'), scale: 'css' });

    await practice.getByRole('link', { name: 'Back home' }).click();
    const ticket = page.locator('#wall-practice');
    await expect(ticket).toContainText('Good time for a break');
    await page.reload();
    await expect(ticket).toHaveAccessibleName('Practice Good time for a break');
    await page.screenshot({ path: info.outputPath('break-home.png'), scale: 'css' });
    await ticket.click();
    await expect(heading).toBeVisible();
    const { attempts } = await (await page.request.get(fixtureURL + '/api/state')).json();
    await page.goto(fixtureURL + '/#practice/attempt/' + attempts.at(-1).id);
    const detail = page.locator('#attempt-detail');
    await expect(detail.locator('.prompt')).toBeVisible();
    await detail.getByRole('link', { name: 'Return to session summary' }).click();
    await expect(heading).toBeVisible();

    await page.clock.fastForward(3_600_001);
    await practice.getByRole('link', { name: 'Back home' }).click();
    await expect(ticket).toContainText('Good time for a break');
    await ticket.click();
    await expect(heading).toBeVisible();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.addStyleTag({ content: ':root { font-size: 150% } .session-end h2 { font-size: 1.5rem }' });
    const again = button('Check again');
    await expect(again).toBeVisible();
    const summary = practice.locator('.session-end');
    expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const checked = page.waitForResponse(response => response.url().endsWith('/api/action') &&
      response.request().postDataJSON()?.type === 'practice');
    await again.press('Enter');
    expect((await checked).ok()).toBe(true);
    await expect(heading).toBeFocused();
    await page.screenshot({ path: info.outputPath('empty-pool-enlarged.png') });
    await tabTo(page, library);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  });
});

async function scenario({ page, request }, practice) {
  const state = await (await request.get('/api/state')).json();
  state.settings.timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  state.practice = { mode: 'Daily mix', daily: { targetSeconds: 600, spentSeconds: 0 }, ...practice };
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  return state;
}

const recall = { id: 'tomorrow', kind: 'recall', prompt: 'How do you say tomorrow?' };

test('Daily mix distinguishes later, failed and first visit on Home and in Practice', async ({ page, request, isMobile }, info) => {
  if (!isMobile) {
    await page.setViewportSize({ width: 900, height: 740 });
    await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({ tutorOpen: true })));
  }
  const state = await scenario({ page, request }, { done: true });
  await page.route('**/api/practice', route => route.fulfill({ json: {
    revision: state.practiceRevision, practice: state.practice, attempts: [], observations: [],
  } }));
  const ticket = page.locator('#wall-practice');
  const summary = page.locator('.session-end');
  for (const [availability, heading, detail, offer = heading] of [
    ['later', 'More practice later', /set aside.*later/],
    ['failed', 'Practice unavailable', /couldn’t prepare the next exercises/, 'Couldn’t prepare exercises'],
    ['empty', 'No practice ready yet', /ask me for practice/],
  ]) {
    state.practice.session = { stopped: 'exhausted', finished: availability === 'empty' ? 0 : 1, availability };
    await page.goto('/#home');
    await page.reload();
    await page.addStyleTag({ content: ':root { font-size: 150% }' });
    await expect(ticket).toHaveAccessibleName('Practice ' + offer);
    expect(await ticket.locator('.offer').evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await ticket.click();
    await expect(summary.getByRole('heading', { name: heading })).toBeVisible();
    await page.reload();
    await page.addStyleTag({ content: ':root { font-size: 150% }' });
    await expect(summary.getByRole('heading', { name: heading })).toHaveAccessibleDescription(detail);
    await expect(summary).not.toContainText(/finished|preparing|break/i);
    await expect(summary.getByRole('button', { name: 'Check again' })).toBeVisible();
    expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath(availability + '-enlarged.png') });
  }
});

for (const room of ['practice', 'home']) {
  test('the learner can continue from ' + room + ' when a refill finishes', async ({ page, request }) => {
    await page.clock.install();
    const state = await scenario({ page, request }, {
      done: true, session: { id: 'mix', stopped: 'exhausted', finished: 3, availability: 'preparing' },
    });
    const writes = [];
    await page.route('**/api/practice', route => route.fulfill({ json: {
      revision: state.practiceRevision, practice: state.practice, attempts: [], observations: [],
    } }));
    await page.route('**/api/action', route => {
      writes.push(route.request().postDataJSON());
      const practice = { ...state.practice, card: recall, session: { id: 'mix' }, done: false };
      return route.fulfill({ json: { ...state, practiceRevision: state.practiceRevision + 1, practice } });
    });
    await page.goto('/#' + room);
    const ticket = page.locator('#wall-practice');
    const summary = page.locator('.session-end');
    if (room === 'practice') {
      await expect(summary).toContainText('I’m using what I saw today');
      await summary.getByRole('link', { name: 'Open Library' }).focus();
    } else await expect(ticket).toContainText('Good time for a break');
    state.practice.session.availability = 'ready';
    await page.clock.fastForward(5_001);
    await expect(room === 'practice' ? summary : ticket).toContainText('More practice is ready');
    expect(writes).toEqual([]);
    if (room === 'practice') {
      await expect(summary.getByRole('link', { name: 'Open Library' })).toBeFocused();
      await summary.getByRole('button', { name: 'Continue practice' }).click();
    } else await ticket.click();
    await expect(page.locator('#practice-body .prompt')).toHaveText(recall.prompt);
    expect(writes).toMatchObject([{ type: 'practice', mode: 'Daily mix' }]);
  });
}

test('choice labels and keycaps fit with enlarged text', async ({ page, request, isMobile }, info) => {
  if (!isMobile) {
    await page.setViewportSize({ width: 900, height: 740 });
    await page.addInitScript(() => sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({ tutorOpen: true })));
  }
  const choices = ['I remember the expression from our conversation at the station.', 'I remember the station itself.'];
  await scenario({ page, request }, {
    removalForms: ['车站', '车厢'], session: { id: 'active' },
    daily: { spentSeconds: 371, targetSeconds: 600 },
    card: { id: 'long-choice', kind: 'choice', prompt: '你还记得在车站聊过什么吗？', choices },
  });
  await page.goto('/#practice');
  await page.addStyleTag({ content: ':root { font-size: 150%; }' });
  const card = page.locator('#active-practice');
  const choice = card.getByRole('button', { name: choices[0], exact: true });
  await expect(choice).toHaveAttribute('aria-keyshortcuts', '1');
  await card.screenshot({ path: info.outputPath('practice-keys.png') });
  const topline = card.locator('.practice-topline');
  await expect(topline.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '4 min to target');
  await expect(topline.getByRole('button', { name: 'Wrap up' })).toBeVisible();
  expect(await topline.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const cap = await choice.evaluate(el => getComputedStyle(el, '::after').content);
  if (isMobile) expect(['none', 'normal']).toContain(cap);
  else expect(cap).toContain('1');
  const controls = card.locator('button[aria-keyshortcuts]:not(.an-shortcut):visible, summary:visible');
  expect(await controls.evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth + 1)
    .map(el => el.textContent))).toEqual([]);
});

for (const [startLabel, session, retry] of [
  ['Start practice', undefined, false],
  ['Try again', { stopped: 'failed' }, true],
  ['Practice again', { ended: true }, false],
]) {
  test('P activates ' + startLabel, async ({ page, request }) => {
    const state = await scenario({ page, request }, { done: true, session });
    await page.route('**/api/action', async route => {
      const action = route.request().postDataJSON();
      expect(action).toMatchObject({ type: 'practice', mode: 'Daily mix' });
      expect(Boolean(action.continue)).toBe(retry);
      await route.fulfill({ json: { ...state, practiceRevision: state.practiceRevision + 1, practice: { mode: 'Daily mix', card: recall } } });
    });
    await page.goto('/#practice');
    await expect(page.getByRole('button', { name: startLabel })).toHaveAttribute('aria-keyshortcuts', 'P');
    await page.keyboard.press('p');
    await expect(page.getByRole('textbox', { name: 'Your answer' })).toBeFocused();
  });
}

for (const [index, judgment] of ['Good reminder', "I've got this"].entries()) {
  test('chooses “I know it” and records “' + judgment + '”', async ({ page, request }) => {
    const prompt = '台下有人走来走去，连台上的演员都分心了。';
    const start = prompt.indexOf('分心');
    const refresh = { id: 'refresh', kind: 'refresh', prompt, refreshTargetRanges: [{ start, end: start + 2 }] };
    const reminder = {
      id: 'reminder', kind: 'reminder', prompt: '透透气',
      reminder: { form: '透透气', meaning: 'get some air' }, choices: ['Good reminder', "I've got this"],
    };
    const state = await scenario({ page, request }, { card: refresh });
    await page.route('**/api/action', async route => {
      const action = route.request().postDataJSON();
      const practice = { mode: 'Daily mix', card: reminder };
      if (action.type === 'refreshChoice') {
        expect(action).toMatchObject({ cardId: refresh.id, choice: 'remembered' });
        await route.fulfill({ json: { revision: state.practiceRevision + 1, practice, attempts: [], notice: '', observations: [] } });
      } else {
        expect(action).toMatchObject({ type: 'answer', cardId: reminder.id, answer: judgment });
        const result = { correct: null, feedback: '' };
        const attempts = [{ id: action.id, card: reminder, answer: action.answer, result }];
        await route.fulfill({ json: {
          revision: state.practiceRevision + 2, practice: { ...practice, result }, attempts, notice: '', observations: [],
        } });
      }
    });
    await page.goto('/#practice');
    await expect(page.getByRole('button', { name: 'I know it' })).toHaveAttribute('aria-keyshortcuts', '1');
    await page.keyboard.press('1');
    await expect(page.locator('.reminder-meaning')).toHaveText('get some air');
    const key = String(index + 1);
    await expect(page.getByRole('button', { name: judgment })).toHaveAttribute('aria-keyshortcuts', key);
    await page.keyboard.press(key);
    await expect(page.locator('.practice-judgment')).toHaveText(judgment);
  });
}

function dispatchKey(target, key, flags = {}) {
  return target.evaluate((el, init) => el.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, ...init,
  })), { key, ...flags });
}

test('ignores composition, modifier and repeated keystrokes, and waits for pending work', async ({ page, request }) => {
  const result = { outcome: 'revealed', correct: false, feedback: '明天', hook: { status: 'pending' } };
  const session = { spentMinutes: 5, exercises: 1, wrappingUp: true, last: true };
  const state = await scenario({ page, request }, { card: recall, result, session });
  const attempt = { id: 'reveal', card: recall, answer: '', result };
  state.attempts = [attempt];
  const finishHook = Promise.withResolvers();
  await page.route('**/api/practice?*', async route => {
    await finishHook.promise;
    const ready = { ...result, hook: { status: 'ready', text: 'Picture tomorrow’s sunrise.' } };
    await route.fulfill({ json: {
      revision: state.practiceRevision + 1, practice: { ...state.practice, result: ready },
      attempts: [{ ...attempt, result: ready }], notice: '', observations: [],
    } });
  });

  const finishNext = Promise.withResolvers();
  const actions = [];
  await page.route('**/api/action', async route => {
    const action = route.request().postDataJSON();
    actions.push(action);
    await finishNext.promise;
    if (actions.length === 1) {
      await route.fulfill({ status: 502, json: { error: 'The journal could not finish the session. Please retry.' } });
    } else {
      expect(action).toEqual(actions[0]);
      await route.fulfill({ json: {
        revision: state.practiceRevision + 2, attempts: [], notice: '', observations: [],
        practice: { mode: 'Daily mix', done: true, session: { ...session, ended: true } },
      } });
    }
  });
  try {
    await page.goto('/#practice');
    const next = page.getByRole('button', { name: /Finish session/ });
    await expect(page.locator('.reveal-hook')).toContainText('Preparing a memory hook');
    await tabTo(page, next);
    await page.keyboard.press('Space');
    await expect(page.locator('.reveal-hook')).toContainText('Preparing a memory hook');
    expect(actions).toEqual([]);

    finishHook.resolve();
    await expect(page.locator('.reveal-hook')).toContainText('Picture tomorrow’s sunrise.');
    await expect(next).toBeFocused();
    for (const key of [' ', 'a']) {
      for (const flag of ['repeat', 'isComposing', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
        await dispatchKey(next, key, { [flag]: true });
      }
      await dispatchKey(next, key, { keyCode: 229 });
    }
    expect(actions).toEqual([]);
    await expect(page.getByRole('textbox', { name: 'Message tutor' })).toBeHidden();

    await page.keyboard.press('Space');
    await expect(page.locator('.turn-working')).toBeVisible();
    expect(actions).toMatchObject([{ type: 'next', cardId: recall.id }]);
    const prompt = page.locator('#practice-body .prompt');
    expect(await dispatchKey(prompt, 'a')).toBe(true);
    expect(await dispatchKey(prompt, 'm')).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Message tutor' })).toBeHidden();

    finishNext.resolve();
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    expect(await dispatchKey(prompt, 'a')).toBe(true);
    expect(await dispatchKey(prompt, 'm')).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Message tutor' })).toBeHidden();
    expect(actions).toHaveLength(1);
    await tabTo(page, retry);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
    expect(actions).toHaveLength(2);
  } finally {
    finishHook.resolve();
    finishNext.resolve();
  }
});

test('shortcuts wait while the next card is being prepared', async ({ page, request }) => {
  await scenario({ page, request }, {
    session: { spentMinutes: 1, waiting: true },
  });
  await page.route('**/api/practice?*', route => route.fulfill({ status: 304 }));
  const actions = [];
  await page.route('**/api/action', async route => {
    actions.push(route.request().postDataJSON());
    await route.abort();
  });
  await page.goto('/#practice');
  await expect(page.getByRole('status').filter({ hasText: 'Preparing the next exercise' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wrap up' })).toBeEnabled();
  await page.keyboard.press('w');
  await page.keyboard.press('m');
  await page.keyboard.press('p');
  await page.keyboard.press('Space');
  await expect(page.locator('.session-waiting')).toBeVisible();
  expect(actions).toEqual([]);
});

fixtureTest('S skips unanswered cards through the compact action and leaves the miss intact', async ({ page, fixtureURL, isMobile }, info) => {
  await page.goto(fixtureURL + '/#practice');
  const practice = page.locator('#active-practice');
  const skip = practice.getByRole('button', { name: 'Skip exercise', exact: true });
  const footer = practice.locator('.practice-skip-actions');
  await expect(skip).toHaveAttribute('aria-keyshortcuts', 'S');
  await expect(footer).not.toContainText('Skip for today');
  if (!isMobile) await page.setViewportSize({ width: 560, height: 850 });
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  await footer.screenshot({ path: info.outputPath('skip-enlarged.png') });
  expect(await footer.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const before = await (await page.request.get(fixtureURL + '/api/state')).json();
  expect(before.attempts.some(a => a.result.correct === false)).toBe(true);
  const answer = practice.getByRole('textbox', { name: 'Your answer' });
  await expect(answer).toBeVisible();
  await answer.fill('draft');
  await answer.press('s');
  await expect(answer).toHaveValue('drafts');
  await expect(footer).not.toContainText('让人觉得');
  await pressTab(page);
  const compact = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON()?.type === 'skipExercise');
  await page.keyboard.press('s');
  const result = await (await compact).json();
  expect(Object.keys(result).sort()).toEqual(['attempts', 'notice', 'observations', 'practice', 'revision']);
  await expect(practice.locator('.prompt')).toContainText('我＿＿在这儿等人');
  await page.reload();
  await expect(practice.locator('.prompt')).toContainText('我＿＿在这儿等人');
  const after = await (await page.request.get(fixtureURL + '/api/state')).json();
  expect(after.attempts).toEqual(before.attempts);
  await expect(skip).toBeVisible();
  const prompt = practice.locator('.prompt').first();
  const original = await prompt.textContent();
  await skip.click();
  await expect(practice).not.toContainText(original);
  await expect(skip).toBeVisible();
});
