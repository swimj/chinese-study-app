let readingId = 0;

function setExpanded(toggle, open) {
  const reading = toggle.nextElementSibling;
  reading.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  if (open) toggle.setAttribute('aria-describedby', reading.id);
  else toggle.removeAttribute('aria-describedby');
}

// A mouse hover can reveal a reading while keyboard focus is elsewhere.
function dismissOnEscape(event) {
  if (event.key !== 'Escape') return;
  for (const toggle of document.querySelectorAll('.pinyin-toggle[aria-expanded="true"]')) {
    setExpanded(toggle, false);
  }
}

export function pinyinDisclosure({ form, pinyin }) {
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
  toggle.textContent = 'pinyin';
  toggle.lang = 'en';
  toggle.setAttribute('aria-label', 'Pinyin for ' + form);
  toggle.setAttribute('aria-controls', reading.id);
  disclosure.append(toggle, reading);
  setExpanded(toggle, false);
  disclosure.onpointerenter = event => { if (event.pointerType === 'mouse') setExpanded(toggle, true); };
  disclosure.onpointerleave = event => { if (event.pointerType === 'mouse') setExpanded(toggle, false); };
  toggle.onclick = () => setExpanded(toggle, reading.hidden);
  toggle.onblur = () => setExpanded(toggle, false);
  document.addEventListener('keydown', dismissOnEscape);
  return disclosure;
}
