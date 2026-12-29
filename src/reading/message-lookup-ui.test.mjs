import assert from 'node:assert/strict';
import test from 'node:test';
import { initialReading } from './reading.ts';
import { journalPage, until } from '../../test/journal-page.mjs';

async function journal(t, { onReading, chats, ...options }) {
  const lookups = [];
  const flags = [];
  const { window, state, query } = await journalPage(t, {
    ...options,
    ...(chats && { initial: { ...options.initial, quickChats: Object.keys(chats).map(id => ({ id, title: id })) } }),
    onRequest(path, options) {
      if (path.startsWith('/api/threads/')) {
        const id = path.split('/').at(-1);
        const turns = chats[id];
        return Response.json({ id, title: id, turns, lastTurnId: turns.at(-1).id, revision: 1 });
      }
      if (path.startsWith('/api/reading/')) return onReading(path, options.signal);
      if (path === '/api/reader-lookup') {
        const response = Promise.withResolvers();
        lookups.push({
          body: JSON.parse(options.body),
          answer: result => response.resolve(Response.json(result)),
          fail: () => response.resolve(Response.json({ error: 'Unavailable' }, { status: 503 })),
        });
        return response.promise;
      }
      if (path === '/api/reader-lookup/feedback') {
        assert.equal(options.method, 'POST');
        flags.push(JSON.parse(options.body));
        return Response.json({ flagged: true });
      }
      assert.fail('Unexpected request: ' + path);
    },
  });
  const gloss = () => query('.an-gloss').textContent;
  const control = name => [...document.querySelectorAll('.an-quote-action button')]
    .find(el => el.textContent === name && !el.closest('[hidden]'));
  const key = (target, label) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key: label, bubbles: true }));
  return { window, state, query, lookups, flags, gloss, control, key };
}

test('a new source offers the standard actions without a screen allowlist', async t => {
  const { window, query } = await journal(t, { page: 'home', initial: {} });
  const block = document.createElement('span');
  block.textContent = '明天去学校。';
  Object.assign(block.dataset, { annotationSurface: 'future', annotationOwner: 'test', annotationBlock: 'first' });
  document.body.append(block);
  const range = document.createRange();
  range.setStart(block.firstChild, 2);
  range.setEnd(block.firstChild, 5);
  window.getSelection().addRange(range);
  document.dispatchEvent(new window.Event('selectionchange'));
  const actions = query('.an-quick-actions');
  assert.equal(actions.closest('[hidden]'), null);
  assert.deepEqual([...actions.querySelectorAll('button:not([hidden])')].map(button => button.textContent),
    ['Save', 'Save with note', 'Ask', 'Look up']);
});

