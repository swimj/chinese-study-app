import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildFixture } from './fixture.ts';
import { readerLedger } from './reader-ledger.ts';
import { eventById, judgments } from './record.ts';
import { openJournal } from './journal.ts';
import { copyDatabase, resolveStorage, snapshot } from './storage.ts';

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'journal-storage-'));
  return { root, checkout: join(root, 'checkout'), env: { JOURNAL_HOME: join(root, 'home') }, done: () => rmSync(root, { recursive: true, force: true }) };
}
function seed(path: string, body: string) {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY, revision INTEGER, body TEXT)');
  db.prepare('INSERT INTO journal VALUES (1, 7, ?)').run(body);
  db.close();
}

test('a checkout gets its own fixture by default; the live journal stays outside every checkout', async () => {
  const s = sandbox();
  try {
    const fixture = await resolveStorage({ env: s.env, checkout: s.checkout, primary: true });
    assert.equal(fixture.profile, 'fixture');
    assert.equal(fixture.path, join(s.checkout, '.local', 'fixture.sqlite'));
    assert.ok(fixture.fresh);
    const live = await resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'live' }, checkout: s.checkout, primary: true });
    assert.equal(live.path, join(s.env.JOURNAL_HOME, 'live.sqlite'));
    assert.ok(!live.path.startsWith(s.checkout));
    const custom = await resolveStorage({ env: { ...s.env, JOURNAL_DB: join(s.root, 'x.sqlite') }, checkout: s.checkout });
    assert.equal(custom.profile, 'custom');
  } finally {
    s.done();
  }
});

test('a worktree cannot open the live journal, and a copy must be made deliberately', async () => {
  const s = sandbox();
  try {
    await assert.rejects(resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'live' }, checkout: s.checkout, primary: false }), /primary checkout/);
    await assert.rejects(resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'copy' }, checkout: s.checkout, primary: false }), /copy-live/);
    const allowed = await resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'live', JOURNAL_ALLOW_LIVE: '1' }, checkout: s.checkout, primary: false });
    assert.equal(allowed.profile, 'live');
  } finally {
    s.done();
  }
});

test('opening the live journal snapshots it first, keeping the newest copies', async () => {
  const s = sandbox();
  try {
    const first = await resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'live' }, checkout: s.checkout, primary: true });
    assert.equal(first.snapshot, undefined, 'nothing to snapshot yet');
    seed(first.path, '{"words":1}');
    const second = await resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'live' }, checkout: s.checkout, primary: true });
    assert.ok(second.snapshot && existsSync(second.snapshot));
    const copy = new DatabaseSync(second.snapshot!, { readOnly: true });
    assert.equal(copy.prepare('SELECT body FROM journal').get()!.body, '{"words":1}');
    copy.close();
    const dir = join(s.env.JOURNAL_HOME, 'backups');
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 2));
      await snapshot(first.path, dir, 3);
    }
    assert.equal(readdirSync(dir).length, 3);
  } finally {
    s.done();
  }
});

test('copyDatabase includes committed WAL changes and leaves the source independent', async () => {
  const s = sandbox();
  try {
    const live = join(s.root, 'live.sqlite');
    seed(live, '{"words":1}');
    using writer = new DatabaseSync(live);
    writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
    writer.prepare('UPDATE journal SET body=? WHERE id=1').run('{"words":2}');
    const target = join(s.checkout, '.local', 'live-copy.sqlite');
    await copyDatabase(live, target);
    const db = new DatabaseSync(target);
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
    assert.equal(db.prepare('SELECT body FROM journal').get()!.body, '{"words":2}');
    db.prepare('UPDATE journal SET body = ?').run('{"changed":true}');
    db.close();
    const original = new DatabaseSync(live, { readOnly: true });
    assert.equal(original.prepare('SELECT body FROM journal').get()!.body, '{"words":2}');
    original.close();
    const copy = await resolveStorage({ env: { ...s.env, JOURNAL_PROFILE: 'copy' }, checkout: s.checkout, primary: false });
    assert.equal(copy.path, target);
  } finally {
    s.done();
  }
});

