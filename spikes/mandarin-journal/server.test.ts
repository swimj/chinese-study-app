import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createActivity } from './activity.ts';
import { actionSchema, openJournal } from './journal.ts';
import { catalogue, demoFriend, demoTutor } from './practice.ts';
import { upsertTarget } from './record.ts';
import { situations } from './situations/index.ts';
import { seedCatalogue, seedQueued } from './test/queued.ts';
import type { TurnContext } from './tutor.ts';
const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
/** Waits for background work, including cards prepared ahead in a practice session. */
async function settle(j: { busy(): boolean }) {
  for (let i = 0; i < 100 && j.busy(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(j.busy(), false, 'background work should finish');
}
test('a real journal carries chat into practice and retains the served exercise and outcome on reopen', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mandarin-journal-test-')),
    path = join(folder, 'journal.db');
  let j = openJournal(path, demo);
  try {
    const request = {
      id: randomUUID(),
      type: 'chat' as const,
      message: '在家容易 get distracted。',
      source: 'library',
    };
    await Promise.all([j.act(request), j.act(request)]);
    assert.equal(j.reconcileAndGet().chat.length, 2);
    await assert.rejects(j.act({ ...request, message: 'different' }), /different request/);
    await j.curate();
    const practice = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(practice.practice.card?.kind, 'open');
    const cardId = practice.practice.card!.id;
    await assert.rejects(j.act({ id: randomUUID(), type: 'next', cardId }), /Answer before/);
    await j.act({ id: randomUUID(), type: 'answer', cardId, answer: '我本来想整理照片，结果刷起视频来了。' });
    j.close();
    j = openJournal(path, demo);
    assert.equal(j.reconcileAndGet().practice.result?.correct, null);
    await settle(j);
    const next = await j.act({ id: randomUUID(), type: 'next', cardId });
    assert.equal(next.practice.done, false, 'the session goes on with a card prepared in the background');
    assert.ok(next.practice.card && next.practice.card.id !== cardId);
    await assert.rejects(j.act({ id: randomUUID(), type: 'answer', cardId, answer: '修复' }), /changed/);
  } finally {
    j.close();
    rmSync(folder, { recursive: true });
  }
});
test('chat streams provisional text, commits once, and replays only the receipt', async () => {
  let calls = 0;
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const j = openJournal(':memory:', {
    ...demo,
    friend: async (_ctx, onText) => {
      calls++;
      onText?.('先');
      if (calls === 1) throw new Error('stream interrupted');
      await waiting;
      onText?.('看看。');
      return '先看看。';
    },
  });
  try {
    const action = { id: randomUUID(), type: 'chat' as const, message: '你好', source: 'fixture' };
    const parts: string[] = [];
    await assert.rejects(j.act(action, text => parts.push(text)), /stream interrupted/);
    assert.deepEqual(parts, ['先']);
    assert.equal(j.reconcileAndGet().chat.length, 0);

    parts.length = 0;
    let started!: () => void;
    const firstText = new Promise<void>(resolve => { started = resolve; });
    const retry = j.act(action, text => { parts.push(text); started(); });
    await firstText;
    assert.deepEqual(parts, ['先']);
    assert.equal(j.reconcileAndGet().chat.length, 0);
    const replay = j.act(action, () => assert.fail('receipt replay must not emit draft text'));
    release();
    const [completed, recovered] = await Promise.all([retry, replay]);
    assert.deepEqual(parts, ['先', '看看。']);
    assert.equal(calls, 2);
    assert.deepEqual(completed.chat.map(m => m.text), ['你好', '先看看。']);
    assert.deepEqual(recovered.chat, completed.chat);
  } finally {
    j.close();
  }
});

test('stash and past mistakes use this learner’s own actions', async () => {
  const j = openJournal(':memory:', demo);
  try {
    const src = '散场以后 · 我本来只想出去透透气。';
    await j.act({
      id: randomUUID(),
      type: 'tutor',
      message: 'Please keep 分心 for later.',
      surface: 'read',
      source: src,
    });
    assert.equal(j.reconcileAndGet().saved[0].title, '分心');
    await settle(j);
    await j.curate();
    let s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(s.practice.card, null);
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    // The saved word is taught first, on a lesson card that asks nothing.
    assert.deepEqual([s.practice.card?.kind, s.practice.card?.prompt], ['lesson', '分心']);
    await j.act({ id: randomUUID(), type: 'next', cardId: s.practice.card!.id });
    // Its prepared recall follows any available spacers.
    for (let i = 0; i < 4; i++) {
      await settle(j);
      const other = j.reconcileAndGet().practice.card!;
      if (other.kind === 'recall') break;
      await j.act({ id: randomUUID(), type: 'answer', cardId: other.id, answer: '好的。' });
      await j.act({ id: randomUUID(), type: 'next', cardId: other.id });
    }
    const c = j.reconcileAndGet().practice.card!;
    assert.equal(c.kind, 'recall');
    await j.act({ id: randomUUID(), type: 'answer', cardId: c.id, answer: '放心' });
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(s.practice.card?.id, c.id);
    await j.act({ id: randomUUID(), type: 'answer', cardId: c.id, answer: '分心' });
    await j.act({ id: randomUUID(), type: 'next', cardId: c.id });
    s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    assert.equal(s.practice.card, null);
  } finally {
    j.close();
  }
});
test('failed tutor turn can retry without a partial message', async () => {
  let fails = true;
  const j = openJournal(':memory:', {
    ...demo,
    tutor: async (ctx) => {
      if (fails) throw Error('offline');
      return demoTutor(ctx);
    },
  });
  try {
    const a = {
      id: randomUUID(),
      type: 'tutor' as const,
      message: 'stash 透透气',
      surface: 'read',
      source: 'essay',
    };
    await assert.rejects(j.act(a), /offline/);
    assert.equal(j.reconcileAndGet().tutor.length, 0);
    fails = false;
    await j.act(a);
    await j.act(a);
    assert.equal(j.reconcileAndGet().saved.length, 1);
  } finally {
    j.close();
  }
});

test('a reflection belongs to one stretch and one thread across reopening and discussion', async () => {
  const inputs: TurnContext[] = [];
  const j = openJournal(':memory:', {
    ...demo,
    tutor: async (ctx) => {
      inputs.push(ctx);
      if (ctx.trigger !== 'reflect') return { reply: 'We can discuss that line.', action: null };
      const turn = ctx.reflectionTurns!.find((t) => t.role === 'user')!;
      return {
        reply: '',
        action: null,
        reflection: {
          overview: 'You described waiting for birds.',
          takeaways: [{ messageId: turn.id, quote: turn.text, text: 'Who is feeding whom?' }],
        },
      };
    },
  });
  try {
    const bird = await j.act({ id: randomUUID(), type: 'newThread', title: 'Birds' });
    const threadId = bird.activeThreadId;
    const send = (message: string) =>
      j.act({ id: randomUUID(), type: 'chat', source: 'Birds', message, threadId });
    const reflect = () => j.act({ id: randomUUID(), type: 'reflect', source: 'Birds', threadId });
    await send('等着鸟来喂');
    const first = (await reflect()).reflections[0];
    assert.equal((await reflect()).reflections[0].id, first.id);
    assert.equal(inputs.length, 1);
    await send('今天又去看鸟了。');
    await reflect();
    assert.deepEqual(
      inputs[1].reflectionTurns?.filter((t) => t.role === 'user').map((t) => t.text),
      ['今天又去看鸟了。'],
    );
    await j.act({ id: randomUUID(), type: 'newThread', title: 'Films' });
    assert.equal(j.reconcileAndGet().chat.length, 0);
    await assert.rejects(send('stale tab'), /conversation changed/);
    await j.act({
      id: randomUUID(),
      type: 'tutor',
      surface: 'chat',
      source: '等着鸟来喂',
      message: 'Why?',
      referenceId: first.id,
    });
    assert.deepEqual(JSON.parse(inputs.at(-1)!.source), {
      overview: 'You described waiting for birds.',
      takeaways: [{ quote: '等着鸟来喂', text: 'Who is feeding whom?' }],
      selected: '等着鸟来喂',
    });
    await j.act({ id: randomUUID(), type: 'selectThread', threadId });
    assert.equal(j.reconcileAndGet().chat.length, 4);
  } finally {
    j.close();
  }
});

test('the tutor can confirm a queued exercise, discuss its exact attempt and continue with fresh prompts', async () => {
  using db = new DatabaseSync(':memory:');
  let generated = 0;
  const inputs: TurnContext[] = [];
  const opener = {
    kind: 'open' as const, format: 'question' as const, title: 'Only at the café', rationale: 'Practice scope.',
    prompt: 'Where did you wait?', accepted: [], choices: [], answer: '只在门外等。',
    explanation: 'Limit the place.', source: '只是在等', sourceIsEncounter: true as const,
  };
  const j = openJournal(':memory:', {
    ...demo,
    tutor: async (ctx) => {
      inputs.push(ctx);
      if (ctx.trigger === 'answer')
        return { reply: '只放在地点前，很清楚。', observation: '只 limits the location here.', landed: true, action: null };
      if (ctx.message === 'Already queued?' || ctx.message === 'Why there?')
        return { reply: 'Yes.', action: null };
      if (ctx.trigger === 'ask') return { reply: '只 limits the location to outside the door.', action: null };
      assert.equal(ctx.trigger, 'practice');
      const prompt = '另一个朋友也在找你。你在哪儿等？ ' + ++generated;
      return {
        reply: 'Ready.',
        action: {
          kind: 'practice',
          title: 'Only at the café',
          detail: 'Practice scope.',
          exercise: {
            kind: 'open',
            format: 'question',
            prompt,
            accepted: [], choices: [],
            answer: '只在门外等。',
            explanation: 'Limit the place.',
          },
        },
      };
    },
  }, createActivity(db));
  try {
    const ask = (message: string, referenceId?: string) =>
      j.act({ id: randomUUID(), type: 'tutor', surface: 'home', source: '只是在等', message, referenceId });
    seedQueued(db, [opener]);
    await ask('How does 只 work in 我只在门外等？');
    const before = j.reconcileAndGet();
    await ask('Already queued?');
    assert.deepEqual(inputs.at(-1)?.lookupPractice?.().pending.map(({ title, prompt }) => ({ title, prompt })),
      [{ title: opener.title, prompt: opener.prompt }]);
    assert.deepEqual(j.reconcileAndGet().pending, before.pending);
    assert.deepEqual(j.reconcileAndGet().saved, before.saved);
    assert.deepEqual(j.reconcileAndGet().activity, before.activity);
    const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const cardId = start.practice.card!.id;
    assert.equal(generated, 0, 'a queued card opens the session without a model call');
    await settle(j);
    await j.curate();
    const prepared = db.prepare(`SELECT p.card FROM curation_preparations p
      JOIN curation_decisions d ON d.id=p.decision WHERE p.status='ready' ORDER BY d.rank`).all();
    assert.equal(prepared.length, 2, 'two cards are prepared ahead in the pool');
    assert.equal(j.reconcileAndGet().practice.card?.id, cardId, 'comparison leaves the queued opener alone');
    const finish = await j.act({ id: randomUUID(), type: 'answer', cardId, answer: '我只在咖啡店外面等。' });
    const attempt = finish.attempts.at(-1)!;
    assert.equal(finish.practice.result?.feedback, '只放在地点前，很清楚。');
    assert.equal(start.practice.card?.format, 'question');
    assert.equal(attempt.card.format, 'question');
    assert.equal(attempt.result.correct, null);
    assert.equal(attempt.result.landed, true);
    assert.equal(JSON.parse(inputs.find(ctx => ctx.trigger === 'answer')!.source).format, 'question');
    assert.equal(finish.tutor.at(-1)?.reference?.id, attempt.id);
    assert.equal(finish.tutor.filter((t) => t.text === attempt.result.feedback).length, 0);
    await ask('Why there?', attempt.id);
    assert.match(inputs.at(-1)!.source, /只放在地点前，很清楚/);
    const continued = await j.act({ id: randomUUID(), type: 'next', cardId });
    assert.match(continued.practice.card!.prompt, /你在哪儿等？/);
    assert.equal(continued.practice.card?.id, JSON.parse(String(prepared[0].card)).id);
    assert.ok(inputs.find((ctx) => ctx.trigger === 'practice')?.previousPrompts?.includes('Where did you wait?'));
    // Changing mode keeps unattempted generated cards.
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    const back = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(back.practice.card?.id, continued.practice.card?.id);
  } finally {
    j.close();
  }
});

test('opening or revisiting a reading supplies recent material to the tutor and practice', async () => {
  const inputs: TurnContext[] = [];
  const journal = openJournal(':memory:', {
    ...demo, tutor: async ctx => { inputs.push(ctx); return demoTutor(ctx); },
  });
  try {
    const docs: { id: string; full: string; source: string }[] = [];
    for (const title of ['一', '二', '三', '四', '五']) {
      const text = title.repeat(219) + '𠀀尾';
      const { documentId } = await journal.importFromExtension({
        sourceUrl: 'https://example.org/' + title, title, paragraphs: [{ text }, { text: '还有一段。' }],
      });
      docs.push({ id: documentId, full: title + ' · ' + text, source: title + ' · ' + title.repeat(219) + '𠀀…' });
    }
    for (const doc of [docs[0], docs[1], docs[2], docs[3], docs[0]]) {
      await journal.act({ id: randomUUID(), type: 'readingPosition', documentId: doc.id, paragraphId: 'p1' });
    }
    await journal.act({ id: randomUUID(), type: 'tutor', source: '', surface: 'home', message: 'What have I been reading?' });
    assert.deepEqual(situations.ask.buildInput(inputs[0]).recentReadings,
      [docs[0].source, docs[3].source, docs[2].source]);
    await journal.curate();
    const sources = inputs.filter(ctx => ctx.trigger === 'practice').map(ctx => {
      const { encounter } = situations.practiceGen.buildInput(ctx);
      if (ctx.openWriting?.material === 'none') return '';
      assert.ok(typeof encounter === 'string');
      return encounter;
    });
    for (const doc of docs.slice(0, 4)) assert.ok(sources.includes(doc.full));
    assert.ok(!sources.some(source => source.startsWith(docs[4].full)), 'the unopened reading stays out');
    await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.deepEqual(journal.reconcileAndGet().saved, []);
  } finally {
    journal.close();
  }
});

test('reading annotations survive a restart with a validated quote, position and tutor reference', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-reading-'));
  const path = join(folder, 'journal.db');
  let source = '';
  const backend = {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      source = ctx.source;
      return { reply: 'It gives the reason for stepping outside.', action: null };
    },
  };
  let j = openJournal(path, backend);
  try {
    const where = { documentId: 'after-the-show', paragraphId: 'street' };
    const a = {
      id: randomUUID(),
      type: 'annotate' as const,
      ...where,
      quote: '透透气',
      text: 'Is this also a change of scene?',
    };
    await assert.rejects(j.act({ ...a, quote: 'wrong paragraph' }), /selected text/);
    await j.act(a);
    await j.act(a);
    await j.act({ id: randomUUID(), type: 'readingPosition', ...where });
    j.close();
    j = openJournal(path, backend);
    const state = j.reconcileAndGet();
    assert.equal(state.reading.positions['after-the-show'], 'street');
    assert.equal(state.reading.annotations.length, 1);
    await j.act({
      id: randomUUID(),
      type: 'tutor',
      surface: 'read',
      source: '透透气',
      referenceId: 'after-the-show/street/' + a.id,
      message: 'What about this?',
    });
    assert.match(source, /我本来只想出去/);
    assert.match(source, /Is this also a change of scene/);
    assert.equal(j.reconcileAndGet().tutor.at(-1)?.reference?.kind, 'reading');
  } finally {
    j.close();
    rmSync(folder, { recursive: true });
  }
});

