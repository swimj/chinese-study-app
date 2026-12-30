import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { maxAttachmentBytes, saveJpeg } from '../storage/attachments.ts';
import { devNotePage, devNotes } from './dev-notes.ts';

const note = { text: 'Check this label', context: { room: 'practice', revision: 3 } };
test('notes page by increasing ID and never reuse a deleted cursor', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const notes = devNotes(db);
    for (let i = 0; i < 101; i++) notes.save(note);
    const page = notes.after(0);
    assert.equal(page.notes.length, 100);
    assert.equal(page.nextCursor, 100);
    assert.equal(notes.after(page.nextCursor).notes[0].id, 101);
    db.exec('DELETE FROM dev_notes WHERE id=101');
    assert.equal(notes.save(note).id, 102);
    assert.deepEqual(notes.after(102), { notes: [], nextCursor: 102 });
  } finally {
    db.close();
  }
});

test('opening an old journal preserves notes and their pagination cursor across upgrades', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE dev_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
      text TEXT NOT NULL, context TEXT NOT NULL, attachment_id TEXT)`);
    const old = { ...note, id: 9, createdAt: '2026-09-01T15:00:00.000Z', attachmentId: 'f'.repeat(64) };
    db.prepare('INSERT INTO dev_notes VALUES (?, ?, ?, ?, ?)')
      .run(old.id, old.createdAt, old.text, JSON.stringify(old.context), old.attachmentId);
    const notes = devNotes(db);
    assert.deepEqual(notes.after(0), { notes: [old], nextCursor: 9 });
    assert.equal(db.prepare('SELECT client_id FROM dev_notes').get()?.client_id, null);
    const queued = { ...note, clientId: 'offline', createdAt: '2026-08-31T00:00:00.000Z' };
    assert.deepEqual(notes.save(queued), { id: 10 });
    assert.deepEqual(devNotes(db).save(queued), { id: 10 });
    assert.deepEqual(notes.after(9), { notes: [{ ...note, createdAt: queued.createdAt, id: 10 }], nextCursor: 10 });
  } finally {
    db.close();
  }
});

async function start(t: TestContext, enabled: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'journal-dev-notes-'));
  const path = join(root, 'journal.sqlite');
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  socket.close();
  await once(socket, 'close');
  const base = 'http://127.0.0.1:' + address.port;
  const child = fork(new URL('./server.ts', import.meta.url), {
    env: { PATH: process.env.PATH, JOURNAL_PORT: String(address.port), JOURNAL_DB: path,
      JOURNAL_DEMO: '1', JOURNAL_LANGUAGE_RELEASE: 'seed', JOURNAL_DEV_NOTES: enabled ? '1' : undefined },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    child.kill();
    await exit;
    rmSync(root, { recursive: true, force: true });
  });
  await Promise.race([once(child, 'message'), exit.then(() => assert.fail('Journal exited before listening'))]);
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => db.close());
  const post = (data: unknown) => fetch(base + '/api/dev-notes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  async function after(cursor: number) {
    const response = await fetch(base + '/api/dev-notes?after=' + cursor);
    return devNotePage.parse(await response.json());
  }
  return { root, base, db, post, path, after };
}

const jpeg = readFileSync(new URL('../../test/river-postcard.jpg', import.meta.url));
const images = '/api/dev-notes/screenshots';
const upload = (url: string, bytes: Buffer) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: new Uint8Array(bytes),
});

test('default server has no dev note routes, renderer or table', async t => {
  const { base, post, db, path } = await start(t, false);
  const existing = saveJpeg(path + '.dev-notes', jpeg);
  assert.equal((await fetch(base + images + '/' + existing)).status, 404);
  assert.equal((await upload(base + images, jpeg)).status, 404);
  for (const path of ['/api/dev-notes?after=0', '/dev-notes.js', '/dev-notes-queue.js', '/dev-notes.css', '/html2canvas.js']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  assert.equal((await post(note)).status, 404);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='dev_notes'").get(), undefined);
});

test('dev routes page notes in order and isolate screenshots and learner records', async t => {
  const { root, base, post, db, path, after } = await start(t, true);
  // Take the isolation baseline after the server's background startup pass.
  const startup = db.prepare(`SELECT 1 FROM curation_passes WHERE trigger='restart' AND failure IS NULL
    AND NOT EXISTS (SELECT 1 FROM activity_spans WHERE finishedAt IS NULL)`);
  for (let i = 0; i < 100 && !startup.get(); i++) await delay(20);
  assert.ok(startup.get(), 'startup curation finished');
  const records = () => ['journal', 'practice_state', 'practice_attempts', 'events', 'receipts', 'activity_spans', 'curation_passes']
    .map(table => db.prepare('SELECT * FROM ' + table).all());
  const before = records();
  for (const cursor of ['-1', '1.2', 'invalid', '9007199254740992']) {
    assert.equal((await fetch(base + '/api/dev-notes?after=' + cursor)).status, 400);
  }
  for (const invalid of [{ ...note, text: ' ' }, { ...note, attachmentId: 'bad' }, { ...note, context: [] },
    { ...note, context: { tooBig: 'x'.repeat(66000) } }]) assert.equal((await post(invalid)).status, 400);
  assert.equal((await upload(base + images, Buffer.from('bad'))).status, 400);
  assert.equal((await upload(base + images, Buffer.alloc(maxAttachmentBytes + 1))).status, 413);
  const uploaded = await upload(base + images, jpeg);
  const { attachmentId } = await uploaded.json();
  assert.deepEqual(readFileSync(join(path + '.dev-notes', attachmentId + '.jpg')), jpeg);
  const stored = await fetch(base + images + '/' + attachmentId);
  assert.equal(stored.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()), jpeg);
  assert.equal((await fetch(base + '/api/attachments/' + attachmentId)).status, 404);
  assert.ok(!readdirSync(root).includes('journal.sqlite.attachments'));
  assert.equal((await post({ ...note, attachmentId })).status, 201);
  const first = await after(0);
  assert.deepEqual(first, { notes: [{ ...note, attachmentId, id: 1, createdAt: first.notes[0].createdAt }], nextCursor: 1 });
  assert.deepEqual(await after(1), { notes: [], nextCursor: 1 });
  assert.equal((await post({ ...note, text: 'Second' })).status, 201);
  assert.equal((await post({ ...note, text: 'Third' })).status, 201);
  const next = await after(first.nextCursor);
  assert.deepEqual(next.notes.map(n => n.text), ['Second', 'Third']);
  assert.equal(next.nextCursor, 3);
  assert.deepEqual(records(), before);
});

test('lost receipts and a text-only close retry converge on one note and JPEG', async t => {
  const { base, post, path, after } = await start(t, true);
  const createdAt = '2026-07-17T12:00:01.456Z';
  const queued = { ...note, clientId: 'queued-1', createdAt };
  assert.equal((await post({ ...queued, clientId: '' })).status, 400);
  assert.equal((await post({ ...queued, createdAt: 'yesterday' })).status, 400);
  const receipt = await (await post(queued)).json();
  assert.deepEqual(receipt, { id: 1 });
  assert.deepEqual((await after(0)).notes, [{ ...note, id: 1, createdAt }]);
  for (let i = 0; i < 2; i++) {
    const { attachmentId } = await (await upload(base + images, jpeg)).json();
    assert.deepEqual(await (await post({ ...queued, attachmentId })).json(), receipt);
    assert.deepEqual(await (await post({ ...queued, text: 'late', createdAt: new Date().toISOString() })).json(), receipt);
    assert.deepEqual((await after(0)).notes, [{ ...note, id: 1, createdAt, attachmentId }]);
    assert.deepEqual(readdirSync(path + '.dev-notes'), [attachmentId + '.jpg']);
  }
});
