// IndexedDB and getRandomValues also work on plain HTTP. Wait for transaction
// completion (including quota checks), not just success of the individual write.
async function transaction(action) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('mandarin-journal-dev-notes', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('notes', { autoIncrement: true });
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

async function post(path, body, type, signal) {
  const response = await fetch('/api/dev-notes' + path, {
    method: 'POST', headers: { 'Content-Type': type }, body, signal,
    mode: 'same-origin', redirect: 'error', priority: 'low',
  });
  if (!response.ok) throw new Error('Developer note upload failed');
  return response.json();
}

async function upload({ note, jpeg }) {
  const signal = AbortSignal.timeout(10000);
  let attachmentId;
  if (jpeg) {
    const receipt = await post('/screenshots', jpeg, 'image/jpeg', signal);
    attachmentId = receipt.attachmentId;
    if (typeof attachmentId !== 'string' || !/^[a-f0-9]{64}$/.test(attachmentId)) {
      throw new Error('Invalid screenshot receipt');
    }
  }
  const { id } = await post('', JSON.stringify({ ...note, attachmentId }), 'application/json', signal);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid developer note receipt');
}

// Claim the oldest row atomically across tabs. An interrupted capture or a
// tab closed during upload can hold the queue only until its deadline.
async function claim() {
  let item;
  await transaction(store => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const { key, value } = cursor;
      const delay = value.waitUntil - Date.now();
      if (delay > 0) {
        item = { delay };
        return;
      }
      const lease = Date.now() + 12000;
      item = { key, value, lease };
      cursor.update({ ...value, waitUntil: lease });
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

export function devNoteQueue() {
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
          await updateWaiting(key, item.lease);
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
  drain();
  window.addEventListener('online', drain);
  window.addEventListener('pageshow', drain);

  return async function enqueue(text, context, capture) {
    const clientId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const note = { clientId, createdAt: new Date().toISOString(), text, context };
    const waiting = !capture.done;
    const key = await transaction(store => store.add({
      note, jpeg: capture.jpeg, waitUntil: waiting ? capture.deadline : 0,
    }));
    pending.set(clientId, note);
    if (waiting) {
      capture.promise.then(jpeg => updateWaiting(key, capture.deadline, { jpeg })).catch(() => {
        // The committed text remains sendable at the capture deadline.
      }).finally(drain);
    }
    drain();
  };
}