test('existing journals promote their original conversation and link prior feedback without losing attempts', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-legacy-'));
  const path = join(folder, 'journal.db');
  const legacy = new DatabaseSync(path);
  const card = {
    id: 'old-cafe',
    kind: 'open',
    prompt: 'Describe where you waited.',
    accepted: [], choices: [],
    answer: '只在外面等。',
    explanation: 'Placement',
  };
  const result = { correct: null, feedback: 'Your sentence limits the location.' };
  legacy.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)');
  legacy.prepare('INSERT INTO journal VALUES (1,0,?)').run(
    JSON.stringify({
      tutor: [{ role: 'assistant', text: result.feedback, source: JSON.stringify({ prompt: card.prompt }) }],
      chat: [
        { role: 'user', text: '我今天去看鸟了。' },
        { role: 'assistant', text: '看到什么鸟了？' },
      ],
      saved: [],
      learning: [],
      pending: [],
      attempts: [{ card, answer: '我只在外面等。', result }],
      practice: { started: true, mode: 'Daily mix', index: 0, cards: [card], result },
      lastPracticeContext: 'old',
      notice: '',
    }),
  );
  legacy.close();
  const j = openJournal(path, demo);
  try {
    const before = j.reconcileAndGet();
    assert.equal(before.threads[0].title, 'Birdwatching');
    assert.equal(before.chat[0].id, 'legacy-turn-0');
    assert.equal(before.tutor[0].reference?.id, before.attempts[0].id);
    await j.act({ id: randomUUID(), type: 'newThread', title: 'Gardening' });
    await j.act({ id: randomUUID(), type: 'selectThread', threadId: 'first' });
    assert.deepEqual(j.reconcileAndGet().attempts, before.attempts);
    // The answered card's feedback stays on its attempt; the sessionless deck itself is put away.
    assert.equal(j.reconcileAndGet().attempts[0].result.feedback, result.feedback);
    assert.equal(j.reconcileAndGet().attempts[0].card.format, undefined);
    assert.equal(j.reconcileAndGet().practice.card, null);
    assert.equal(j.reconcileAndGet().practice.result, null);
  } finally {
    j.close();
    rmSync(folder, { recursive: true });
  }
});

