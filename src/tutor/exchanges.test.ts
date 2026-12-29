import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { initial, openJournal } from '../journal.ts';
import { demoTutor } from '../practice/practice.ts';
import { appendEvent } from '../storage/record.ts';
import { exchangeHistory } from './exchanges.ts';

const start = '2026-01-08T00:00:00.000Z';
const at = (minutes: number) => new Date(Date.parse(start) + minutes * 60_000).toISOString();
const turn = (id: string, minutes: number) => ({ id, role: 'user' as const, text: id, at: at(minutes) });

test('each Stash starts an exchange, About changes it and a late clarification returns to its original', () => {
  const s = initial();
  s.tutor = [
    { ...turn('use 要?', 0), captureKind: 'question' },
    { ...turn('this sign?', 1), captureKind: 'anything' },
    { role: 'assistant', text: 'Which part?', captureQuestionId: 'this sign?' },
    { ...turn('polite?', 2), sourceLabel: 'A note' },
    turn('or abrupt?', 3),
    { ...turn('which tone?', 4), sourceLabel: 'A note' },
    { ...turn('try again?', 5), sourceLabel: 'Another note' },
    { ...turn('the second line', 1440), captureOriginId: 'this sign?' },
    turn('and the third?', 1441),
    { ...turn('photo', 1442), text: '', captureKind: 'photo', captureIntent: 'sense', sourceLabel: 'Help me make sense of this' },
  ];
  const history = exchangeHistory(s, new Map());
  assert.deepEqual(history.tutorParents, {
    'or abrupt?': 'polite?', 'which tone?': 'polite?',
    'the second line': 'this sign?', 'and the third?': 'this sign?',
  });
  assert.deepEqual(history.historyExchanges, [
    { id: 'use 要?', text: 'use 要?', at: start, more: 0 },
    { id: 'this sign?', text: 'this sign?', at: at(1), more: 2 },
    { id: 'polite?', text: 'polite?', at: at(2), more: 2 },
    { id: 'try again?', text: 'try again?', at: at(5), more: 0 },
    { id: 'photo', text: 'Help me make sense of this', at: at(1442), more: 0 },
  ]);
});

test('History keeps the opening photo, its selection and the learner’s custom question', () => {
  const s = initial();
  const attachmentId = 'a'.repeat(64);
  const focus = { x: 0.1, y: 0.2, width: 0.4, height: 0.3 };
  s.tutor = [
    { ...turn('at the station', 0), captureKind: 'photo', captureIntent: 'custom',
      sourceLabel: 'Which exit?', attachmentId, focus },
    { ...turn('another photo', 1), attachmentId: 'b'.repeat(64) },
  ];
  s.threads = [{ id: 'chat', title: 'Trip', turns: [
    turn('tickets', 2), { ...turn('map', 3), attachmentId }, { ...turn('where?', 190), attachmentId },
  ] }];
  assert.deepEqual(exchangeHistory(s, new Map()).historyExchanges, [
    { id: 'at the station', text: 'Which exit?', at: start, more: 1, attachmentId, focus },
    { id: 'tickets', threadId: 'chat', text: 'tickets', at: at(2), more: 1 },
    { id: 'where?', threadId: 'chat', text: 'where?', at: at(190), more: 0, attachmentId },
  ]);
});

test('a closed chat stays addressable, splitting after three quiet hours, with no transcript in Home', () => {
  const s = initial();
  s.threads.push({ id: 'quick', title: 'Trains', hiddenFromBar: true, quickChatAt: start, turns: [
    turn('你好。', 0), { id: 'answer', role: 'assistant', text: 'Reply' },
    turn('which train?', 179), turn('and when?', 358), turn('new question', 538),
  ] });
  s.threads[0].turns.push(turn('👋'.repeat(1000), 0));
  const rows = () => exchangeHistory(s, new Map()).historyExchanges;
  const [first, ...quick] = rows();
  assert.equal(first.text, '👋'.repeat(199) + '…');
  assert.deepEqual(quick, [
    { id: '你好。', threadId: 'quick', at: start, text: '你好。', more: 2 },
    { id: 'new question', threadId: 'quick', at: at(538), text: 'new question', more: 0 },
  ]);
  s.board.archivedGroups.push('chat:quick');
  assert.deepEqual(rows(), [first, ...quick]);
  assert.deepEqual(exchangeHistory(s, new Map()).chatParents, { 'which train?': '你好。', 'and when?': '你好。' });
  s.board.deletedGroups.push('chat:quick');
  s.board.deletedPieces.push({ kind: 'line', pieceId: first.id, actionId: 'deleted' });
  assert.deepEqual(rows(), []);
  assert.deepEqual(exchangeHistory(s, new Map()).chatParents, {});
});

