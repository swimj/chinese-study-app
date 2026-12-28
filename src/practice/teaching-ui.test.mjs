import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { correctionLesson, demoCorrectionLesson } from '../tutor/situations/correction-lesson.ts';
import { createTeaching } from '../../public/teaching.js';

const first = { kind: 'chinese', text: '手机一响，我就容易分心。', pinyin: 'Shǒujī yì xiǎng, wǒ jiù róngyì fēnxīn.' };
const second = { kind: 'chinese', text: '我又分心了。', pinyin: 'Wǒ yòu fēnxīn le.' };
const beats = [
  { parts: [{ kind: 'text', text: 'Your phone lights up.' }] },
  { parts: [first, second, { kind: 'chinese', text: '注意。' }] },
];

function introduction(t, done = false, lesson = beats) {
  const window = new Window();
  globalThis.document = window.document;
  t.after(() => { delete globalThis.document; return window.happyDOM.close(); });
  const teaching = createTeaching(lesson, {
    done,
    markPart(el, part) { el.dataset.annotationBlock = part; },
  });
  document.body.append(teaching.element);
  return { ...teaching, window };
}

test('the rain lesson reveals the comparison only after the correction, with its role first', t => {
  const target = { form: '又', line: '昨天再下雨了。', flawedForm: '再', relatedForms: ['再'], note: '', previousPrompts: [] };
  const pair = demoCorrectionLesson(target);
  const { beats } = correctionLesson.validate({ correctionLesson: pair }, { correctionLesson: target });
  const { element, control } = introduction(t, false, beats);
  control.click();
  assert.equal(element.querySelector('.current .beat-chinese').textContent, '昨天又下雨了。');
  assert.doesNotMatch(element.textContent, /明天/);
  control.click();
  assert.match(element.textContent, /3 of 3/);
  assert.match(element.querySelector('.current p').textContent, /Keep 又.*Use 再/);
  assert.deepEqual([...element.querySelectorAll('.beat-chinese')].map(el => el.textContent),
    ['昨天又下雨了。', '要是明天再下雨，我们就待在家里。']);
  assert.equal(element.querySelector('.current .beat-translation').textContent, pair.contrast.meaning);
});

test('a saved two-beat correction keeps its inline comparison and original lookup positions', t => {
  const saved = [
    { id: 'your-line', parts: [{ kind: 'text', text: 'You wrote “昨天再下雨了”' }] },
    { id: 'the-change', parts: [
      { kind: 'text', text: 'Use 又 before 下雨 to say the rain had already returned.' },
      { kind: 'chinese', text: '昨天又下雨了。' },
      { kind: 'chinese', text: '要是明天再下雨，我们就待在家里。' },
      { kind: 'text', text: 'Here 再 looks ahead to another possible shower.' },
    ] },
  ];
  const { element, control } = introduction(t, false, saved);
  control.click();
  assert.match(element.textContent, /2 of 2/);
  assert.equal(element.querySelector('[data-annotation-block="teaching-1-2"]').textContent, '要是明天再下雨，我们就待在家里。');
  assert.match(element.textContent, /another possible shower/);
});

function assertExpanded(toggle, reading, open) {
  assert.equal(reading.getAttribute('aria-hidden'), String(!open));
  assert.equal(toggle.getAttribute('aria-expanded'), String(open));
  assert.equal(toggle.getAttribute('aria-describedby'), open ? reading.id : null);
}

test('advancing a lesson reveals the Chinese sentence and an optional pinyin button', t => {
  const { element, control, window } = introduction(t);
  assert.equal(element.querySelector('.pinyin-toggle'), null);
  control.click();
  const toggle = element.querySelector('.pinyin-toggle');
  const reading = document.getElementById(toggle.getAttribute('aria-controls'));
  assert.equal(reading.textContent, first.pinyin);
  assert.equal(reading.lang, 'zh-Latn-pinyin');
  assertExpanded(toggle, reading, false);

  const word = element.querySelector('.beat-word');
  const label = word.querySelector('.beat-pinyin');
  const hover = (type, pointerType) => word.dispatchEvent(new window.PointerEvent(type, { pointerType }));
  hover('pointerenter', 'touch');
  assert.ok(!label.classList.contains('preview'));
  assertExpanded(toggle, reading, false);
  hover('pointerenter', 'mouse');
  assert.ok(label.classList.contains('preview'));
  assertExpanded(toggle, reading, false);
  hover('pointerleave', 'mouse');
  assert.ok(!label.classList.contains('preview'));
  assertExpanded(toggle, reading, false);
  control.focus();
  hover('pointerenter', 'mouse');
  control.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(!label.classList.contains('preview'));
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
  const lesson = [beats[0], { parts: [
    { ...first, targetRanges: [{ start: 9, end: 11 }] },
    { ...second, targetRanges: [{ start: 2, end: 4 }] },
    { kind: 'chinese', text: '注意。', pinyin: '  ', targetRanges: [] },
  ] }];
  const { element, control } = introduction(t, true, lesson);
  assert.equal(control, null);
  const sentences = element.querySelectorAll('.beat-sentence');
  const readings = [first, second].map((part, index) => {
    const sentence = sentences[index];
    const source = sentence.querySelector('[data-annotation-block="teaching-1-' + index + '"]');
    assert.equal(source.textContent, part.text);
    assert.equal(source.querySelector('mark').textContent, '分心');
    const toggle = sentence.querySelector('button');
    const reading = document.getElementById(toggle.getAttribute('aria-controls'));
    assert.equal(toggle.textContent, 'Pinyin');
    assert.equal(reading.textContent, part.pinyin);
    assert.equal(reading.closest('[data-annotation-block]'), null);
    assert.ok(reading.closest('[data-lookup-ignore]'));
    assertExpanded(toggle, reading, false);
    return { toggle, reading };
  });
  assert.equal(sentences[2].querySelector('button, mark'), null);
  readings[1].toggle.click();
  assertExpanded(readings[1].toggle, readings[1].reading, true);
  assertExpanded(readings[0].toggle, readings[0].reading, false);
});

test('highlight boundaries can cut across the middle of two reading groups', t => {
  const part = { kind: 'chinese', text: '好好学习。', pinyin: 'Hǎohǎo xuéxí.', targetRanges: [{ start: 1, end: 3 }] };
  const { element } = introduction(t, true, [{ parts: [part] }]);
  const sentence = element.querySelector('.beat-chinese');
  assert.equal(sentence.textContent, part.text);
  assert.deepEqual([...sentence.querySelectorAll('mark')].map(mark => mark.textContent), ['好', '学']);
  assert.deepEqual([...sentence.querySelectorAll('.beat-word')].map(word =>
    [word.textContent, word.querySelector('.beat-pinyin').dataset.reading]), [['好好', 'Hǎohǎo'], ['学习', 'xuéxí']]);
});
