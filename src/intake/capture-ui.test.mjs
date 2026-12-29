import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import test from 'node:test';
import { createCapture, replyTarget } from '../../public/capture.js';

test('each open tutor question carries its own reply target and resolved questions have none', () => {
  const capture = { role: 'assistant', text: 'Which part?', captureQuestionId: 'capture-id' };
  const word = { role: 'assistant', wordIntakeId: 'word-id', wordRequestId: 'word-request' };
  const state = {
    tutor: [{ role: 'user', id: 'capture-id', text: '我刚刚才到。' }, capture, word],
    wordIntakes: [{ id: 'word-id', text: '行', requestId: 'word-request', status: 'clarify' }],
  };
  assert.deepEqual(replyTarget(state, capture), { captureQuestionId: 'capture-id', label: '我刚刚才到。' });
  assert.deepEqual(replyTarget(state, word), { wordReplyTo: { intakeId: 'word-id', requestId: 'word-request' }, label: '行' });
  state.wordIntakes[0].requestId = 'retried';
  assert.equal(replyTarget(state, word), undefined);
  capture.captureResolved = true;
  assert.equal(replyTarget(state, capture), undefined);
});

function openComposer(ui = {}, canSubmit = () => true, guide, refresh) {
  const { document } = new Window({ url: 'http://localhost/' });
  const html = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<section class="capture"'), html.indexOf('</section>', html.indexOf('<section class="capture"'))) + '</section>';
  const get = id => document.getElementById(id);
  const actions = [];
  const form = get('word-form');
  form.requestSubmit = () => form.onsubmit({ preventDefault() {} });
  const capture = createCapture({ get, ui, canSubmit, guide, refresh, persist() {}, submit: action => actions.push(action) });
  if (!get('stash-choices').hidden) get('stash-anything').click();
  function type(id, value) {
    get(id).value = value;
    get(id).dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
  }
  function key(id, key, extra = {}) {
    get(id).focus();
    form.onkeydown({ target: get(id), key, preventDefault() {}, ...extra });
  }
  return { actions, get, type, key, focused: () => document.activeElement.id, send: form.requestSubmit, restore: capture.restore, watch: capture.watch };
}
test('the first step buffers Han text even while the server is unavailable; reload resumes the same draft', () => {
  const ui = {};
  const first = openComposer(ui, () => false);
  first.type('word-text', '值得');
  first.key('word-text', 'Enter', { isComposing: true });
  first.key('word-text', 'Enter', { keyCode: 229 });
  assert.equal(ui.wordStep, undefined);
  first.key('word-text', 'Enter');
  assert.equal(first.focused(), 'word-context');
  assert.equal(first.get('word-back').hidden, false);
  first.type('word-context', 'a podcast');
  first.send();
  assert.deepEqual(first.actions, []);
  const reopened = openComposer(ui);
  assert.equal(reopened.get('word-back').hidden, false);
  assert.equal(reopened.get('word-context').value, 'a podcast');
  reopened.get('word-back').onclick();
  assert.equal(reopened.focused(), 'word-text');
  reopened.type('word-text', '值得一看');
  reopened.send();
  reopened.key('word-context', 'Enter', { shiftKey: true });
  assert.deepEqual(reopened.actions, []);
  reopened.key('word-context', 'Enter');
  assert.deepEqual(reopened.actions, [{ type: 'capture', captureKind: 'anything', text: '值得一看', context: 'a podcast' }]);
  assert.equal(ui.wordStep, undefined);
  assert.equal(ui.wordDraft, '');
});
test('blank Enter sends just the word once, including after reloading a blank context step', () => {
  const ui = {};
  const slip = openComposer(ui);
  slip.type('word-text', '试点');
  slip.key('word-text', 'Enter');
  assert.deepEqual(slip.actions, []);
  const resumed = openComposer(ui);
  resumed.key('word-context', 'Enter', { repeat: true });
  assert.deepEqual(resumed.actions, []);
  resumed.key('word-context', 'Enter');
  assert.deepEqual(resumed.actions, [{ type: 'capture', captureKind: 'anything', text: '试点' }]);
  assert.equal(resumed.focused(), 'word-text');
});

test('Escape returns to the original draft and keeps the optional note', () => {
  const slip = openComposer();
  slip.type('word-text', '他说“值得”');
  slip.send();
  slip.type('word-context', 'in a podcast');
  slip.key('word-context', 'Escape');
  assert.deepEqual(slip.actions, []);
  assert.equal(slip.focused(), 'word-text');
  slip.send();
  assert.equal(slip.get('word-context').value, 'in a podcast');
  slip.send();
  assert.deepEqual(slip.actions, [{ type: 'capture', captureKind: 'anything', text: '他说“值得”', context: 'in a podcast' }]);
});

test('English and standalone URLs bypass context, including URLs with a Han path', () => {
  for (const text of ['https://example.org/文章', 'Can we practice?']) {
    const slip = openComposer({ wordDraft: '值得', wordContext: 'a podcast' });
    slip.type('word-text', text);
    assert.equal(slip.get('word-context').hidden, true);
    slip.key('word-text', 'Enter');
    assert.deepEqual(slip.actions, [{ type: 'capture', captureKind: 'anything', text }]);
  }
});

