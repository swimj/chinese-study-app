import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { appendPracticeFormActions } from '../../public/practice-form-actions.js';

function controls(t, removalForms, { kind = 'recall', skipItems = [], answered = false } = {}) {
  const window = new Window();
  globalThis.document = window.document;
  t.after(() => { delete globalThis.document; return window.happyDOM.close(); });
  const submitted = [];
  const card = { id: 'current', kind, canDismissContrast: kind === 'choice' };
  appendPracticeFormActions(document.body, { card, removalForms, skipItems, answered }, action => submitted.push(action));
  return { body: document.body, submitted };
}

test('an unanswered retry keeps the answer hidden and offers separate daily and permanent controls', t => {
  const { body, submitted } = controls(t, [null], { skipItems: [{ form: '透气', attemptId: 'original' }] });
  const buttons = [...body.querySelectorAll('button')];
  assert.deepEqual(buttons.map(b => b.textContent), ['Skip exercise', 'Not worth studying']);
  assert.doesNotMatch(body.innerHTML, /透气/);
  for (const button of buttons) button.click();
  assert.deepEqual(submitted, [
    { cardId: 'current', type: 'skipExercise' },
    { cardId: 'current', type: 'withdrawAdmission' },
  ]);
});

test('an unanswered contrast discloses a separate exact removal for each word', t => {
  const { body, submitted } = controls(t, ['觉得', '感觉'], { kind: 'choice' });
  const details = body.querySelector('details');
  assert.equal(details.open, false);
  details.open = true;
  for (const button of details.querySelectorAll('button')) {
    const form = button.querySelector('[lang="zh"]').textContent;
    button.click();
    assert.deepEqual(submitted.at(-1), { cardId: 'current', type: 'withdrawAdmission', form });
  }
  assert.deepEqual(submitted.map(a => a.form).sort(), ['觉得', '感觉'].sort());
});

for (const kind of ['lesson', 'refresh', 'reminder', 'read', 'choice', 'recall', 'open', 'revision']) {
  test(kind + ' offers one skip even without removal controls', t => {
    const { body, submitted } = controls(t, [], { kind });
    const skips = body.querySelectorAll('[aria-keyshortcuts="S"]');
    assert.equal(skips.length, 1);
    assert.equal(skips[0].textContent, 'Skip exercise');
    skips[0].click();
    assert.deepEqual(submitted, [{ type: 'skipExercise', cardId: 'current' }]);
  });
}

test('feedback still skips the selected retry for today', t => {
  const item = { form: '心得', attemptId: 'miss' };
  const { body, submitted } = controls(t, [], { answered: true, skipItems: [item] });
  assert.equal(body.textContent, 'Skip for today');
  body.querySelector('button').click();
  assert.deepEqual(submitted, [{ type: 'skipForToday', cardId: 'current', ...item }]);
});
