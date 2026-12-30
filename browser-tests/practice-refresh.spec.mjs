import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

const sentence = '台下有人走来走去，连台上的演员都分心了。';
const target = '分心';
const start = sentence.indexOf(target);
const end = start + target.length;

async function openRefresh(page, fixtureURL) {
  await page.goto(fixtureURL + '/#practice');
  const practice = page.locator('#active-practice');
  await practice.getByRole('button', { name: '只是', exact: true }).click();
  await practice.locator('.practice-next').click();
  await expect(practice.locator('.prompt mark')).toHaveText(target);
  return practice;
}

fixtureTest('check a meaning, reload and return from the saved answer to finish', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  const practice = await openRefresh(page, fixtureURL);
  if (!isMobile) await page.setViewportSize({ width: 600, height: 800 });
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  expect(await practice.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const prompt = practice.locator('.prompt');
  const meaning = practice.locator('.refresher-note');
  await expect(prompt).toContainText(sentence);
  await expect(meaning).toHaveCount(0);
  const choice = page.waitForRequest(r => r.url().endsWith('/api/action') && r.postDataJSON()?.type === 'refreshChoice');
  if (isMobile) await practice.getByRole('button', { name: 'Let me check' }).tap();
  else await page.keyboard.press('2');
  const attempt = fixtureURL + '/#practice/attempt/' + (await choice).postDataJSON().id;
  const next = practice.getByRole('button', { name: 'I had it right' });
  const forgotten = practice.getByRole('button', { name: 'I’d forgotten' });
  await expect(prompt.locator('mark')).toHaveText(target);
  await expect(meaning).toContainText(/distracted/i);
  await expect(meaning).not.toContainText(/分心|fēn\s*xīn|audience/i);
  await expect(practice.locator('.refresher-callback, .pinyin-toggle')).toHaveCount(0);
  for (const button of [next, forgotten]) await expect(button).toHaveAccessibleDescription(/distracted/i);
  if (!isMobile) await expect(next).toBeFocused();
  expect(await practice.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('refresh-checked-enlarged.png'), fullPage: true });

  await page.reload();
  await expect(prompt.locator('mark')).toHaveText(target);
  await expect(meaning).toContainText(/distracted/i);
  await expect(practice.locator('.refresher-callback')).toHaveCount(0);
  await page.goto(attempt);
  const history = page.locator('#attempt-detail');
  await expect(history.locator('.prompt mark')).toHaveText(target);
  await expect(history.locator('.practice-judgment')).toHaveText('Let me check');
  await history.getByRole('link', { name: /Return to current practice/ }).click();
  await expect(history).toBeHidden();
  await expect(meaning).toBeVisible();
  if (isMobile) await forgotten.tap();
  else await next.press('Space');
  await expect(practice.getByRole('region', { name: 'Introduction' })).toBeVisible();
  await page.goto(attempt);
  await expect(history.locator('.practice-judgment')).toHaveText(isMobile ? 'I’d forgotten' : 'I had it right');
});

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

fixtureTest('the refresh sentence allows other lookups while protecting its target until help is open', { tag: '@webkit-phone' }, async ({ page, request, fixtureSnapshot, fixtureURL, isMobile }, info) => {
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
  const saved = await fixtureSnapshot();
  expect(saved.saved.find(p => p.practice)).toMatchObject({ title: '演员', source: sentence });
  await expect(practice.getByRole('button', { name: 'Let me check', exact: true })).toBeVisible();

  const attempts = async () => {
    const state = await fixtureSnapshot();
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
  await save.click();
  await expect(lookup).toBeHidden();
  expect((await fixtureSnapshot()).saved.some(item => item.practice && item.title === target)).toBe(true);
  await page.reload();
  await expect(lookup).toBeHidden();
  await expect(prompt.locator('mark')).toHaveText(target);
  await expect(meaning).toContainText(/distracted/i);
  await expect(practice.locator('.practice-next')).toBeVisible();
});
