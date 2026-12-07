import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { createTeaching } from './public/teaching.js';

const first = { kind: 'chinese', text: '手机一响，我就容易分心。', pinyin: 'Shǒujī yì xiǎng, wǒ jiù róngyì fēnxīn.' };
const second = { kind: 'chinese', text: '我又分心了。', pinyin: 'Wǒ yòu fēnxīn le.' };
const beats = [
  { parts: [{ kind: 'text', text: 'Your phone lights up.' }] },
  { parts: [first, second, { kind: 'chinese', text: '注意。' }] },
];

function introduction(t, done = false) {
  const window = new Window();
  globalThis.document = window.document;
  t.after(() => { delete globalThis.document; return window.happyDOM.close(); });
  const teaching = createTeaching(beats, {
    done,
    markPart(el, part) { el.dataset.annotationBlock = part; },
  });
  document.body.append(teaching.element);
  return { ...teaching, window };
}

function assertExpanded(toggle, reading, open) {
  assert.equal(reading.hidden, !open);
  assert.equal(toggle.getAttribute('aria-expanded'), String(open));
  assert.equal(toggle.getAttribute('aria-describedby'), open ? reading.id : null);
}

test('advancing a lesson reveals the Chinese sentence and an optional pinyin button', t => {
  const { element, control, window } = introduction(t);
  assert.equal(element.querySelector('.pinyin-toggle'), null);
  control.click();
  const toggle = element.querySelector('button[aria-label="Pinyin for ' + first.text + '"]');
  const reading = document.getElementById(toggle.getAttribute('aria-controls'));
  assert.equal(reading.textContent, first.pinyin);
  assert.equal(reading.lang, 'zh-Latn-pinyin');
  assertExpanded(toggle, reading, false);

  const disclosure = toggle.closest('[data-lookup-ignore]');
  const hover = (type, pointerType) => disclosure.dispatchEvent(new window.PointerEvent(type, { pointerType }));
  hover('pointerenter', 'touch');
  assertExpanded(toggle, reading, false);
  hover('pointerenter', 'mouse');
  assertExpanded(toggle, reading, true);
  hover('pointerleave', 'mouse');
  assertExpanded(toggle, reading, false);
  control.focus();
  hover('pointerenter', 'mouse');
  control.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assertExpanded(toggle, reading, false);

  toggle.focus();
  assert.equal(document.activeElement, toggle);
  assertExpanded(toggle, reading, false);
  toggle.click();
  assertExpanded(toggle, reading, true);
  control.focus();
  assertExpanded(toggle, reading, false);
});

test('a completed introduction keeps each reading separate from the annotated sentence', t => {
  const { element, control } = introduction(t, true);
  assert.equal(control, null);
  const sentences = element.querySelectorAll('.beat-sentence');
  const readings = [first, second].map((part, index) => {
    const sentence = sentences[index];
    const source = sentence.querySelector('[data-annotation-block="teaching-1-' + index + '"]');
    assert.equal(source.textContent, part.text);
    const toggle = sentence.querySelector('button');
    const reading = document.getElementById(toggle.getAttribute('aria-controls'));
    assert.equal(toggle.getAttribute('aria-label'), 'Pinyin for ' + part.text);
    assert.equal(reading.textContent, part.pinyin);
    assert.equal(reading.closest('[data-annotation-block]'), null);
    assert.ok(reading.closest('[data-lookup-ignore]'));
    assertExpanded(toggle, reading, false);
    return { toggle, reading };
  });
  assert.equal(sentences[2].querySelector('button'), null);
  readings[1].toggle.click();
  assertExpanded(readings[1].toggle, readings[1].reading, true);
  assertExpanded(readings[0].toggle, readings[0].reading, false);
});
