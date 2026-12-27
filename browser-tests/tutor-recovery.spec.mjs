import { expect } from '@playwright/test';
import { fixtureTest as test } from './isolated-fixture.mjs';

const question = 'Why use 只是 here?';
const retry = page => page.locator('#tutor-turn [data-turn-retry]');

async function ask(page, fixtureURL) {
  await page.clock.install();
  await page.goto(fixtureURL + '/#practice');
  await page.getByRole('button', { name: '只是', exact: true }).click();
  await page.locator('.practice-next').waitFor();
  await page.addStyleTag({ content: ':root { font-size: 125%; }' });
  await page.locator('#tutor-toggle').click();
  await page.locator('#tutor-draft').fill(question);
  await page.locator('#tutor-draft').press('Enter');
}

// Let the fixture commit and keep the real receipt. Deliver it to the page
// in stages, including a late delivery even if the client has given up.
async function stall(page, type) {
  const sent = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/action') && request.postDataJSON().type === type)
      sent.push(request.postDataJSON());
  });
  await page.addInitScript(type => {
    const fetch = window.fetch;
    window.fetch = async (url, init) => {
      const response = await fetch(url, init);
      if (sessionStorage.held || url !== '/api/action' || JSON.parse(init.body).type !== type) return response;
      sessionStorage.held = 'yes';
      const body = await response.text();
      if (type === 'answer') {
        return new Promise(resolve => {
          window.held = { finish: () => resolve(new Response(body, { headers: response.headers })) };
        });
      }
      const events = body.trimEnd().split('\n').map(line => JSON.parse(line));
      const receipt = events.at(-1);
      const reply = receipt.state.tutor.at(-1).text;
      const prefix = events[0].text;
      return new Response(new ReadableStream({
        start(controller) {
          const send = event => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
          window.held = {
            reply, prefix,
            preview() { send(events[0]); },
            finish() { send(receipt); controller.close(); },
          };
        },
      }), { headers: response.headers });
    };
  }, type);
  return sent;
}

for (const partial of [false, true]) {
  test('lost tutor reply ' + (partial ? 'after some text' : 'before text') + ' leaves practice usable', async ({ page, fixtureURL }) => {
    const sent = await stall(page, 'tutor');
    await ask(page, fixtureURL);
    await page.waitForFunction(() => window.held);
    const reply = await page.evaluate(() => window.held.reply);
    if (partial) {
      const prefix = await page.evaluate(() => { window.held.preview(); return window.held.prefix; });
      await expect(page.locator('#tutor-turn [data-preview]')).toHaveText(prefix);
    }
    await page.clock.fastForward(90_000);
    await expect(retry(page)).toBeVisible();
    await expect(retry(page)).toBeInViewport();
    await expect(page.locator('#tutor-turn')).toContainText('Retry to recover');
    await expect(page.locator('#tutor-form button[type="submit"]')).toBeDisabled();
    await page.locator('#tutor-back').click();
    await expect(page.locator('.practice-next')).toBeEnabled();
    await expect(page.locator('#wrap-practice')).toBeEnabled();
    await expect(page.getByRole('button', { name: /Not worth studying/ }).first()).toBeEnabled();
    await page.locator('.practice-next').click();
    const prompt = page.locator('#practice-body .prompt mark');
    await expect(prompt).toHaveText('分心');
    await expect(page.locator('#retry')).toBeVisible();
    expect(sent).toHaveLength(1);
    await page.evaluate(() => window.held.finish());
    await page.clock.fastForward(1000);
    await expect(prompt).toHaveText('分心');
    if (partial) {
      await page.getByRole('button', { name: 'Not worth studying' }).click();
      await expect(page.locator('#undo-removal')).toBeEnabled();
      await page.reload();
    } else {
      await page.locator('#wrap-practice').click();
      await expect(page.locator('#wrapping-practice')).toBeVisible();
    }
    await page.locator('#tutor-toggle').click();
    if (!partial) {
      await expect(retry(page)).toBeEnabled();
      await retry(page).press('Enter');
    }
    await expect(page.locator('#tutor-form button[type="submit"]')).toBeEnabled();
    await expect(page.locator('#tutor-turn')).toBeHidden();
    const history = page.locator('#tutor-history');
    await expect(history.getByText(question, { exact: true })).toHaveCount(1);
    // The reply also contains an accessible lookup button.
    await expect(history.locator('.message-text').filter({ hasText: reply })).toHaveCount(1);
    const { tutor } = await (await page.request.get(fixtureURL + '/api/state')).json();
    expect(tutor.filter(turn => turn.text === question || turn.text === reply).map(turn => turn.text))
      .toEqual([question, reply]);
    expect(sent).toEqual([sent[0], sent[0]]);
    if (!partial) await expect(prompt).toHaveText('分心');
  });
}

test('a slow first token and a long stream with progress are healthy', async ({ page, fixtureURL }) => {
  await stall(page, 'tutor');
  await ask(page, fixtureURL);
  await page.waitForFunction(() => window.held);
  await page.clock.fastForward(65_000);
  const prefix = await page.evaluate(() => { window.held.preview(); return window.held.prefix; });
  expect(prefix.trim().length).toBeGreaterThan(0);
  await expect(page.locator('#tutor-turn [data-preview]')).toHaveText(prefix);
  await expect(page.locator('#tutor-history')).not.toContainText(question);
  await page.clock.fastForward(65_000);
  await expect(retry(page)).toBeHidden();
  const reply = await page.evaluate(() => { window.held.finish(); return window.held.reply; });
  await expect(page.locator('#tutor-history')).toContainText(question);
  await expect(page.locator('#tutor-history')).toContainText(reply);
  await expect(page.locator('#tutor-turn')).toBeHidden();
});

test('a lost answer receipt retries the same submission', async ({ page, fixtureURL }) => {
  const sent = await stall(page, 'answer');
  await page.clock.install();
  await page.goto(fixtureURL + '/#practice');
  await page.getByRole('button', { name: '只是', exact: true }).click();
  await page.waitForFunction(() => window.held);
  await page.clock.fastForward(90_000);
  await page.locator('#practice-body [data-turn-retry]').click();
  await expect(page.locator('.practice-next')).toBeEnabled();
  expect(sent).toEqual([sent[0], sent[0]]);
});
