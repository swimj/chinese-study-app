import { expect, test } from '@playwright/test';

test('Model activity shows the newly confident binary band at enlarged text sizes', { tag: '@chrome-phone' }, async ({ page, request }, info) => {
  const report = await (await request.get('/api/operator/activity?hours=1')).json();
  const usage = { calls: 1, errors: 0, pending: 0, interrupted: 0, knownUsd: 0.00001, unpriced: 0,
    latency: { count: 1, median: 130, p90: 130 } };
  report.typedRecallShadow = [{
    version: 'recall-shadow-v2', threshold: 0.85, answers: 1, binary: usage, fourWay: usage,
    highWithoutEndorsement: 0, endorsedBelowThreshold: 0, examples: [],
    probabilityBands: [{ judgment: 'valid_alternative', band: '85to90', count: 1 }],
    topLabels: [{ judgment: 'valid_alternative', label: 'fits', count: 1 }],
  }];
  await page.route('**/api/operator/activity?*', route => route.fulfill({ json: report }));
  await page.setViewportSize({ width: info.project.name.endsWith('-phone') ? 390 : 740, height: 900 });
  await page.goto('/operator/activity');
  await page.addStyleTag({ content: ':root { font-size: 150%; }' });

  const section = page.getByRole('region', { name: 'Typed recall shadow' });
  await expect(section.getByText('P(yes) ≥ 0.85 without valid_alternative')).toBeVisible();
  const band = section.getByRole('table', { name: 'Binary P(yes)' }).locator('td[data-label="0.85–<0.90"]');
  await expect(band).toBeVisible();
  await expect(band).toHaveText('1');
  expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await section.screenshot({ path: info.outputPath('typed-recall-shadow.png') });
});