test('the learner can annotate across verbatim chat turns and continue the same discussion after switching conversations', async () => {
  const inputs: TurnContext[] = [];
  let unavailable = true;
  const journal = openJournal(':memory:', {
    ...demo,
    friend: async () => '鸟食在阳台上。',
    tutor: async (ctx) => {
      inputs.push(ctx);
      if (unavailable) throw new Error('offline');
      return demoTutor(ctx);
    },
  });
  try {
    const learner = '看🐦鸟食！';
    const chat = await journal.act({
      id: randomUUID(),
      type: 'chat',
      message: learner,
      source: 'Birdwatching',
    });
    const [user, friend] = chat.chat;
    const anchor = {
      surface: 'chat' as const,
      ownerId: 'first',
      startId: user.id,
      endId: friend.id,
      startOffset: 1,
      endOffset: 2,
      quote: '🐦鸟食！\n鸟食',
    };
    const make = {
      id: randomUUID(),
      type: 'annotationPost' as const,
      anchor,
      message: 'Both speakers used 鸟食.',
      askTutor: false,
    };
    for (const invalid of [
      { ...anchor, quote: '🐦鸟食！鸟食' },
      { ...anchor, startOffset: 2, quote: learner.slice(2) + '\n鸟食' },
      { ...anchor, startId: friend.id, endId: user.id },
      { ...anchor, ownerId: 'missing' },
      { ...anchor, endOffset: 2000 },
      { ...anchor, endId: 'missing' },
    ]) {
      await assert.rejects(journal.act({ ...make, anchor: invalid }), /source/);
    }
    await journal.act(make);
    const ask = {
      id: randomUUID(),
      type: 'annotationPost' as const,
      annotationId: make.id,
      message: 'Save 鸟食 for study.',
      askTutor: true,
    };
    await journal.act({ id: randomUUID(), type: 'newThread', title: 'Films' });
    assert.equal(inputs.length, 0);
    await assert.rejects(journal.act(ask), /offline/);
    assert.equal(journal.reconcileAndGet().annotationThreads[0].messages.length, 1);
    unavailable = false;
    await Promise.all([journal.act(ask), journal.act(ask)]);
    const ctx = inputs.findLast(input => input.trigger === 'ask')!;
    assert.equal(ctx.topic, 'Conversation');
    assert.equal(ctx.chatHistory[1].text, friend.text);
    assert.match(ctx.source, /Conversation partner: 鸟食在阳台上/);
    assert.match(ctx.source, /Both speakers used 鸟食/);
    assert.equal(ctx.annotations?.[0].quote, anchor.quote);
    const state = journal.reconcileAndGet();
    assert.deepEqual(
      state.annotationThreads.map((t) => t.anchor),
      [anchor],
    );
    assert.deepEqual(
      state.annotationThreads[0].messages.map((m) => m.role),
      ['user', 'user', 'assistant'],
    );
    assert.equal(state.saved[0].reference?.id, make.id);
    assert.equal(state.activity.filter((a) => a.reference?.id === make.id).length, 3);
    assert.deepEqual(state.tutor, []);
    assert.equal(state.chat.length, 0);
    assert.deepEqual(inputs.map(input => input.trigger), ['ask', 'ask', 'admit']);
    assert.equal(inputs.at(-1)?.admission?.explicit, true);
    const other = await journal.act({ id: randomUUID(), type: 'chat', message: '电影', source: '' });
    await assert.rejects(
      journal.act({ ...make, id: randomUUID(), anchor: { ...anchor, endId: other.chat[0].id } }),
      /source/,
    );
  } finally {
    journal.close();
  }
});

