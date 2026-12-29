import assert from 'node:assert/strict';
import test from 'node:test';
import { journal, eventually } from './setup/journal.mjs';
import { read, send, texts } from './conversation.mjs';

test('overlapping chats stay separate when an older client resumes one and requests a reflection', async t => {
  const train = '我今天差点没赶上火车。';
  const answer = '怎么了？';
  const rain = '外面下雨了。';
  const second = '你带伞了吗？';
  const later = '我起晚了。';
  const last = '还好你赶上了！';
  const overview = 'You explained a close call on the way to the station.';
  const firstReply = Promise.withResolvers();
  const app = await journal(t, {
    chat: ({ message }) => ({ [train]: firstReply.promise, [rain]: second, [later]: last })[message],
    reflection: ({ reflectionTurns }) => ({ reflection: { overview, takeaways: [
      { messageId: reflectionTurns[0].id, quote: '差点没赶上', text: 'You caught the train, just barely.' },
    ] } }),
  });
  const initial = await app.state();
  const newChat = async () => {
    const action = { type: 'newThread', title: 'New chat', quick: true, id: crypto.randomUUID() };
    const state = await app.act(action);
    assert.ok(state.quickChats.some(chat => chat.id === action.id));
    return action.id;
  };
  const a = await newChat();
  const b = await newChat();
  const thread = id => app.json('/api/threads/' + encodeURIComponent(id));
  const quick = (threadId, message) => ({ type: 'chat', target: 'thread', threadId,
    message, source: 'New chat', expectedLastTurnId: null, id: crypto.randomUUID() });
  const start = quick(a, train);
  const original = await send(app, start);
  await eventually('first conversation to reach the model', () => app.calls('chat').length);
  // Headers are flushed before the action finishes. Hold the first reply until
  // its retry, a competing draft, and the other conversation are all in flight.
  const retry = await send(app, start);
  const stale = await send(app, quick(a, '过期的草稿'));
  const other = await send(app, quick(b, rain));
  assert.deepEqual((await thread(a)).turns, []);
  firstReply.resolve(answer);
  const one = await read(original);
  assert.equal(one.draft, answer);
  assert.equal((await read(retry)).draft, '');
  await read(stale, 409);
  assert.equal((await read(other)).draft, second);
  assert.equal(app.calls('chat').length, 2);
  assert.deepEqual(texts((await thread(a)).turns), [train, answer]);
  assert.deepEqual(texts((await thread(b)).turns), [rain, second]);
  const closed = await app.act({ type: 'closeQuickChat', threadId: a });
  assert.equal(closed.activeThreadId, initial.activeThreadId);
  assert.deepEqual(closed.chat, []);
  assert.deepEqual(closed.tutor, []);
  await app.restart();
  const home = await app.state();
  assert.deepEqual(home.quickChats.map(chat => chat.id), [b]);
  assert.equal(home.threads.find(thread => thread.id === a).title, train);
  const selected = await app.act({ type: 'selectThread', threadId: a });
  assert.deepEqual(texts(selected.chat), [train, answer]);
  const continued = await read(await send(app, { type: 'chat', message: later, threadId: a,
    source: train, expectedLastTurnId: selected.chat.at(-1).id }));
  const history = [train, answer, later, last];
  assert.deepEqual(texts(continued.state.chat), history);
  const { input } = app.calls('chat').at(-1);
  assert.equal(input.message, later);
  assert.deepEqual(texts(input.recentChatTurns), [train, answer]);
  assert.ok(!JSON.stringify(input).includes(rain));
  const reflect = { type: 'reflect', source: train, threadId: a };
  const reflected = await app.act(reflect);
  assert.deepEqual(texts(app.calls('reflection')[0].input.reflectionTurns), history);
  assert.equal(reflected.tutor.at(-1).text, overview);
  assert.equal(reflected.tutor.at(-1).reference.threadId, a);
  await app.restart();
  const again = await app.act(reflect);
  assert.equal(app.calls('reflection').length, 1);
  assert.equal(again.reflections.length, 1);
  assert.equal(again.reflections[0].takeaways[0].quote, '差点没赶上');
  assert.deepEqual(texts(again.chat), history);
  assert.deepEqual(texts((await thread(b)).turns), [rain, second]);
  assert.deepEqual(again.quickChats.map(chat => chat.id), [b]);
});

test('a chat notice reads only the learner’s own lines and a later reflection still sees both speakers', async t => {
  const typed = '昨天再下雨了。';
  const copied = '老师发来的天气预报。';
  const app = await journal(t, {
    chat: '今天呢？',
    points: { points: [{ turn: 1, evidence: '昨天再下雨了', flawedForm: '再', form: '又', kind: 'word',
      gloss: 'again', note: 'The rain had already returned.' }] },
    reflection: ({ reflectionTurns }) => ({ reflection: { overview: 'Rain again.', takeaways: [
      { messageId: reflectionTurns[0].id, quote: typed, text: 'Use 又 for a completed repetition.' },
    ] } }),
  });
  const post = message => ({ type: 'chat', source: '', message });
  await app.act(post(typed));
  const before = await app.act({ ...post(copied + '今天也一样。'), pasted: [[0, copied.length]] });
  assert.equal(app.calls('points').length, 0);
  await app.at('2026-02-10T15:05:01Z');
  await app.restart();
  assert.deepEqual((await app.state()).chat, before.chat);
  await eventually('one check on the quiet stretch', () => app.calls('points').length);
  assert.deepEqual(app.calls('points')[0].input, { turns: [
    { turn: 1, learner: [typed] }, { turn: 2, learner: ['今天也一样。'], partner: '今天呢？' },
  ] });
  const review = await app.act({ type: 'reflect', source: '' });
  assert.equal(review.reflections[0].takeaways[0].quote, typed);
  assert.deepEqual(texts(app.calls('reflection')[0].input.reflectionTurns), texts(before.chat));
  await app.restart();
  assert.deepEqual((await app.state()).chat, before.chat);
  assert.equal(app.calls('points').length, 1);
  assert.equal(app.calls('notice').length, 0);
});
