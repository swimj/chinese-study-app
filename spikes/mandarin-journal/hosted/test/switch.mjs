import assert from 'node:assert/strict';

// Seed local-only state, miss the storage notification, and keep a decoded
// screenshot and unsent file in a genuinely frozen Chromium document.
export async function suspend(page, origin, jpeg) {
  const tab = await page.context().newPage();
  tab.setDefaultTimeout(8000);
  await tab.addInitScript(() => {
    addEventListener('storage', event => event.stopImmediatePropagation(), true);
    window.blobs = new Set();
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = value => {
      const url = create(value);
      window.blobs.add(url);
      return url;
    };
    URL.revokeObjectURL = url => {
      window.blobs.delete(url);
      revoke(url);
    };
  });
  await tab.goto(origin);
  await tab.locator('#list button').first().click();
  await tab.locator('#original img').evaluate(node => node.decode());
  assert.equal(await tab.evaluate(() => window.blobs.size), 1);
  await tab.locator('#note').fill('frozen draft');
  await tab.locator('#file').setInputFiles({ name: 'unsent.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  const protocol = await tab.context().newCDPSession(tab);
  await protocol.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await page.bringToFront();
  // Playwright emulates focus in background pages. Supply explicit lifecycle
  // notifications as well as suspending the renderer with CDP.
  await tab.evaluate(() => document.dispatchEvent(new Event('freeze')));
  assert.equal(await tab.locator('#journal').isVisible(), false);
  await protocol.send('Page.setWebLifecycleState', { state: 'frozen' });
  return async () => {
    await protocol.send('Page.setWebLifecycleState', { state: 'active' });
    await tab.bringToFront();
    await tab.evaluate(() => document.dispatchEvent(new Event('resume')));
    await tab.getByText('Sign-in changed.').waitFor();
    assert.deepEqual(await tab.evaluate(() => [
      document.querySelector('#journal').innerHTML, window.blobs.size, sessionStorage.getItem('journal.capture'),
    ]), ['', 0, null]);
    await tab.close();
  };
}

export async function watchSwitch(page, origin) {
  const writes = [];
  page.context().on('request', req => {
    if (req.method() !== 'GET' && req.url() !== origin + '/api/sign-out') writes.push(req.url());
  });
  await page.evaluate(async () => {
    sessionStorage.setItem('mandarin-journal.ui.v1', JSON.stringify({ draft: 'legacy draft' }));
    sessionStorage.setItem('mandarin-journal.annotation-drafts.v1', '[["a","legacy draft"]]');
    await new Promise((resolve, reject) => {
      const db = indexedDB.open('mandarin-journal-dev-notes', 1);
      db.onupgradeneeded = () => {
        const store = db.result.createObjectStore('notes', { autoIncrement: true });
        store.createIndex('order', 'order');
        store.add({ order: 0, waitUntil: 0, note: { body: 'legacy draft' } });
      };
      db.onsuccess = () => { db.result.close(); resolve(); };
      db.onerror = reject;
    });
  });
  await page.context().addInitScript(() => {
    window.flashes = [];
    new MutationObserver(() => {
      if (localStorage.getItem('testAccount') !== 'B') return;
      const text = document.body?.innerText + ' ' + document.querySelector('#note')?.value;
      if (/A 在|draft|for A/.test(text)) window.flashes.push(text);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });

  // Hold the fully authorized A response before the client sees it.
  const delayed = await page.context().newPage();
  const arrived = Promise.withResolvers(), resume = Promise.withResolvers(), done = Promise.withResolvers();
  await delayed.route('**/api/view', async route => {
    const response = await route.fetch();
    arrived.resolve(response.status());
    await resume.promise;
    await route.fulfill({ response }).catch(() => {});
    done.resolve();
  }, { times: 1 });
  await delayed.goto(origin);
  assert.equal(await arrived.promise, 200);
  assert.equal(await delayed.locator('#journal').isVisible(), false);
  assert.equal(await delayed.locator('#note').inputValue(), '');
  return async tabs => {
    resume.resolve();
    await done.promise;
    await delayed.getByText('Sign-in changed.').waitFor();
    assert.equal(await delayed.locator('#note').count(), 0);
    for (const tab of [...tabs, delayed]) assert.deepEqual(await tab.evaluate(() => window.flashes), []);
    assert.deepEqual(writes, []);
  };
}