test('reading ranges preserve paragraph boundaries and the source of a repeated occurrence', async () => {
  const journal = openJournal(':memory:', demo);
  try {
    const doc = journal.reconcileAndGet().reading.documents[0];
    const [a, b, c] = journal.readingParagraphs(doc.id)!;
    const anchor = {
      surface: 'read' as const,
      ownerId: doc.id,
      startId: a.id,
      endId: c.id,
      startOffset: a.text.length - 5,
      endOffset: 6,
      quote: [a.text.slice(-5), b.text, c.text.slice(0, 6)].join('\n'),
    };
    const post = {
      id: randomUUID(),
      type: 'annotationPost' as const,
      askTutor: false,
      message: 'New paragraph',
      anchor,
    };
    const state = await journal.act(post);
    assert.deepEqual(state.annotationThreads[0].anchor, anchor);
    const second = b.text.lastIndexOf('我');
    assert.ok(second > b.text.indexOf('我'));
    const repeated = {
      ...anchor,
      startId: b.id,
      endId: b.id,
      startOffset: second,
      endOffset: second + 1,
      quote: '我',
    };
    await journal.act({ ...post, id: randomUUID(), anchor: repeated });
    assert.deepEqual(journal.reconcileAndGet().annotationThreads[1].anchor, repeated);
    await assert.rejects(
      journal.act({
        ...post,
        id: randomUUID(),
        anchor: { ...anchor, quote: anchor.quote.replace(b.text, '') },
      }),
      /match/,
    );
    await assert.rejects(
      journal.act({ ...post, id: randomUUID(), annotationId: post.id }),
      /existing annotation/,
    );
    await assert.rejects(
      journal.act({ ...post, id: randomUUID(), anchor: undefined, annotationId: 'gone' }),
      /unavailable/,
    );
  } finally {
    journal.close();
  }
});

