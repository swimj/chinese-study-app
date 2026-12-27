import { expect } from '@playwright/test';
import { fixtureTest } from './isolated-fixture.mjs';

fixtureTest.use({ fixtureDeck: 'saved-lesson' });
const sentence = '每条反馈都有人跟进，才能形成闭环。';

fixtureTest('the lesson reveals its target immediately and its reading on demand', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  await page.goto(fixtureURL + '/#practice');
  const intro = page.getByRole('region', { name: 'Introduction' });
  const advance = intro.getByRole('button', { name: 'Continue' });
  const chinese = intro.locator('.beat-chinese');
  const toggle = intro.getByRole('button', { name: 'Pinyin', exact: true });
  const visible = chinese.locator('.beat-pinyin:visible');
  await advance.click();
  await expect(chinese.locator('mark')).toHaveText(['形成', '闭环']);
  await expect(visible).toHaveCount(0);
  await advance.click();
  await page.reload();
  await expect(chinese.locator('mark')).toHaveText(['形成', '闭环']);
  const translation = intro.locator('.beat-translation');
  await expect(translation).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  // A tap can scroll the viewport to bring a control into view. Compare
  // document coordinates to catch reflow independently of that scrolling.
  const position = () => translation.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x: x + window.scrollX, y: y + window.scrollY, width, height };
  });
  await expect(chinese.locator('.beat-word')).toHaveCount(11);
  await expect(chinese.locator('mark').first()).toHaveCSS('font-weight', '700');
  await expect(toggle).toHaveAccessibleDescription('');
  const before = await position();
  await intro.screenshot({ path: info.outputPath('highlight-hidden.png'), scale: 'css' });
  const marks = chinese.locator('mark');
  if (isMobile) {
    await toggle.tap();
    await expect(visible).toHaveCount(11);
    await expect(toggle).toHaveAccessibleDescription(/xíngchéng bìhuán/);
  } else {
    await expect(toggle).toHaveCSS('opacity', '0');
    await marks.last().hover();
    await expect(visible).toHaveAttribute('data-reading', 'bìhuán');
    await marks.first().hover();
    await expect(visible).toHaveAttribute('data-reading', 'xíngchéng');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAccessibleDescription('');
  }
  expect(await chinese.evaluate(el => {
    const [first, second] = [...el.querySelectorAll('mark')].map(mark => mark.getBoundingClientRect());
    return second.top > first.top || Math.abs(second.left - first.right) < 1;
  })).toBe(true);
  expect(await position()).toEqual(before);
  await intro.screenshot({ path: info.outputPath('highlight-shown.png'), scale: 'css' });
  if (isMobile) await toggle.tap();
  else await translation.hover();
  await expect(visible).toHaveCount(0);
  if (!isMobile) {
    await marks.first().hover();
    await expect(visible).toHaveAttribute('data-reading', 'xíngchéng');
    await page.keyboard.press('Escape');
    await expect(visible).toHaveCount(0);
    await translation.hover();
    await advance.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveCSS('opacity', '1');
  }
  await toggle.press('Space');
  await expect(visible).toHaveCount(11);
  if (!isMobile) {
    await marks.last().hover();
    await expect(visible).toHaveCount(11);
    await translation.hover();
    await expect(visible).toHaveCount(11);
    await expect(toggle).toHaveAccessibleDescription(/xíngchéng bìhuán/);
    await marks.first().hover();
    await page.keyboard.press('Enter');
    await expect(visible).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(visible).toHaveCount(11);
  }
  await page.keyboard.press('Escape');
  await expect(visible).toHaveCount(0);
  if (!isMobile) await page.setViewportSize({ width: 560, height: 850 });
  await page.addStyleTag({ content: 'html:root { font-size: 150%; }' });
  await chinese.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const enlarged = await position();
  if (isMobile) await toggle.tap();
  else await toggle.press('Enter');
  await expect(visible).toHaveCount(11);
  expect(await position()).toEqual(enlarged);
  expect(await intro.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('lesson-enlarged.png') });
});

