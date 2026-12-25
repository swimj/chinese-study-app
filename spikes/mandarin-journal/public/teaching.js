// Teaching beats the learner advances one at a time. Earlier beats stay visible.
import { lessonPinyin } from './lesson-pinyin.js';
import { pinyinDisclosure } from './pinyin-disclosure.js';

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

// Preserve the complete source text and its UTF-16 offsets for word lookup.
export function appendMarkedText(element, text, ranges = [], from = 0, to = text.length) {
  let offset = from;
  for (const range of ranges) {
    const start = Math.max(range.start, from);
    const end = Math.min(range.end, to);
    if (start >= end) continue;
    const mark = node('mark', text.slice(start, end));
    if (start === from && end === to) mark.className = 'whole-word';
    element.append(text.slice(offset, start), mark);
    offset = end;
  }
  element.append(text.slice(offset, to));
}

// Generated text reserves its own width without entering a selection. The
// disclosure supplies one complete, accessible reading outside the lookup block.
function label(reading) {
  const el = node('span', undefined, 'beat-pinyin');
  el.dataset.reading = reading;
  el.dataset.lookupIgnore = '';
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function appendSentence(element, { text, targetRanges, pinyin }) {
  if (!pinyin?.trim()) return appendMarkedText(element, text, targetRanges);
  const words = lessonPinyin(text, pinyin);
  if (!words) {
    element.append(label(pinyin));
    return appendMarkedText(element, text, targetRanges);
  }
  let offset = 0;
  for (const { start, end, reading } of words) {
    // Keep opening quotes with the following word and stops with the preceding one.
    const stop = end + (text.slice(end).match(/^[\p{P}--[\p{Ps}\p{Pi}]]+/v)?.[0].length ?? 0);
    const unit = node('span', undefined, 'beat-unit');
    const word = node('span', undefined, 'beat-word');
    // Leave room for attached punctuation if the reading itself fills a line.
    const punctuation = start - offset + stop - end;
    if (punctuation) word.style.setProperty('--punctuation-width', punctuation + 'em');
    appendMarkedText(unit, text, targetRanges, offset, start);
    word.append(label(reading));
    appendMarkedText(word, text, targetRanges, start, end);
    unit.append(word);
    appendMarkedText(unit, text, targetRanges, end, stop);
    element.append(unit);
    offset = stop;
  }
  appendMarkedText(element, text, targetRanges, offset);
}

/** One beat as a list item. */
export function renderBeat(beat, beatIndex, markPart) {
  const item = node('li', undefined, 'beat');
  for (const [partIndex, part] of beat.parts.entries()) {
    const text = node('p', undefined, 'beat-' + part.kind);
    if (part.kind === 'chinese') appendSentence(text, part);
    else text.textContent = part.text;
    markPart?.(text, `teaching-${beatIndex}-${partIndex}`);
    if (part.kind === 'chinese') {
      const sentence = node('div', undefined, 'beat-sentence');
      text.lang = 'zh-Hans';
      sentence.append(text);
      if (part.pinyin?.trim()) sentence.append(pinyinDisclosure({ form: part.text, pinyin: part.pinyin }, text));
      item.append(sentence);
    } else item.append(text);
  }
  return item;
}

/**
 * A teaching sequence with its Continue control. `shown` beats are visible at
 * first; Continue reveals the next and, after the last, calls onDone and
 * removes itself. With `done`, every beat is shown and there is no control.
 */
export function createTeaching(beats, { shown = 1, done = false, markPart, onAdvance = () => {}, onDone = () => {} } = {}) {
  const element = node('section', undefined, 'teaching');
  element.setAttribute('aria-label', 'Introduction');
  const list = node('ol', undefined, 'beats');
  list.setAttribute('aria-live', 'polite');
  let count = done ? beats.length : Math.min(Math.max(shown, 1), beats.length);
  for (let i = 0; i < count; i++) list.append(renderBeat(beats[i], i, markPart));
  list.lastElementChild?.classList.add('current');
  const progress = node('p', undefined, 'small card-type');
  const updateProgress = () => { progress.textContent = 'Introduction · ' + count + ' of ' + beats.length; };
  updateProgress();
  element.append(progress, list);
  if (done) return { element, control: null };
  const control = node('button', 'Continue', 'primary teaching-next');
  control.type = 'button';
  control.setAttribute('aria-keyshortcuts', 'Space');
  control.onclick = () => {
    if (count < beats.length) {
      list.lastElementChild?.classList.remove('current');
      const item = renderBeat(beats[count], count, markPart);
      count++;
      item.classList.add('current');
      list.append(item);
      updateProgress();
      onAdvance(count);
      control.scrollIntoView({ block: 'nearest' });
      return;
    }
    list.lastElementChild?.classList.remove('current');
    control.remove();
    onDone();
  };
  element.append(control);
  return { element, control };
}
