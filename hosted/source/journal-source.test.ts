import { recordOldDeletion } from '../../test/legacy-board.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
  statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createActivity } from '../../src/activity/activity.ts';
import { CHAT_QUIET_MS } from '../../src/tutor/chat-notices.ts';
import { idle } from '../../test/curation.ts';
import { saveAttachment, saveJpeg } from '../../src/storage/attachments.ts';
import { devNotes } from '../../src/server/dev-notes.ts';
import { buildFixture } from '../../src/tools/fixture.ts';
import { openJournal } from '../../src/journal.ts';
import { demoFriend, demoTutor } from '../../src/practice/practice.ts';
import { openReaderCatalog } from '../../src/reading/reader-catalog.ts';
import { openLanguageRelease } from '../../src/reading/reader-language-release.ts';
import { readerLedger } from '../../src/reading/reader-ledger.ts';
import { appendEvent } from '../../src/storage/record.ts';
import type { TurnContext } from '../../src/tutor/tutor.ts';
import { seal, sha256 } from './manifest.ts';
import { inventory, readSource } from './reader.ts';
import { classification } from './tables.ts';

const demo = { mode: 'demo' as const, tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx) };
const info = { revision: 'b'.repeat(40), timeZone: 'America/New_York', release: openLanguageRelease('seed').identity };
const secret = 'PRIVATE_SYNTHETIC_不要打印';
const image = readFileSync(new URL('../../test/river-postcard.jpg', import.meta.url));
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'journal-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copy = join(dir, 'copy'), manifest = join(dir, 'manifest.json'), path = join(copy, 'journal.sqlite');
  mkdirSync(copy);
  openJournal(path, demo).close();
  return { dir, copy, manifest, path, seal: () => seal(copy, manifest, info), read: () => readSource(copy, manifest) };
}

function hashes(dir: string) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort().map(file => {
    const path = join(dir, file);
    return [file, statSync(path).isDirectory() ? 'directory' : sha256(readFileSync(path))];
  });
}

function command(args: string[], env = {}) {
  const result = spawnSync(process.execPath, ['hosted/source/cli.ts', ...args], {
    cwd: join(import.meta.dirname, '../..'), encoding: 'utf8', timeout: 10_000, env: { ...process.env, ...env },
  });
  assert.doesNotMatch(result.stderr + result.stdout, new RegExp(secret));
  return result;
}

test('all app tables and columns have an explicit classification, including optional stores', async t => {
  const f = fixture(t);
  const before = await buildFixture(f.path);
  const db = new DatabaseSync(f.path);
  createActivity(db);
  devNotes(db);
  const actual = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
    .map(({ name }) => ({ name, columns: db.prepare('SELECT name FROM pragma_table_xinfo(?)').all(name)
      .map(c => c.name).sort() }));
  db.close();
  assert.deepEqual(actual, classification.map(({ name, columns }) => ({ name, columns: [...columns].sort() })));
  const journal = openJournal(f.path, demo);
  const hidden = before.annotationThreads[0].id;
  recordOldDeletion(f.path, 'annotation', hidden);
  assert.ok(!journal.get().annotationThreads.some(a => a.id === hidden));
  journal.close();
  f.seal();
  const source = f.read(), report = inventory(source);
  assert.equal(report.journal.hiddenPieces, 1);
  assert.ok(source.state.annotationThreads.some(a => a.id === hidden));
  assert.equal(report.journal.annotations, before.annotationThreads.length);
  assert.equal(report.journal.attempts, before.attempts.length);
  assert.equal(report.sidecars.decisions, 7);
  assert.equal(report.outstanding.lookupGrowth, 7);
  assert.ok(source.lookupReviews.length > 0);
});