fixtureTest('tap, keyboard and selection lookups use only the original Chinese sentence', { tag: '@webkit-phone' }, async ({ page, fixtureURL, isMobile }) => {
  await page.goto(fixtureURL + '/#practice');
  const intro = page.getByRole('region', { name: 'Introduction' });
  await intro.getByRole('button', { name: 'Continue' }).click();
  const chinese = intro.locator('.beat-chinese');
  const mark = chinese.locator('mark');
  const start = sentence.indexOf('形成闭环');
  const toolbar = page.getByRole('group', { name: 'Passage actions' });
  async function lookup(gesture, kind, start, end) {
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/reader-lookup');
    await gesture();
    const response = await pending;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({
      source: { kind: 'practice', cardId: 'feedback-loop', part: 'teaching-1-0' },
      practiceVisit: { sessionId: expect.any(String) },
      text: sentence, kind, start, end,
    });
    // The seed dictionary has no gloss for these gestures. Keep all three
    // actions available even when the learner can also retry the lookup.
    expect(await response.json()).toMatchObject({ route: 'unavailable' });
    await expect(toolbar.locator('.an-gloss')).toHaveText('No gloss available.');
    await expect(toolbar.locator('.an-quick-actions button:visible')).toHaveText(['Save', 'Save with note', 'Ask', 'Retry lookup']);
    await toolbar.getByRole('button', { name: 'Close lookup' }).click();
  }

  const point = await mark.first().evaluate(el => {
    const range = document.createRange();
    range.setStart(el.firstChild, 1);
    range.setEnd(el.firstChild, 2);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await lookup(() => isMobile ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y),
    'tap', start + 1, start + 2);
  if (isMobile) await expect(chinese.locator('.beat-pinyin:visible')).toHaveCount(0);

  const key = chinese.getByRole('button', { name: /^Look up / });
  await key.focus();
  const steps = sentence.slice(0, start).match(/\p{Script=Han}/gu).length;
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowRight');
  await expect(key).toHaveAccessibleName('Look up 形');
  await lookup(() => key.press('Enter'), 'tap', start, start + 1);

  if (isMobile) await intro.getByRole('button', { name: 'Pinyin', exact: true }).tap();
  else await mark.first().hover();
  await expect(chinese.locator('[data-reading="xíngchéng"]')).toBeVisible();
  await chinese.evaluate(el => {
    const before = el.querySelector('[data-reading="néng"]').nextSibling;
    window.getSelection().setBaseAndExtent(before, 0, el.querySelectorAll('mark')[1].firstChild, 2);
  });
  expect(await page.evaluate(() => getSelection().toString())).toBe('能形成闭环');
  await lookup(() => toolbar.getByRole('button', { name: 'Look up', exact: true }).click(), 'selection', start - 1, start + 4);
});

fixtureTest('reading groups wrap, reserve space and stay out of copied Chinese', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  await page.goto(fixtureURL + '/#practice');
  const intro = page.getByRole('region', { name: 'Introduction' });
  await intro.getByRole('button', { name: 'Continue' }).click();
  const line = intro.locator('.beat-chinese');
  const button = intro.getByRole('button', { name: 'Pinyin', exact: true });
  const first = line.locator('.beat-pinyin').first();
  const visible = line.locator('.beat-pinyin:visible');
  const examples = [
    ['short', '我知道了。', 'Wǒ zhīdào le.'],
    ['wrapped', '双双说，窗外的阳光照在桌上，窗外的风吹进来，大家都觉得很舒服。',
      'Shuāngshuāng shuō, chuāngwài de yángguāng zhào zài zhuō shàng, chuāngwài de fēng chuī jìnlái, dàjiā dōu juéde hěn shūfu.'],
    ['fallback', '今天我们一起复习第3课。', 'Jīntiān wǒmen yìqǐ fùxí dì sān kè.'],
  ];
  for (const [name, text, pinyin] of examples) {
    if (!isMobile) await page.mouse.move(0, 0);
    await intro.locator('.beat').last().evaluate(async (beat, part) => {
      const { renderBeat } = await import('/teaching.js');
      beat.replaceChildren(...renderBeat({ parts: [part] }, 1).childNodes);
    }, { kind: 'chinese', text, pinyin });
    await expect(first).toBeAttached();
    if (name === 'fallback') await expect(first).toHaveAttribute('data-reading', pinyin);
    else await expect(line.locator('.beat-word')).toHaveCount(pinyin.split(' ').length);
    for (const size of [100, 150]) {
      await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, size);
      await line.scrollIntoViewIfNeeded();
      const layout = () => line.evaluate(el => [el, ...el.querySelectorAll('.beat-unit, .beat-pinyin')].map(node => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x + scrollX, y + scrollY, width, height];
      }));
      await expect(visible).toHaveCount(0);
      const before = await layout();
      if (size === 100) await line.locator('..').screenshot({ path: info.outputPath(name + '-hidden.png'), scale: 'css' });
      if (isMobile) {
        await button.tap();
        await expect(visible).toHaveCount(name === 'fallback' ? 1 : pinyin.split(' ').length);
        await expect(button).toHaveAccessibleDescription(pinyin);
      } else {
        if (name === 'fallback') {
          await line.hover();
          await expect(visible).toHaveAttribute('data-reading', pinyin);
        } else {
          const words = line.locator('.beat-word');
          await words.first().hover();
          await expect(visible).toHaveAttribute('data-reading', pinyin.split(' ')[0]);
          expect(await layout()).toEqual(before);
          // The final stop is attached to its unit, outside the word.
          const unit = line.locator('.beat-unit').last();
          const { width, height } = await unit.boundingBox();
          await unit.hover({ position: { x: width - 5, y: height - 10 } });
          await expect(visible).toHaveCount(0);
          const reading = name === 'short' ? 'zhīdào' : 'juéde';
          await words.filter({ hasText: name === 'short' ? '知道' : '觉得' }).hover();
          await expect(visible).toHaveAttribute('data-reading', reading);
        }
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(button).toHaveAccessibleDescription('');
      }
      expect(await layout()).toEqual(before);
      await line.locator('..').screenshot({ path: info.outputPath(name + (size === 100 ? '-shown.png' : '-large.png')), scale: 'css' });
      expect.soft(await line.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (name === 'wrapped') {
        const rows = await line.evaluate(el => [...el.querySelectorAll('.beat-word')].map(word => {
          const label = word.querySelector('.beat-pinyin').getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(word.lastChild);
          const han = range.getBoundingClientRect();
          return { top: label.top, left: label.left, right: label.right, gap: han.top - label.bottom,
            offset: (han.left + han.right - label.left - label.right) / 2 };
        }));
        expect(new Set(rows.map(row => row.top)).size).toBeGreaterThan(1);
        for (const [i, row] of rows.entries()) {
          expect.soft(Math.abs(row.offset)).toBeLessThan(1);
          expect.soft(row.gap).toBeGreaterThanOrEqual(-2);
          if (rows[i - 1]?.top === row.top) expect.soft(row.left).toBeGreaterThanOrEqual(rows[i - 1].right - .01);
        }
      }
      expect.soft(await line.evaluate(el => {
        const selection = getSelection();
        selection.selectAllChildren(el);
        const result = selection.toString();
        selection.removeAllRanges();
        return result;
      })).toBe(text);
      if (isMobile) await button.tap();
      else await page.mouse.move(0, 0);
      await expect(visible).toHaveCount(0);
    }
  }
});

