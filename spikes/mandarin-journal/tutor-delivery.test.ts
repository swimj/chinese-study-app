import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import type { TurnContext } from './tutor.ts';

const action = () => ({ type: 'tutor' as const, id: randomUUID(), surface: 'read', source: 'fixture', message: 'Save this note.' });

for (const restart of [false, true]) {
  test('a recorded tutor decision retries in the background ' + (restart ? 'across restart' : 'without a browser'), async () => {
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
        return { reply: 'Saved your note.', action: { kind: 'note' as const, title: 'A quiet place', detail: 'By the pond', exercise: null } };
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
      if (restart) journal.close();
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
      return { reply: 'A partial reply.', action: { kind: 'practice', title: 'Oops', detail: '', exercise: null } };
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