test('a sealed source retains separate save and model times in lookup evidence and activity', async t => {
  const f = fixture(t);
  const evidence = {
    latency: { route: 'Decision no → Terra', dictionaryMs: 1, catalogMs: 2 },
    calls: [{ stage: 'decision', saveMs: 0, elapsedMs: 390 }, { stage: 'context', saveMs: 15, elapsedMs: 810 }],
  } as const;
  const id = readerLedger(f.path).record({
    source: { kind: 'practice', cardId: 'historical', part: 'prompt' }, startedAt: new Date().toISOString(),
    input: { kind: 'tap', text: '学', start: 0, end: 1 },
    result: { route: 'context', start: 0, end: 1, answer: { span: '学', gloss: 'learn', pinyin: 'xué' }, evidence },
  });
  const db = new DatabaseSync(f.path);
  const activity = createActivity(db);
  await activity.lookupAction('Practice lookup', async () => activity.lookupDecision(id, evidence), performance.now());
  db.close();
  f.seal();
  const source = f.read();
  assert.deepEqual(source.sidecars.lookups.get(id)?.result.evidence, evidence);
  const timing = JSON.parse(source.rows.activity_spans[0].lookupLatency!);
  assert.deepEqual([timing.decisionSaveMs, timing.decisionMs, timing.contextSaveMs, timing.contextMs], [0, 390, 15, 810]);
});

test('source keeps screenshots, historical nulls, withdrawals, pending answers, deliveries and growth', async t => {
  const f = fixture(t);
  const attachmentId = saveAttachment(f.path, image);
  const journal = openJournal(f.path, demo);
  await journal.act({ type: 'capture', id: randomUUID(), text: secret, captureIntent: 'keep', attachmentId });
  journal.close();
  const db = new DatabaseSync(f.path);
  devNotes(db).save({ text: secret, context: {}, attachmentId: saveJpeg(f.path + '.dev-notes', image) });
  appendEvent(db, { id: randomUUID(), at: null, kind: 'admissionWithdrawn', surface: 'practice', text: secret, targets: [secret] });
  const request = { type: 'tutor', id: randomUUID(), message: secret, surface: 'read', source: secret };
  db.prepare('INSERT INTO receipts VALUES(?,?)').run(request.id, sha256(Buffer.from(JSON.stringify(request))));
  db.prepare("INSERT INTO tutor_action_confirmations VALUES(?,'note',?,NULL)").run(request.id,
    JSON.stringify({ request, reply: secret, source: secret, action: { kind: 'note', title: secret, detail: secret } }));
  const credits = [{ at: '2026-11-25T09:00:00.000Z', seconds: 5 },
    { at: '2026-11-25T09:01:00.000Z', seconds: 3.25, sessionId: randomUUID() }];
  db.prepare('UPDATE practice_state SET practice_time=?').run(JSON.stringify(credits));
  const card = { id: randomUUID(), kind: 'recall', prompt: secret, answer: secret };
  db.prepare("UPDATE practice_state SET practice=json_set(practice,'$.cards',json(?),'$.pendingRecall',json(?))")
    .run(JSON.stringify([card]), JSON.stringify({ id: randomUUID(), card, answer: secret,
      at: new Date().toISOString(), grader: { pid: 123, until: 456 } }));
  db.close();
  const ledger = readerLedger(f.path), catalog = openReaderCatalog(f.path);
  for (let i = 0; i < 2; i++) {
    const id = ledger.record({
      source: { kind: 'practice', cardId: 'historical', part: 'prompt' }, startedAt: new Date().toISOString(),
      input: { kind: 'tap', text: '学', start: 0, end: 1 },
      result: { route: 'context', start: 0, end: 1, answer: { span: '学', gloss: secret, pinyin: 'xué' }, evidence: {} },
    });
    catalog.commit({ id, form: '学', expectedHash: catalog.snapshot().hash, flagged: () => false,
      model: null, promptHash: null, instantMatch: false, choice: i ? { kind: 'occurrence', reason: secret }
        : { kind: 'add', reason: secret, label: secret, pinyin: 'xué', notes: [] } });
    if (i) ledger.flag(id);
  }
  const original = hashes(f.copy);
  const sealed = f.seal();
  assert.deepEqual(hashes(f.copy), original);
  assert.equal(sealed.states.previousCatalog, 'present');
  const all = hashes(f.dir);
  const source = f.read(), report = inventory(source);
  assert.deepEqual(source.state.practiceTime, credits);
  assert.equal(source.state.practice.pendingRecall?.answer, secret);
  assert.equal(source.rows.tutor_action_confirmations[0].id, request.id);
  assert.equal(source.pendingDeliveries[0].reply, secret);
  assert.equal(source.events.at(-1)?.at, null);
  assert.ok(source.withdrawals.has(secret));
  assert.equal(report.journal.withdrawnWords, 1);
  assert.equal(report.unknown.eventTimes, 1);
  assert.equal(report.unknown.historicalLookupSources, 2);
  assert.equal(report.outstanding.pendingAnswers, 1);
  assert.equal(report.outstanding.tutorDeliveries, 1);
  assert.equal(report.outstanding.lookupGrowth, 1);
  assert.equal(report.exclusions.graderLeases, 1);
  assert.equal(report.exclusions.recoveryCatalog, 1);
  assert.deepEqual(report.sidecars, { attachments: 1, developerScreenshots: 1, decisions: 2, wrongFlags: 1,
    learnedEntries: 1, learnedSenses: 1, growthReceipts: 2 });
  assert.deepEqual(source.sidecars.attachments.get(attachmentId), image);
  const result = command(['check', f.copy, f.manifest]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), report);
  assert.deepEqual(hashes(f.dir), all);
});

