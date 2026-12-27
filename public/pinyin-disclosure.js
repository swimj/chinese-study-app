let readingId = 0;

function setExpanded(toggle, open) {
  const reading = toggle.nextElementSibling;
  reading.setAttribute('aria-hidden', String(!open));
  toggle.setAttribute('aria-expanded', String(open));
  if (open) toggle.setAttribute('aria-describedby', reading.id);
  else toggle.removeAttribute('aria-describedby');
}

function onMouseHover(target, show) {
  target.onpointerenter = event => { if (event.pointerType === 'mouse') show(true); };
  target.onpointerleave = event => { if (event.pointerType === 'mouse') show(false); };
}

// A mouse hover can reveal a reading while keyboard focus is elsewhere.
function dismissOnEscape(event) {
  if (event.key !== 'Escape') return;
  for (const label of document.querySelectorAll('.beat-pinyin.preview')) {
    label.classList.remove('preview');
  }
  for (const toggle of document.querySelectorAll('.pinyin-toggle[aria-expanded="true"]')) {
    setExpanded(toggle, false);
  }
}

export function pinyinDisclosure({ form, pinyin }, sentence) {
  const disclosure = document.createElement('span');
  disclosure.className = 'pinyin-disclosure';
  disclosure.dataset.lookupIgnore = '';
  const reading = document.createElement('span');
  reading.textContent = pinyin;
  reading.id = 'practice-reading-' + ++readingId;
  reading.lang = 'zh-Latn-pinyin';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'pinyin-toggle';
  toggle.textContent = sentence ? 'Pinyin' : 'pinyin';
  toggle.lang = 'en';
  if (!sentence) toggle.setAttribute('aria-label', 'Pinyin for ' + form);
  toggle.setAttribute('aria-controls', reading.id);
  disclosure.append(toggle, reading);
  setExpanded(toggle, false);
  if (sentence) {
    // Each label belongs to its word, or to the sentence for an unmatched reading.
    for (const label of sentence.querySelectorAll('.beat-pinyin')) {
      onMouseHover(label.parentElement, hover => label.classList.toggle('preview', hover));
    }
  } else {
    onMouseHover(disclosure, hover => setExpanded(toggle, hover));
  }
  toggle.onclick = () => {
    sentence?.querySelector('.beat-pinyin.preview')?.classList.remove('preview');
    setExpanded(toggle, toggle.getAttribute('aria-expanded') !== 'true');
  };
  toggle.onblur = () => setExpanded(toggle, false);
  document.addEventListener('keydown', dismissOnEscape);
  return disclosure;
}