test('a tutor lookup survives replacing its message controls and keeps the text offsets through retry and context', async t => {
  const text = 'Try 𠀀银行。';
  const initial = {
    tutor: [
      { id: 'my-question', role: 'user', text: '怎么说？' },
      { id: 'tutor-reply', role: 'assistant', text, wordIntakeId: 'intake', wordRequestId: 'request',
        reference: { kind: 'reading', id: 'source', label: '读物', quote: '借钱' } },
      { id: 'english-only', role: 'assistant', text: 'Try another example.' },
    ],
    wordIntakes: [
      { id: 'intake', requestId: 'request', text: '行', status: 'clarify', suggestions: ['行业'] },
      { id: 'pending', status: 'pending', text: '另一个' },
    ],
  };
  const { state, query, lookups, flags, gloss, control, key } = await journal(t, { page: 'home', initial });
  query('#tutor-toggle').click();
  const words = () => query('#tutor-history [data-annotation-block="tutor-reply"]');
  const row = words().parentElement;
  assert.equal(words().textContent, text);
  assert.equal(query('#tutor-history .out .message-text').textContent, '怎么说？');
  assert.equal(row.querySelector('.source-link').textContent, '读物 ↗借钱');
  assert.equal(row.querySelector('.word-choices').textContent, '行业Reply');
  assert.equal(query('#tutor-history').querySelectorAll('.an-shortcut').length, 2);
  const shortcut = row.querySelector('.an-shortcut');
  assert.equal(shortcut.textContent, 'Look up 𠀀');
  shortcut.focus();
  key(shortcut, 'ArrowRight');
  assert.equal(shortcut.textContent, 'Look up 银');
  shortcut.click();
  const request = { source: { kind: 'tutor', messageId: 'tutor-reply' }, text, kind: 'tap', start: 6, end: 7 };
  assert.deepEqual(lookups.map(lookup => lookup.body), [request]);

  lookups[0].fail();
  const retry = await until(() => control('Retry lookup'), 'lookup retry');
  retry.click();
  assert.deepEqual(lookups[1].body, request);

  state.wordIntakes[0].status = 'failed';
  state.wordIntakes[1].status = 'ready';
  const replaced = await until(() => words().parentElement !== row && words().parentElement, 'updated tutor turn');
  assert.equal(replaced.querySelector('.word-choices button').textContent, 'Retry');
  assert.equal(replaced.querySelectorAll('.an-shortcut').length, 1);
  lookups[1].answer({ id: 'quick-answer', start: 6, end: 8, route: 'quick',
    canCheckContext: true, answer: { gloss: 'bank' } });
  await until(() => gloss() === 'bank', 'bank gloss');
  assert.equal(query('.an-term').textContent, '银行');
  assert.equal(control('Quote'), undefined);
  control('Check in context').click();
  assert.deepEqual(lookups[2].body, { previousDecisionId: 'quick-answer' });
  lookups[2].answer({ id: 'context-answer', start: 6, end: 8, route: 'context', answer: { gloss: 'a financial institution' } });
  await until(() => gloss() === 'a financial institution', 'contextual bank gloss');
  const flag = control('Something seems off');
  assert.ok(flag);
  assert.equal(flag.disabled, false);
  flag.click();
  assert.deepEqual(flags, [{ id: 'context-answer' }]);
  const flagged = await until(() => control('Flagged as off'), 'flag confirmation');
  assert.equal(flagged.disabled, true);

  key(query('[aria-label="Close lookup"]'), 'Escape');
  assert.equal(query('.an-quote-action').hidden, true);
  assert.equal(document.activeElement, replaced.querySelector('.an-shortcut'));
});

