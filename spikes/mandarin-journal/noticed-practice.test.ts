import './test/enable-open-writing.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promptVersions } from './situations/index.ts';
import { checkWriting } from './test/card-writing.ts';
import { openJournal } from './journal.ts';
import { catalogue, demoFriend, demoTutor } from './practice.ts';
import { addJudgment, appendEvent, eventById, events, targetByForm } from './record.ts';
import { RECALL_GAP } from './session.ts';
import type { TurnContext } from './tutor.ts';
import { createActivity } from './activity.ts';
import { seedQueued } from './test/queued.ts';

const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};

async function settle(journal: ReturnType<typeof openJournal>) {
  for (let i = 0; i < 150 && journal.busy(); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(journal.busy(), false, 'journal workers finished');
}

test('one correction in a Talk reflection teaches the learner’s line before a spaced recall in a fresh situation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-noticed-correction-'));
  const path = join(dir, 'journal.db');
  const calls: TurnContext[] = [];
  let journal = openJournal(path, { ...demo, async tutor(ctx) {
    if (ctx.correctionLesson) calls.push(ctx);
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    await settle(journal); // Finish startup before building the comparison pool.
    const line = '下乡这个事情并不能看待得那么绝对。';
    const construction = '把…看得太绝对';
    // Other lines test which line the lesson quotes.
    for (const message of ['窗台上搁着半杯茶。', '门口挂着一桶伞，上面写着“没带伞就拿一把”。', line]) {
      await journal.act({ id: randomUUID(), type: 'chat', source: '《芳华》', message });
    }
    const reflected = await journal.act({ id: randomUUID(), type: 'reflect', source: '《芳华》' });
    await settle(journal);
    const eventId = reflected.reflections.at(-1)!.id;
    assert.ok(eventById(db, eventId)?.text.endsWith('\n' + line));
    const correction = targetByForm(db, construction)?.correction;
    assert.ok(correction);
    assert.equal(correction.eventId, eventId);
    assert.equal(correction.line, line);
    assert.equal(correction.flawedForm, '看待得那么绝对');
    assert.equal(correction.form, construction);
    assert.ok(correction.relatedForms.includes('看待'));
    assert.deepEqual(targetByForm(db, '看待')?.correction, correction);

    await journal.curate();
    const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const lesson = opened.practice.card!;
    assert.equal(lesson.kind, 'lesson');
    const written = checkWriting(path, lesson.id, promptVersions.correctionLesson);
    assert.ok(calls[0].writer?.focus);
    assert.equal(calls[0].correctionLesson?.line, line);
    assert.equal(calls[0].correctionLesson?.note, correction.note);
    assert.deepEqual(calls[0].correctionLesson?.relatedForms, correction.relatedForms);
    assert.equal(db.prepare("SELECT card->>'source' AS source FROM curation_preparations WHERE card->>'id'=?").get(lesson.id)?.source, line);
    const teaching = lesson.teaching!.flatMap(beat => beat.parts.map(part => part.text)).join('\n');
    const openingBeat = lesson.teaching![0].parts.map(part => part.text).join(' ');
    assert.match(openingBeat, /看待得那么绝对/);
    assert.match(openingBeat, /sent down.*nuanced judgment/i);
    assert.match(teaching, /after 把.*看得太绝对/);
    assert.match(teaching, /what view someone takes/i);
    assert.match(teaching, /你怎么看待下乡这件事？/);
    assert.match(teaching, /我觉得不能把下乡这件事看得太绝对/);
    seedQueued(path, catalogue.slice(0, RECALL_GAP));
    const lessonEventId = randomUUID();
    await journal.act({ id: lessonEventId, type: 'next', cardId: lesson.id });
    await settle(journal);
    const recordedLesson = eventById(db, lessonEventId)!;
    assert.equal(recordedLesson.kind, 'lesson');
    assert.deepEqual(recordedLesson.context.correction, correction);

    // Closing the app after reading the lesson must preserve both the gap and the attribution.
    journal.close();
    journal = openJournal(path, demo);
    for (let i = 0; i < RECALL_GAP; i++) {
      await settle(journal);
      const other = journal.get().practice.card!;
      assert.equal(other.kind, 'choice', 'an unrelated choice fills this slot');
      assert.doesNotMatch(other.prompt, /看待|绝对/);
      await journal.act({ id: randomUUID(), type: 'answer', cardId: other.id, answer: catalogue[i].answer });
      if (i === RECALL_GAP - 1) {
        const wrap = await journal.act({ id: randomUUID(), type: 'wrapPractice', sessionId: opened.practice.session!.id });
        assert.equal(wrap.practice.session?.wrappingUp, true, 'the newly due correction keeps its place in wrap-up');
      } else await journal.act({ id: randomUUID(), type: 'next', cardId: other.id });
    }
    await settle(journal);
    const recall = journal.get().practice.card!;
    assert.equal(recall.kind, 'recall');
    checkWriting(path, recall.id, promptVersions.correctionLesson, written);
    assert.match(recall.prompt, /孩子该不该用手机？我觉得不能____，还得看孩子多大。/);
    assert.doesNotMatch(recall.prompt, /下乡|看待|太绝对/);
    const attemptId = randomUUID();
    const answered = await journal.act({ id: attemptId, type: 'answer', cardId: recall.id, answer: '把这件事看得太绝对' });
    assert.equal(answered.practice.result?.correct, true);
    checkWriting(path, attemptId, promptVersions.correctionLesson, written);
    assert.equal(answered.attempts.at(-1)?.card.source, line);
    const answer = eventById(db, attemptId)!;
    assert.deepEqual(answer.targets, [construction]);
    assert.deepEqual(answer.context.correction, correction);
    assert.equal(answer.context.followUpTo, lesson.id);
    assert.equal(events(db).filter(event => event.kind === 'lesson').length, 1);
    const end = await journal.act({ id: randomUUID(), type: 'next', cardId: recall.id });
    assert.ok(end.practice.session?.ended);
  } finally {
    db.close();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an ordinary reach in learner writing still takes its usual practice route', async () => {
  const journal = openJournal(':memory:', demo);
  try {
    await settle(journal);
    await journal.act({ id: randomUUID(), type: 'chat', message: '我在图书馆老是 get distracted。', source: '' });
    await journal.act({ id: randomUUID(), type: 'reflect', source: '' });
    await settle(journal);
    const need = journal.priority().find(row => row.target.form === '分心')!;
    assert.equal(need.target.origin, 'noticed');
    assert.ok(!need.target.correction);
    await journal.curate();
    const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    assert.equal(opened.practice.card?.kind, 'refresh');
  } finally {
    journal.close();
  }
});

test('an existing noticed construction with no stored source opens and practises normally', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'journal-legacy-notice-'));
  const path = join(dir, 'journal.db');
  const db = new DatabaseSync(path);
  // Start with the pre-correction target table, as an existing journal would.
  const at = new Date(Date.now() - 86400000).toISOString();
  const form = '就算…也…';
  db.exec(`CREATE TABLE targets(
    id INTEGER PRIMARY KEY AUTOINCREMENT, form TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
    gloss TEXT, pinyin TEXT, origin TEXT NOT NULL, created_at TEXT NOT NULL, hosted_json TEXT)`);
  db.prepare('INSERT INTO targets(form,kind,gloss,origin,created_at) VALUES (?,?,?,?,?)')
    .run(form, 'construction', 'even if', 'noticed', at);
  const journal = openJournal(path, demo);
  try {
    const eventId = randomUUID();
    appendEvent(db, { id: eventId, at, kind: 'reflect', surface: 'chat', text: '就算下雨，我去。' });
    addJudgment(db, { id: randomUUID(), eventId, at, source: 'demo:notice-v2', body: {
      communicated: 'clear', uses: [{ form, kind: 'construction', quality: 'flawed', note: '' }], intended: [], needs: [],
    } });
    assert.ok(!targetByForm(db, form)?.correction);
    await journal.curate();
    const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const recall = opened.practice.card!;
    assert.equal(recall.kind, 'recall');
    const attemptId = randomUUID();
    const answered = await journal.act({ id: attemptId, type: 'answer', cardId: recall.id, answer: form });
    assert.equal(answered.practice.result?.correct, true);
    assert.deepEqual(eventById(db, attemptId)?.targets, [form]);
  } finally {
    journal.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a feedback callback for the same expression leaves the pending correction lesson available', async () => {
  using db = new DatabaseSync(':memory:');
  const journal = openJournal(':memory:', {
    ...demo,
    tutor: async ctx => {
      if (ctx.trigger === 'answer' && ctx.message === '我没什么想法。') {
        return { reply: 'Use 看待 to say how you view the meal.', landed: true, callback: {
          form: '看待', reason: 'Recall how to ask for someone’s view.',
          recall: { prompt: '你怎么____他的决定？ “How do you view his decision?”', accepted: [],
            explanation: '看待 means to view something.' },
        } };
      }
      return demoTutor(ctx);
    },
  }, createActivity(db));
  try {
    seedQueued(db, [{
      kind: 'open', format: 'express', title: 'Dinner', rationale: 'Talk about a meal.',
      prompt: 'Tell a friend why you loved dinner.',
      answer: '我觉得菜很香。', choices: [], accepted: [], explanation: 'Give your reason.',
    }]);
    for (const message of ['窗台上搁着半杯茶。', '下乡这个事情并不能看待得那么绝对。']) {
      await journal.act({ id: randomUUID(), type: 'chat', message, source: '' });
    }
    await journal.act({ id: randomUUID(), type: 'reflect', source: '' });
    await settle(journal);
    await journal.curate();
    const opened = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    const dinner = opened.practice.card!;
    assert.equal(dinner.prompt, 'Tell a friend why you loved dinner.');
    await settle(journal);
    await journal.act({ id: randomUUID(), type: 'answer', cardId: dinner.id, answer: '我没什么想法。' });
    await journal.act({ id: randomUUID(), type: 'next', cardId: dinner.id });
    for (let i = 0; i < 6; i++) {
      await settle(journal);
      const card = journal.get().practice.card;
      assert.ok(card, 'practice still owes the noticed correction its introduction');
      if (card.kind === 'lesson') {
        assert.ok(card.teaching?.some(beat => beat.parts.some(part => part.text.includes('看待得那么绝对'))));
        return;
      }
      assert.equal(card.kind, 'open', 'only unrelated journal material can appear before the lesson');
      await journal.act({ id: randomUUID(), type: 'answer', cardId: card.id, answer: '我觉得这挺有意思的。' });
      await journal.act({ id: randomUUID(), type: 'next', cardId: card.id });
    }
    assert.fail('the competing callback held back the noticed correction lesson');
  } finally {
    journal.close();
  }
});

