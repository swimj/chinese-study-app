import assert from 'node:assert/strict';
import test from 'node:test';
import { choiceForms, contrastsFrom } from './contrast.ts';
import { signalsFrom, rank } from './priority.ts';
import type { JudgmentRecord, RecordedEvent, Target } from '../storage/record.ts';
import { formsFor } from './session.ts';
import { practiceGen } from '../tutor/situations/practice.ts';
import type { TurnContext } from '../tutor/tutor.ts';

const form = '修复';
const target: Target = { id: 1, form, origin: 'noticed', kind: 'word', gloss: null, pinyin: null, createdAt: '2026-11-01T00:00:00Z', hosted: null };
const date = (n: number) => new Date(Date.UTC(2026, 10, n, 12)).toISOString();

function history() {
  const events = new Map<string, RecordedEvent>();
  const grades: JudgmentRecord[] = [];
  function add(day: number, text: string, context: RecordedEvent['context'], source: string, body: unknown) {
    const seq = events.size + 1;
    const id = String(seq);
    events.set(id, { id, seq, at: date(day), kind: 'answer', ref: null, text, targets: [form], surface: 'practice', context });
    grades.push({ id: 'j' + id, eventId: id, source, at: date(day), body });
    return id;
  }
  function answer(day: number, kind: 'choice' | 'recall', text: string, choices?: string[]) {
    return add(day, text, { kind, reference: form, choices }, 'rule:' + kind + '-v1', { correct: text === form, targets: [form] });
  }
  function slip(day: number, wrong?: string) {
    const text = wrong ? '我' + wrong + '了损坏的数据文件。' : '我修理了自行车，然后试着重新启动损坏的数据库。';
    add(day, text, { kind: 'open' }, 'model:test/notice-v2', { needs: [], uses: [], intended: [{ form, outcome: 'flawed' }],
      confusions: wrong ? [{ form, confusedForm: wrong, evidence: text }] : [] });
  }
  function flag(id: string) {
    const event = events.get(id)!;
    events.set('flag' + id, { ...event, id: 'flag' + id, kind: 'flag', ref: id });
  }
  function unassigned(day: number, kind: 'recall' | 'choice', text: string) {
    const id = answer(day, kind, text, kind === 'choice' ? [form, '修理'] : []);
    const event = events.get(id)!;
    event.targets = [];
    event.context.correct = text === form;
    grades.pop(); // Personal cards keep their rule grade on the answer event.
  }
  const signals = () => signalsFrom(grades, events);
  const contrasts = () => contrastsFrom(signals(), 'America/New_York', [...events.values()]);
  const states = () => contrasts().get(form);
  const row = () => rank([target], signals(), new Date(date(20)), 'America/New_York', undefined, contrasts())[0];
  return { answer, slip, flag, states, row, unassigned };
}

test('different distractors earn their own correct days and a wrong selection reopens only its pair', () => {
  const h = history();
  h.answer(1, 'recall', '修理');
  h.answer(2, 'recall', '修理');
  h.answer(3, 'choice', form, ['修理', form]);
  h.answer(4, 'choice', form, [form, '修理', '恢复']);
  assert.deepEqual(h.states(), [
    { confusedForm: '修理', state: 'retired', correctDays: 2 },
    { confusedForm: '恢复', state: 'open', correctDays: 1 },
  ]);
  h.answer(5, 'choice', form, ['恢复', form]);
  assert.deepEqual(formsFor(h.row().purpose, h.row().contrast), ['recall']);
  h.answer(6, 'recall', '装修');
  assert.deepEqual(formsFor(h.row().purpose, h.row().contrast), ['recall'], 'one unrelated miss did not reopen either pair');
  h.answer(7, 'recall', '装修');
  assert.deepEqual(h.states()?.filter(c => c.state === 'open').map(c => c.confusedForm), ['装修']);
  const wrong = h.answer(8, 'choice', '修理', ['恢复', form, '修理']);
  assert.deepEqual(h.states()?.map(c => [c.confusedForm, c.correctDays]), [['修理', 0], ['恢复', 2], ['装修', 0]]);
  h.flag(wrong);
  assert.equal(h.states()?.[0].state, 'retired', 'flagging a miss retracts the evidence that reopened its pair');
});

