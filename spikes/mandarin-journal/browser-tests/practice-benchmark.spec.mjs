import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

// Use the same deck for both controls. Report timings without a machine-dependent pass threshold.
test.use({ fixtureDeck: 'practice-history' });
test.skip(({ browserName }) => browserName !== 'chromium', 'Network emulation uses Chrome DevTools.');

for (const link of ['local', 'slow']) for (let run = 1; run <= 3; run++) {
  test(`practice card response and redraw, ${link} ${run}`, async ({ page, fixtureURL }) => {
    await page.goto(fixtureURL + '/#practice');
    const body = page.locator('#practice-body');
    await body.getByRole('button', { name: '只是', exact: true }).click();
    await expect(body.locator('.practice-next')).toBeVisible();
    if (link === 'slow') {
      const network = await page.context().newCDPSession(page);
      await network.send('Network.emulateNetworkConditions', {
        offline: false, latency: 200, downloadThroughput: 125_000, uploadThroughput: 62_500,
      });
    }
    async function measure(type, button, ready) {
      const reply = page.waitForResponse(r => r.url().endsWith('/api/action') && r.request().postDataJSON().type === type);
      // Measure in the page so Playwright polling and IPC don't count toward the redraw.
      await button.evaluate((el, selector) => el.addEventListener('click', () => {
        const start = performance.now();
        window.redraw = new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (!document.querySelector(selector)?.checkVisibility()) return;
            observer.disconnect();
            requestAnimationFrame(() => resolve(Math.round(performance.now() - start)));
          });
          observer.observe(document.querySelector('#active-practice'), { subtree: true, attributes: true, childList: true });
        });
      }, { once: true, capture: true }), ready);
      await button.click();
      const response = await reply;
      expect(response.ok()).toBe(true);
      await expect(page.locator(ready)).toBeVisible();
      const ms = await page.evaluate(() => window.redraw);
      console.log('practice benchmark', link, run, type, response.headers()['content-encoding'],
        response.headers()['content-length'], 'bytes', ms, 'ms');
    }
    await measure('next', body.locator('.practice-next'), '.refresh-choices');
    await measure('withdrawAdmission', body.getByRole('button', { name: 'Not worth studying' }), '#undo-removal');
  });
}
