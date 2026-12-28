import assert from 'node:assert/strict';
import test from 'node:test';
import { journalPage, until } from '../../test/journal-page.mjs';

async function practicePage(t, practice, reply) {
  const writes = [];
  const { query, state } = await journalPage(t, {
    page: 'practice',
    initial: { practiceRevision: 1, practice: { mode: 'Daily mix', ...practice } },
    onAction(action, state) {
      const { id, ...fields } = action;
      writes.push(fields);
      if (reply) return reply(action, state);
      if (action.type === 'practice') return state;
      return { revision: 2, practice: state.practice, attempts: [], observations: [] };
    },
  });
  function control(key, label) {
    const button = query('#practice-body button[aria-keyshortcuts="' + key + '"]');
    assert.equal(button?.textContent, label);
    return button;
  }
  return { query, control, writes, state };
}

for (const [label, session, extra] of [
  ['Start practice', undefined, {}],
  ['Try again', { stopped: 'failed' }, { continue: true }],
  ['Practice again', { ended: true }, {}],
]) {
  test(label + ' sends the matching Daily mix request', async t => {
    const { control, writes } = await practicePage(t, { done: true, session });
    control('P', label).click();
    assert.deepEqual(writes, [{ type: 'practice', mode: 'Daily mix', ...extra }]);
  });
}

for (const [availability, heading, message, offer = heading] of [
  ['later', 'More practice later', /set aside.*later/],
  ['failed', 'Practice unavailable', /couldn’t prepare the next exercises/, 'Couldn’t prepare exercises'],
  ['empty', 'No practice ready yet', /ask me for practice/],
]) {
  test('an exhausted mix explains ' + availability + ' on Home and in Practice', async t => {
    const { query, control } = await practicePage(t, {
      done: true, session: { stopped: 'exhausted', finished: availability === 'empty' ? 0 : 1, availability },
    });
    assert.equal(query('#wall-practice .offer').textContent, offer);
    assert.equal(query('.session-end h2').textContent, heading);
    assert.match(query('#mix-message').textContent, message);
    assert.doesNotMatch(query('.session-end').textContent, /finished|preparing|break/i);
    control('P', 'Check again');
  });
}

const refresh = { id: 'focus', kind: 'refresh', prompt: '很容易分心。', refreshTargetRanges: [{ start: 3, end: 5 }] };

for (const [key, label, choice] of [
  ['1', 'I know it', 'remembered'],
  ['2', 'Let me check', 'checked'],
  ['3', 'Refresh my memory', 'refreshed'],
]) {
  test('refresh choice ' + label + ' sends its own choice and labels the saved answer', async t => {
    const { query, control, writes, state } = await practicePage(t, { card: refresh }, (action, state) => {
      const attempt = { id: action.id, card: refresh, answer: action.choice, result: { correct: null } };
      state.attempts.push(attempt);
      return { revision: 2, practice: { mode: 'Daily mix', done: true }, attempts: [attempt], observations: [] };
    });
    control(key, label).click();
    assert.deepEqual(writes, [{ type: 'refreshChoice', cardId: refresh.id, choice }]);
    await until(() => query('#practice-body [aria-keyshortcuts="P"]'), 'end of practice');
    location.hash = '#practice/attempt/' + state.attempts[0].id;
    const judgment = await until(() => query('#attempt-detail .practice-judgment'), 'saved choice');
    assert.equal(judgment.textContent, label);
    assert.equal(query('#attempt-detail .prompt mark').textContent, '分心');
  });
}

for (const [key, label, extra] of [
  ['Space', 'I had it right', {}],
  ['2', 'I’d forgotten', { checkOutcome: 'forgotten' }],
]) {
  test(label + ' advances the checked refresh with the intended outcome', async t => {
    const card = { ...refresh, refreshChoice: 'checked', refreshMeaning: 'Get distracted.' };
    const { control, writes } = await practicePage(t, { card });
    control(key, label).click();
    assert.deepEqual(writes, [{ type: 'next', cardId: refresh.id, ...extra }]);
  });
}

