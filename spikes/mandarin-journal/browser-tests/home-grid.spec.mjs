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

async function expectHomeFits(page) {
  const layout = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    viewport: innerHeight,
    captureBottom: document.querySelector('.capture').getBoundingClientRect().bottom,
    railTop: document.querySelector('#chat-rail').getBoundingClientRect().top,
  }));
  expect(layout.height).toBeLessThanOrEqual(layout.viewport);
  expect(layout.captureBottom).toBeLessThanOrEqual(layout.railTop);
  await expect(page.locator('.capture')).toBeInViewport({ ratio: 1 });
}

for (const [width, height] of [[1024, 768], [1440, 900]]) {
  test(`Home keeps Stash above the chat bar at ${width}×${height}`, async ({ page, fixtureURL, isMobile }, info) => {
    test.skip(isMobile, 'Desktop Home layout');
    await page.setViewportSize({ width, height });
    await page.goto(fixtureURL);
    await expect(page.locator('#wall-read .offer-detail')).not.toBeEmpty();
    await expectHomeFits(page);
    await page.screenshot({ path: info.outputPath('home.png') });

    await page.locator('#stash-phrase').press('Enter');
    await page.locator('#word-text').fill('我昨天有去超市');
    await expectHomeFits(page);
    await page.locator('#capture-submit').click();
    await expect(page.locator('#stash-suggestion')).toBeVisible();
    await expectHomeFits(page);
    await page.screenshot({ path: info.outputPath('guide.png') });
    await page.getByText('Check my understanding').click();
    await expect(page.locator('#stash-response')).toBeFocused();
    await expectHomeFits(page);
  });

  test(`a tall photo scrolls inside Stash at ${width}×${height}`, async ({ page, fixtureURL, isMobile }, info) => {
    test.skip(isMobile, 'Desktop Home layout');
    await page.setViewportSize({ width, height });
    await page.goto(fixtureURL);
    await expect(page.locator('#thread-picker')).toBeEnabled();
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#stash-photo').press('Enter');
    await (await chooser).setFiles('test/river-postcard.jpg');
    await expect(page.locator('.photo-point')).toBeVisible();
    await expectHomeFits(page);
    await page.locator('.photo-point').press('Enter');
    await expect(page.locator('.photo-mark')).toBeVisible();
    await page.screenshot({ path: info.outputPath('photo.png') });

    await page.addStyleTag({ content: ':root { font-size: 125% }' });
    await page.locator('#capture-submit').focus();
    await expect(page.locator('#capture-submit')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('.capture-body').evaluate(body => body.scrollTop)).toBeGreaterThan(0);
    await expectHomeFits(page);
    await page.screenshot({ path: info.outputPath('photo-actions.png') });
  });
}