test('closing a chat clears an in-flight lookup even when a second chat shares the message ID', async t => {
  const { window, query, lookups, gloss, control } = await journal(t, {
    page: 'home', initial: { threads: [{ id: 'first' }, { id: 'second' }] },
    chats: {
      first: [{ id: 'shared-id', role: 'assistant', text: '银行。' }],
      second: [{ id: 'shared-id', role: 'user', text: '我们去学校。' }],
    },
  });
  query('[data-quick-tab="first"]').click();
  (await until(() => query('.quick-log .an-shortcut'), 'first chat')).click();
  assert.deepEqual(lookups[0].body, { source: { kind: 'chat', threadId: 'first', messageId: 'shared-id' },
    text: '银行。', kind: 'tap', start: 0, end: 1 });

  query('[data-quick-tab="first"]').click();
  query('[data-quick-tab="second"]').click();
  const message = await until(() => query('.quick-log [data-annotation-owner="second"]'), 'second chat');
  lookups[0].answer({ id: 'late-answer', start: 0, end: 2, answer: { gloss: 'bank' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(query('.an-quote-action').hidden, true);
  assert.notEqual(gloss(), 'bank');

  query('[data-quick-window="second"] textarea').focus();
  const range = document.createRange();
  range.setStart(message.firstChild, 3);
  range.setEnd(message.firstChild, 5);
  window.getSelection().addRange(range);
  document.dispatchEvent(new window.Event('selectionchange'));
  assert.ok(control('Look up'));
  assert.ok(control('Save'));
  assert.ok(control('Save with note'));
  assert.equal(control('Quote'), undefined);
  control('Ask').click();
  assert.equal(query('#annotation-panel').hidden, false);
  assert.equal(query('#annotation-panel blockquote').textContent, '学校');
  assert.equal(lookups.length, 1);
});

test('the tutor follows the selected reading while document loads overlap, then uses the visible paragraph', async t => {
  const requests = new Map();
  const questions = [];
  const reading = { ...initialReading(), recentIds: [], documents: ['First', 'Second'].map(title => ({
    id: title.toLowerCase(), title, kind: 'Story',
  })) };
  const { window, query } = await journal(t, {
    page: 'library', initial: { reading },
    onReading(path, signal) {
      const deferred = Promise.withResolvers();
      requests.set(path, { ...deferred, signal });
      return deferred.promise;
    },
    onAction(action) { if (action.type === 'tutor') questions.push(action); },
  });
  query('#tutor-toggle').click();
  async function ask() {
    const count = questions.length;
    await until(() => !query('#tutor-form button[type="submit"]').disabled, 'tutor enabled');
    query('#tutor-draft').value = 'What am I reading?';
    query('#tutor-form').requestSubmit();
    await until(() => questions.length > count, 'tutor question');
    await until(() => !query('#tutor-form button[type="submit"]').disabled, 'tutor result');
    return questions.at(-1);
  }
  window.location.hash = 'read/library/first';
  const first = await until(() => requests.get('/api/reading/first'), 'first document request');
  window.location.hash = 'read/library/second%2Fp2';
  const second = await until(() => requests.get('/api/reading/second'), 'second document request');
  assert.equal(first.signal.aborted, true);
  first.resolve(Response.json({ paragraphs: [{ id: 'p1', text: 'Earlier reading.' }] }));
  const loading = await ask();
  assert.deepEqual([loading.referenceId, loading.sourceLabel, loading.source], ['second', 'Second', 'Second']);

  second.resolve(Response.json({ paragraphs: [{ id: 'p1', text: 'Opening.' }, { id: 'p2', text: 'Selected passage.' }] }));
  await until(() => query('[data-annotation-block="p2"]'), 'selected passage');
  const landed = await ask();
  assert.deepEqual([landed.referenceId, landed.sourceLabel, landed.source], ['second/p2', 'Second', 'Second\nSelected passage.']);
  window.location.hash = 'read/library/second%2Fmissing';
  await until(() => query('#error-message').textContent.includes('could not be found'), 'missing passage');
  const missing = await ask();
  assert.equal(missing.referenceId, undefined);
  assert.equal(missing.sourceLabel, 'Reading');
});

test('accepted recall confirms the learner’s wording and keeps each lookup tied to its own text', async t => {
  const card = { id: 'survey', kind: 'recall', prompt: '这次调查主要关注每天骑车上班的____，想了解他们最希望改善哪些路段。',
    answer: '人群', accepted: ['群体'], answerReading: { form: '人群', pinyin: 'rénqún' } };
  const result = { correct: true, feedback: card.answer };
  const current = { id: 'listed', card, answer: '群体', gradeSource: 'rule', result };
  const comment = '群体 fits the survey context.';
  const attempts = [
    { ...current, id: 'exact', answer: '人群' },
    { ...current, id: 'spacing', answer: '人 群。' },
    { ...current, id: 'legacy', gradeSource: undefined, result: { ...result, feedback: '人群 means a crowd.' } },
    { ...current, id: 'tutor', card: { ...card, accepted: [] }, gradeSource: 'tutor',
      result: { ...result, feedback: card.answer + '\n' + comment } },
    current,
  ];
  const initial = { attempts, practiceRevision: 1, practice: {
    mode: 'Daily mix', card, result: { ...result, oneCorrectLeft: true },
  } };
  const { query, lookups } = await journal(t, { page: 'practice', initial });
  const live = query('#practice-body .feedback');
  function lines(feedback) {
    const copy = feedback.cloneNode(true);
    copy.querySelectorAll('[hidden], [data-lookup-ignore], .feedback-actions').forEach(el => el.remove());
    return Array.from(copy.children, el => el.textContent);
  }
  const listed = ['Correct', 'You wrote 群体', 'Another option 人群'];
  assert.deepEqual(lines(live), listed);
  assert.equal(live.querySelector('.practice-next').getAttribute('aria-describedby'), 'recall-summary word-progress');
  const pinyin = live.querySelector('.pinyin-toggle');
  assert.equal(pinyin.getAttribute('aria-label'), 'Pinyin for 人群');
  pinyin.click();
  assert.equal(pinyin.getAttribute('aria-expanded'), 'true');
  for (const [part, text] of [['response', '群体'], ['feedback', '人群']]) {
    live.querySelector(`[data-annotation-block="${part}"] .an-shortcut`).click();
    const { body } = lookups.at(-1);
    assert.deepEqual(body.source, { kind: 'practice', cardId: card.id, part });
    assert.equal(body.text, text);
  }

  for (const [id, expected] of [
    ['listed', listed], ['legacy', listed], ['tutor', ['Correct', 'You wrote 群体', comment, 'Another option 人群']],
    ['exact', ['Correct', '人群']], ['spacing', ['Correct', '人群']],
  ]) {
    const previous = query('#attempt-detail .feedback');
    location.hash = '#practice/attempt/' + id;
    const detail = await until(() => {
      const feedback = query('#attempt-detail .feedback');
      return feedback !== previous && feedback;
    }, id);
    assert.deepEqual(lines(detail), expected);
  }
});

test('retrying a lost practice note receipt clears only the committed draft and keeps the answer', async t => {
  const card = { id: 'station', kind: 'recall', prompt: '车站离这里____。', lookupParts: ['prompt'] };
  const initial = { practiceRevision: 1, revision: 1, practice: {
    mode: 'Daily mix', card, session: { id: 'visit', finished: 0, ready: 0 },
  } };
  const writes = [];
  const { window, query, lookups, control, gloss } = await journal(t, {
    page: 'practice', initial,
    onAction(action, state) {
      writes.push(action);
      if (writes.length > 1) return;
      state.saved.push({ id: action.id, title: '车站', source: card.prompt, detail: action.note, kind: 'Practice',
        practice: { cardId: card.id, part: 'prompt', visitId: 'visit', start: 0, end: 2, sentence: card.prompt } });
      state.revision++;
      throw new Error('Reply lost');
    },
  });
  const field = query('#practice-body input');
  field.value = '很';
  field.dispatchEvent(new window.Event('input'));
  const shortcut = query('#practice-body .an-shortcut');
  const station = { id: 'answer', start: 0, end: 2, route: 'quick', answer: { gloss: 'station' } };
  shortcut.click();
  control('Save with note').click();
  assert.equal(query('.an-panel').hidden, true);
  lookups[0].answer(station);
  await until(() => !query('.an-panel').hidden, 'note for expanded lookup');
  assert.equal(query('.an-quote').textContent, '车站');
  const note = query('.an-input');
  note.value = 'On the way';
  note.dispatchEvent(new window.Event('input'));
  query('.an-save').click();
  await until(() => query('#error-message').textContent.includes('Reply lost'), 'retry offered');
  query('#retry').click();
  await until(() => query('.an-panel').hidden, 'replayed receipt');
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(writes[0].note, 'On the way');
  assert.equal(field, query('#practice-body input'));
  assert.equal(field.value, '很');
  shortcut.click();
  lookups[1].answer(station);
  await until(() => gloss() === 'station', 'lookup');
  assert.ok(control('Saved').disabled);
  control('Add note').click();
  assert.equal(query('.an-text').textContent, 'On the way');
  assert.equal(note.value, '');
});

test('a lost message save can be retried beside the note without disturbing the chat draft', async t => {
  const text = '车站在哪里？';
  const source = { kind: 'chat', threadId: 'first', messageId: 'line' };
  const writes = [];
  const { window, query, lookups, control, state } = await journal(t, {
    page: 'home', chats: { first: [{ id: 'line', role: 'user', text }] },
    initial: { revision: 1,
      historyExchanges: [{ id: 'line', threadId: 'first', at: '2026-01-01T00:00:00Z', text }] },
    onAction(action, state) {
      writes.push(action);
      if (writes.length > 1) return;
      state.saved.push({ id: action.id, kind: 'Message', title: '车站', source: text,
        savedAt: '2026-01-01T00:01:00Z', detail: action.note,
        message: { source, start: 0, end: 2, author: 'learner', sentence: text } });
      state.revision++;
      throw new Error('Reply lost');
    },
  });
  query('[data-quick-tab="first"]').click();
  const draft = query('.quick-composer textarea');
  draft.value = '在路上';
  draft.dispatchEvent(new window.Event('input'));
  const lookup = await until(() => query('.quick-log .an-shortcut'), 'chat lookup');
  lookup.click();
  control('Save with note').click();
  lookups[0].answer({ id: 'result', start: 0, end: 2, route: 'quick', answer: { gloss: 'station' } });
  await until(() => !query('.an-panel').hidden, 'note');
  const note = query('.an-input');
  note.value = 'How to ask for directions';
  note.dispatchEvent(new window.Event('input'));
  query('.an-save').click();
  await until(() => query('.an-progress-text').textContent.includes('Reply lost'), 'inline retry');
  assert.equal(query('.an-retry').hidden, false);
  query('.an-retry').click();
  await until(() => query('.an-panel').hidden, 'save recovered');
  assert.deepEqual(writes[0].selection, { source, start: 0, end: 2, quote: '车站' });
  assert.equal(writes[0].type, 'captureMessage');
  assert.deepEqual(writes, [writes[0], writes[0]]);
  assert.equal(state.saved.length, 1);
  assert.equal(draft.value, '在路上');
  const rows = [...document.querySelectorAll('.history-entry')];
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].dataset.historyKey, rows[1].dataset.historyKey);
  rows[0].click();
  await until(() => query('.history-preview'), 'saved message');
  assert.match(query('.history-preview').textContent, /You in chat · 车站在哪里？How to ask for directions/);
  assert.equal(query('.history-preview a').hash, '#chat/line/line');
  query('.history-entry:nth-of-type(2)').click();
  assert.equal(query('.history-preview a').hash, '#chat/line/line');
  assert.doesNotMatch(query('.history-preview').textContent, /How to ask for directions/);
});

test('History opens saved chat, tutor and practice words together without another lookup', async t => {
  const savedAt = new Date().toISOString();
  const item = { kind: 'Message', title: '车站', savedAt, source: '车站在哪儿？' };
  const message = { start: 0, end: 2, sentence: item.source };
  const initial = {
    saved: [
      { ...item, id: 'a', detail: 'At the bus stop', message: { ...message, author: 'learner',
        source: { kind: 'chat', threadId: 'first', messageId: 'line' } } },
      { ...item, id: 'b', message: { ...message, author: 'tutor', source: { kind: 'tutor', messageId: 'reply' } } },
      { ...item, id: 'c', kind: 'Practice', practice: { ...message, cardId: 'travel', part: 'prompt', visitId: 'visit' } },
    ],
    attempts: [{ id: 'attempt', practiceVisitId: 'visit', card: { id: 'travel' } }],
    historyWords: {
      'saved:a': { pinyin: 'chēzhàn', meaning: 'bus stop' }, 'saved:b': {},
      'saved:c': { pinyin: 'chēzhàn', meaning: 'station' },
    },
  };
  const { query, lookups } = await journal(t, { page: 'home', initial });
  query('.history-entry').click();
  const list = await until(() => query('.history-words'), 'daily words');
  assert.equal(list.children.length, 3);
  assert.match(list.children[0].textContent, /chēzhàn · bus stopYou in chat · 车站在哪儿？At the bus stop/);
  assert.match(list.children[1].textContent, /车站在哪儿？/);
  assert.match(list.children[2].textContent, /chēzhàn · station/);
  assert.deepEqual([...list.querySelectorAll('a')].map(a => a.hash),
    ['#chat/line/line', '#home/exchange/reply', '#practice/attempt/attempt']);
  assert.equal(lookups.length, 0);
});
