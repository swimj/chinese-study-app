import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openJournal } from '../../journal.ts';
import { demoFriend, demoTutor } from '../practice/practice.ts';
import type { TurnContext } from './tutor.ts';

const action = () => ({ type: 'tutor' as const, id: randomUUID(), surface: 'read', source: 'fixture', message: 'Save this note.' });

for (const restart of [false, true]) {
  test('a recorded tutor decision retries in the background ' + (restart ? 'across restart' : 'without a browser'), async t => {
    const folder = mkdtempSync(join(tmpdir(), 'tutor-delivery-'));
    const path = join(folder, 'test.sqlite');
    let asks = 0;
    const backend = {
      mode: 'demo' as const,
      friend: async (ctx: TurnContext) => demoFriend(ctx),
      tutor: async (ctx: TurnContext, onText?: (text: string) => void) => {
        if (ctx.trigger !== 'ask') return demoTutor(ctx);
        asks++;
        onText?.('Saved');
        onText?.(' your note.');
        return { reply: 'Saved your note.', action: { kind: 'note' as const, title: 'A quiet place', detail: 'By the pond' } };
      },
    };
    let journal = openJournal(path, backend);
    const db = new DatabaseSync(path);
    const request = action();
    try {
      // Fail at the very last write, after the effect itself was applied.
      db.exec(`CREATE TRIGGER block_delivery BEFORE UPDATE OF confirmed_at ON tutor_action_confirmations
        BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END`);
      const text: string[] = [];
      const view = await journal.act(request, part => text.push(part));
      assert.deepEqual(text, ['Saved', ' your note.']);
      assert.deepEqual(view.tutor.map(turn => turn.text), [request.message, 'Saved your note.']);
      assert.deepEqual(view.saved, []);
      const ledger = () => db.prepare('SELECT kind,confirmed_at,pending FROM tutor_action_confirmations WHERE id=?').get(request.id)!;
      assert.equal(ledger().confirmed_at, null);
      assert.equal(JSON.parse(String(ledger().pending)).action.title, 'A quiet place');
      await journal.act(request, () => assert.fail('no provisional text on receipt replay'));
      await assert.rejects(journal.act({ ...request, message: 'Different request.' }), /different request/);
      if (restart) {
        journal.close();
        // The failed delivery scheduled a worker before close. Let it wake before reopening.
        const prepare = DatabaseSync.prototype.prepare;
        let closedReads = 0;
        const probe = t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, ...args: Parameters<typeof prepare>) {
          if (!this.isOpen) closedReads++;
          return prepare.apply(this, args);
        });
        await new Promise<void>(resolve => setImmediate(resolve));
        probe.mock.restore();
        assert.equal(closedReads, 0);
      }
      db.exec('DROP TRIGGER block_delivery');
      if (restart) journal = openJournal(path, backend);
      for (let i = 0; i < 200 && !ledger().confirmed_at; i++) await delay(15);
      assert.equal(ledger().kind, 'note');
      assert.ok(ledger().confirmed_at);
      assert.equal(ledger().pending, null);
      const complete = await journal.act(request);
      assert.deepEqual(complete.saved.map(item => item.title), ['A quiet place']);
      assert.equal(complete.saved[0].source, 'fixture');
      assert.equal(complete.tutor.length, 2);
      assert.equal(db.prepare("SELECT count(*) n FROM events WHERE kind='ask' AND id=?").get(request.id)?.n, 1);
      assert.equal(asks, 1);
    } finally {
      journal.close();
      db.close();
      rmSync(folder, { recursive: true });
    }
  });
}

test('streamed tutor text stays provisional until the validated decision arrives', async () => {
  let begin!: () => void, finish!: () => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  const journal = openJournal(':memory:', {
    mode: 'demo', friend: async ctx => demoFriend(ctx),
    tutor: async (ctx, onText) => {
      if (ctx.trigger !== 'ask') return demoTutor(ctx);
      onText?.('A partial reply.');
      begin();
      await release;
      return { reply: 'A partial reply.', action: { kind: 'practice', title: 'Oops', detail: '', forms: [] } };
    },
  });
  try {
    const text: string[] = [];
    const turn = journal.act(action(), part => text.push(part));
    await started;
    assert.deepEqual(text, ['A partial reply.']);
    assert.deepEqual(journal.get().tutor, []);
    finish();
    await assert.rejects(turn, /incomplete action/);
    assert.deepEqual(journal.get().tutor, []);
    assert.deepEqual(journal.get().pending, []);
  } finally {
    journal.close();
  }
});

test('a later deletion wins over a delayed tutor save, and a new save restores the same piece', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'tutor-resave-'));
  const path = join(folder, 'test.sqlite');
  const journal = openJournal(path, {
    mode: 'demo', friend: async ctx => demoFriend(ctx),
    tutor: async ctx => ctx.trigger === 'ask'
      ? { reply: 'Saved your note.', action: { kind: 'note', title: 'By the pond', detail: 'Quiet.' } }
      : demoTutor(ctx),
  });
  const db = new DatabaseSync(path);
  try {
    const first = await journal.act(action());
    const piece = first.saved[0];
    db.exec(`CREATE TRIGGER block_delivery BEFORE UPDATE OF confirmed_at ON tutor_action_confirmations
      BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END`);
    const delayed = action();
    await journal.act(delayed);
    const deletion = { type: 'deletePiece' as const, kind: 'saved' as const, id: randomUUID(), pieceId: piece.id };
    await journal.act(deletion);
    db.exec('DROP TRIGGER block_delivery');
    for (let i = 0; i < 200 && journal.busy(); i++) await delay(15);
    assert.ok(db.prepare('SELECT confirmed_at FROM tutor_action_confirmations WHERE id=?').get(delayed.id)?.confirmed_at);
    assert.deepEqual(journal.get().board.deletedPieces, [{ kind: 'saved', pieceId: piece.id, actionId: deletion.id }]);
    const restored = await journal.act(action());
    assert.deepEqual(restored.saved, [piece]);
    assert.deepEqual(restored.board.deletedPieces, []);
  } finally {
    journal.close();
    db.close();
    rmSync(folder, { recursive: true });
  }
});

test('Tutor suggests a focused exercise for free writing and only records a request for particular language', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'tutor-writing-'));
  const path = join(folder, 'test.sqlite');
  const journal = openJournal(path, {
    mode: 'demo', friend: async ctx => demoFriend(ctx), tutor: async ctx => demoTutor(ctx),
  });
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => {
    journal.close();
    db.close();
    rmSync(folder, { recursive: true });
  });
  const ask = async (message: string) => (await journal.act({ ...action(), message })).tutor.at(-1)!.text;
  for (const message of ['Can I practise free writing?', 'Give me a writing prompt about this passage.',
    'Can I have an open writing card?', '我想练习自由写作。',
    'Queue an exercise where I write my own sentence using 挪.']) {
    const reply = await ask(message);
    assert.match(reply, /doesn’t offer free writing at the moment/);
    assert.match(reply, /fill in a missing phrase/);
  }
  assert.match(await ask('Queue practice for this passage.'), /Which expression or pattern/);
  assert.equal(db.prepare('SELECT count(*) n FROM practice_requests').get()?.n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM tutor_action_confirmations WHERE kind='practice'").get()?.n, 0);

  assert.match(await ask('Can I practise the sentence pattern 被认为是?'), /noted.*被认为是/);
  assert.deepEqual(db.prepare('SELECT forms FROM practice_requests').all().map(row => JSON.parse(String(row.forms))),
    [['被认为是']]);
});
