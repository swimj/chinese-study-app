import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

const sentence = '台下有人走来走去，连台上的演员都分心了。';
const target = '分心';
const start = sentence.indexOf(target);
const end = start + target.length;
const responses = [
  { key: '1', label: 'I know it', answer: 'remembered' },
  { key: '2', label: 'Let me check', answer: 'checked' },
  { key: '3', label: 'Refresh my memory', answer: 'refreshed' },
];
const checkOutcomes = [
  { key: 'Space', label: 'I had it right', outcome: 'confirmed' },
  { key: '2', label: 'I’d forgotten', outcome: 'forgotten' },
];

async function openRefresh(page, fixtureURL) {
  await page.goto(fixtureURL + '/#practice');
  const practice = page.locator('#active-practice');
  await practice.getByRole('button', { name: '只是', exact: true }).click();
  await practice.locator('.practice-next').click();
  await expect(practice.locator('.prompt mark')).toHaveText(target);
  return practice;
}

function nextRefreshResponse(page) {
  return page.waitForResponse(response => new URL(response.url()).pathname === '/api/action' &&
    response.request().postDataJSON()?.type === 'refreshChoice');
}

const journeys = responses.flatMap(response => response.answer === 'checked'
  ? checkOutcomes.map(check => ({ ...response, check }))
  : [response]);
