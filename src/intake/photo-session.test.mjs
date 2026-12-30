import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { createPhotoSession } from '../../public/photo-session.js';

const first = { id: 'first', text: 'Near work', reply: 'There’s a red coat behind the glass.', suggestion: 'Which measure word?' };
const photo = { id: 'photo', note: first.text, turns: [first] };
const word = { form: '大衣', pinyin: 'dàyī', meaning: 'overcoat', example: '我想试试那件红大衣。', translation: 'I’d like to try on that red coat.' };

function open(t, initial = photo) {
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document });
  t.after(() => { delete globalThis.window; delete globalThis.document; return window.happyDOM.close(); });
  const [panel, done, back, image] = ['section', 'button', 'button', 'img'].map(tag => document.createElement(tag));
  document.body.append(panel, done, back);
  image.src = 'blob:original';
  const sends = [];
  const choices = [];
  const session = createPhotoSession({
    panel, done, back, onClose: () => session.destroy(),
    onSend: (text, focus) => sends.push({ text, focus }),
    onLearn: (id, linked) => choices.push({ id, linked }),
  });
  session.render(initial, image);
  const get = selector => panel.querySelector(selector);
  const input = get('textarea');
  const send = () => get('form').requestSubmit();
  return { session, image, panel, done, back, sends, choices, get, input, send };
}

test('waiting for the first response uses the existing photo, with no duplicate note or demand to reply', t => {
  const { session, image, panel, done, get, sends } = open(t, { ...photo, turns: [] });
  assert.equal(get('img'), image);
  assert.equal(get('form').hidden, true);
  session.render(photo);
  session.render(photo);
  assert.equal(get('img'), image);
  assert.equal(panel.querySelectorAll('.photo-note').length, 1);
  assert.equal(get('.photo-suggestion').textContent, first.suggestion);
  assert.equal(get('form').hidden, false);
  done.click();
  assert.equal(panel.hidden, true);
  assert.deepEqual(sends, []);
});

test('a mark and text stay in the draft through cancellation and retry, then become one message', t => {
  const { session, back, get, input, send, sends } = open(t);
  input.value = 'What is this called?';
  get('.photo-pencil').click();
  assert.equal(get('.photo-conversation').hidden, true);
  const point = get('.photo-editor .photo-point');
  Object.defineProperties(point, { clientWidth: { value: 320 }, clientHeight: { value: 640 } });
  point.click();
  assert.equal(get('.photo-conversation').hidden, false);
  assert.equal(get('.photo-attachment').hidden, false);
  assert.deepEqual(sends, []);
  get('.photo-preview').click();
  back.click();
  send();
  session.setBusy(true);
  session.render(photo);
  session.setBusy(false);
  assert.equal(input.value, 'What is this called?');
  assert.equal(get('.photo-attachment').hidden, false);
  send();
  const focus = { x: .38, y: .44, width: .24, height: .12 };
  assert.deepEqual(sends, Array(2).fill({ text: 'What is this called?', focus }));
  const next = { id: 'two', ...sends[0], word, reply: 'The red coat is a 大衣.' };
  session.render({ ...photo, turns: [first, next] });
  assert.equal(input.value, '');
  assert.equal(get('.photo-attachment').hidden, true);
  assert.equal(get('.photo-marked .photo-mark').style.left, '38%');
  assert.equal(get('.photo-outgoing').textContent, next.text);
  assert.equal(get('.photo-meaning').hidden, true);
});

test('a linked word reopens with its own marked turn and saving or unlinking preserves other drafts', t => {
  const focus = { x: .3, y: .4, width: .2, height: .1 };
  const second = { id: 'two', text: '', focus, word, reply: 'The red coat is a 大衣.', linked: true };
  const { session, get, choices, input } = open(t, { ...photo, turns: [first, second] });
  assert.equal(get('.photo-marked .photo-mark').style.left, '30%');
  assert.equal(get('.photo-meaning').hidden, false);
  assert.equal(get('.photo-meaning strong').textContent, '大衣');
  input.value = 'Another question';
  get('.photo-meaning button').click();
  session.render({ ...photo, turns: [first, { ...second, linked: false }] });
  get('.photo-meaning button').click();
  assert.deepEqual(choices, [{ id: 'two', linked: false }, { id: 'two', linked: true }]);
  assert.equal(input.value, 'Another question');
});

test('a reopened pending or failed question shows the exact detail before retry', t => {
  const focus = { x: .3, y: .4, width: .2, height: .1 };
  const waiting = { text: 'What about this one?', focus };
  const { session, get, input } = open(t, { ...photo, waiting });
  assert.equal(input.value, waiting.text);
  assert.equal(get('.photo-preview .photo-mark').style.left, '30%');
  session.render({ ...photo, turns: [first, { id: 'two', ...waiting, reply: 'A coat.' }] });
  assert.equal(input.value, '');
  assert.equal(get('.photo-attachment').hidden, true);
  assert.equal(get('.photo-marked .photo-mark').style.left, '30%');
});
