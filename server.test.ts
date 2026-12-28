import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createActivity } from './src/activity/activity.ts';
import { actionSchema, openJournal } from './journal.ts';
import { catalogue, demoFriend, demoTutor } from './src/practice/practice.ts';
import { upsertTarget } from './src/storage/record.ts';
import { seedFinishedSession, seedCatalogue, seedQueued } from './test/queued.ts';
import type { TurnContext } from './src/tutor/tutor.ts';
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
    assert.equal(j.get().chat.length, 0);

    parts.length = 0;
    let started!: () => void;
    const firstText = new Promise<void>(resolve => { started = resolve; });
    const retry = j.act(action, text => { parts.push(text); started(); });
    await firstText;
    assert.deepEqual(parts, ['先']);
    assert.equal(j.get().chat.length, 0);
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

test('a saved word leads to a lesson, a recall and a retry after a miss', async () => {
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
    assert.equal(j.get().saved[0].title, '分心');
    await settle(j);
    await j.curate();
    const s = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    // The saved word is taught first, on a lesson card that asks nothing.
    assert.deepEqual([s.practice.card?.kind, s.practice.card?.prompt], ['lesson', '分心']);
    await j.act({ id: randomUUID(), type: 'next', cardId: s.practice.card!.id });
    // Its prepared recall follows any available spacers.
    for (let i = 0; i < 4; i++) {
      await settle(j);
      const other = j.get().practice.card!;
      if (other.kind === 'recall') break;
      await j.act({ id: randomUUID(), type: 'answer', cardId: other.id, answer: '好的。' });
      await j.act({ id: randomUUID(), type: 'next', cardId: other.id });
    }
    const c = j.get().practice.card!;
    assert.equal(c.kind, 'recall');
    await j.act({ id: randomUUID(), type: 'answer', cardId: c.id, answer: '放心' });
    await settle(j);
    const retry = await j.act({ id: randomUUID(), type: 'wrapPractice', sessionId: s.practice.session!.id });
    assert.equal(retry.practice.card?.kind, 'recall');
    const corrected = await j.act({ id: randomUUID(), type: 'answer', cardId: retry.practice.card.id, answer: '分心' });
    assert.equal(corrected.practice.result?.correct, true);
    assert.deepEqual(corrected.attempts.slice(-2).map(a => a.result.correct), [false, true]);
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
    assert.equal(j.get().tutor.length, 0);
    fails = false;
    await j.act(a);
    await j.act(a);
    assert.equal(j.get().saved.length, 1);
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
    assert.equal(j.get().chat.length, 0);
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
    assert.equal(j.get().chat.length, 4);
  } finally {
    j.close();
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
    const state = j.get();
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
    assert.equal(j.get().tutor.at(-1)?.reference?.kind, 'reading');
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
    const before = j.get();
    assert.equal(before.threads[0].title, 'Birdwatching');
    assert.equal(before.chat[0].id, 'legacy-turn-0');
    assert.equal(before.tutor[0].reference?.id, before.attempts[0].id);
    await j.act({ id: randomUUID(), type: 'newThread', title: 'Gardening' });
    await j.act({ id: randomUUID(), type: 'selectThread', threadId: 'first' });
    assert.deepEqual(j.get().attempts, before.attempts);
    // The answered card's feedback stays on its attempt; the sessionless deck itself is put away.
    assert.equal(j.get().attempts[0].result.feedback, result.feedback);
    assert.equal(j.get().attempts[0].card.format, undefined);
    assert.equal(j.get().practice.card, null);
    assert.equal(j.get().practice.result, null);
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
    assert.equal(journal.get().annotationThreads[0].messages.length, 1);
    unavailable = false;
    await Promise.all([journal.act(ask), journal.act(ask)]);
    const ctx = inputs.findLast(input => input.trigger === 'ask')!;
    assert.equal(ctx.topic, 'Conversation');
    assert.equal(ctx.chatHistory[1].text, friend.text);
    assert.match(ctx.source, /Conversation partner: 鸟食在阳台上/);
    assert.match(ctx.source, /Both speakers used 鸟食/);
    assert.equal(ctx.annotations?.[0].quote, anchor.quote);
    const state = journal.get();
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
    const doc = journal.get().reading.documents[0];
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
    assert.deepEqual(journal.get().annotationThreads[1].anchor, repeated);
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
    const state = journal.get();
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
    const loaded = journal.get();
    assert.deepEqual(journal.get().annotationThreads, loaded.annotationThreads);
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
    const after = journal.get();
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
    const initial = journal.get();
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
  const backend = {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      inputs.push(ctx);
      if (ctx.trigger === 'practice' && !ctx.preparationRetry) return {
        reply: '', action: { kind: 'practice' as const, title: 'Wrong target', detail: 'Private rejected rationale.',
          exercise: { kind: 'recall' as const, prompt: 'Repair a machine.', choices: [], accepted: [],
            answer: '修理', explanation: 'Fix a device.' } },
      };
      return demoTutor(ctx);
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
      kind: 'recall', title: 'Only while waiting', rationale,
      prompt: 'Only, merely.', accepted: [], choices: [], answer: '只是',
      explanation: 'Limit the activity.', source: '只是', sourceIsEncounter: true,
    }]);
    j.close();
    // An existing journal may still hold rationales copied by earlier versions.
    const legacy = body();
    legacy.learning = [{ text: 'Legacy rationale — an earlier guess.', source: '只是' }];
    const raw = new DatabaseSync(path);
    raw.prepare('UPDATE journal SET body=?').run(JSON.stringify(legacy));
    upsertTarget(raw, { form: '修复', origin: 'noticed', gloss: 'Restore.', at: new Date().toISOString() });
    raw.close();
    j = openJournal(path, backend);
    await j.curate();
    const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const cardId = start.practice.card!.id;
    await j.act({ id: randomUUID(), type: 'answer', cardId, answer: '只是' });
    await settle(j);
    const continued = await j.act({ id: randomUUID(), type: 'next', cardId });
    assert.ok(continued.practice.card);
    const retry = inputs.find(ctx => ctx.trigger === 'practice' && ctx.preparationRetry);
    assert.match(JSON.stringify(retry?.preparationRetry?.rejectedDraft), /Private rejected rationale/);
    for (const { preparationRetry, ...evidence } of inputs) {
      assert.doesNotMatch(JSON.stringify(evidence), /probably confuses|Legacy rationale|Private rejected rationale/);
    }
    assert.equal('learning' in j.get(), false);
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
    seedFinishedSession(db);
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    upsertTarget(db, { form: '修复', origin: 'noticed', at: new Date().toISOString() });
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