const choices = ['Good reminder', "I've got this"];
for (const [index, answer] of choices.entries()) {
  test('a reminder records and displays ' + answer, async t => {
    const card = { id: 'air', kind: 'reminder', prompt: '透透气', choices,
      reminder: { form: '透透气', meaning: 'get some air' } };
    const { query, control, writes } = await practicePage(t, { card }, action => {
      const result = { correct: null, feedback: '' };
      return { revision: 2, practice: { mode: 'Daily mix', card, result }, observations: [],
        attempts: [{ id: action.id, card, answer: action.answer, result }] };
    });
    assert.equal(query('.reminder-meaning').textContent, 'get some air');
    control(String(index + 1), answer).click();
    assert.deepEqual(writes, [{ type: 'answer', cardId: card.id, answer }]);
    const judgment = await until(() => query('.practice-judgment'), 'reminder feedback');
    assert.equal(judgment.textContent, answer);
  });
}

test('already known dismisses a contrast from its first example', async t => {
  const card = { id: 'pair', kind: 'lesson', canDismissContrast: true, teaching: [
    { parts: [{ kind: 'chinese', text: '我只买了一张票。' }] },
    { parts: [{ kind: 'chinese', text: '她想去，只是没空。' }] },
  ] };
  const { query, control, writes } = await practicePage(t, { card }, () => ({
    revision: 2, practice: { mode: 'Daily mix', done: true }, attempts: [], observations: [],
  }));
  assert.equal(query('.teaching .beat-chinese').firstChild.textContent, '我只买了一张票。');
  control('K', 'I already know this').click();
  assert.deepEqual(writes, [{ type: 'contrastFeedback', cardId: 'pair', response: 'known' }]);
  await until(() => !query('.teaching'), 'dismissal of both examples');
});

test('an older reminder keeps its reading on the heading and includes its source line', async t => {
  const card = { id: 'drawer', kind: 'reminder', prompt: '抽屉', choices,
    reminder: { form: '抽屉', context: '钥匙在抽屉里。', meaning: 'Drawer.' },
    answerReading: { form: '抽屉', pinyin: 'chōuti' } };
  const attempt = { id: 'earlier', card, answer: choices[0], result: { correct: null, feedback: '' } };
  const { query } = await journalPage(t, {
    page: 'practice', initial: { practice: { mode: 'Daily mix', card }, attempts: [attempt] },
  });
  function check(content) {
    assert.match(content.querySelector('.prompt').textContent, /抽屉/);
    assert.ok(content.querySelector('.prompt [aria-label="Pinyin for 抽屉"]'));
    assert.ok(content.querySelector('.sub').textContent.includes(card.reminder.context));
    assert.equal(content.querySelector('.reminder-meaning').textContent, card.reminder.meaning);
  }
  check(query('#active-practice .reminder-content'));
  location.hash = '#practice/attempt/earlier';
  check(await until(() => query('#attempt-detail .reminder-content'), 'saved reminder'));
});

test('past writing stays readable without offering a topic preference', async t => {
  const attempt = {
    id: 'answered-writing', card: { id: 'writing', kind: 'open', format: 'question',
      prompt: '你平时怎么记下要买的东西？', choices: [], answer: '我会列个清单。' },
    answer: '我在手机上记下来。', result: { correct: null, landed: true, feedback: '记下来 works well here.' },
  };
  const { query } = await journalPage(t, {
    page: 'practice', initial: { practice: { mode: 'Daily mix', card: refresh }, attempts: [attempt] },
  });
  location.hash = '#practice/attempt/' + attempt.id;
  const detail = await until(() => query('#attempt-detail .feedback'), 'past writing');
  assert.ok(query('#attempt-detail .prompt').textContent.includes(attempt.card.prompt));
  assert.ok(detail.textContent.includes(attempt.answer));
  assert.ok(detail.textContent.includes(attempt.result.feedback));
  assert.doesNotMatch(detail.textContent, /Less of this topic/);
  assert.match(query('#attempt-detail a[href="#practice"]').textContent, /Return to current practice/);
});