function raw(t: TestContext, checkpoint = false) {
  const f = fixture(t);
  const original = join(f.dir, 'synthetic.sqlite');
  copyFileSync(f.path, original);
  const db = new DatabaseSync(original);
  db.exec('PRAGMA wal_autocheckpoint=0');
  appendEvent(db, { id: randomUUID(), at: null, kind: 'capture', surface: 'home', text: secret });
  if (checkpoint) db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  for (const suffix of ['', '-wal', '-shm']) copyFileSync(original + suffix, f.path + suffix);
  db.close();
  return f;
}

test('recover committed WAL frames only on a disposable duplicate', t => {
  const f = raw(t);
  assert.ok(!readFileSync(f.path).includes(secret));
  assert.ok(readFileSync(f.path + '-wal').includes(secret));
  f.seal();
  const all = hashes(f.dir);
  assert.equal(f.read().events.at(-1)?.text, secret);
  assert.deepEqual(hashes(f.dir), all);
});

test('a checkpointed empty WAL is distinct from an absent WAL', t => {
  const f = raw(t, true);
  assert.equal(f.seal().states.wal, 'empty');
  assert.equal(f.read().events.at(-1)?.text, secret);
});

test('refuse incomplete, mismatched and corrupt raw sets even when sealed that way', t => {
  const f = raw(t), other = raw(t);
  rmSync(f.path + '-shm');
  assert.throws(f.seal, /both WAL and SHM/);
  copyFileSync(other.path + '-shm', f.path + '-shm');
  f.seal();
  assert.throws(f.read, /WAL and SHM/);
  const bytes = readFileSync(other.path + '-wal');
  bytes[60] ^= 1;
  writeFileSync(other.path + '-wal', bytes);
  other.seal();
  assert.throws(other.read, /WAL and SHM|recovery/);
});

test('explicit offline paths, empty vs absent, exclusive sealing and live path refusals', t => {
  const f = fixture(t);
  mkdirSync(f.path + '.lookups');
  const args = ['seal', f.copy, f.manifest, info.revision, info.timeZone, 'seed'];
  assert.match(command(['check']).stderr, /Expected check/);
  assert.match(command(args, { JOURNAL_HOME: f.copy }).stderr, /live journal/);
  const alias = join(f.dir, 'home');
  symlinkSync(f.copy, alias);
  assert.match(command(args, { JOURNAL_HOME: alias }).stderr, /live journal/);
  assert.match(command(args, { JOURNAL_DB: f.path }).stderr, /configured journal/);
  assert.match(command(['seal', f.copy, join(f.copy, 'manifest'), ...args.slice(3)]).stderr, /outside/);
  assert.equal(command(args).status, 0);
  assert.throws(f.seal, /exclusive/);
  const report = inventory(f.read());
  assert.equal(report.components.lookups, 'empty');
  assert.equal(report.components.devNotes, 'absent');
  rmSync(f.path + '.lookups', { recursive: true });
  assert.throws(f.read, /changed source component/);
});

