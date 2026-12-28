import assert from 'node:assert/strict';
import test from 'node:test';
import { GRADUATION_VERSION } from './lifecycle.ts';
import { rank, signalsFrom, type Signal } from './priority.ts';
import type { JudgmentRecord, RecordedEvent, Target } from '../storage/record.ts';

const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12)).toISOString();
const now = new Date(at(20));
const form = '挪';
const target = (changes: Partial<Target> = {}): Target => ({
  id: 1, form, kind: 'word', gloss: null, pinyin: null, origin: 'noticed', createdAt: at(1), hosted: null, ...changes,
});
const signal = (role: Signal['role'], day: number, changes: Partial<Signal> = {}): Signal => ({
  form, role, at: at(day), eventId: role + day, ...changes,
});

test('a refresh points to the reflection where the learner needed the expression', () => {
  const note = (id: string, kind: RecordedEvent['kind'], day: number, text: string): RecordedEvent => ({
    id, kind, seq: day, at: at(day), ref: id, surface: 'chat', text, context: {}, targets: [],
  });
  const older = note('older-reflection', 'reflect', 14, '桌子需要移动一下。');
  const source = note('actual-reflection', 'reflect', 18, '能把花盆移动到门口吗？');
  const unrelated = note('newer-chat', 'chat', 19, '门口太晒了。');
  const judgment = (event: RecordedEvent, evidence: string): JudgmentRecord => ({
    id: 'notice-' + event.id, eventId: event.id, at: at(19), source: 'demo:notice-v1',
    body: { needs: [{ form, evidence, gloss: 'move to another spot' }], uses: [], intended: [] },
  });
  const signals = signalsFrom(
    [judgment(source, '把花盆移动到门口'), judgment(older, '桌子需要移动一下')],
    new Map([older, source, unrelated].map((event) => [event.id, event])),
  );
  const [ranked] = rank([target({ kind: 'expression' })], signals, now, 'UTC');
  assert.equal(ranked.purpose, 'weakness');
  assert.deepEqual(ranked.refresh, { eventId: 'actual-reflection', evidence: '把花盆移动到门口', gloss: 'move to another spot' });
});

test('refresh needs a recent dated difficulty on a word or expression', () => {
  const fresh = target({ form: '露面', origin: 'saved' });
  const imported = target({
    form: '稳', origin: 'imported',
    hosted: {
      dueAt: at(12), attempts: 10, incorrect: 4, lastIncorrectAt: at(15),
      mode: 'practice', inStash: false, dismissed: false, addedAt: null, lastPractisedAt: at(15),
      intervalHours: 24, recentMistakes: [],
    },
  });
  const construction = target({ form: '把…挪到…', kind: 'construction' });
  const old = target({ form: '补救' });
  const undated = target({ form: '调换' });
  const legacy = target({ form: '挪动' });
  const signals = [
    signal('missed', 17, { practice: true, exercise: 'recall' }),
    signal('needed', 17, { form: construction.form }),
    signal('needed', 5, { form: old.form }),
    signal('needed', 17, { form: undated.form, at: null }),
    signal('taught', 17, { form: legacy.form, practice: true }),
  ];
  const ranked = rank(
    [target(), construction, old, undated, legacy, fresh, imported],
    signals,
    now,
    'UTC',
    new Map([[fresh.form, 'explicit save']]),
  );
  assert.equal(ranked.length, 7, 'each keeps its normal priority');
  assert.deepEqual(ranked.filter((r) => r.refresh).map((r) => [r.target.form, r.purpose, r.refresh]), [
    [form, 'review', { eventId: 'missed17' }],
  ]);
});

test('a clean recall or independent use closes the refresh opportunity, and contrasts keep their exercise form', () => {
  const need = signal('needed', 17);
  const recognized = signal('recognized', 18, { practice: true, exercise: 'choice' });
  const promptedUse = signal('used', 19, { practice: true });
  const recentMiss = signal('missed', 18, { practice: true, exercise: 'recall' });
  const score = (...signals: Signal[]) => rank([target()], signals, now, 'UTC')[0];
  assert.deepEqual(score(recentMiss, recognized, promptedUse).refresh, { eventId: 'missed18' });
  for (const role of ['correct', 'used'] as const) {
    const ranked = score(need, signal(role, 18));
    assert.equal(ranked.pressing, true, 'a single clean day still leaves ordinary review work');
    assert.equal(ranked.refresh, undefined);
  }
  const confused = [
    score(need, recentMiss),
    score(signal('missed', 17), recentMiss),
  ];
  for (const ranked of confused) {
    assert.equal(ranked.contrast, true);
    assert.equal(ranked.refresh, undefined);
  }
});

test('a demonstrated contrast with a retired form returns to individual recall', () => {
  const signals = [signal('missed', 17), signal('missed', 18)];
  const pairs = new Map([[form, [{ confusedForm: '挪动', state: 'open' as const, correctDays: 0 }]]]);
  const score = (retired: Set<string>) => rank([target()], signals, now, 'UTC', new Map(), pairs, retired)[0];
  assert.ok(score(new Set()).contrast);
  const withoutPair = score(new Set(['挪动']));
  assert.equal(withoutPair.target.form, form);
  assert.equal(withoutPair.contrast, undefined);
  assert.deepEqual(withoutPair.contrasts, []);
});

test('refresh offers the original lesson only when scheduled strengthening is due with zero clean recalls', () => {
  const lesson = signal('taught', 1, {
    practice: true, graduation: { policy: 'B', version: GRADUATION_VERSION }, sentences: ['把桌子挪开。'],
  });
  const recall = (day: number, correct = true) => signal(correct ? 'correct' : 'missed', day, {
    practice: true, exercise: 'recall',
  });
  const score = (day: number, ...signals: Signal[]) => rank([target()], [lesson, ...signals], new Date(at(day)), 'UTC')[0];
  const first = score(1);
  assert.equal(first.stage, 'first');
  assert.equal(first.refresh, undefined);
  assert.equal(score(1, recall(1)), undefined, 'the same-session recall starts a wait');
  const nextDay = score(2, recall(1));
  assert.equal(nextDay.score, 3.5);
  assert.deepEqual([nextDay.purpose, nextDay.stage, nextDay.life?.clean, nextDay.refresh],
    ['settle', 'scheduled', 0, { eventId: lesson.eventId }]);
  const anotherClean = score(5, recall(1), recall(2));
  assert.deepEqual([anotherClean.stage, anotherClean.life?.clean, anotherClean.refresh], ['scheduled', 1, undefined]);
  const reset = score(6, recall(1), recall(2), recall(5, false));
  assert.deepEqual([reset.stage, reset.life?.clean, reset.refresh], ['scheduled', 0, { eventId: lesson.eventId }]);
  const checkup = score(19, recall(1), recall(2), recall(5));
  assert.deepEqual([checkup.stage, checkup.refresh], ['checkup', undefined]);
  assert.equal(score(20, recall(1), recall(2), recall(5), recall(19)), undefined, 'a passed check-up leaves no work');
});