test('reopening reads existing same-ID events, never dates converted messages or repeats questions from Read', t => {
  const dir = mkdtempSync(join(tmpdir(), 'history-'));
  const path = join(dir, 'fixture.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const backend = { mode: 'demo' as const, tutor: async () => assert.fail(), friend: async () => assert.fail() };
  openJournal(path, backend).close();
  const db = new DatabaseSync(path);
  try {
    const user = (id: string) => ({ id, text: id, role: 'user' });
    const tutor = [user('converted'), user('question'), user('in reading'), user('missing')];
    const threads = [{ id: 'first', title: 'Conversation', turns: [user('chat'), user('old')] }];
    db.prepare("UPDATE journal SET body=json_set(body, '$.tutor', json(?), '$.threads', json(?))")
      .run(JSON.stringify(tutor), JSON.stringify(threads));
    appendEvent(db, { id: 'history-ask-0', at: null, kind: 'ask', surface: 'tutor', text: 'converted' });
    appendEvent(db, { id: 'question', at: start, kind: 'ask', surface: 'home', text: 'question' });
    appendEvent(db, { id: 'in reading', at: at(1), kind: 'ask', surface: 'read', text: 'in reading' });
    appendEvent(db, { id: 'chat', at: at(2), kind: 'chat', surface: 'chat', text: 'chat', ref: 'first' });
    appendEvent(db, { id: 'history-chat-old', at: null, kind: 'chat', surface: 'chat', text: 'old', ref: 'first' });
  } finally { db.close(); }
  const j = openJournal(path, backend);
  try {
    const state = j.get();
    assert.deepEqual(state.historyExchanges, [
      { id: 'question', text: 'question', more: 0, at: start },
      { id: 'chat', text: 'chat', threadId: 'first', more: 0, at: at(2) },
    ]);
    assert.deepEqual(state.undatedQuestions, { tutor: true, chat: true });
    assert.deepEqual(j.getForAttempt().historyExchanges, state.historyExchanges);
    assert.equal(state.chat.length, 2);
    assert.equal(state.tutor.length, 4);
  } finally { j.close(); }
});

test('a typed reply to a word clarification gets a date and the finished save replaces the exchange', async t => {
  const j = openJournal(':memory:', { mode: 'demo', tutor: async ctx => demoTutor(ctx), friend: async () => assert.fail() });
  t.after(() => j.close());
  const id = randomUUID();
  await j.act({ type: 'capture', captureKind: 'word', id, text: '蜘' });
  await t.waitFor(() => assert.equal(j.get().wordIntakes[0].status, 'clarify'));
  const [original] = j.get().historyExchanges;
  assert.equal(original.id, id);
  const reply = await j.act({ id: randomUUID(), type: 'tutor', message: '蜘蛛, and save it', surface: 'home',
    source: '蜘', wordReplyTo: { intakeId: id, requestId: id } });
  assert.ok(Date.parse(reply.tutor.at(-1)!.at!));
  assert.deepEqual(reply.historyExchanges, [{ ...original, more: 1 }]);
  await t.waitFor(() => assert.equal(j.get().wordIntakes[0].status, 'ready'));
  assert.deepEqual(j.get().historyExchanges, []);
  assert.equal(j.get().saved[0].title, '蜘蛛');
});

test('every earlier chat is reachable without promoting the archive or recording another exchange', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-reachability-'));
  const path = join(dir, 'fixture.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const backend = { mode: 'demo' as const, tutor: async () => assert.fail(), friend: async () => assert.fail() };
  openJournal(path, backend).close();
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  const old = (id: string) => ({ id, text: id, role: 'user' });
  const threads = [
    { id: 'first', title: 'Shopping', turns: [turn('a', 0), { id: 'reply', role: 'assistant', text: '好' }] },
    { id: 'topic', title: 'Trains', turns: [old('old'), old('older')] },
    { id: 'mixed', title: 'Films', turns: [old('undated'), turn('dated', 1)] },
    { id: 'read', title: 'Trip', source: 'doc', turns: [old('reading')] },
    { id: 'closed', title: 'Music', quickChatAt: start, hiddenFromBar: true, turns: [turn('song', 2)] },
    { id: 'open', title: 'Cooking', quickChatAt: start, turns: [turn('recipe', 3)] },
    { id: 'partner', title: 'Hi', turns: [{ id: 'greeting', role: 'assistant', text: '你好' }] },
    { id: 'gone', title: 'Deleted', quickChatAt: start, turns: [old('hidden'), turn('deleted', 4)] },
    { id: 'empty', title: 'Empty', turns: [] },
  ];
  const reviews = [{ id: 'review', overview: 'At the market', threadId: 'first', end: 2, takeaways: [] }];
  db.prepare(`UPDATE journal SET body=json_set(body, '$.threads', json(?), '$.reflections', json(?),
    '$.board.deletedGroups',json('["chat:gone"]'))`).run(JSON.stringify(threads), JSON.stringify(reviews));
  const evidence = () => db.prepare(`SELECT json_extract(body, '$.threads', '$.reflections') as records,
    (select count(*) from events) as events FROM journal`).get();
  const before = evidence();
  const j = openJournal(path, backend);
  t.after(() => j.close());
  const state = j.get();
  assert.deepEqual(evidence(), before);
  assert.deepEqual(state.quickChats.map(c => c.id), ['open']);
  assert.deepEqual(state.undatedChatIds, ['topic', 'mixed', 'read', 'partner']);
  assert.deepEqual(state.historyExchanges.map(e => e.threadId), ['first', 'mixed', 'closed', 'open']);
  const reachable = new Set([...state.quickChats.map(c => c.id), ...state.undatedChatIds, ...state.historyExchanges.map(e => e.threadId)]);
  assert.deepEqual(reachable, new Set(threads.filter(c => c.id !== 'gone' && c.turns.length).map(c => c.id)));
  const open = (target: { threadId: string } | { messageId: string }) =>
    j.act({ type: 'selectThread', id: randomUUID(), quick: true, ...target });
  await assert.rejects(j.act({ type: 'chat', id: randomUUID(), target: 'thread', threadId: 'gone',
    expectedLastTurnId: 'deleted', message: 'stale client', source: '' }), /unavailable/);
  assert.ok(!state.threads.some(t => t.id === 'gone'));
  await assert.rejects(open({ messageId: 'deleted' }), /could not be found/);
  await assert.rejects(open({ threadId: 'gone' }), /unavailable/);
  for (const threadId of reachable) {
    assert.ok(threadId);
    const opened = await open({ threadId });
    assert.equal(opened.selectedThreadId, threadId);
    assert.ok(opened.quickChats.some(c => c.id === threadId));
    await j.act({ type: 'closeQuickChat', id: randomUUID(), threadId });
    assert.deepEqual(j.getThread(threadId)?.turns, threads.find(c => c.id === threadId)?.turns);
  }
  assert.equal((await open({ messageId: 'reply' })).selectedThreadId, 'first');
  const after = j.get();
  assert.deepEqual(after.historyExchanges, state.historyExchanges);
  assert.deepEqual(after.reflections, reviews);
  assert.deepEqual(after.practice, state.practice);
  assert.deepEqual(after.threads, state.threads);
  assert.equal(evidence()?.events, before?.events);
});
