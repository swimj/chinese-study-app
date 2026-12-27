// IndexedDB and getRandomValues also work on plain HTTP. Wait for transaction
// completion (including quota checks), not just success of the individual write.
async function transaction(action) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('mandarin-journal-dev-notes', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('notes', { autoIncrement: true });
      store.createIndex('order', 'order');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('notes', 'readwrite');
      tx.onabort = () => reject(tx.error);
      const request = action(tx.objectStore('notes'));
      tx.oncomplete = () => resolve(request.result);
    });
  } finally {
    db.close();
  }
}

async function post(path, body, type, signal, request) {
  const response = await request('/api/dev-notes' + path, {
    method: 'POST', headers: { 'Content-Type': type }, body, signal,
    mode: 'same-origin', redirect: 'error', priority: 'low',
  });
  if (!response.ok) throw new Error('Developer note upload failed');
  return response.json();
}

async function upload({ note, jpeg }, request = fetch) {
  const signal = AbortSignal.timeout(10000);
  let attachmentId;
  if (jpeg) {
    const receipt = await post('/screenshots', jpeg, 'image/jpeg', signal, request);
    attachmentId = receipt.attachmentId;
    if (typeof attachmentId !== 'string' || !/^[a-f0-9]{64}$/.test(attachmentId)) {
      throw new Error('Invalid screenshot receipt');
    }
  }
  const { id } = await post('', JSON.stringify({ ...note, attachmentId }), 'application/json', signal, request);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid developer note receipt');
}

// Claim one row atomically across tabs. The current upload (-1) sorts before
// new notes (0), then retries in order of last failure. A tab closed during
// capture or upload can hold the queue only until its deadline.
async function claim() {
  let item;
  await transaction(store => {
    const request = store.index('order').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const { primaryKey: key, value } = cursor;
      const delay = value.waitUntil - Date.now();
      if (delay > 0) {
        item = { delay };
        return;
      }
      const lease = Date.now() + 12000;
      item = { key, value, lease };
      cursor.update({ ...value, order: -1, waitUntil: lease });
    };
    return request;
  });
  return item;
}

// Ignore a late completion if another tab has already claimed or removed the row.
function updateWaiting(key, deadline, changes) {
  return transaction(store => {
    const request = store.get(key);
    request.onsuccess = () => {
      const row = request.result;
      if (row?.waitUntil === deadline) store.put({ ...row, ...changes, waitUntil: 0 }, key);
    };
    return request;
  });
}

export function devNoteQueue(authorizedRequest) {
  // A hosted browser may be shared with a learner. Never leave private notes
  // or screenshots in its origin-wide IndexedDB. Wait for the server receipt
  // before dismissing the editor and reuse the same ID after a lost reply.
  if (authorizedRequest) return async (text, context, capture) => {
    if (capture.note?.text !== text) {
      capture.note = { clientId: crypto.randomUUID(), createdAt: new Date().toISOString(), text, context };
    }
    await upload({ note: capture.note, jpeg: await capture.promise }, authorizedRequest);
  };

  // A closing page may not get another IndexedDB callback. Mirror only the
  // small JSON payloads and leave all deletions to the acknowledged sender.
  const pending = new Map();
  const sentWhileHidden = new Set();
  function lastChance() {
    for (const note of pending.values()) {
      if (sentWhileHidden.has(note.clientId)) continue;
      sentWhileHidden.add(note.clientId);
      fetch('/api/dev-notes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(note),
        mode: 'same-origin', redirect: 'error', priority: 'low', keepalive: true,
      }).then(response => {
        if (!response.ok) sentWhileHidden.delete(note.clientId);
      }).catch(() => sentWhileHidden.delete(note.clientId));
    }
  }
  window.addEventListener('pagehide', lastChance);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lastChance();
    else sentWhileHidden.clear();
  });

  let running = false;
  let timer;
  let backoff = 1000;
  let initialized = false;
  async function drain() {
    if (running) return;
    clearTimeout(timer);
    running = true;
    try {
      if (!initialized) {
        const rows = await transaction(store => store.getAll());
        for (const { note } of rows) pending.set(note.clientId, note);
        initialized = true;
      }
      while (true) {
        const item = await claim();
        if (!item) {
          pending.clear();
          return;
        }
        if (item.delay) {
          timer = setTimeout(drain, item.delay);
          return;
        }
        const { key, value } = item;
        try {
          await upload(value);
        } catch (error) {
          await updateWaiting(key, item.lease, { order: Date.now() });
          throw error;
        }
        await transaction(store => store.delete(key));
        pending.delete(value.note.clientId);
        sentWhileHidden.delete(value.note.clientId);
        backoff = 1000;
      }
    } catch {
      timer = setTimeout(drain, backoff);
      backoff = Math.min(60000, backoff * 2);
    } finally {
      running = false;
    }
  }
  // An already-open tab can finish a delivery after the saving tab closes.
  const channel = new BroadcastChannel('mandarin-journal-dev-notes');
  channel.onmessage = drain;
  drain();
  window.addEventListener('online', drain);
  window.addEventListener('pageshow', drain);

  return async function enqueue(text, context, capture) {
    const clientId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const note = { clientId, createdAt: new Date().toISOString(), text, context };
    const waiting = !capture.done;
    const key = await transaction(store => store.add({
      note, jpeg: capture.jpeg, order: 0, waitUntil: waiting ? capture.deadline : 0,
    }));
    pending.set(clientId, note);
    channel.postMessage(null);
    if (waiting) {
      capture.promise.then(jpeg => updateWaiting(key, capture.deadline, { jpeg })).catch(() => {
        // The committed text remains sendable at the capture deadline.
      }).finally(drain);
    }
    drain();
  };
}
