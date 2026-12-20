import './test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createActivity } from './activity.ts';
import { actionSchema, openJournal } from './journal.ts';
import { demoTutor } from './practice.ts';
import { situations } from './situations/index.ts';
import { seedQueued } from './test/queued.ts';
import type { TurnContext } from './tutor.ts';
import { demo, idle } from './test/curation.ts';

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
    assert.equal(j.get().chat.length, 2);
    await assert.rejects(j.act({ ...request, message: 'different' }), /different request/);
    await j.curate();
    const practice = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(practice.practice.card?.kind, 'open');
    const cardId = practice.practice.card!.id;
    await assert.rejects(j.act({ id: randomUUID(), type: 'next', cardId }), /Answer before/);
    await j.act({ id: randomUUID(), type: 'answer', cardId, answer: '我本来想整理照片，结果刷起视频来了。' });
    j.close();
    j = openJournal(path, demo);
    assert.equal(j.get().practice.result?.correct, null);
    await idle(j);
    const next = await j.act({ id: randomUUID(), type: 'next', cardId });
    assert.equal(next.practice.done, false, 'the session goes on with a card prepared in the background');
    assert.ok(next.practice.card && next.practice.card.id !== cardId);
    await assert.rejects(j.act({ id: randomUUID(), type: 'answer', cardId, answer: '修复' }), /changed/);
  } finally {
    j.close();
    rmSync(folder, { recursive: true });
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
    const before = j.get();
    await ask('Already queued?');
    assert.deepEqual(inputs.at(-1)?.lookupPractice?.().pending.map(({ title, prompt }) => ({ title, prompt })),
      [{ title: opener.title, prompt: opener.prompt }]);
    assert.deepEqual(j.get().pending, before.pending);
    assert.deepEqual(j.get().saved, before.saved);
    assert.deepEqual(j.get().activity, before.activity);
    const start = await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const cardId = start.practice.card!.id;
    assert.equal(generated, 0, 'a queued card opens the session without a model call');
    await idle(j);
    await j.curate();
    const prepared = db.prepare(`SELECT p.card FROM curation_preparations p
      JOIN curation_decisions d ON d.id=p.decision WHERE p.status='ready' ORDER BY d.rank`).all();
    assert.equal(prepared.length, 2, 'two cards are prepared ahead in the pool');
    assert.equal(j.get().practice.card?.id, cardId, 'comparison leaves the queued opener alone');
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
    assert.deepEqual(journal.get().saved, []);
  } finally {
    journal.close();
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
    const doc = journal.get().reading.documents.find(doc => doc.id === 'after-the-show')!;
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
