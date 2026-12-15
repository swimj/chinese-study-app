import { expect } from '@playwright/test';
import { cpus } from 'node:os';
import { writeFile } from 'node:fs/promises';
import { fixtureTest as test } from './isolated-fixture.mjs';

// Record timings without imposing a machine-dependent pass threshold.
test.use({ devNotes: true, viewport: { width: 1440, height: 900 } });
test('developer note screenshot timings', async ({ page, browser, fixtureURL }, info) => {
  test.skip(info.project.name !== 'chrome');
  test.setTimeout(90_000);
  await page.goto(fixtureURL);
  await expect(page.locator('.home-header')).toBeVisible();
  await expect(page.locator('#dev-note-bubble')).toBeVisible();
  console.log('Chrome', browser.version(), cpus()[0].model, cpus().length, 'vCPUs');
  for (const screen of ['Home', 'Practice', 'Tutor']) {
    if (screen === 'Practice') {
      await page.goto(fixtureURL + '/#practice');
      await page.getByRole('button', { name: 'Review missed exercises' }).click();
      await page.locator('#practice-body').getByRole('textbox').fill('只');
    }
    if (screen === 'Tutor') {
      await page.locator('#tutor-toggle').click();
      await expect(page.locator('#tutor-messages')).toBeVisible();
    }
    const { times, jpeg } = await page.evaluate(async () => {
      await document.fonts.ready;
      const times = [];
      let jpeg;
      const original = HTMLCanvasElement.prototype.toBlob;
      try {
        for (let i = 0; i < 15; i++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          const button = document.getElementById('dev-note-bubble');
          await new Promise(resolve => {
            HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
              original.call(this, blob => {
                if (type === 'image/jpeg' && blob && blob.size <= 1024 * 1024) {
                  times.push(performance.now() - start);
                  jpeg = blob;
                  resolve();
                }
                callback(blob);
              }, type, quality);
            };
            const start = performance.now();
            button.click();
          });
          document.querySelector('#dev-note [type=button]').click();
        }
      } finally {
        HTMLCanvasElement.prototype.toBlob = original;
      }
      return { times, jpeg: Array.from(new Uint8Array(await jpeg.arrayBuffer())) };
    });
    times.sort((a, b) => a - b);
    console.log(screen, 'ms median', times[7].toFixed(1), 'max', times.at(-1).toFixed(1), 'bytes', jpeg.length);
    await writeFile(info.outputPath(screen + '.jpg'), Buffer.from(jpeg));
  }
});
