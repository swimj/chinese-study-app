import assert from 'node:assert/strict';
import test from 'node:test';
import { journalPage, until } from '../../test/journal-page.mjs';

async function checkDestinations(t, page, initial, select, selected, room) {
  const sends = [];
  const { query } = await journalPage(t, {
    page, initial,
    onAction({ id, expectedLastTurnId, ...action }) { sends.push(action); },
  });
  select(query);
  const about = query('#tutor-context-label');
  assert.equal(about.textContent, 'About ' + selected.sourceLabel);
  for (const [message, destination] of [['Could you explain this?', selected], ['Why?', room]]) {
    query('#tutor-draft').value = message;
    query('#tutor-form').requestSubmit();
    await until(() => sends.length && !query('#tutor-form button[type="submit"]').disabled, 'tutor response');
    assert.deepEqual(sends.splice(0), [{ type: 'tutor', message, surface: page, ...destination }]);
    assert.equal(query('#tutor-context').hidden, true);
  }
}

test('Discuss reflection attaches it once, then asks about the conversation', async t => {
  const thread = { id: 'first', title: 'On the train' };
  const reflection = { id: 'thought', threadId: thread.id, end: 2, overview: 'Greeting a stranger', takeaways: [] };
  await checkDestinations(t, 'chat', {
    threads: [thread], reflections: [reflection],
    chat: [{ id: 'a', role: 'user', text: '你好' }, { id: 'b', role: 'assistant', text: '您好' }],
  }, query => {
    query('.reflection-summary').open = true;
    query('.reflection-summary button').click();
  }, { sourceLabel: 'this reflection', referenceId: reflection.id, source: reflection.overview },
  { sourceLabel: thread.title, source: 'On the train\n你好\n您好' });
});

test('Ask attaches the attempt once, then only the current prompt', async t => {
  const card = { id: 'choice', kind: 'choice', prompt: '他____晚到。', choices: ['只', '只是'], answer: '只是' };
  const result = { correct: true, feedback: 'Just late.' };
  const attempt = { id: 'latest', card, answer: '只是', result };
  await checkDestinations(t, 'practice', {
    practice: { mode: 'Daily mix', card, result }, attempts: [attempt],
  }, query => query('[aria-label="Ask the tutor about this answer"]').click(),
  { sourceLabel: 'your practice answer', referenceId: attempt.id, source: '他____晚到。\n只是\nJust late.' },
  { source: card.prompt });
});