test('links, extra files, post-seal mutation and invalid manifests fail without echoing input', t => {
  const f = fixture(t);
  f.seal();
  const alias = join(f.dir, 'alias');
  symlinkSync(f.copy, alias);
  assert.throws(() => readSource(alias, f.manifest), /Symbolic/);
  const extra = join(f.copy, secret);
  writeFileSync(extra, secret);
  assert.match(command(['check', f.copy, f.manifest]).stderr, /Unaccounted/);
  rmSync(extra);
  const link = f.path + '.catalog.json';
  symlinkSync(f.manifest, link);
  assert.throws(f.read, /Symbolic/);
  rmSync(link);
  writeFileSync(f.path, secret);
  assert.throws(f.read, /hash mismatch/);
  writeFileSync(f.manifest, secret);
  assert.match(command(['check', f.copy, f.manifest]).stderr, /Invalid or unsupported manifest/);
});

for (const [name, sql, expected] of [
  ['malformed collection', `UPDATE journal SET body=json_set(body,'$.activity',json_object('length','${secret}'))`, /Invalid journal/],
  ['unknown table', 'CREATE TABLE private_learner_data(x)', /Unknown SQLite table/],
  ['unknown column', 'ALTER TABLE receipts ADD COLUMN private_notes TEXT', /Unknown SQLite column/],
  ['foreign key', "PRAGMA foreign_keys=OFF; INSERT INTO reading_import_receipts VALUES('absent','absent')", /foreign key/],
  ['missing screenshot', "UPDATE journal SET body=json_set(body,'$.saved',json('[{\"id\":\"a\",\"attachmentId\":\"missing\"}]'))", /attachment/],
  ['capture origin pointing to an assistant', `UPDATE journal SET body=json_set(body,
    '$.tutor',json('[{"role":"assistant","id":"a"},{"role":"user","captureOriginId":"a"}]'))`, /captureOrigin/],
  ['misquoted takeaway', `UPDATE journal SET body=json_set(body,
    '$.threads[0].turns',json('[{"id":"t","role":"user","text":"你好"}]'),
    '$.annotationThreads',json('[{"id":"n","anchor":{"surface":"chat","ownerId":"first","startId":"t","endId":"t","startOffset":0,"endOffset":1,"quote":"你"},"messages":[]}]'),
    '$.reflections',json('[{"threadId":"first","takeaways":[{"annotationId":"n","messageId":"t","quote":"他"}]}]'))`, /takeaway/],
  ['rewired external word', `UPDATE journal SET body=json_set(body,
    '$.saved',json('[{"id":"a","triage":{"status":"done","words":[{"intakeId":"i"}]}},{"id":"b"}]'),
    '$.wordIntakes',json('[{"id":"i","externalNoteId":"b"}]'))`, /triageIntake/],
  ['missing note image', "INSERT INTO dev_notes(created_at,text,context,attachment_id) VALUES('now','text','{}','absent')", /developerScreenshot/],
] as const) {
  test('refuse ' + name, t => {
    const f = fixture(t);
    const db = new DatabaseSync(f.path);
    devNotes(db);
    db.exec(sql);
    db.close();
    f.seal();
    const result = command(['check', f.copy, f.manifest]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, expected);
    assert.doesNotMatch(result.stderr, /private_learner_data|private_notes/);
  });
}

for (const [suffix, value, error] of [
  ['.catalog.json', { version: 2 }, /catalog/],
  ['.catalog.json.bak', { version: 2 }, /catalog/],
  ['.lookups/' + randomUUID() + '.json', { version: 2 }, /lookup decision/],
  ['.lookups/' + randomUUID() + '.wrong.json', { type: 'marked_wrong', at: new Date().toISOString() }, /Missing lookup/],
  ['.lookups/' + randomUUID() + '.wrong.json', { type: 'marked_wrong', at: secret }, /feedback/],
] as const) {
  test('refuse invalid or orphaned sidecar ' + suffix, t => {
    const f = fixture(t);
    mkdirSync(f.path + '.lookups');
    writeFileSync(f.path + suffix, JSON.stringify(value));
    f.seal();
    assert.throws(f.read, error);
  });
}