test('an older miss on a filled-in construction waits for its noticed lesson', async t => {
  const db = new DatabaseSync(':memory:');
  const journal = openJournal(':memory:', demo, createActivity(db));
  t.after(() => { journal.close(); db.close(); });
  seedQueued(db, [{
    kind: 'recall', title: 'Making a decision', rationale: 'Leave room for nuance.',
    prompt: 'What would you urge someone to avoid doing?',
    choices: [], accepted: [], answer: '把这个问题看得太绝对', explanation: 'Taking too absolute a view.',
  }]);
  await journal.curate();
  const original = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  await journal.act({ id: randomUUID(), type: 'reveal', cardId: original.practice.card!.id });
  assert.ok(journal.get().practice.canReviewMisses);

  await journal.act({ id: randomUUID(), type: 'chat', message: '下乡这个事情并不能看待得那么绝对。', source: '' });
  await journal.act({ id: randomUUID(), type: 'reflect', source: '' });
  await settle(journal);
  assert.equal(journal.get().practice.canReviewMisses, false);
  const replay = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Past mistakes' });
  assert.equal(replay.practice.card, null);
  await journal.curate();
  const reset = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  assert.equal(reset.practice.card?.kind, 'lesson');
  await journal.act({ id: randomUUID(), type: 'next', cardId: reset.practice.card!.id });
  assert.equal(journal.get().practice.canReviewMisses, false, 'the prepared first recall still owns the gap');
});