test('a recorded substitution followed by a bounded exercise opens a pair, and a later attributed slip reopens it', () => {
  const h = history();
  h.slip(1, '修理');
  assert.equal(h.row().contrast, undefined);
  h.answer(2, 'recall', form);
  assert.deepEqual(h.states(), [{ confusedForm: '修理', state: 'open', correctDays: 0 }]);
  h.answer(3, 'choice', form, ['修理', form]);
  const second = h.answer(4, 'choice', form, [form, '修理']);
  h.slip(5); // The sentence contains 修理, used naturally for the bicycle.
  assert.equal(h.row().contrast, undefined);
  h.slip(6, '修理');
  assert.deepEqual(h.states(), [{ confusedForm: '修理', state: 'open', correctDays: 0, reopened: true }]);
  assert.deepEqual(formsFor(h.row().purpose, h.row().contrast), ['recall', 'choice']);
  h.flag(second);
  h.answer(7, 'choice', form, [form, '修理']);
  assert.equal(h.states()?.[0].correctDays, 1, 'the new run starts at the matching slip');
});

test('unmappable old choices keep the original eligibility and score', () => {
  const h = history();
  h.answer(1, 'recall', '');
  h.answer(2, 'recall', '');
  const before = h.row();
  h.answer(3, 'choice', form);
  h.answer(4, 'choice', form);
  const after = h.row();
  assert.equal(h.states(), undefined);
  assert.deepEqual(formsFor(after.purpose, after.contrast), ['recall', 'choice']);
  assert.equal(after.score, before.score);
});

test('a new choice must compare the target only with open alternatives', () => {
  const input: TurnContext = { trigger: 'practice', message: '', surface: 'practice', source: '', tutorHistory: [], chatHistory: [], saved: [],
    exerciseForms: ['recall', 'choice'], choiceContrast: { target: form, confusedForms: ['恢复'] } };
  const card = (choices: string[]) => ({ reply: '', action: { kind: 'practice' as const, title: 'Data', detail: 'Earlier written confusion.',
    exercise: { kind: 'choice' as const, answer: form, prompt: '技术员正在____损坏的数据。', explanation: '修复 fits the verb slot.', accepted: [], choices } } });
  assert.ok(practiceGen.validate(card(['恢复', form]), input).action);
  assert.throws(() => practiceGen.validate(card(['恢复', form, '修理']), input), /open confused forms/);
  assert.deepEqual(choiceForms('有意……', '有意', ['有意', '有意思']), ['有意思']);
  assert.deepEqual(choiceForms(form, 'restore', ['restore', 'repair']), [], 'catalogue glosses do not identify confused Mandarin forms');
});

test('a single historical choice miss still needs a demonstrated confusion before offering another choice', () => {
  const h = history();
  h.answer(1, 'choice', '修理', [form, '修理']);
  assert.deepEqual(formsFor(h.row().purpose, h.row().contrast), ['recall']);
  h.answer(2, 'recall', '修理');
  assert.deepEqual(formsFor(h.row().purpose, h.row().contrast), ['recall', 'choice']);
});

test('a personal exercise on an identifiable pair can retire or reopen it without a new target score', () => {
  const h = history();
  h.answer(1, 'recall', '修理');
  h.answer(2, 'recall', '修理');
  h.answer(3, 'choice', form, ['修理', form]);
  const score = h.row().score;
  h.unassigned(4, 'choice', form);
  assert.equal(h.states()?.[0].state, 'retired');
  h.unassigned(5, 'recall', '恢复');
  assert.equal(h.states()?.[0].state, 'retired');
  h.unassigned(6, 'recall', '修理');
  assert.equal(h.states()?.[0].state, 'open');
  assert.equal(h.row().score, score);
});
