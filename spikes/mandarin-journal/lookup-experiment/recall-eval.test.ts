import assert from 'node:assert/strict';
import test from 'node:test';
import { categories, loadRecallCases, type RecallCase } from './recall-cases.ts';
import { parseChoice, recallArms, recallQuestion, trialHash } from './recall-questions.ts';

test('panel includes the named answers with the listed control separated from rule misses', () => {
  const cases = loadRecallCases();
  assert.deepEqual(new Set(cases.map(c => c.category)), new Set(categories));
  assert.ok(cases.length >= 40 && cases.length <= 60);
  const pair = (answer: string, reference: string) => {
    const fixture = cases.find(c => c.answer === answer && c.accepted[0] === reference);
    assert.ok(fixture);
    return fixture;
  };
  assert.equal(pair('分工', '责任分配').category, 'listed');
  assert.equal(pair('毫无关系', '毫不相关').gold, 'fits');
  assert.ok(pair('优先级不断变动', '优先级频繁变动'));
});

test('loader rejects ambiguous blanks, duplicate IDs, malformed labels and accidental rule hits', () => {
  const header = 'id\tcategory\tsentence\tcue\taccepted\tanswer\tgold\tprovisional\treason';
  const row = 'c1\talternative\t两份报告____。\tcompletely unrelated\t毫不相关\t毫无关系\tfits\tno\tBoth rule out any connection.';
  const parse = (body: string) => loadRecallCases(header + '\r\n' + body + '\r\n');
  assert.equal(parse(row)[0].provisional, false);
  for (const invalid of [
    row + '\n' + row, row.replace('____', '___'), row.replace('____', '____和____'),
    row.replace('fits', 'okay'), row.replace('\tno\t', '\tmaybe\t'), row.replace('毫不相关', '毫不相关|毫无关系'),
  ]) assert.throws(() => parse(invalid));
});

test('all arms see the same inline completion, cue and references, with no gold evidence', () => {
  const fixture: RecallCase = { id: 'reports', category: 'alternative', sentence: '两份报告____。',
    cue: 'completely unrelated', accepted: ['毫不相关'], answer: '毫无关系', gold: 'fits',
    provisional: false, reason: 'Both rule out any connection.' };
  const state = { passage: '两份报告**毫无关系**。', cue: fixture.cue, accepted: fixture.accepted };
  const changed = { ...fixture, gold: 'miss', reason: 'secret gold' };
  for (const arm of recallArms) {
    assert.deepEqual(recallQuestion(arm, fixture).state, state);
    assert.deepEqual(recallQuestion(arm, changed), recallQuestion(arm, fixture));
    assert.notEqual(trialHash(arm, fixture), trialHash(arm, { ...fixture, gold: 'miss' }));
  }
});

test('binary and graded selections share only the as-written positive', () => {
  for (const arm of recallArms) {
    if (arm.endsWith('-binary')) {
      assert.equal(parseChoice(arm, 'yes'), 'fits');
      assert.equal(parseChoice(arm, 'no'), 'nonfit');
      assert.throws(() => parseChoice(arm, 'typo'));
    } else {
      for (const label of ['fits', 'typo', 'cue_mismatch', 'miss']) assert.equal(parseChoice(arm, label), label);
      assert.throws(() => parseChoice(arm, 'yes'));
    }
    assert.throws(() => parseChoice(arm, 'unknown'));
  }
});
