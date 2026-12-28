import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { State } from '../../journal.ts';
import { appendEvent, createRecordTables, events, targets } from '../storage/record.ts';
import { newSession } from './session.ts';
import {
  confirmDisplay, displayInput, evidenceOfTeaching, initializeTeaching, recordReadReveal, syncTeaching,
} from './teaching-events.ts';

function store(t: TestContext, context: object = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  createRecordTables(db);
  db.exec('CREATE TABLE journal(id INTEGER PRIMARY KEY, body TEXT)');
  db.prepare('INSERT INTO journal VALUES(1,?)').run(JSON.stringify(context));
  return db;
}

const at = '2026-11-23T11:18:30.000Z';

test('only displayed replies supply teaching, with separate receipts for the notes in a reflection', t => {
  const text = 'Use 水瓶 for your water bottle.';
  const db = store(t, {
    tutor: [{ id: 'q', role: 'user' }, { id: 'r', role: 'assistant', text },
      { role: 'assistant', id: 'pending', text: 'Looking into it…', lookingInto: 'intake' }],
    annotationThreads: [
      { id: 'first', messages: [{ role: 'assistant', text: '我这个人很怀旧。' }] },
      { id: 'second', messages: [{ role: 'assistant', text: '喝点水。' }] },
    ],
    reflections: [{ id: 'reflection', overview: 'Two possible refinements.',
      takeaways: [{ annotationId: 'first' }, { annotationId: 'second' }] }],
  });
  appendEvent(db, { id: 'q', kind: 'ask', at, surface: 'home', text: '喝水瓶?', context: { tutorSaid: text } });
  appendEvent(db, { id: 'reflection', kind: 'reflect', at, surface: 'chat', text: '我太有怀旧感了。' });
  appendEvent(db, { id: 'outside', kind: 'externalLearningMoment', at, surface: 'externalTutor', text: 'A pun',
    context: { tutorSaid: '喝喝 sounds like laughter.' } });
  initializeTeaching(db);
  const water = () => evidenceOfTeaching(db, ['水瓶'], ['q']);
  const memory = () => evidenceOfTeaching(db, ['怀旧'], ['reflection']);
  assert.deepEqual(water(), []);
  assert.deepEqual(memory(), []);
  assert.equal(confirmDisplay(db, [{ kind: 'tutor', id: 'q' }, { kind: 'tutor', id: 'pending' }]), 0);
  assert.equal(displayInput.safeParse([{ kind: 'tutor', id: 'r', excerpt: 'invented text' }]).success, false);
  const reply = displayInput.parse([{ kind: 'tutor', id: 'r' }]);
  assert.equal(confirmDisplay(db, reply), 1);
  assert.equal(confirmDisplay(db, reply), 0);
  assert.equal(water()[0].excerpt, text);
  assert.deepEqual(evidenceOfTeaching(db, ['怀旧'], ['q']), []);
  assert.equal(confirmDisplay(db, [{ kind: 'reflection', id: 'reflection' }]), 1);
  assert.deepEqual(memory(), []);
  assert.equal(confirmDisplay(db, [{ kind: 'annotation', id: 'first', index: 0 }]), 1);
  assert.equal(memory()[0].excerpt, '我这个人很怀旧。');
  assert.deepEqual(evidenceOfTeaching(db, ['喝点水'], ['reflection']), []);
  assert.equal(confirmDisplay(db, [{ kind: 'external', id: 'outside' }]), 1);
  assert.match(evidenceOfTeaching(db, ['喝喝'], ['outside'])[0].objective, /ChatGPT/);
  assert.equal(events(db).length, 3);
  assert.deepEqual(targets(db), []);
});

test('the historical log establishes finished lessons and explicit reveals, never an unrevealed refresh', t => {
  const db = store(t);
  const base = { surface: 'practice', text: '', at, targets: ['分心'] };
  appendEvent(db, { ...base, id: 'lesson', kind: 'lesson', ref: 'open', context: { sentences: ['看手机会分心。'] } });
  appendEvent(db, { ...base, id: 'remembered', kind: 'refresh', context: { choice: 'remembered', sentence: '我分心了。' } });
  initializeTeaching(db);
  initializeTeaching(db);
  const evidence = () => evidenceOfTeaching(db, ['分心'], []);
  assert.deepEqual(evidence().map(r => r.excerpt), ['看手机会分心。']);
  appendEvent(db, { ...base, id: 'show', kind: 'answer', ref: 'recall', context: { outcome: 'revealed', reference: '分心' } });
  appendEvent(db, { ...base, id: 'help', kind: 'refresh', context: { choice: 'checked', note: 'Get distracted' } });
  syncTeaching(db);
  assert.deepEqual(evidence().map(r => r.excerpt), ['看手机会分心。', '分心', 'Get distracted']);
  appendEvent(db, { ...base, id: 'flag', kind: 'flag', ref: 'show' });
  assert.deepEqual(evidence().map(r => r.excerpt), ['看手机会分心。', 'Get distracted']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM teaching_events').get()?.n, 3);
});

test('assignment, card display and read-check reveal are distinct, linked to the original revision', t => {
  const db = store(t);
  initializeTeaching(db);
  const session = newSession(new Date(at));
  const form = '定型';
  const card = { id: 'read', kind: 'read' as const, prompt: form, answer: '', source: 'lookup',
    choices: ['Knew it'], explanation: '', readCheck: { form, meaning: 'Take final form' } };
  const practice: State['practice'] = { mode: 'Daily mix', session, cards: [card, { ...card, id: 'next' }], index: 0, result: null };
  db.exec(`
    CREATE TABLE practice_state(id INTEGER PRIMARY KEY, practice TEXT);
    CREATE TABLE opportunity_teaching(revision TEXT, teaching_id INTEGER, objective TEXT);
    CREATE TABLE curation_servings(card TEXT, decision TEXT, at TEXT);
    CREATE TABLE curation_preparations(revision TEXT, decision TEXT);
    CREATE TABLE curation_revisions(id TEXT, focus TEXT);
    INSERT INTO curation_servings VALUES ('read','decision-1','2026-11-23');
    INSERT INTO curation_preparations VALUES ('v1','decision-1');
    INSERT INTO curation_revisions VALUES ('v1','Follow a project taking shape');`);
  db.prepare('INSERT INTO practice_state VALUES(1,?)').run(JSON.stringify(practice));
  const display = (id: string) => confirmDisplay(db, [{ kind: 'card', session: session.id, id }]);
  const presentations = () => db.prepare('SELECT card_id FROM practice_presentations').all().map(r => r.card_id);
  display('next');
  assert.deepEqual(presentations(), []);
  display('read');
  display('read');
  assert.deepEqual(presentations(), ['read']);
  recordReadReveal(db, practice);
  assert.deepEqual(evidenceOfTeaching(db, [form], []), []);
  practice.cards[0] = { ...card, readRevealed: true as const };
  recordReadReveal(db, practice);
  recordReadReveal(db, practice);
  const evidence = evidenceOfTeaching(db, [form], []);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].excerpt, 'Take final form');
  const link = db.prepare('SELECT * FROM opportunity_teaching').get()!;
  assert.equal(link.revision, 'v1');
  assert.equal(link.teaching_id, evidence[0].id);
  assert.equal(link.objective, 'Meaning · 定型');
  assert.deepEqual(events(db), []);
});