test('sending frees the composer immediately and preserves both pending input and the next draft', () => {
  const ui = { wordDraft: '值得', wordContext: 'a podcast' };
  let pending = false;
  const slip = openComposer(ui, () => !pending);
  slip.send();
  slip.send();
  const [first] = slip.actions;
  assert.deepEqual(first, { type: 'capture', captureKind: 'anything', text: '值得', context: 'a podcast' });
  assert.equal(slip.get('word-text').value, '');
  assert.equal(slip.get('word-context').value, '');
  pending = true;
  slip.type('word-text', 'https://example.org/article');
  slip.send();
  assert.deepEqual(slip.actions, [first]);
  assert.equal(ui.wordDraft, 'https://example.org/article');
  pending = false;
  slip.send();
  assert.deepEqual(slip.actions[1], { type: 'capture', captureKind: 'anything', text: 'https://example.org/article' });
  slip.restore(first);
  assert.equal(slip.get('word-text').value, '值得');
  assert.equal(ui.wordContext, 'a podcast');
  assert.equal(slip.get('word-context').hidden, false);
  assert.equal(slip.focused(), 'word-context');
});

test('a restored screenshot can be resent without an optional note', () => {
  const ui = {};
  const slip = openComposer(ui);
  const attachmentId = 'a'.repeat(64);
  slip.restore({ type: 'capture', text: '', attachmentId });
  assert.equal(slip.get('capture-preview').hidden, false);
  assert.equal(slip.get('capture-image').getAttribute('src'), '/api/attachments/' + attachmentId);
  assert.equal(slip.get('word-text').required, false);
  assert.equal(ui.wordAttachmentId, attachmentId);
  slip.key('word-text', 'Enter');
  assert.deepEqual(slip.actions, [{ type: 'capture', captureKind: 'anything', text: '', attachmentId }]);
  assert.equal(ui.wordAttachmentId, undefined);
});

function phraseGuide(text) {
  const reply = Promise.withResolvers();
  const composer = openComposer({ stashKind: 'phrase', wordDraft: text }, () => true, () => reply.promise);
  composer.send();
  const choice = label => [...composer.get('stash-actions').children].find(el => el.textContent === label);
  async function suggest(result) {
    reply.resolve(result);
    await reply.promise;
  }
  return { ...composer, choice, suggest };
}

test('a tailored suggestion sends the displayed question about the original phrase', async () => {
  const text = '你可真行';
  const question = 'What does 可 add here?';
  const { get, actions, suggest } = phraseGuide(text);
  await suggest({ actions: ['explain', 'tone'], suggestion: question });
  const button = get('stash-suggestion');
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, question);
  button.click();
  assert.deepEqual(actions, [{ type: 'capture', captureKind: 'phrase', text, captureIntent: 'custom', question }]);
});

test('checking understanding keeps the interpretation through Back and sends it with the sentence', async () => {
  const text = '我昨天有去超市';
  const { get, choice, actions, type, send, suggest } = phraseGuide(text);
  await suggest({ actions: ['wording', 'understanding'] });
  assert.ok(choice('Check my wording'));
  choice('Check my understanding').click();
  assert.equal(get('stash-confirm').textContent, 'Show meaning');
  const response = 'I did go yesterday';
  type('stash-response', response);
  get('stash-back').click();
  choice('Check my understanding').click();
  assert.equal(get('stash-response').value, response);
  send();
  assert.deepEqual(actions, [{ type: 'capture', captureKind: 'phrase', text, captureIntent: 'understanding', response }]);
});

test('a late guide cannot interrupt a switch to free input or overwrite its draft', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { get, choice, actions, type, send, suggest } = phraseGuide('我昨天有去超市');
  t.mock.timers.tick(250);
  assert.ok(choice('Check my wording'));
  assert.equal(get('stash-aside').hidden, false);
  t.mock.timers.tick(950);
  assert.equal(get('stash-aside').querySelector('.stash-dash').hidden, false);
  choice('Something else…').click();
  assert.equal(get('stash-confirm').hidden, true);
  type('stash-response', 'Why 有?');
  get('stash-free').click();
  await suggest({ actions: ['tone', 'explain'], suggestion: 'Why use 有?' });
  const text = '我昨天有去超市\nWhy 有?';
  assert.equal(get('stash-guide').hidden, true);
  assert.equal(get('stash-suggestion').hidden, true);
  assert.equal(get('word-text').value, text);
  send();
  send();
  assert.deepEqual(actions, [{ type: 'capture', captureKind: 'anything', text }]);
});

test('a ready word can refresh its later dictionary label without polling indefinitely on failure', async t => {
  const pending = [{ id: 'new', dictionary: { pending: true } }];
  let polls = 0;
  const { watch, get } = openComposer({}, () => true, undefined, async () => { polls++; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  async function advance() {
    t.mock.timers.tick(30000);
    await Promise.resolve();
  }
  watch([], pending, 'live');
  await advance();
  assert.equal(polls, 1);
  watch([], [{ id: 'new', dictionary: { senseId: 'matched' } }], 'live');
  await advance();
  assert.equal(polls, 1);
  watch([], pending, 'live');
  for (let i = 0; i < 6; i++) await advance();
  assert.equal(polls, 4);
  assert.equal(get('word-refresh-error').hidden, true);
});