test('invalid image digest, release pin, zone, and damaged SQLite fail independently', t => {
  const f = fixture(t);
  mkdirSync(f.path + '.attachments');
  writeFileSync(f.path + '.attachments/' + 'a'.repeat(64) + '.jpg', image);
  f.seal();
  assert.throws(f.read, /Screenshot digest/);
  const release = fixture(t);
  seal(release.copy, release.manifest, { ...info, release: { id: 'seed', digest: '0'.repeat(64) } });
  assert.throws(release.read, /release digest/);
  const zone = fixture(t);
  const db = new DatabaseSync(zone.path);
  db.exec("UPDATE journal SET body=json_set(body,'$.settings.timeZone','Europe/Paris')");
  db.close();
  zone.seal();
  assert.throws(zone.read, /time zone/);
  const damaged = fixture(t);
  writeFileSync(damaged.path, secret);
  damaged.seal();
  assert.throws(damaged.read, /SQLite recovery or integrity/);
});

test('missing lookup parents and current senses fail, unversioned historical references remain unknown', t => {
  const decision = {
    input: { kind: 'tap' as const, start: 0, end: 1, text: '学' }, startedAt: new Date().toISOString(),
    source: { kind: 'tutor' as const, messageId: secret },
    result: { route: 'catalog', start: 0, end: 1, answer: { span: '学', pinyin: 'xué', gloss: secret },
      evidence: { selectedSenseId: secret } },
  };
  const orphan = fixture(t);
  readerLedger(orphan.path).record({ ...decision, previousDecisionId: randomUUID() });
  orphan.seal();
  assert.throws(orphan.read, /previous lookup/);
  const current = fixture(t);
  readerLedger(current.path).record({ ...decision, result: { ...decision.result,
    evidence: { ...decision.result.evidence, release: info.release } } });
  current.seal();
  assert.throws(current.read, /Missing lookup sense/);
  const old = fixture(t);
  readerLedger(old.path).record(decision);
  old.seal();
  const source = old.read();
  assert.equal(source.sidecars.historicalSenses[0].state, 'unknown');
  assert.equal(inventory(source).unknown.historicalSenses, 1);
});

test('offline CLI needs no app, worker, model or PostgreSQL entry point', t => {
  const f = fixture(t);
  f.seal();
  const guard = join(f.dir, 'offline.mjs');
  writeFileSync(guard, `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(name, context, next) {
      if (['pg', 'openai', '@openai/agents', 'node:worker_threads'].includes(name) ||
          /\\/(journal|server|curation-worker|reader-growth-queue|model-calls|worker)\\.ts$/.test(name))
        throw new Error('Unexpected runtime dependency');
      return next(name, context);
    } });
    globalThis.fetch = () => { throw new Error('Unexpected network call'); };
  `);
  const result = command(['check', f.copy, f.manifest], { NODE_OPTIONS: '--import=' + guard });
  assert.equal(result.status, 0, result.stderr);
});