test('reader captures save each exact occurrence once and reopen as a margin thread', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-capture-'));
  const path = join(folder, 'journal.db');
  const backend = { ...demo, tutor: async () => { throw Error('Unexpected tutor call'); } };
  let journal = openJournal(path, backend);
  try {
    const anchor = {
      surface: 'read' as const, ownerId: 'after-the-show', startId: 'street', endId: 'street',
      startOffset: 11, endOffset: 13, quote: '听着',
    };
    const capture = { id: randomUUID(), type: 'captureReading' as const, anchor };
    assert.equal(actionSchema.safeParse({ ...capture, anchor: { ...anchor, surface: 'chat' } }).success, false);
    await assert.rejects(journal.act({ ...capture, anchor: { ...anchor, quote: '听说' } }), /does not match/);
    await Promise.all([journal.act(capture), journal.act({ ...capture, id: randomUUID() })]);
    const second = { ...anchor, startOffset: anchor.startOffset + 2, endOffset: anchor.endOffset + 2 };
    const note = {
      id: randomUUID(), type: 'annotationPost' as const, anchor: second, message: 'The repeat', askTutor: false,
    };
    await journal.act(note);
    await journal.act({ ...capture, id: randomUUID(), anchor: second });
    journal.close();
    journal = openJournal(path, backend);
    const state = journal.reconcileAndGet();
    assert.deepEqual(state.annotationThreads.map(t => [t.id, t.anchor]), [[capture.id, anchor], [note.id, second]]);
    assert.ok(state.annotationThreads.every(t => t.capturedAt));
    assert.equal(state.activity.filter(entry => entry.reference?.id === capture.id).length, 1);
    assert.deepEqual(state.reading.annotations.map(n => n.text), ['', 'The repeat']);
    assert.deepEqual(state.annotationThreads[0].messages, []);
    assert.deepEqual([state.saved, state.tutor, state.wordIntakes], [[], [], []]);
    assert.equal(state.practice.card, null);
    const reply = await journal.act({
      id: randomUUID(), type: 'annotationPost', annotationId: capture.id, message: 'As I listened', askTutor: false,
    });
    assert.equal(reply.annotationThreads[0].messages[0].text, 'As I listened');
    assert.equal(reply.annotationThreads[0].capturedAt, state.annotationThreads[0].capturedAt);
  } finally {
    journal.close();
    rmSync(folder, { recursive: true });
  }
});

