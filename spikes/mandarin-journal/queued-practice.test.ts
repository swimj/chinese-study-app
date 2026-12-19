import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';

test('Daily mix refills the lookahead from prepared personal cards before declaring exhaustion', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'journal-queued-practice-'));
  const path = join(directory, 'fixture.sqlite');
  const journal = openJournal(path, {
    mode: 'demo',
    tutor: async ctx => ctx.trigger === 'practice' ? { reply: '', action: null } : demoTutor(ctx),
    friend: async ctx => demoFriend(ctx),
  });
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => {
    journal.close();
    db.close();
    rmSync(directory, { force: true, recursive: true });
  });

  const answers = ['责任分配', '毫不相关', '毫无关系', '让人觉得'];
  for (const [i, answer] of answers.entries()) {
    await journal.act({ id: 'queue-' + i, type: 'tutor', message: 'Queue practice for ' + answer, source: '', surface: 'home' });
  }
  function savedDeck() {
    const row = db.prepare('SELECT practice, pending FROM practice_state WHERE id=1').get()!;
    return {
      practice: JSON.parse(String(row.practice)) as { cards: { id: string }[] },
      pending: JSON.parse(String(row.pending)) as { id: string }[],
    };
  }
  const queue = journal.get().pending;
  assert.equal(queue.length, answers.length);
  assert.ok(queue.every(card => card.prompt && card.title && !('answer' in card)));
  const ids = savedDeck().pending.map(card => card.id);
  assert.equal(ids.length, answers.length);
  await journal.act({ id: 'start', type: 'practice', mode: 'Daily mix' });
  assert.deepEqual(savedDeck().practice.cards.map(card => card.id), ids.slice(0, 3));
  assert.equal(savedDeck().pending[0]?.id, ids[3]);

  for (const [i, answer] of answers.entries()) {
    const card = journal.get().practice.card;
    assert.equal(card?.id, ids[i], 'The original queued exercise should appear once, in order');
    assert.ok(card);
    await journal.act({ id: 'answer-' + i, type: 'answer', cardId: card.id, answer });
    await journal.act({ id: 'next-' + i, type: 'next', cardId: card.id });
    for (let poll = 0; journal.busy() && poll < 100; poll++) await delay(10);
    assert.equal(journal.busy(), false);
  }
  assert.deepEqual(savedDeck().pending, []);
  assert.equal(journal.get().practice.session?.stopped, 'exhausted');
});

test('a saved bilingual prompt still displays and earns demo credit before and after reopening', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'journal-legacy-recall-'));
  const path = join(directory, 'fixture.sqlite');
  const backend: Parameters<typeof openJournal>[1] = { mode: 'demo', tutor: async ctx => demoTutor(ctx), friend: async ctx => demoFriend(ctx) };
  let journal = openJournal(path, backend);
  t.after(() => { journal.close(); rmSync(directory, { recursive: true, force: true }); });
  journal.close();
  const prompt = '两份报告____。 The two reports have nothing to do with each other.';
  const legacy = { id: 'legacy', source: 'Earlier practice', kind: 'recall', prompt, answer: '毫不相关',
    accepted: [], explanation: 'No connection.', choices: [] };
  {
    using db = new DatabaseSync(path);
    db.prepare('UPDATE practice_state SET pending=?, revision=revision+1').run(JSON.stringify([legacy]));
  }
  journal = openJournal(path, backend);
  const { practice } = await journal.act({ id: 'start', type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card?.prompt, prompt);
  assert.equal(practice.card.hint, undefined);
  const state = await journal.act({ id: 'old-answer', type: 'answer', cardId: legacy.id, answer: '毫无关系' });
  assert.equal(state.practice.result?.correct, true);
  journal.close();
  journal = openJournal(path, backend);
  const saved = journal.getAttempt('old-answer')!.attempt;
  assert.equal(saved.card.prompt, prompt);
  assert.equal(saved.card.translation, undefined);
  assert.equal(saved.translationOpened, undefined);
});
