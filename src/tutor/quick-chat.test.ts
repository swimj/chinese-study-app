import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { actionSchema, openJournal } from '../journal.ts';
import { saveAttachment } from '../storage/attachments.ts';
import { demoTutor } from '../practice/practice.ts';
import { events } from '../storage/record.ts';
import type { TurnContext } from './tutor.ts';

const newChat = () => ({ id: randomUUID(), type: 'newThread' as const, quick: true as const, title: 'New chat' });
const closeChat = (threadId: string) => ({ id: randomUUID(), type: 'closeQuickChat' as const, threadId });
const send = (threadId: string, message: string, expectedLastTurnId: string | null = null) => ({
  id: randomUUID(), type: 'chat' as const, threadId, message, target: 'thread' as const, expectedLastTurnId, source: 'New chat',
});

test('independent chats use their own partner history, receipts and practice events across reopen', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'quick-chats-'));
  const path = join(dir, 'journal.sqlite');
  const inputs: { topic: string | undefined; history: string[] }[] = [];
  const backend = { mode: 'demo' as const, tutor: async (ctx: TurnContext) => demoTutor(ctx),
    friend: async (ctx: TurnContext, onText?: (text: string) => void) => {
      inputs.push({ topic: ctx.topic, history: ctx.chatHistory.map(m => m.text) });
      const reply = 'Reply to ' + ctx.message;
      onText?.(reply);
      return reply;
    } };
  let journal = openJournal(path, backend);
  t.after(() => { journal.close(); rmSync(dir, { recursive: true, force: true }); });
  const birds = newChat(), trains = newChat();
  const first = send(birds.id, '今天看见什么鸟？'), second = send(trains.id, '下一班车几点开？');
  await journal.act(birds);
  await journal.act(trains);
  const streamed: string[] = [];
  await Promise.all([journal.act(first, delta => streamed.push(delta)), journal.act(second)]);
  assert.deepEqual(streamed, ['Reply to ' + first.message]);
  assert.equal(journal.get().activeThreadId, 'first');
  assert.deepEqual(journal.get().chat, []);
  assert.deepEqual(journal.getThread(trains.id)?.turns.map(m => m.text), [second.message, 'Reply to ' + second.message]);

  const birdsHead = journal.getThread(birds.id)!.lastTurnId;
  const followUp = send(birds.id, '在阳台上。', birdsHead);
  await journal.act(followUp);
  await journal.act(followUp, () => assert.fail('receipt replay must not stream another reply'));
  assert.deepEqual(inputs, [
    { topic: first.message, history: [] }, { topic: second.message, history: [] },
    { topic: first.message, history: [first.message, 'Reply to ' + first.message] },
  ]);
  journal.close();
  journal = openJournal(path, backend);
  assert.equal(journal.get().quickChats[0].id, birds.id);
  assert.equal(journal.get().activeThreadId, 'first');
  const birdTurns = journal.getThread(birds.id)!.turns;
  assert.deepEqual((await journal.act({ type: 'selectThread', id: randomUUID(), threadId: birds.id })).chat, birdTurns);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.deepEqual(events(db).filter(e => e.kind === 'chat').map(e => [e.id, e.ref, e.context.respondingTo]), [
      [first.id, birds.id, undefined], [second.id, trains.id, undefined], [followUp.id, birds.id, 'Reply to ' + first.message],
    ]);
  } finally { db.close(); }
});

test('a targeted send checks the displayed last turn before calling the partner', async t => {
  let calls = 0;
  const journal = openJournal(':memory:', { mode: 'demo', tutor: async ctx => demoTutor(ctx),
    friend: async () => { calls++; return '你好。'; } });
  t.after(() => journal.close());
  const thread = newChat();
  await journal.act(thread);
  assert.equal(journal.getThread(thread.id)!.lastTurnId, null);
  assert.equal(journal.getThread('missing'), null);
  const first = send(thread.id, '谁在那儿？');
  const stale = send(thread.id, '我们走吧。');
  await journal.act(first);
  await assert.rejects(journal.act(stale), /new turn/);
  await assert.rejects(journal.act(send('missing', '你好。')), /unavailable/);
  assert.equal(calls, 1);
  assert.equal(journal.getThread(thread.id)!.turns.length, 2);
  assert.equal(journal.get().activeThreadId, 'first');
  assert.equal(actionSchema.safeParse({ ...first, threadId: undefined }).success, false);
  assert.equal(actionSchema.safeParse({ ...first, expectedLastTurnId: undefined }).success, false);
  const focused = { ...stale, target: undefined };
  await assert.rejects(journal.act(focused), /selected conversation changed/);
  await journal.act({ id: randomUUID(), type: 'selectThread', threadId: thread.id });
  await assert.rejects(journal.act(focused), /new turn/);
  assert.equal(calls, 1);
});

