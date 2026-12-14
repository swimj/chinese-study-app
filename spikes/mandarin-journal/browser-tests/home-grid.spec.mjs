import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

test('Home keeps the four room entrances together as the grid narrows', async ({ page }) => {
  await page.goto('/');
  const home = page.getByRole('region', { name: 'Mandarin journal' });
  const practice = home.getByRole('link', { name: /^Practice / });
  const read = home.getByRole('link', { name: /^Read / });
  const talk = home.getByRole('link', { name: /^Talk / });
  const scrapbook = home.getByRole('link', { name: /^Scrapbook / });
  await expect(practice).toHaveAttribute('href', '#practice');
  await expect(read).toHaveAttribute('href', /^#read\//);
  await expect(talk).toHaveAttribute('href', /^#chat\/thread\//);
  await expect(scrapbook).toHaveAttribute('href', '#scrapbook');
  await expect(home.getByRole('button', { name: '…or just talk' })).toBeVisible();

  const columns = () => home.locator('.home-grid').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(columns).toBe(2);
  await page.setViewportSize({ width: 320, height: 680 });
  await expect.poll(columns).toBe(1);

  await home.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await page.getByRole('link', { name: '← Home' }).click();
  await home.getByRole('link', { name: /Revisit/ }).click();
  await expect(page).toHaveURL(/#scrapbook\/piece\//);
  await expect(page.locator('.scrap:focus')).toBeVisible();
});

test('narrow or short windows scroll the page for long Stash flows', async ({ page, fixtureURL }) => {
  await page.goto(fixtureURL);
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
  const layout = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    viewport: innerHeight,
    frame: document.querySelector('.capture').getBoundingClientRect().toJSON(),
    gridBottom: document.querySelector('.home-grid').getBoundingClientRect().bottom,
    railTop: document.querySelector('#chat-rail').getBoundingClientRect().top,
  }));
  expect(layout.height).toBeLessThanOrEqual(layout.viewport);
  expect(Math.abs(layout.frame.bottom - layout.gridBottom)).toBeLessThanOrEqual(1);
  expect(layout.frame.bottom).toBeLessThanOrEqual(layout.railTop);
  await expect(page.locator('.capture')).toBeInViewport({ ratio: 1 });
  if (initialFrame) {
    for (const key of ['x', 'y', 'width', 'height']) {
      expect(Math.abs(layout.frame[key] - initialFrame[key]), `Stash ${key} change`).toBeLessThanOrEqual(1);
    }
  }
  return layout.frame;
}

for (const [width, height] of [[1024, 768], [1440, 900]]) {
  test(`Home keeps the Stash frame fixed above the chat bar at ${width}×${height}`, async ({ page, fixtureURL, isMobile }, info) => {
    test.skip(isMobile, 'Desktop Home layout');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width, height });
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
    await expect(page.locator('#stash-receipt a')).toBeVisible();
    await expectHomeFits(page, frame);
    await back.click();
    await expect(page.locator('#stash-phrase')).toBeFocused();
    await expectHomeFits(page, frame);
  });

  test(`a tall photo scrolls inside Stash at ${width}×${height}`, async ({ page, fixtureURL, isMobile }, info) => {
    test.skip(isMobile, 'Desktop Home layout');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width, height });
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

    await page.addStyleTag({ content: ':root { font-size: 125% }' });
    await page.locator('#capture-submit').focus();
    await expect(page.locator('#capture-submit')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('.capture-body').evaluate(body => body.scrollTop)).toBeGreaterThan(0);
    await expectHomeFits(page);
    await page.screenshot({ path: info.outputPath('photo-actions.png') });
  });
}
