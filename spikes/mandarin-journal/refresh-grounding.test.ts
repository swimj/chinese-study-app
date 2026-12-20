import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { demoCuration } from './demo-curation.ts';
import type { CurationView } from './curation-view.ts';
import { openJournal } from './journal.ts';
import { GRADUATION_VERSION } from './lifecycle.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { addJudgment, appendEvent, eventById, upsertTarget } from './record.ts';
import type { TurnContext } from './tutor.ts';

const form = '行';
const lessonDay = new Date(Date.now() - 3 * 86_400_000);
const at = new Date(lessonDay.setUTCHours(12, 0, 0, 0)).toISOString();
const later = new Date(Date.parse(at) + 1000).toISOString();
const live = {
  mode: 'live' as const,
  compare: (input: CurationView) => demoCuration(input, true),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
};
const pair = {
  sentence: '今天排队的人太多了，明天再来行吗？',
  note: '行 (xíng) means to work or be acceptable.',
  recall: {
    prompt: '我们改坐地铁，____吗？', hint: 'work', translation: 'Would taking the subway instead work?',
    accepted: [],
    explanation: '改坐地铁行吗？ asks whether the other plan works.',
  },
};

function makeJournal(seed: (db: DatabaseSync) => void) {
  const folder = mkdtempSync(join(tmpdir(), 'journal-refresh-grounding-'));
  const path = join(folder, 'journal.db');
  openJournal(path, live).close();
  const db = new DatabaseSync(path);
  const requests: NonNullable<TurnContext['refresh']>[] = [];
  const turns: TurnContext[] = [];
  seed(db);
  const j = openJournal(path, {
    ...live,
    tutor: async ctx => {
      if (ctx.trigger !== 'refresh') return demoTutor(ctx);
      turns.push(ctx);
      requests.push(ctx.refresh!);
      return { refresh: pair };
    },
  });
  const act = (action: Omit<Parameters<typeof j.act>[0], 'id'> & Record<string, unknown>) =>
    j.act({ id: randomUUID(), ...action } as Parameters<typeof j.act>[0]);
  return {
    j, db, act, requests, turns,
    close: () => {
      j.close();
      db.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

function storedWord(db: DatabaseSync, word: Record<string, unknown>) {
  const stored = JSON.parse(String(db.prepare('SELECT body FROM journal WHERE id=1').get()!.body));
  stored.saved.push({ kind: 'Word', title: form, detail: '', savedAt: at, ...word });
  db.prepare('UPDATE journal SET body=? WHERE id=1').run(JSON.stringify(stored));
}

test('a reflected need supplies its own sense even when the same spelling is already saved with another reading', async () => {
  const box = makeJournal(db => {
    upsertTarget(db, { form, origin: 'saved', at, pinyin: 'háng', gloss: 'profession' });
    storedWord(db, { id: 'profession', source: '职业', word: { pinyin: 'háng', meaning: 'profession', example: '他是这一行的专家。' } });
    appendEvent(db, {
      id: 'reflection', at, kind: 'reflect', surface: 'chat', ref: 'conversation', text: '星期五 works 吗？',
      context: { topic: 'Making plans', tutorSaid: '你可以说“星期五行吗？”' },
    });
    addJudgment(db, {
      id: 'notice', at, eventId: 'reflection', source: 'demo:notice-v1',
      body: { communicated: 'clear', uses: [], intended: [], needs: [{ form, evidence: 'works', gloss: 'be acceptable' }] },
    });
  });
  try {
    await box.j.curate();
    const state = await box.act({ type: 'practice', mode: 'Daily mix' });
    assert.equal(state.practice.card?.kind, 'refresh');
    assert.equal(box.requests[0].pinyin, null);
    assert.equal(box.requests[0].gloss, 'be acceptable');
    assert.equal(box.requests[0].savedExample, undefined);
    assert.equal(box.turns[0].writer?.focus, form);
    assert.equal(box.requests[0].encounter, 'Your chat · Making plans\n星期五 works 吗？\n你可以说“星期五行吗？”');
    const row = box.db.prepare(`SELECT card->>'source' AS opening, card->>'$.followUp.source' AS recall
      FROM curation_preparations WHERE card->>'id'=?`).get(state.practice.card!.id)!;
    assert.equal(row.opening, box.requests[0].encounter);
    assert.equal(row.recall, row.opening);
    const helped = await box.act({ type: 'refreshChoice', cardId: state.practice.card!.id, choice: 'refreshed' });
    assert.deepEqual(helped.practice.card!.answerReading, { form, pinyin: 'xíng' });
    assert.doesNotMatch(helped.practice.card!.refresher!.note, /xíng|háng/);
    assert.match(helped.practice.card!.refresher!.callback, /Making plans.*星期五 works 吗/);
  } finally {
    box.close();
  }
});

for (const linked of [true, false]) {
  test(linked ? 'a prior practice miss follows its link to the original encounter' : 'a practice miss can use the exercise it came from', async () => {
    const box = makeJournal(db => {
      upsertTarget(db, { form, origin: 'noticed', at });
      if (linked) appendEvent(db, {
        id: 'question', at, kind: 'ask', surface: 'home', text: 'How do I say Saturday would work?',
        context: { tutorSaid: '星期六行。' },
      });
      appendEvent(db, {
        id: 'miss', at: later, kind: 'answer', surface: 'practice', text: '不知道', targets: [form],
        context: {
          kind: 'recall', prompt: 'Offer a time that would work. 下周____。',
          explanation: '行 says this works or is acceptable.',
          ...(linked ? { refreshSource: { eventId: 'question', gloss: 'work or be acceptable' } } : {}),
        },
      });
      addJudgment(db, {
        id: 'rule', at: later, eventId: 'miss', source: 'rule:recall-v1', body: { correct: false, targets: [form] },
      });
    });
    try {
      await box.j.curate();
      const state = await box.act({ type: 'practice', mode: 'Daily mix' });
      const opening = state.practice.card!;
      assert.equal(opening.kind, 'refresh');
      const id = randomUUID();
      const helped = await box.j.act({ id, type: 'refreshChoice', cardId: opening.id, choice: 'refreshed' });
      assert.match(helped.practice.card!.refresher!.callback, linked ? /Your tutor conversation.*Saturday/ : /Your earlier practice.*Offer a time/);
      assert.equal((eventById(box.db, id)!.context.refreshSource as { eventId: string }).eventId, linked ? 'question' : 'miss');
    } finally {
      box.close();
    }
  });
}

for (const origin of ['imported', 'reading', 'intake', 'external'] as const) {
  test('scheduled strengthening grounds its callback in ' + origin, async () => {
    const box = makeJournal(db => {
      upsertTarget(db, { form, origin: origin === 'imported' ? 'imported' : 'saved', at, gloss: 'be acceptable' });
      if (origin !== 'imported') storedWord(db, {
        id: 'the-save', source: '下星期二行吗？',
        ...(origin === 'reading' ? { reference: { kind: 'reading', id: 'article', label: '读书会', quote: '下星期二行吗？' } } : {}),
        word: { pinyin: 'xíng', meaning: 'be acceptable', example: '下星期二行吗？', translation: 'Would next Tuesday work?' },
      });
      if (origin === 'external') appendEvent(db, {
        id: 'outside', at, kind: 'externalLearningMoment', surface: 'externalTutor', text: '下星期二行吗？',
        context: { source: 'ChatGPT', difficulty: 'Check the schedule' },
      });
      if (origin === 'intake' || origin === 'external') {
        const stored = JSON.parse(String(db.prepare('SELECT body FROM journal WHERE id=1').get()!.body));
        stored.wordIntakes.push({ id: 'intake', text: form, savedIds: ['the-save'], status: 'ready',
          ...origin === 'external' ? { externalNoteId: 'outside', context: '下星期二行吗？\nDifficulty · Check the schedule' }
            : { context: '下星期二行吗？' } });
        db.prepare('UPDATE journal SET body=? WHERE id=1').run(JSON.stringify(stored));
      }
      appendEvent(db, {
        id: 'lesson', at, kind: 'lesson', surface: 'practice', text: '', targets: [form],
        context: {
          graduation: { policy: 'A', version: GRADUATION_VERSION },
          sentences: ['我们改到下午行吗？'],
          ...(origin !== 'imported' ? { savedWordId: 'the-save' } : {}),
        },
      });
      appendEvent(db, { id: 'first-recall', at: later, kind: 'answer', surface: 'practice', text: form, targets: [form] });
      addJudgment(db, {
        id: 'first-recall-rule', at: later, eventId: 'first-recall', source: 'rule:recall-v1', body: { correct: true, targets: [form] },
      });
    });
    try {
      await box.j.curate();
      const state = await box.act({ type: 'practice', mode: 'Daily mix' });
      const opening = state.practice.card!;
      assert.equal(opening.kind, 'refresh');
      assert.deepEqual(box.requests[0].taughtWith, ['我们改到下午行吗？']);
      const before = box.j.priority()[0];
      assert.deepEqual([before.stage, before.life?.clean], ['scheduled', 0]);
      const helped = await box.act({ type: 'refreshChoice', cardId: opening.id, choice: 'refreshed' });
      assert.deepEqual(box.j.priority()[0], before);
      const callback = helped.practice.card!.refresher!.callback;
      if (origin === 'imported') assert.match(callback, /Your lesson.*改到下午行吗/);
      else if (origin === 'external') {
        assert.equal(box.requests[0].encounter, 'External tutor · ChatGPT\n下星期二行吗？');
        assert.equal(callback, 'External tutor · ChatGPT · “下星期二行吗？”');
      } else assert.match(callback, origin === 'reading' ? /读书会.*下星期二行吗/ : /Your word intake.*下星期二行吗/);
      await box.act({ type: 'next', cardId: opening.id });
      for (let gap = 0; gap < 2; gap++) {
        for (let i = 0; i < 100 && box.j.busy(); i++) await new Promise(resolve => setTimeout(resolve, 10));
        const filler = box.j.reconcileAndGet().practice.card!;
        if (filler.prompt === pair.recall.prompt) break;
        await box.act({ type: 'answer', cardId: filler.id, answer: filler.choices[0] ?? form });
        await box.act({ type: 'next', cardId: filler.id });
      }
      const recall = box.j.reconcileAndGet().practice.card!;
      assert.equal(recall.prompt, pair.recall.prompt);
      const id = randomUUID();
      const answer = await box.j.act({ id, type: 'answer', cardId: recall.id, answer: form });
      assert.equal(answer.practice.result?.correct, true);
      assert.deepEqual(answer.practice.card?.answerReading, { form, pinyin: 'xíng' });
      assert.equal(eventById(box.db, id)?.context.stage, 'scheduled');
      assert.equal(box.j.priority().find(r => r.target.form === form), undefined, 'clean recall moves the next scheduled recall to tomorrow');
      const tomorrow = box.j.priority(new Date(Date.now() + 86_400_000)).find(r => r.target.form === form);
      assert.deepEqual([tomorrow?.stage, tomorrow?.life?.clean, tomorrow?.refresh], ['scheduled', 1, undefined]);
    } finally {
      box.close();
    }
  });
}