test('the fixture is a realistic week that opens like any journal', async () => {
  const s = sandbox();
  try {
    const path = join(s.checkout, '.local', 'fixture.sqlite');
    const state = await buildFixture(path);
    assert.equal(state.threads.length, 2);
    assert.equal(state.reflections.length, 2);
    assert.deepEqual(state.saved.filter(w => w.kind === 'Word').map(w => w.title).sort(), ['分心', '报备', '透透气', '鸟食', '屠龙之技'].sort());
    assert.ok(state.annotationThreads.some((t: { anchor: { surface: string } }) => t.anchor.surface === 'read'));
    assert.ok(state.practice.card, 'practice is underway');
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const writing = state.attempts.filter(a => a.card.kind === 'open');
      assert.deepEqual(writing.map(a => a.card.format).sort(), ['express', 'question', 'revise']);
      for (const attempt of writing) {
        assert.equal(attempt.result.correct, null);
        assert.equal(attempt.result.landed, true);
        assert.ok(attempt.result.feedback.trim());
        const event = eventById(db, attempt.id);
        assert.equal(event?.context.format, attempt.card.format);
        assert.equal(event?.context.landed, true);
      }
      const rows = judgments(db);
      const listed = state.attempts.find(a => a.answer === '分工');
      assert.ok(listed?.result.correct);
      assert.equal(rows.filter(j => j.eventId === listed.id && j.source === 'rule').length, 1);
      const evidence = rows.filter(j => j.source === 'tutor');
      assert.equal(evidence.length, 3);
      for (const [kind, answer, reference] of [
        ['valid_alternative', '毫不相关', '毫无关系'],
        ['ambiguous_cue', '让我感觉', '让人觉得'],
      ]) {
        const attempt = state.attempts.find(a => a.answer === answer);
        assert.ok(attempt);
        const correct = kind === 'valid_alternative';
        assert.equal(attempt.result.correct, correct);
        const event = eventById(db, attempt.id);
        assert.equal(event?.ref, attempt.card.id);
        assert.equal(event?.context.prompt, attempt.card.prompt);
        const bodies = evidence.filter(j => j.eventId === attempt.id).map(j => j.body as Record<string, unknown>);
        const retry = bodies.find(body => body.kind === 'retry');
        assert.equal(retry?.choice, correct ? undefined : 'contrast');
        assert.equal(retry?.effectiveChoice, undefined);
        if (!correct) assert.ok(retry?.reason);
        const row = bodies.find(body => body.kind === kind);
        assert.ok(row);
        assert.deepEqual([row.kind, row.text, row.reference, row.correct, row.model, row.prompt],
          [kind, answer, reference, correct, 'demo', 'feedback-v12']);
        assert.ok(row.reason);
        if (kind === 'ambiguous_cue') {
          assert.match(String(row.learnerReading), /steps into the scene/);
          assert.match(String(row.intendedReading), /anyone who enters/);
        }
      }
    } finally { db.close(); }
    const ledger = readerLedger(path);
    const lookups = [...ledger.rows()].map(row => {
      assert.ok('documentId' in row, 'the fixture seeds reading decisions');
      return row;
    });
    assert.deepEqual(lookups.map(row => row.result.answer?.span).sort(),
      ['散场', '散场', '氍毹', '氍毹', '樟木箱', '一群', '一群'].sort());
    assert.equal(new Set(lookups.filter(row => row.result.answer?.span === '散场').map(row => row.documentId)).size, 2);
    const journal = openJournal(path);
    try {
      for (const row of lookups) {
        const paragraphs = journal.readingParagraphs(row.documentId);
        assert.equal(paragraphs?.find(p => p.id === row.blockId)?.text, row.input.text);
        assert.equal(row.input.text.slice(row.result.start, row.result.end), row.result.answer?.span);
      }
    } finally { journal.close(); }
    // A rebuild preserves both feedback and lookups made after the fixture was built.
    const { result, documentId, blockId, endBlockId, sourceEnd, input, startedAt } = lookups[0];
    const contextual = ledger.record({
      documentId, blockId, endBlockId, sourceEnd, input, startedAt,
      result: { ...result, route: 'context', evidence: {} },
    });
    ledger.flag(contextual);
    const beforeRebuild = [...ledger.rows()];
    await buildFixture(path);
    assert.deepEqual([...ledger.rows()], beforeRebuild);
    const reopened = openJournal(path);
    try {
      assert.equal(reopened.reconcileAndGet().threads.length, 2);
    } finally {
      reopened.close();
    }
  } finally {
    s.done();
  }
});