fixtureTest('lesson characters share a line when their word fits, with or without pinyin', { tag: '@chrome-phone' }, async ({ page, fixtureURL, isMobile }, info) => {
  await page.goto(fixtureURL + '/#practice');
  const intro = page.getByRole('region', { name: 'Introduction' });
  // Include both a narrow comma and a full-width stop. The last reading
  // deliberately groups more characters than fit on a narrow line.
  await intro.locator('.beat').first().evaluate(async beat => {
    const { renderBeat } = await import('/teaching.js');
    beat.replaceWith(renderBeat({ parts: [
      { kind: 'chinese', text: '边际成本,边际成本。', pinyin: 'biānjì chéngběn, biānjì chéngběn.',
        targetRanges: [{ start: 2, end: 4 }, { start: 5, end: 7 }] },
      { kind: 'chinese', text: '成本'.repeat(8) + '。', pinyin: 'chéngběn'.repeat(8) + '.' },
    ] }, 0));
    document.querySelector('.beat-sentence:last-child').style.maxWidth = '12rem';
    await document.fonts.ready;
  });
  const lines = intro.locator('.beat-sentence');
  await expect(lines).toHaveCount(2);
  const positions = line => line.locator('.beat-word').evaluateAll(words => words.map(word => {
    const text = word.querySelector('mark')?.firstChild ?? word.lastChild;
    const range = document.createRange();
    return Array.from(text.data, (_, i) => {
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const { x, y } = range.getBoundingClientRect();
      return [x + scrollX, y + scrollY];
    });
  }));
  for (const size of [100, 150]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, size);
    for (const [index, line] of (await lines.all()).entries()) {
      const button = line.getByRole('button', { name: 'Pinyin' });
      const visible = line.locator('.beat-pinyin:visible');
      await expect(visible).toHaveCount(0);
      const before = await positions(line);
      expect(before).toHaveLength(index === 0 ? 4 : 1);
      if (isMobile) await button.tap();
      else await button.press('Enter');
      await expect(visible).toHaveCount(before.length);
      const after = await positions(line);
      expect(after).toEqual(before);
      if (index === 0) {
        for (const [first, second] of after) {
          expect.soft(second[1], JSON.stringify(after)).toBe(first[1]);
          expect.soft(second[0]).toBeGreaterThan(first[0]);
        }
      } else {
        expect(after[0].at(-1)[1]).toBeGreaterThan(after[0][0][1]);
      }
      expect.soft(await line.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await line.screenshot({ path: info.outputPath('characters-' + size + '-' + index + '.png'), scale: 'css' });
      await button.press('Escape');
    }
  }
});