for (const { key, label, answer, check } of journeys) {
  for (const input of ['keyboard', 'click']) {
    fixtureTest(`refresh response ${check?.label ?? label} by ${input} is saved and can be reopened`, { tag: input === 'click' && answer === 'checked' ? '@chrome-phone' : [] }, async ({ page, request, fixtureURL, isMobile }, info) => {
      const practice = await openRefresh(page, fixtureURL);
      if (input === 'click' && answer === 'checked') {
        if (!isMobile) await page.setViewportSize({ width: 600, height: 800 });
        await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
        expect(await practice.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
      for (const option of responses) {
        await expect(practice.getByRole('button', { name: option.label, exact: true })).toHaveAttribute('aria-keyshortcuts', option.key);
      }
      const prompt = practice.locator('.prompt');
      await expect(prompt).toContainText(sentence);
      await expect(practice.locator('.refresher-note')).toHaveCount(0);
      if (input === 'keyboard' && check?.outcome === 'confirmed') {
        await page.screenshot({ path: info.outputPath('refresh-choices.png') });
      }

      const actionResponse = nextRefreshResponse(page);
      if (input === 'keyboard') await page.keyboard.press(key);
      else await practice.getByRole('button', { name: label, exact: true }).click();
      const response = await actionResponse;
      expect(response.ok()).toBe(true);
      const action = response.request().postDataJSON();
      expect(action.choice).toBe(answer);

      const next = practice.locator('.practice-next');
      const nextCard = practice.getByRole('region', { name: 'Introduction' });
      const meaning = practice.locator('.refresher-note');
      const callback = practice.locator('.refresher-callback');
      if (answer === 'remembered') {
        await expect(nextCard).toBeVisible();
      } else {
        await expect(prompt.locator('mark')).toHaveText(target);
        await expect(meaning).toContainText(/distracted/i);
        if (answer === 'checked') {
          for (const option of checkOutcomes) {
            const button = practice.getByRole('button', { name: option.label, exact: true });
            await expect(button).toHaveAttribute('aria-keyshortcuts', option.key);
            await expect(button).toHaveAccessibleDescription(/distracted/i);
          }
          expect(await practice.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
          await expect(meaning).not.toContainText(/分心|fēn\s*xīn|audience/i);
          await expect(callback).toHaveCount(0);
          await expect(practice.getByRole('button', { name: 'Pinyin for 分心' })).toHaveCount(0);
        } else {
          await expect(meaning).toContainText(/audience/i);
          await expect(callback).toContainText('在图书馆');
          await expect(meaning.getByRole('button', { name: 'Pinyin for 分心' })).toBeAttached();
          await expect(meaning).toContainText(/分心 means .*audience.*pinyin/s);
        }
        if (input === 'keyboard') {
          await expect(next).toBeFocused();
          await page.screenshot({ path: info.outputPath('refresh-' + answer + '.png') });
        } else if (check?.outcome === 'confirmed') {
          await page.screenshot({ path: info.outputPath('refresh-checked-enlarged.png'), fullPage: true });
        }
        await page.reload();
        await expect(prompt.locator('mark')).toHaveText(target);
        await expect(meaning).toContainText(/distracted/i);
        if (answer === 'checked') await expect(callback).toHaveCount(0);
        else await expect(callback).toContainText('在图书馆');
      }

      const attemptURL = fixtureURL + '/api/practice/attempt?' + new URLSearchParams({ attemptId: action.id });
      const detail = await request.get(attemptURL);
      await expect(detail).toBeOK();
      expect((await detail.json()).attempt).toMatchObject({
        answer,
        card: { id: action.cardId, prompt: sentence, refreshTargetRanges: [{ start, end }] },
      });
      await page.goto(fixtureURL + '/#practice/attempt/' + action.id);
      const history = page.locator('#attempt-detail');
      await expect(history.locator('.prompt mark')).toHaveText(target);
      await expect(history.getByText(label, { exact: true })).toBeVisible();
      await history.getByRole('link', { name: /Return to current practice/ }).click();
      await expect(history).toBeHidden();
      if (answer !== 'remembered') {
        await expect(meaning).toBeVisible();
        await expect(next).toHaveAttribute('aria-keyshortcuts', 'Space');
        if (input === 'keyboard') await next.press(check?.key ?? 'Space');
        else if (check) await practice.getByRole('button', { name: check.label, exact: true }).click();
        else await next.click();
      }
      await expect(nextCard).toBeVisible();
      if (check) {
        const saved = await request.get(attemptURL);
        expect((await saved.json()).attempt).toMatchObject({ answer, checkOutcome: check.outcome });
        await page.goto(fixtureURL + '/#practice/attempt/' + action.id);
        await expect(history.locator('.practice-judgment')).toHaveText(check.label);
      }
    });
  }
}

async function promptText(prompt, text, select = false) {
  return prompt.evaluate((block, { text, select }) => {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest('[data-lookup-ignore]')) continue;
      const index = node.data.indexOf(text);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + text.length);
      if (select) {
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    throw new Error('Can’t select ' + text + ' in the practice sentence');
  }, { text, select });
}

fixtureTest('the refresh sentence allows other lookups while protecting its target until help is open', { tag: '@webkit-phone' }, async ({ page, request, fixtureURL, isMobile }, info) => {
  const practice = await openRefresh(page, fixtureURL);
  const prompt = practice.locator('.prompt');
  const mark = prompt.locator('mark');
  const lookup = page.getByRole('group', { name: 'Passage actions' });
  const inspect = lookup.getByRole('button', { name: 'Look up', exact: true });
  const lookupRequests = [];
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/api/reader-lookup') lookupRequests.push(req.postDataJSON());
  });
  const nextLookup = () => page.waitForResponse(response => new URL(response.url()).pathname === '/api/reader-lookup');

  await mark.click();
  await expect(lookup).toBeHidden();
  await promptText(prompt, '演员', true);
  await expect(inspect).toBeVisible();
  await mark.evaluate(el => window.getSelection().extend(el.firstChild, 1));
  await expect(inspect).toBeHidden();
  await promptText(prompt, target, true);
  await expect(inspect).toBeHidden();
  await page.evaluate(() => window.getSelection().removeAllRanges());

  const shortcut = prompt.getByRole('button', { name: /^Look up / });
  await shortcut.focus();
  const throughTarget = [...sentence.slice(0, end).matchAll(/\p{Script=Han}/gu)].length;
  for (let i = 0; i < throughTarget; i++) {
    await expect(shortcut).not.toHaveAccessibleName(/^Look up [分心]$/);
    await page.keyboard.press('ArrowRight');
  }
  expect(lookupRequests).toHaveLength(0);

  const source = { kind: 'practice', cardId: await prompt.getAttribute('data-annotation-owner'), part: 'prompt' };
  const tapActor = async () => {
    const point = await promptText(prompt, '演');
    const pending = nextLookup();
    if (isMobile) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    const response = await pending;
    expect(response.ok()).toBe(true);
    return response.request().postDataJSON();
  };

  expect(await tapActor()).toMatchObject({ source: { ...source, bounds: { start: 0, end: start } }, text: sentence, kind: 'tap' });
  await expect(lookup.locator('.an-term')).toContainText('演员');
  await expect(lookup.locator('.an-gloss')).toHaveText('Actor or performer.');
  await expect(lookup.locator('.an-quick-actions button:visible')).toHaveText(['Save', 'Save with note', 'Ask']);
  await page.keyboard.press('2');
  await expect(practice.locator('.refresher-note')).toHaveCount(0);
  const save = lookup.getByRole('button', { name: 'Save', exact: true });
  if (isMobile) await save.tap();
  else await save.click();
  await expect(lookup).toBeHidden();
  const saved = await (await request.get(fixtureURL + '/api/state')).json();
  expect(saved.saved.find(p => p.practice)).toMatchObject({ title: '演员', source: sentence });
  await expect(practice.getByRole('button', { name: 'Let me check', exact: true })).toBeVisible();

  const attempts = async () => {
    const state = await (await request.get(fixtureURL + '/api/state')).json();
    return state.attempts.filter(attempt => attempt.card.id === source.cardId).map(attempt => attempt.answer);
  };
  expect(await attempts()).toEqual([]);
  const changes = await request.get(fixtureURL + '/operator/dictionary?view=changes&q=演员');
  expect(await changes.text()).toContain('Actor or performer.');
  await practice.getByRole('button', { name: 'Let me check', exact: true }).click();
  const meaning = practice.locator('.refresher-note');
  await expect(meaning).toContainText(/distracted/i);
  expect(await tapActor()).toMatchObject({ source, text: sentence, kind: 'tap' });
  await expect(lookup.locator('.an-gloss')).toHaveText('Actor or performer.');
  await expect(lookup.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('refresh-incidental-lookup.png') });
  await lookup.getByRole('button', { name: 'Close lookup' }).click();
  expect(await attempts()).toEqual(['checked']);

  await promptText(prompt, target, true);
  const targetLookup = nextLookup();
  await inspect.click();
  expect((await targetLookup).ok()).toBe(true);
  await expect(lookup.locator('.an-term')).toContainText(target);
  await expect(lookup.locator('.an-gloss')).toHaveText('Get distracted or lose focus.');
  await lookup.getByRole('button', { name: 'Close lookup' }).click();
  await expect(lookup).toBeHidden();
  await expect(prompt.locator('mark')).toHaveText(target);
  await expect(meaning).toContainText(/distracted/i);
  await expect(practice.locator('.practice-next')).toBeVisible();
});
