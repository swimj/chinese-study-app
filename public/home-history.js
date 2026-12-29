import { readingPreviewUrl } from './reading.js';
import { showScreenshot, showWhenVisible } from './images.js';
import { createPhotoFocus } from './photo-focus.js';
import { session } from './session.js';

// Like the Journal's time zone report, use the learner's current device zone.
// Calendar arithmetic also handles 23- and 25-hour days.
export function historyDay(time, now) {
  const date = new Date(time);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

// Input is newest first. Keep the newest slot and group before paging.
// The local date also identifies a singleton when the second word arrives.
export function dailyEntries(rows) {
  const days = new Map();
  const entries = [];
  for (const row of rows) {
    if (!row.word) {
      entries.push(row);
      continue;
    }
    const key = 'words:' + new Date(row.time).toDateString();
    if (!days.has(key)) {
      const entry = { key, time: row.time, label: row.label, words: [] };
      days.set(key, entry);
      entries.push(entry);
    }
    days.get(key).words.push({ ...row.word, title: row.text });
  }
  for (const entry of days.values()) {
    const sample = entry.words.slice(0, 3).map(word => word.title);
    entry.text = sample.join('、') + (entry.words.length > sample.length ? '…' : '');
  }
  return entries;
}

function excerpt(text) {
  const characters = Array.from(text.trim());
  return characters.length > 180 ? characters.slice(0, 179).join('') + '…' : text.trim();
}

// Resolve only the expanded row. A photo, a word in a message and a bare
// word have different amounts of context, even though all three are saves.
function previewFor(entry, state) {
  if (entry.words) return { words: entry.words };
  const { label, href, sentence, note, from } = entry;
  if (entry.saveId) return { lines: [from + ' · ' + sentence, note], action: 'Open message' };
  const id = decodeURIComponent(href.split('/').at(-1));
  if (label === 'Read') {
    return { url: readingPreviewUrl(id, state.reading.positions[id]), action: 'Continue reading' };
  }
  if (label === 'Saved') {
    const item = state.saved.find(item => 'saved:' + item.id === id);
    const source = item.source !== entry.text && item.source !== item.detail ? item.source : '';
    return { lines: [source, item.detail], action: 'Open saved item' };
  }
  const chat = label === 'Chatted';
  const turns = chat ? state.chat : state.tutor;
  const index = turns.findIndex(turn => turn.id === id);
  const reply = index === -1 ? undefined : turns[index + 1];
  let text;
  if (reply?.role === 'assistant' && reply.kind !== 'observation' && (!reply.wordIntakeId || reply.wordIntakeId === id)) {
    text = reply.text;
  } else if (chat) {
    // Only the selected chat has a transcript in the Home response.
    const threadId = state.historyExchanges.find(exchange => exchange.id === id)?.threadId;
    const thread = state.threads.find(thread => thread.id === threadId);
    if (thread?.title !== entry.text) text = thread?.title;
  }
  return { lines: [text], action: chat ? 'Resume chat' : 'Reopen question' };
}

export function createHomeHistory({ get, node, link, loadReadingPreviews }) {
  const list = get('history-entries');
  const earlier = get('history-earlier');
  const undated = get('history-undated');
  const batch = 15;
  let limit = batch;
  let rows = [];
  let entries = [];
  let zone;
  let state;
  let expanded;
  let current;
  let origin;
  let midnight;
  let visible;
  let sources;

  // Several saved words and the original exchange can link to one message.
  function entryKey({ key, saveId, href }) { return key || saveId || href; }

  function row({ label, text, more, photo, time, words: saves }, key) {
    const button = node('button', undefined, 'history-entry');
    button.type = 'button';
    button.dataset.historyKey = key;
    if (key === current) button.setAttribute('aria-current', 'true');
    button.setAttribute('aria-expanded', String(expanded === key));
    const words = node('span');
    if (photo) {
      const image = node('img', undefined, 'history-thumbnail');
      image.alt = photo.focus ? 'Photo with a marked detail' : 'Attached photo';
      if (text === 'Photo') {
        const when = new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        text = (photo.focus ? 'Marked photo' : 'Photo') + ' · ' + when;
        image.alt = 'Photo from ' + new Date(time).toLocaleString();
      }
      image.onerror = () => { image.style.visibility = 'hidden'; };
      showWhenVisible(image, photo.path + '?thumbnail');
      words.className = 'entry-with-photo';
      words.append(image);
    }
    words.append(node('span', text, 'entry-text'));
    if (saves?.length > 1) words.append(node('small', saves.length + ' words'));
    if (more) words.append(node('small', more + (more === 1 ? ' more message' : ' more messages')));
    button.append(node('span', label, 'entry-label'), words);
    return button;
  }

  function viewPhoto(entry, image) {
    const dialog = node('dialog', undefined, 'history-viewer');
    dialog.ariaLabel = image.alt;
    const close = node('button', 'Close');
    close.onclick = () => dialog.close();
    const zoom = node('button', 'Actual size');
    const stage = node('div', undefined, 'history-stage');
    // Move the loaded frame so zoom never needs another request or decode.
    const frame = image.closest('.photo-frame');
    const preview = frame.parentElement;
    stage.classList.add('photo-focus');
    stage.append(frame);
    stage.tabIndex = -1;
    stage.setAttribute('role', 'region');
    stage.ariaLabel = 'Photo';
    zoom.onclick = () => {
      const actual = stage.classList.toggle('actual-size');
      stage.tabIndex = actual ? 0 : -1;
      zoom.textContent = actual ? 'Fit to screen' : 'Actual size';
    };
    dialog.append(close, zoom, stage);
    dialog.onclose = () => {
      preview.append(frame);
      dialog.remove();
      const trigger = list.querySelector('.history-photo');
      if (trigger?.dataset.historyKey === entryKey(entry)) trigger.focus({ preventScroll: true });
    };
    dialog.onkeydown = event => event.stopPropagation();
    document.body.append(dialog);
    dialog.showModal();
    zoom.hidden = image.naturalWidth <= image.width && image.naturalHeight <= image.height;
  }

  function photoPreview(entry) {
    const button = node('button', undefined, 'history-photo');
    button.type = 'button';
    button.dataset.historyKey = entryKey(entry);
    button.setAttribute('aria-haspopup', 'dialog');
    const frame = node('span');
    // Reserve the space before fetching the original. A thumbnail can
    // already tell us this is a wide image, or even a tiny one.
    const thumb = findRow(entryKey(entry))?.querySelector('img');
    if (thumb?.naturalWidth) {
      frame.style.aspectRatio = thumb.naturalWidth + ' / ' + thumb.naturalHeight;
      if (Math.max(thumb.naturalWidth, thumb.naturalHeight) < 128)
        frame.style.maxWidth = thumb.naturalWidth + 'px';
    } else frame.style.height = 'var(--photo-max-height)';
    const image = node('img');
    image.alt = entry.text === 'Photo'
      ? 'Photo from ' + new Date(entry.time).toLocaleString()
      : 'Photo · ' + entry.text;
    frame.append(image);
    const focus = createPhotoFocus(frame);
    const caption = node('span', 'Loading photo…');
    button.append(frame, caption);
    button.disabled = true;
    image.onload = () => {
      focus.set(entry.photo.focus);
      caption.textContent = 'View full size';
      button.disabled = false;
    };
    image.onerror = () => {
      frame.style.visibility = 'hidden';
      caption.textContent = 'Photo unavailable';
    };
    button.onclick = () => {
      button.focus({ preventScroll: true });
      viewPhoto(entry, image);
    };
    showScreenshot(image, entry.photo.path);
    return button;
  }

  function wordPreview(entry, words) {
    const list = node('ul', undefined, 'history-preview history-words');
    list.setAttribute('role', 'list');
    for (const word of words) {
      const item = node('li');
      item.dataset.wordKey = word.key;
      if (words.length > 1) {
        const title = node('strong', word.title);
        title.lang = 'zh';
        item.append(title);
      }
      const gloss = [word.pinyin, word.meaning].filter(Boolean).join(' · ');
      if (gloss) item.append(node('span', gloss));
      if (word.sentence && (!gloss || words.length === 1))
        item.append(node('p', [word.from, word.sentence].filter(Boolean).join(' · ')));
      if (words.length === 1 && word.example)
        item.append(node('p', [word.example, word.translation].filter(Boolean).join(' ')));
      if (word.note || word.context) item.append(node('p', word.note || word.context, 'history-note'));
      if (word.action) {
        const a = link(word.action, word.href);
        a.dataset.historyKey = entry.key;
        a.dataset.wordKey = word.key;
        a.setAttribute('aria-label', word.action + ' · ' + word.title);
        item.append(a);
      }
      list.append(item);
    }
    return list;
  }

  function preview(entry, { words, lines = [], url, action }) {
    if (words) return wordPreview(entry, words);
    const detail = node('div', undefined, 'history-preview');
    if (entry.photo) detail.append(photoPreview(entry));
    for (const text of lines) if (text) detail.append(node('p', excerpt(text)));
    if (url) {
      const passage = node('p');
      passage.dataset.readingPreview = url;
      detail.append(passage);
    }
    if (action) {
      const a = link(action, entry.href);
      a.dataset.historyKey = entryKey(entry);
      detail.append(a);
    }
    return detail;
  }

  function wordElement(tag, key) {
    return [...list.querySelectorAll(tag + '[data-word-key]')].find(el => el.dataset.wordKey === key);
  }

  function showEntries() {
    const now = new Date();
    const active = document.activeElement;
    const focused = list.contains(active) && active.dataset.historyKey;
    // A new row can push the last visible item just beyond the old limit.
    for (const keep of [focused, origin?.key, expanded]) {
      if (keep) limit = Math.max(limit, entries.findIndex(entry => entryKey(entry) === keep) + 1);
    }
    earlier.hidden = entries.length <= limit;
    const page = entries.slice(0, limit);
    const open = expanded && page.find(entry => entryKey(entry) === expanded);
    const detail = open && previewFor(open, state);
    const snapshot = JSON.stringify([zone, now.toDateString(), page, expanded, current, open?.words ? undefined : detail]);
    if (visible === snapshot) return;
    // Hold the visible word still when a new save moves the open list up
    // the feed or inserts a word above the viewport.
    const anchor = open?.words && findRow(expanded)?.getBoundingClientRect().bottom < 0 &&
      [...list.querySelectorAll('li')].find(li => li.getBoundingClientRect().bottom > 0);
    const top = anchor && anchor.getBoundingClientRect().top;
    visible = snapshot;
    clearTimeout(midnight);
    if (page.length) {
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      midnight = setTimeout(showEntries, next - now);
    }
    let day;
    const items = [];
    for (const entry of page) {
      const heading = historyDay(entry.time, now);
      if (heading !== day) items.push(node('h3', heading));
      day = heading;
      items.push(row(entry, entryKey(entry)));
      if (entry === open) items.push(preview(entry, detail));
    }
    list.replaceChildren(...items);
    if (detail?.url) loadReadingPreviews();
    if (anchor) {
      const replacement = wordElement('li', anchor.dataset.wordKey);
      if (replacement) window.scrollBy(0, replacement.getBoundingClientRect().top - top);
    }
    if (focused) {
      const a = active.tagName === 'A' && expanded === focused &&
        (active.dataset.wordKey ? wordElement('a', active.dataset.wordKey) : list.querySelector('a'));
      (a || findRow(focused))?.focus({ preventScroll: true });
    }
  }

  function findRow(key) {
    return [...list.querySelectorAll('.history-entry')].find(button => button.dataset.historyKey === key);
  }

  earlier.onclick = () => {
    const firstNew = entries[limit];
    limit += batch;
    showEntries();
    findRow(entryKey(firstNew)).focus();
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('.history-entry');
    if (button) {
      const key = button.dataset.historyKey;
      expanded = key === expanded ? undefined : key;
      showEntries();
      findRow(key).focus({ preventScroll: true });
      return;
    }
    const a = event.target.closest('a');
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      // Remember the row on this Home visit, so Back works even after
      // reloading a linked exchange. Pasted links have no return marker.
      origin = { key: a.dataset.historyKey, word: a.dataset.wordKey, top: window.scrollY,
        offset: a.getBoundingClientRect().top, limit, view: session?.view };
      history.replaceState({ ...history.state, historyReturn: origin }, '');
    }
  });
  list.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !expanded) return;
    event.preventDefault();
    const key = expanded;
    expanded = undefined;
    showEntries();
    findRow(key)?.focus();
  });

  function regroup() {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    entries = dailyEntries(rows);
    showEntries();
  }
  function checkZone() {
    if (state && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) regroup();
  }
  window.addEventListener('focus', checkZone);
  document.addEventListener('visibilitychange', checkZone);

  function render(updatedRows, updated) {
    rows = updatedRows;
    state = updated;
    const { tutor, chat } = state.undatedQuestions ?? {};
    get('home-welcome').hidden = Boolean(rows.length || tutor || chat || state.saved.length ||
      state.threads.some(t => t.hasTurns) || Object.keys(state.reading.positions).length);
    get('history-title').hidden = get('home-history').hidden = !rows.length;
    regroup();
    if (sources?.tutor === tutor && sources?.chat === chat) return;
    sources = { tutor, chat };
    undated.hidden = !tutor && !chat;
    undated.replaceChildren('Some earlier questions have no date. Find them in ');
    if (tutor) undated.append(link('questions', '#home/words'));
    if (tutor && chat) undated.append(' or ');
    if (chat) undated.append(link('chats', '#chat'));
    undated.append('.');
  }

  function restore() {
    if (!state) return false;
    const { historyReturn, ...rest } = history.state || {};
    const target = origin || historyReturn;
    origin = undefined;
    if (historyReturn) history.replaceState(rest, '');
    if (!target || target.view !== session?.view) return false;
    limit = Math.max(limit, target.limit);
    expanded = target.key;
    showEntries();
    const link = target.word && wordElement('a', target.word);
    // Opening a passage can move its Read row above the word list.
    window.scrollTo(0, link && target.top ? window.scrollY + link.getBoundingClientRect().top - target.offset : target.top);
    (link || findRow(target.key))?.focus({ preventScroll: true });
    return true;
  }
  const exchangeKey = id => '#home/exchange/' + encodeURIComponent(id);
  function focusQuestion(id) {
    const key = id ? exchangeKey(id) : undefined;
    if (key === current) return;
    current = key;
    if (expanded === current) expanded = undefined;
    showEntries();
  }
  return { render, restore, focusQuestion, destination: id => findRow(exchangeKey(id)) };
}
