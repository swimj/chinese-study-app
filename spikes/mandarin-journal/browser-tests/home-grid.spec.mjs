import { expect, test } from '@playwright/test';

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