test('saving a passage with a freeform note retains its context for later practice', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-capture-notes-'));
  const path = join(folder, 'journal.db');
  const prompts: TurnContext[] = [];
  const backend = {
    ...demo,
    tutor: async (ctx: TurnContext) => { prompts.push(ctx); return demoTutor(ctx); },
  };
  let journal = openJournal(path, backend);
  try {
    const doc = journal.reconcileAndGet().reading.documents.find(doc => doc.id === 'after-the-show')!;
    const [opening, street] = journal.readingParagraphs(doc.id)!;
    const startOffset = opening.text.indexOf('旁边');
    const endOffset = street.text.indexOf('唱了起来') + '唱了起来'.length;
    const anchor = {
      surface: 'read' as const, ownerId: doc.id, startId: opening.id, endId: street.id, startOffset, endOffset,
      quote: opening.text.slice(startOffset) + '\n' + street.text.slice(0, endOffset),
    };
    const capture = {
      id: randomUUID(), type: 'captureReading' as const, anchor,
      note: 'I want to practice how 听着听着 leads into the next action.',
    };
    assert.equal(actionSchema.safeParse({ ...capture, note: '   ' }).success, false);
    assert.equal(actionSchema.safeParse({ ...capture, note: 'a'.repeat(1601) }).success, false);
    const first = await journal.act(capture);
    const another = { ...capture, id: randomUUID(), note: 'Use a different verb in the exercise.' };
    await Promise.all([journal.act(another), journal.act(another)]);
    await journal.act({ id: randomUUID(), type: 'captureReading', anchor });
    journal.close();
    journal = openJournal(path, backend);
    const state = await journal.act(capture);
    assert.equal(state.annotationThreads.length, 1);
    const [thread] = state.annotationThreads;
    assert.equal(thread.capturedAt, first.annotationThreads[0].capturedAt);
    assert.deepEqual(thread.anchor, anchor);
    assert.deepEqual(thread.messages.map(m => [m.role, m.text]), [['user', capture.note], ['user', another.note]]);
    assert.equal(state.reading.annotations[0].text, capture.note);
    assert.equal(state.activity.length, 2);
    assert.equal(prompts.length, 0);
    await journal.curate();
    const discussion = prompts.filter(ctx => ctx.trigger === 'practice' && ctx.source.includes('Selected text: ' + anchor.quote));
    assert.equal(discussion.length, 1);
    assert.ok(discussion[0].source.includes('Learner annotation: ' + capture.note));
    assert.ok(discussion[0].source.includes('Learner annotation: ' + another.note));
    const practice = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(practice.practice.card?.kind, 'open');
  } finally {
    journal.close();
    rmSync(folder, { recursive: true });
  }
});