test('size report counts stored bytes once, dates linked records and prints no private values', t => {
  const f = fixture(t);
  const at = new Date(Date.now() - 86400_000).toISOString();
  const attachmentId = saveAttachment(f.path, image);
  const db = new DatabaseSync(f.path);
  createActivity(db);
  db.prepare(`INSERT INTO activity_spans(id,actionId,kind,label,phase,dependencies,startedAt)
    VALUES('span','action','model',?,'done','[]',?)`).run(secret, at);
  db.prepare("INSERT INTO curation_servings VALUES('session','card',1,?,NULL,'reason',?)").run(at, secret);
  const body = JSON.stringify({ answer: secret, card: { prompt: secret } });
  for (const [id, time] of [['a', at], ['b', '2001-01-01T00:00:00.000Z'], ['c', null]] as const) {
    appendEvent(db, { id, at: time, kind: 'answer', surface: 'practice', text: secret });
    db.prepare('INSERT INTO practice_attempts(id,body) VALUES(?,?)').run(id, body);
  }
  appendEvent(db, { id: 'q', at, kind: 'ask', surface: 'home', text: secret, context: { attachmentId } });
  const messages = [{ role: 'user', id: 'q', text: secret }, { role: 'assistant', text: secret }];
  db.prepare("UPDATE journal SET body=json_set(body,'$.tutor',json(?))").run(JSON.stringify(messages));
  const present = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
  const stored = present.flatMap(({ name }) => db.prepare('SELECT * FROM "' + name + '"').all());
  const bytes = stored.reduce((n, row) => n + Buffer.byteLength(Object.values(row).join('')), 0);
  db.close();
  mkdirSync(f.path + '.lookups');
  const lookup = JSON.stringify({ startedAt: at, text: secret });
  writeFileSync(join(f.path + '.lookups', randomUUID() + '.json'), lookup);
  const sealed = f.seal();
  const original = hashes(f.dir);
  function report() {
    const result = spawnSync(process.execPath, ['src/tools/journal-size.ts', f.copy, f.manifest], {
      cwd: join(import.meta.dirname, '../..'), encoding: 'utf8', timeout: 10_000,
    });
    for (const value of [secret, attachmentId, f.copy]) assert.ok(!(result.stdout + result.stderr).includes(value));
    return result;
  }
  const result = report();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(hashes(f.dir), original);
  const { total, rowCount, fileCount, fileBytes, sqliteBytes, categories: c } = JSON.parse(result.stdout);
  assert.equal(rowCount, stored.length);
  assert.equal(fileCount, sealed.files.length);
  assert.equal(fileBytes, sealed.files.reduce((sum, file) => sum + file.bytes, 0));
  assert.equal(sqliteBytes, statSync(f.path).size);
  assert.equal(total.bytes, bytes + image.length + Buffer.byteLength(lookup));
  assert.equal(total.count, stored.length + messages.length + 2);
  const attempt = Buffer.byteLength(body) + 2; // position and id
  assert.deepEqual(c.attempts, { count: 3, bytes: 3 * attempt, recentCount: 1, recentBytes: attempt,
    undatedCount: 1, undatedBytes: attempt });
  assert.equal(c.answerEvents.recentBytes, Buffer.byteLength('1a' + at + 'answerpractice' + secret + '{}[]'));
  assert.equal(c.messages.recentBytes, messages.reduce((n, m) => n + Buffer.byteLength(JSON.stringify(m)), 0));
  assert.equal(c.curation.recentCount, 1);
  assert.equal(c.activity.recentCount, 1);
  assert.equal(c.lookups.recentBytes, Buffer.byteLength(lookup));
  assert.equal(c.screenshots.recentBytes, image.length);
  writeFileSync(f.manifest, secret);
  assert.equal(report().status, 1);
});

test('the sealed reader counts excluded pictures without following stale anchors or editing the source', t => {
  const f = fixture(t);
  const db = new DatabaseSync(f.path);
  db.prepare(`update journal set body=json_set(body,
    '$.media',json(?), '$.mediaJobs',json('[{"status":"pending"}]'),
    '$.board.deletedPieces',json('[{"kind":"media","pieceId":"gone"}]'),
    '$.settings.pictures','quiet')`).run(JSON.stringify([{ origin: 'system', source: { provider: 'wikidata-commons' }, caption: secret, anchor: { kind: 'word', id: 'gone' } }]));
  db.close();
  f.seal();
  const before = hashes(f.copy);
  const report = inventory(f.read());
  assert.deepEqual(hashes(f.copy), before);
  assert.doesNotMatch(JSON.stringify(report), new RegExp(secret));
  assert.equal(report.journal.hiddenPieces, 0);
  assert.deepEqual(report.exclusions.automaticPictures, { items: 1, jobs: 1, decisions: 0, hiddenPieces: 1, settings: 1 });
});

test('a sealed journal distinguishes pending chat lines, checked turns and reflected turns', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-01T12:00:00Z') });
  const f = fixture(t);
  const j = openJournal(f.path, demo);
  const post = (message: string) => j.act({ type: 'chat', id: randomUUID(), message, source: '' });
  try {
    await post('我在图书馆老是 get distracted。');
    await idle(j);
    t.mock.timers.tick(CHAT_QUIET_MS);
    await idle(j);
    await post('我最近喜欢看书。');
    await j.act({ type: 'reflect', id: randomUUID(), source: '' });
    await idle(j);
    await post('今天又去了。');
    await idle(j);
  } finally { j.close(); }
  f.seal();
  const source = f.read();
  assert.equal(inventory(source).outstanding.unjudgedLanguage, 1);
  const checked = source.events.find(e => e.kind === 'chat')!;
  const judgment = source.judgments.find(j => j.eventId === checked.id);
  assert.partialDeepStrictEqual(judgment?.body, { chatBatch: checked.id, needs: [{ form: '分心' }] });
});
