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
  const capture = createCapture({ get, ui, canSubmit, guide, refresh, persist() {}, submit(action) {
    actions.push(action);
    ui.stashPendingId = String(actions.length);
    ui.pending = { ...action, id: ui.stashPendingId };
    capture.setBusy(true, true);
  } });
  function confirm() {
    const action = ui.pending;
    delete ui.pending;
    capture.confirmed(action);
    capture.setBusy(false, false);
  }
  if (!get('stash-choices').hidden) get('stash-anything').click();
  function type(id, value) {
    get(id).value = value;
    get(id).dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
  }
  function key(id, key, extra = {}) {
    get(id).focus();
    form.onkeydown({ target: get(id), key, preventDefault() {}, ...extra });
  }
  return { actions, get, type, key, confirm, capture, focused: () => document.activeElement.id, send: form.requestSubmit, restore: capture.restore, watch: capture.watch };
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
  assert.equal(ui.wordDraft, '值得一看');
  reopened.confirm();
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
  assert.equal(resumed.focused(), 'word-context');
  resumed.confirm();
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

test('a delayed save locks the entry and its context until confirmed', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ui = { wordDraft: '值得', wordContext: 'a podcast', wordStep: 'context' };
  const slip = openComposer(ui);
  slip.send();
  slip.key('word-context', 'Enter');
  slip.key('word-context', 'Escape');
  slip.get('word-back').click();
  assert.deepEqual(slip.actions, [{ type: 'capture', captureKind: 'anything', text: '值得', context: 'a podcast' }]);
  assert.equal(slip.get('word-text').value, '值得');
  assert.equal(slip.get('word-context').value, 'a podcast');
  assert.equal(slip.get('word-context').readOnly, true);
  assert.equal(slip.get('word-context').hidden, false);
  const button = slip.get('capture-submit');
  t.mock.timers.tick(219);
  assert.equal(button.dataset.waiting, undefined);
  assert.equal(slip.get('stash-wait').textContent, '');
  t.mock.timers.tick(1);
  assert.equal(button.dataset.waiting, '');
  assert.equal(slip.get('stash-wait').textContent, 'Saving…');
  slip.confirm();
  assert.equal(button.dataset.waiting, undefined);
  assert.equal(slip.get('stash-wait').textContent, '');
  assert.equal(slip.get('word-text').value, '');
  assert.equal(slip.get('word-context').value, '');
  assert.equal(slip.focused(), 'word-text');
  slip.type('word-text', 'https://example.org/article');
  slip.send();
  assert.deepEqual(slip.actions[1], { type: 'capture', captureKind: 'anything', text: 'https://example.org/article' });
  slip.confirm();
  t.mock.timers.tick(250);
  assert.equal(button.dataset.waiting, undefined);
});

test('an older tab keeps an independent draft across confirmation or rejection', () => {
  const pending = { id: 'old', type: 'capture', captureKind: 'anything', text: '值得', context: 'a podcast' };
  const ui = { pending, wordDraft: 'A newer note' };
  const slip = openComposer(ui);
  slip.confirm();
  assert.equal(slip.get('word-text').value, 'A newer note');
  slip.restore(pending);
  assert.equal(slip.get('word-text').value, 'A newer note');
  assert.equal(ui.captureHandoffs[0].text, '值得');
  slip.get('word-form').ownerDocument.querySelector('.capture-handoff button').click();
  assert.equal(slip.get('word-text').value, '值得');
  assert.equal(ui.wordContext, 'a podcast');
  assert.equal(ui.captureHandoffs[0].text, 'A newer note');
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
  assert.equal(ui.wordAttachmentId, attachmentId);
  slip.confirm();
  assert.equal(ui.wordAttachmentId, undefined);
});

function phraseGuide(text) {
  const reply = Promise.withResolvers();
  const ui = { stashKind: 'phrase', wordDraft: text };
  const composer = openComposer(ui, () => true, () => reply.promise);
  composer.send();
  const choice = label => [...composer.get('stash-actions').children].find(el => el.textContent === label);
  async function suggest(result) {
    reply.resolve(result);
    await reply.promise;
  }
  return { ...composer, choice, suggest, ui };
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

test('the selected option stays put through a late guide, reload and retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { choice, get, suggest, ui, actions } = phraseGuide('我昨天有去超市');
  t.mock.timers.tick(250);
  const button = choice('Check my wording');
  button.click();
  button.click();
  choice('Something else…').click();
  await suggest({ actions: ['tone', 'explain'], suggestion: 'Why use 有?' });
  t.mock.timers.tick(220);
  assert.equal(button.dataset.waiting, '');
  assert.equal(get('stash-suggestion').hidden, true);
  assert.equal(actions.length, 1);
  const resumed = openComposer(structuredClone(ui));
  resumed.capture.setBusy(true, true);
  t.mock.timers.tick(220);
  assert.equal(resumed.get('stash-actions').querySelector('[data-waiting]').textContent, 'Check my wording');
  resumed.confirm();
  assert.equal(resumed.get('stash-guide').hidden, true);
});

test('a typed reply stays editable after rejection and survives reload while pending', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const slip = phraseGuide('你可真行');
  await slip.suggest({ actions: ['tone', 'explain'] });
  slip.choice('What tone does this have?').click();
  slip.type('stash-response', 'After I got to the station');
  slip.send();
  t.mock.timers.tick(220);
  assert.equal(slip.get('stash-confirm').dataset.waiting, '');
  assert.equal(slip.get('stash-response').readOnly, true);
  const resumed = openComposer(structuredClone(slip.ui));
  assert.equal(resumed.get('stash-response').value, 'After I got to the station');
  resumed.restore(slip.ui.pending, 400);
  resumed.capture.setBusy(false, false);
  assert.equal(resumed.get('stash-response').readOnly, false);
  resumed.type('stash-response', 'After I missed the train');
  resumed.send();
  assert.equal(resumed.actions[0].response, 'After I missed the train');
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
  let polls = 0;
  const { watch, get } = openComposer({}, () => true, undefined, async () => { polls++; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  async function advance() {
    t.mock.timers.tick(30000);
    await Promise.resolve();
  }
  watch(false, 'new');
  await advance();
  assert.equal(polls, 1);
  watch(false);
  await advance();
  assert.equal(polls, 1);
  watch(false, 'new');
  for (let i = 0; i < 6; i++) await advance();
  assert.equal(polls, 4);
  assert.equal(get('word-refresh-error').hidden, true);
});