test('old reading notes and reflection takeaways become stable, replyable threads without replaying history', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-annotations-'));
  const path = join(folder, 'journal.db');
  let journal = openJournal(path, demo);
  try {
    await journal.act({ id: randomUUID(), type: 'chat', source: '', message: '我等着鸟来喂。' });
    const reflected = await journal.act({ id: randomUUID(), type: 'reflect', source: '' });
    const ref = reflected.reflections[0];
    const original = reflected.annotationThreads.find((t) => t.id === ref.takeaways[0].annotationId)!;
    assert.equal(original.messages[0].role, 'assistant');
    assert.equal(original.anchor.quote, ref.takeaways[0].quote);
    journal.close();
    const db = new DatabaseSync(path);
    const snapshot = JSON.parse(String(db.prepare('SELECT body FROM journal WHERE id=1').get()!.body));
    delete snapshot.annotationThreads;
    delete snapshot.reflections[0].takeaways[0].annotationId;
    snapshot.reading.annotations = [
      {
        id: 'old-note',
        documentId: 'after-the-show',
        paragraphId: 'street',
        quote: '',
        text: 'Whole paragraph note.',
      },
    ];
    const oldActivity = {
      id: 'historic',
      at: '2026-10-01T00:00:00Z',
      text: 'Annotated 散场以后',
      source: '散场以后',
      reference: {
        kind: 'reading',
        id: 'after-the-show/street/old-note',
        label: '散场以后',
        quote: 'Whole paragraph note.',
      },
    };
    snapshot.activity.push(oldActivity);
    db.prepare('UPDATE journal SET body=?').run(JSON.stringify(snapshot));
    db.close();

    journal = openJournal(path, demo);
    const loaded = journal.reconcileAndGet();
    assert.deepEqual(journal.reconcileAndGet().annotationThreads, loaded.annotationThreads);
    assert.deepEqual(
      loaded.annotationThreads.find((t) => t.id === original.id),
      original,
    );
    assert.equal(
      loaded.annotationThreads.find((t) => t.id === 'old-note')?.anchor.quote,
      journal.readingParagraphs(loaded.reading.documents[1].id)![1].text,
    );
    assert.deepEqual(loaded.activity.at(-1), oldActivity);
    assert.equal(loaded.activity.length, reflected.activity.length + 1);
    for (const thread of loaded.annotationThreads) {
      await journal.act({
        id: randomUUID(),
        type: 'annotationPost',
        annotationId: thread.id,
        message: 'Following up.',
        askTutor: false,
      });
    }
    journal.close();
    journal = openJournal(path, demo);
    const after = journal.reconcileAndGet();
    assert.equal(after.reflections[0].takeaways[0].annotationId, original.id);
    assert.deepEqual(
      after.annotationThreads.map((t) => t.messages.length),
      [2, 2],
    );
    assert.equal(after.reading.annotations.length, 1);
    assert.equal(after.tutor.length, reflected.tutor.length);
    assert.deepEqual(
      (await journal.act({ id: randomUUID(), type: 'reflect', source: '' })).annotationThreads,
      after.annotationThreads,
    );
  } finally {
    journal.close();
    rmSync(folder, { recursive: true });
  }
});

test('a reflection with an invalid takeaway leaves the previous stretch available for a clean retry', async () => {
  let invalid = true;
  const journal = openJournal(':memory:', {
    ...demo,
    tutor: async (ctx) => {
      const [learner, friend] = ctx.reflectionTurns!;
      const takeaways = [{ messageId: learner.id, quote: learner.text, text: 'First observation.' }];
      if (invalid)
        takeaways.push({ messageId: friend.id, quote: friend.text, text: 'Misattributed observation.' });
      return { reply: 'Summary.', action: null, reflection: { overview: 'Summary.', takeaways } };
    },
  });
  try {
    await journal.act({ id: randomUUID(), type: 'chat', source: '', message: '图书馆' });
    const request = { id: randomUUID(), type: 'reflect' as const, source: '' };
    await assert.rejects(journal.act(request), /anchored/);
    const initial = journal.reconcileAndGet();
    assert.deepEqual(
      [initial.annotationThreads, initial.reflections, initial.activity, initial.tutor],
      [[], [], [], []],
    );
    invalid = false;
    await journal.act(request);
    const result = await journal.act(request);
    assert.equal(result.annotationThreads.length, 1);
    assert.equal(result.annotationThreads[0].id, result.reflections[0].takeaways[0].annotationId);
  } finally {
    journal.close();
  }
});

