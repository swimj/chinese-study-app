import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { addPrior, appendPass, initializeHistory } from './curation-history.ts';
import type { Candidate, curationPool } from './curation-pool.ts';
import { curationView } from './curation-view.ts';
import type { Group } from './curation-report.ts';

const day = '2026-12-11';
const at = day + 'T15:00:00Z';
const pass = (id: string, snapshot: Pick<ReturnType<typeof curationPool>, 'input' | 'eventIds'>) => ({
  input: curationView(snapshot.input),
  id, at, day, trigger: 'session', model: 'stub', version: '1', instructions: 'Compare these.', effort: 'offline',
});
const item = (id: string, form: string, key = form): Candidate => ({
  id, label: form, key, forms: [form], sources: ['reading-save'], events: [1],
});
const snapshot = (...candidates: Candidate[]): Pick<ReturnType<typeof curationPool>, 'input' | 'eventIds'> => ({
  input: { asOf: at, zone: 'UTC', today: day, cutoff: 1, lookupLedger: true, excluded: {}, candidates, evidence: [] },
  eventIds: { 1: 'save' },
});
const defer = (focus: string, ...ids: string[]): Group => ({
  id: ids[0], members: ids.map(id => ({ id, rationale: 'The same poem.' })), focus, taughtAt: null, value: 'medium',
  objectives: ['recognition'], introduction: 'direct', decision: 'deferred', rank: null, exerciseIds: [],
  rationale: 'Wait for another reading.',
});

test('opportunities retain identity and revision history through reprioritization, merges, splits and renumbering', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initializeHistory(db);
  const separate = snapshot(item('C1', '何妨'), item('C2', '徐行'), item('C3', '莫听'));
  const revision = (id: string) => {
    const row = db.prepare('SELECT * FROM curation_revisions WHERE id=?').get(id)!;
    return { opportunity: row.opportunity, parents: JSON.parse(String(row.predecessors_json)), forms: JSON.parse(String(row.forms_json)) };
  };
  const [a, b, c] = appendPass(db, separate, pass('first', separate), [
    defer('What harm?', 'C1'), defer('Walk slowly', 'C2'), defer('Do not heed', 'C3'),
  ]);
  const before = db.prepare('SELECT * FROM curation_decisions WHERE pass=?').all('first');
  const [merged] = appendPass(db, separate, pass('second', separate), [defer('Take it slowly', 'C1', 'C2', 'C3')]);
  assert.deepEqual(revision(merged.revision).parents.sort(), [a.revision, b.revision, c.revision].sort());
  assert.deepEqual(revision(merged.revision).forms.sort(), ['莫听', '何妨', '徐行'].sort());
  const shuffled = snapshot(item('C1', '徐行'), item('C2', '莫听'), item('C3', '何妨'));
  addPrior(db, shuffled.input);
  assert.ok(shuffled.input.candidates.every(i => i.prior?.revision === merged.revision));
  const [reranked] = appendPass(db, shuffled, pass('third', shuffled), [
    { ...defer('Take it slowly', 'C1', 'C2', 'C3'), decision: 'selected', rank: 1, rationale: 'Revisiting this passage.' },
  ]);
  assert.equal(reranked.revision, merged.revision);
  assert.notEqual(reranked.id, merged.id);
  const [split] = appendPass(db, shuffled, pass('fourth', shuffled), [defer('Walk slowly', 'C1'), defer('Respond to the rain', 'C2', 'C3')]);
  assert.equal(revision(split.revision).opportunity, revision(b.revision).opportunity);
  assert.notEqual(split.revision, b.revision);
  assert.deepEqual(revision(split.revision).parents, [merged.revision]);
  assert.deepEqual(db.prepare('SELECT * FROM curation_decisions WHERE pass=?').all('first'), before);
  assert.throws(() => db.exec("UPDATE curation_decisions SET disposition='selected'"), /append-only/);
  assert.throws(() => db.exec('DELETE FROM curation_passes'), /append-only/);
});

test('two senses remain independent, and a failed pass preserves membership without replacing prior decisions', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initializeHistory(db);
  const pool = snapshot(item('C1', '行', 'sense:row'), item('C2', '行', 'sense:okay'));
  pool.input.candidates[0].teaching = [{ id: 7, objective: 'Read a row', excerpt: '一行' }];
  pool.input.candidates[1].teaching = pool.input.candidates[0].teaching;
  const one = { ...defer('Read a row', 'C1'), taughtAt: 7 };
  const [row, okay] = appendPass(db, pool, pass('first', pool), [one, defer('Express agreement', 'C2')]);
  assert.notEqual(row.revision, okay.revision);
  assert.deepEqual(db.prepare('SELECT revision FROM opportunity_teaching WHERE teaching_id=7').all().map(r => r.revision), [row.revision]);
  appendPass(db, pool, pass('partial', pool), [one]);
  assert.equal(db.prepare("SELECT decision FROM curation_members WHERE pass='partial' AND candidate='C2'").get()?.decision, null);
  assert.deepEqual(appendPass(db, pool, { ...pass('retry', pool), failure: 'Timed out' }, []), []);
  assert.equal(db.prepare("SELECT previous FROM curation_passes WHERE id='retry'").get()!.previous, 'partial');
  assert.equal(db.prepare("SELECT count(*) AS n FROM curation_members WHERE pass='retry' AND decision IS NULL").get()!.n, 2);
  addPrior(db, pool.input);
  assert.equal(pool.input.candidates[0].prior?.focus, 'Read a row');
  assert.equal(pool.input.candidates[1].prior?.focus, 'Express agreement');
});

test('a form gaining admission keeps its opportunity only with the same supporting selection', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initializeHistory(db);
  const saved = snapshot(item('C1', '定型', 'event:1'));
  const [save] = appendPass(db, saved, pass('save', saved), [defer('Take shape', 'C1')]);
  const opportunity = (revision: string) => db.prepare('SELECT opportunity FROM curation_revisions WHERE id=?').get(revision)!.opportunity;
  const admitted = snapshot({ ...item('C8', '定型', 'admission:定型'), admission: 'Useful' });
  addPrior(db, admitted.input);
  assert.equal(admitted.input.candidates[0].prior?.revision, save.revision);
  const [first] = appendPass(db, admitted, pass('admit', admitted), [defer('Describe a plan taking shape', 'C8')]);
  const [second] = appendPass(db, admitted, pass('next', admitted), [defer('Describe a plan taking shape', 'C8')]);
  assert.equal(first.revision, second.revision);
  assert.notEqual(first.revision, save.revision);
  assert.equal(opportunity(first.revision), opportunity(save.revision));
  assert.equal(db.prepare('SELECT predecessors_json FROM curation_revisions WHERE id=?').get(first.revision)!.predecessors_json,
    JSON.stringify([save.revision]));
});