test('the bar returns all chats by recency and deletes an empty chat even when selected by an older client', async t => {
  const journal = openJournal(':memory:');
  t.after(() => journal.close());
  const chats = Array.from({ length: 8 }, newChat);
  for (const chat of chats) await journal.act(chat);
  assert.deepEqual(journal.get().quickChats.map(t => t.id), chats.map(t => t.id).reverse());
  const oldest = chats[0];
  await journal.act({ type: 'selectThread', id: randomUUID(), threadId: oldest.id });
  const close = closeChat(oldest.id);
  const state = await journal.act(close);
  assert.equal(state.activeThreadId, 'first');
  assert.equal(state.threads.some(t => t.id === oldest.id), false);
  assert.equal(state.quickChats.some(t => t.id === oldest.id), false);
  await journal.act(close);
  await journal.act(oldest); // A replay of the creation receipt cannot bring it back.
  assert.equal(journal.getThread(oldest.id), null);
  await assert.rejects(journal.act(closeChat('first')), /does not belong to the chat bar/);
});

test('closing after a send keeps its message history and practice evidence across reopen and subsequent sends', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'close-quick-chat-'));
  const path = join(dir, 'journal.sqlite');
  const backend = { mode: 'demo' as const, tutor: async (ctx: TurnContext) => demoTutor(ctx), friend: async () => '你好。' };
  let journal = openJournal(path, backend);
  t.after(() => { journal.close(); rmSync(dir, { recursive: true, force: true }); });
  const chat = newChat();
  await journal.act(chat);
  const first = send(chat.id, '今天怎么样？');
  await Promise.all([journal.act(first), journal.act(closeChat(chat.id))]);
  journal.close();
  journal = openJournal(path, backend);
  const selected = await journal.act({ id: randomUUID(), type: 'selectThread', threadId: chat.id });
  assert.equal(selected.quickChats.length, 0);
  assert.deepEqual(selected.chat.map(turn => turn.text), [first.message, '你好。']);
  const second = await journal.act({ type: 'chat', id: randomUUID(), threadId: chat.id, expectedLastTurnId: selected.chat.at(-1)!.id,
    source: first.message, message: '挺好。' });
  assert.equal(second.quickChats.length, 0);
  assert.equal(second.chat.length, 4);
  const byMessage = { id: randomUUID(), type: 'selectThread' as const, messageId: second.chat.at(-1)!.id };
  assert.equal(actionSchema.safeParse(byMessage).success, true);
  assert.equal(actionSchema.safeParse({ ...byMessage, threadId: 'first' }).success, false);
  assert.equal(actionSchema.safeParse({ ...byMessage, messageId: undefined }).success, false);
  await journal.act({ id: randomUUID(), type: 'selectThread', threadId: 'first' });
  await assert.rejects(journal.act({ ...byMessage, messageId: 'missing' }), /message could not be found/);
  assert.equal(journal.get().activeThreadId, 'first');
  const reopened = await journal.act(byMessage);
  assert.equal(reopened.activeThreadId, chat.id);
  assert.deepEqual(reopened.chat, second.chat);
  assert.equal(reopened.quickChats.length, 0);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.deepEqual(events(db).filter(e => e.kind === 'chat' && e.ref === chat.id).map(e => e.text), [first.message, '挺好。']);
  } finally { db.close(); }
});