test('a tutor’s practice rationale stays with its card and never returns as learner evidence', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journal-rationale-'));
  const path = join(folder, 'journal.db');
  const rationale = 'The learner probably confuses scope words.';
  const inputs: TurnContext[] = [];
  let generated = 0;
  const backend = {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      inputs.push(ctx);
      if (ctx.trigger === 'answer') return { reply: 'Clear.', action: null };
      return {
        reply: 'Ready.',
        action: {
          kind: 'practice' as const,
          title: 'Only while waiting',
          detail: ctx.openWriting?.material === 'none' ? 'Private everyday draft.' : rationale,
          exercise: {
            kind: 'open' as const,
            format: 'express' as const,
            prompt: 'Say you are just waiting ' + ++generated,
            accepted: [], choices: [],
            answer: '我只是在等。',
            explanation: 'Limit the activity.',
          },
        },
      };
    },
  };
  const body = () => {
    const db = new DatabaseSync(path);
    const parsed = JSON.parse(String(db.prepare('SELECT body FROM journal').get()!.body));
    db.close();
    return parsed;
  };
  let j = openJournal(path, backend);
  try {
    await j.act({ id: randomUUID(), type: 'chat', source: '', message: '我只在等。' });
    seedQueued(path, [{
      kind: 'open', format: 'express', title: 'Only while waiting', rationale,
      prompt: 'Say you are just waiting ' + ++generated, accepted: [], choices: [], answer: '我只是在等。',
      explanation: 'Limit the activity.', source: '只是', sourceIsEncounter: true,
    }]);
    j.close();
    // An existing journal may still hold rationales copied by earlier versions.
    const legacy = body();
    legacy.learning = [{ text: 'Legacy rationale — an earlier guess.', source: '只是' }];
    const raw = new DatabaseSync(path);
    raw.prepare('UPDATE journal SET body=?').run(JSON.stringify(legacy));
    raw.close();
    j = openJournal(path, backend);
    await j.curate();
    const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const cardId = start.practice.card!.id;
    await j.act({ id: randomUUID(), type: 'answer', cardId, answer: '我只是在等。' });
    await settle(j);
    const continued = await j.act({ id: randomUUID(), type: 'next', cardId });
    assert.ok(continued.practice.card);
    assert.ok(inputs.some((ctx) => ctx.trigger === 'practice'));
    for (const ctx of inputs) {
      assert.doesNotMatch(JSON.stringify(ctx), /probably confuses|Legacy rationale/);
      const { preparationRetry, ...evidence } = ctx;
      assert.doesNotMatch(JSON.stringify(evidence), /Private everyday draft/);
      if (preparationRetry) {
        assert.equal(ctx.openWriting?.material, 'none');
        assert.match(JSON.stringify(preparationRetry.rejectedDraft), /Private everyday draft/);
      }
    }
    assert.equal('learning' in j.reconcileAndGet(), false);
    j.close();
    const stored = body();
    assert.deepEqual(stored.learning, legacy.learning);
    using history = new DatabaseSync(path, { readOnly: true });
    const attempt = history.prepare('SELECT body FROM practice_attempts ORDER BY rowid LIMIT 1').get()!;
    assert.equal(JSON.parse(String(attempt.body)).card.rationale, rationale);
    j = openJournal(path, backend);
  } finally {
    j.close();
    rmSync(folder, { recursive: true });
  }
});

test('a correct choice gives the expected form immediately and keeps the explanation available to Ask', async () => {
  using db = new DatabaseSync(':memory:');
  const calls: TurnContext[] = [];
  const j = openJournal(':memory:', {
    ...demo, tutor: async ctx => { calls.push(ctx); return demoTutor(ctx); },
  }, createActivity(db));
  try {
    seedCatalogue(db);
    const { practice } = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const card = catalogue[0]!;
    assert.equal(practice.card?.id, card.id);
    assert.equal(practice.card.kind, 'choice');
    await settle(j);
    calls.length = 0;
    const id = randomUUID();
    const answered = await j.act({ id, type: 'answer', cardId: card.id, answer: card.answer });
    assert.deepEqual(answered.practice.result, { correct: true, feedback: card.answer });
    assert.equal(calls.length, 0);
    await j.act({ id: randomUUID(), type: 'tutor', surface: 'practice', source: '', referenceId: id, message: 'Why does this fit?' });
    assert.equal(JSON.parse(calls.at(-1)!.source).explanation, card.explanation);
  } finally {
    j.close();
  }
});

test('a generated exercise matching a card from the replaced session is served, not reported as a failure', async () => {
  using db = new DatabaseSync(':memory:');
  const catalogueCard = { ...catalogue[0]!, prompt: catalogue[0]!.prompt.replace('＿＿', '____') };
  const j = openJournal(':memory:', {
    ...demo,
    tutor: async (ctx) => {
      if (ctx.trigger !== 'practice') return demoTutor(ctx);
      const { prompt, answer, explanation } = catalogueCard;
      return {
        reply: '修复 restores what was damaged.',
        action: {
          kind: 'practice',
          title: 'Restoring data',
          detail: 'Collocation.',
          exercise: { kind: 'recall', prompt, hint: 'restore', translation: 'Some data was damaged after the outage. The technicians are trying to restore it.', choices: [], answer, explanation, accepted: [] },
        },
      };
    },
  }, createActivity(db));
  try {
    seedCatalogue(db);
    db.prepare("UPDATE practice_state SET pending = json_set(pending, '$[0].prompt', ?)").run(catalogueCard.prompt);
    const starter = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(starter.practice.card?.id, catalogueCard.id);
    upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
    await j.curate();
    const next = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(next.notice, '');
    assert.equal(next.practice.card?.kind, 'recall');
    assert.equal(next.practice.card.prompt, catalogueCard.prompt);
    assert.notEqual(next.practice.card?.id, catalogueCard.id);
  } finally {
    j.close();
  }
});
