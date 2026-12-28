import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('Stash comes first and History spans the offers as Home narrows', async ({ page }) => {
  await page.goto('/');
  const home = page.getByRole('region', { name: 'Mandarin journal' });
  const practice = home.getByRole('link', { name: /^Practice / });
  const read = home.locator('#wall-read');
  const talk = home.getByRole('link', { name: 'Talk', exact: true });
  const scrapbook = home.getByRole('link', { name: 'Scrapbook', exact: true });
  await expect(practice).toHaveAttribute('href', '#practice');
  await expect(read).toHaveAttribute('href', /^#read\//);
  await expect(talk).toHaveAttribute('href', '#chat');
  await expect(scrapbook).toHaveAttribute('href', '#scrapbook');
  await expect(home.getByRole('heading', { name: 'History' })).toBeVisible();

  const columns = () => home.locator('.home-grid').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(columns).toBe(2);
  const box = selector => home.locator(selector).boundingBox();
  const capture = await box('.capture');
  const history = await box('#home-history');
  const ticket = await box('#wall-practice');
  const reading = await box('.home-room--read');
  expect(ticket.y).toBeGreaterThan(capture.y + capture.height);
  expect(ticket.y).toBe(reading.y);
  expect(history.y).toBeGreaterThan(reading.y + reading.height);
  expect(history.width).toBe(capture.width);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(columns).toBe(1);
  expect((await box('.home-room--read')).y).toBeGreaterThan((await box('#wall-practice')).y);
  await page.setViewportSize({ width: 320, height: 680 });
  await expect.poll(columns).toBe(1);

  await home.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.getByRole('link', { name: '← Home' }).click();
  await home.locator('#history-entries a[href^="#scrapbook/piece/"]').first().click();
  await expect(page).toHaveURL(/#scrapbook\/piece\//);
  await expect(page.locator('.scrap:focus')).toBeVisible();
});

test('narrow or short windows scroll the page for long Stash flows', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  await page.locator('#stash-phrase').click();
  await page.locator('#word-text').fill('我昨天有去超市');
  await page.locator('#capture-submit').click();
  await expect(page.locator('#stash-suggestion')).toBeVisible();
  for (const [width, height] of [[1023, 768], [1440, 767]]) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(height);
    const overflow = await page.locator('.capture-body').evaluate(body => body.scrollHeight - body.clientHeight);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});

async function expectHomeFits(page, initialFrame) {
  const frame = await page.locator('.capture').evaluate(el => {
    const { x, y, width } = el.getBoundingClientRect();
    return { x, top: y + scrollY, width };
  });
  if (initialFrame) expect(frame).toEqual(initialFrame);
  expect(await page.locator('.capture-body').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  return frame;
}

test('Stash holds its place through keyboard choices, guided replies and a receipt', async ({ page, fixtureURL }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  const frame = await expectHomeFits(page);
  await page.screenshot({ path: info.outputPath('home.png') });

  const back = page.locator('#stash-back');
  for (const kind of ['word', 'question', 'anything']) {
    const choice = page.locator('#stash-' + kind);
    await choice.press('Enter');
    await expect(page.locator('#word-text')).toBeFocused();
    await expectHomeFits(page, frame);
    if (kind === 'anything') {
      await page.locator('#word-text').fill('竟然');
      await page.locator('#word-next').click();
      await expect(page.locator('#word-context')).toBeFocused();
      await expectHomeFits(page, frame);
      await back.click();
      await page.locator('#word-text').clear();
    }
    await back.click();
    await expect(choice).toBeFocused();
    await expectHomeFits(page, frame);
  }

  await page.locator('#stash-phrase').press('Enter');
  await page.locator('#word-text').fill('我昨天有去超市');
  await expectHomeFits(page, frame);
  await page.locator('#capture-submit').click();
  await expect(page.locator('#stash-suggestion')).toBeVisible();
  await expectHomeFits(page, frame);
  await page.screenshot({ path: info.outputPath('guide.png') });
  await page.getByText('Check my understanding').click();
  await expect(page.locator('#stash-response')).toBeFocused();
  await expectHomeFits(page, frame);
  await back.click();
  await expect(page.locator('#stash-actions')).toBeVisible();
  await expectHomeFits(page, frame);
  await back.click();
  await expectHomeFits(page, frame);
  await page.locator('#stash-keep').click();
  const receipt = page.locator('#stash-receipt a');
  await expect(receipt).toBeVisible();
  await expect(page.locator('#tutor')).toBeHidden();
  await expectHomeFits(page, frame);
  await back.click();
  await expect(page.locator('#stash-phrase')).toBeFocused();
  await expectHomeFits(page, frame);
  await receipt.click();
  await expect(page.locator('.scrap:focus')).toContainText('我昨天有去超市');
});

test('a tall photo and actions stay in the page flow with enlarged text', async ({ page, fixtureURL }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(fixtureURL);
  await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
  const frame = await expectHomeFits(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#stash-photo').press('Enter');
  await (await chooser).setFiles('test/river-postcard.jpg');
  await expect(page.locator('.photo-point')).toBeVisible();
  await expectHomeFits(page, frame);
  await page.locator('.photo-point').press('Enter');
  await expect(page.locator('.photo-mark')).toBeVisible();
  await page.screenshot({ path: info.outputPath('photo.png') });
  await page.locator('#stash-back').click();
  await expect(page.locator('#stash-photo')).toBeFocused();
  await expectHomeFits(page, frame);
  await page.locator('#stash-photo').press('Enter');
  await expect(page.locator('.photo-mark')).toBeVisible();
  await expectHomeFits(page, frame);

  await page.addStyleTag({ content: ':root { font-size: 150% }' });
  await page.locator('#capture-submit').focus();
  await expect(page.locator('#capture-submit')).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.capture-body').evaluate(body => body.scrollTop)).toBe(0);
  await expectHomeFits(page);
  await page.screenshot({ path: info.outputPath('photo-actions.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectHomeFits(page);
});