test('images follow just their chat, including image-only receipt replays and follow-ups after reopen', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'quick-images-'));
  const path = join(dir, 'journal.sqlite');
  const jpeg = readFileSync(new URL('../../test/river-postcard.jpg', import.meta.url));
  const attachmentId = saveAttachment(path, jpeg);
  const calls: TurnContext[] = [];
  const backend = { mode: 'demo' as const, tutor: async (ctx: TurnContext) => demoTutor(ctx),
    friend: async (ctx: TurnContext) => { calls.push(ctx); return '好看！'; } };
  let journal = openJournal(path, backend);
  t.after(() => { journal.close(); rmSync(dir, { recursive: true, force: true }); });
  const thread = newChat();
  await journal.act(thread);
  const empty = send(thread.id, ' ');
  assert.equal(actionSchema.safeParse(empty).success, false);
  const action = actionSchema.parse({ ...empty, attachmentId });
  await assert.rejects(journal.act({ ...empty, attachmentId: '0'.repeat(64) }), /unavailable/);
  const state = await journal.act(action);
  assert.deepEqual(state.tutor, []);
  assert.deepEqual(state.saved, []);
  assert.equal(state.quickChats[0].title, 'Shared image');
  assert.ok(calls[0].image?.equals(jpeg));
  assert.equal(calls[0].message, '');
  await journal.act(closeChat(thread.id));
  journal.close();
  journal = openJournal(path, backend);
  await journal.act(action);
  assert.equal(calls.length, 1);
  const other = newChat();
  await journal.act(other);
  // A text action serialized before images were supported still has the same fingerprint.
  const legacy = { id: randomUUID(), type: 'chat' as const, message: '你好', source: 'New chat',
    threadId: other.id, target: 'thread' as const, expectedLastTurnId: null };
  await journal.act(legacy);
  await journal.act(actionSchema.parse(legacy));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].earlierImage, undefined);
  const selected = await journal.act({ type: 'selectThread', id: randomUUID(), threadId: thread.id });
  assert.equal(selected.chat[0].attachmentId, attachmentId);
  assert.equal(selected.chat[0].text, '');
  for (let i = 0; i < 7; i++) {
    await journal.act({ id: randomUUID(), type: 'chat', threadId: thread.id, source: '', message: '第二行呢？' });
    assert.equal(!!calls.at(-1)?.earlierImage?.bytes.equals(jpeg), i < 6);
    assert.equal(calls.at(-1)?.image, undefined);
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const event = events(db).find(e => e.id === action.id)!;
    assert.equal(event.text, '');
    assert.equal(event.context.attachmentId, attachmentId);
  } finally { db.close(); }
});

test('a reading keeps its title, topic and turns when reopened on the bar', async t => {
  const inputs: { topic?: string; source: string }[] = [];
  const journal = openJournal(':memory:', { mode: 'demo', tutor: async ctx => demoTutor(ctx),
    friend: async ctx => { inputs.push({ topic: ctx.topic, source: ctx.source }); return '对。'; } });
  t.after(() => journal.close());
  const reading = { id: randomUUID(), type: 'newThread' as const, title: '河边', source: '河边\n河边有个报刊亭。' };
  await journal.act(reading);
  await journal.act({ id: randomUUID(), type: 'selectThread', threadId: 'first' });
  const reopen = () => journal.act(actionSchema.parse({ id: randomUUID(), type: 'selectThread', threadId: reading.id, quick: true }));
  await reopen();
  await journal.act(send(reading.id, '这是什么地方？'));
  const [chat] = journal.get().quickChats;
  assert.equal(chat.title, reading.title);
  assert.deepEqual(inputs, [{ topic: reading.title, source: reading.source }]);
  await journal.act(closeChat(reading.id));
  assert.equal(journal.get().quickChats.length, 0);
  await reopen();
  assert.deepEqual(journal.get().quickChats, [chat]);
  assert.equal(journal.get().activeThreadId, 'first');
});

test('empty legacy topics retain their names on first send and closing the default keeps a valid journal', async t => {
  const j = openJournal(':memory:', { mode: 'demo', tutor: async ctx => demoTutor(ctx), friend: async () => '好的。' });
  t.after(() => j.close());
  await j.act({ id: randomUUID(), type: 'selectThread', threadId: 'first', quick: true });
  const closed = await j.act(closeChat('first'));
  assert.equal(closed.activeThreadId, 'first');
  assert.deepEqual(closed.quickChats, []);
  const threadId = randomUUID();
  await j.act({ id: threadId, type: 'newThread', title: 'Trains' });
  await j.act({ id: randomUUID(), type: 'selectThread', threadId, quick: true });
  await j.act(send(threadId, '在车站。'));
  assert.equal(j.getThread(threadId)?.title, 'Trains');
});
