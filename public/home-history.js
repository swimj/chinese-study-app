import { savedPieceHref } from './home.js';
import { trackDisplay } from './display.js';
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
  if (entry.save) return {};
  const { label, href } = entry;
  const id = decodeURIComponent(href.split('/').at(-1));
  if (label === 'Read') {
    return { url: readingPreviewUrl(id, state.reading.positions[id]), action: 'Continue reading' };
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

function createNoteDetails({ node, link, retryControl }) {
  function wordDestination({ form, intakeId, status, words }) {
    const entry = node('li', 'Word intake · ');
    const formLabel = node('span', form);
    formLabel.lang = 'zh';
    if (words.length === 1 && words[0].title === form) {
      const word = link(form, savedPieceHref(words[0].id));
      word.lang = 'zh';
      entry.append(word);
      return entry;
    }
    entry.append(formLabel);
    if (status === 'pending') entry.append(node('span', 'Preparing…', 'external-intake-status'));
    if (status === 'clarify') {
      entry.append(link('Reply to tutor', '#home/words/' + encodeURIComponent(intakeId), 'external-intake-status'));
    }
    if (status === 'failed') {
      entry.append(node('span', 'Couldn’t prepare this word.', 'external-intake-status'),
        retryControl('Retry word intake', { type: 'retryWord', intakeId }));
    }
    if (status === 'ready') {
      if (!words.length) entry.append(node('span', 'This word is no longer saved.', 'external-intake-status'));
      for (const word of words) {
        const destination = link(word.title, savedPieceHref(word.id), 'external-intake-status');
        destination.lang = 'zh';
        entry.append(destination);
      }
    }
    return entry;
  }

  function triageDetails(save) {
    const triage = save.triage;
    const details = node('div', undefined, 'external-triage');
    details.tabIndex = -1;
    if (triage.status === 'pending') {
      details.append(node('p', 'Checking where this note fits…'));
    } else if (triage.status === 'failed') {
      details.append(node('p', 'Couldn’t review this note.'),
        retryControl('Retry note review', { type: 'retryExternalTriage', noteId: save.id }));
    } else {
      const choices = node('ul');
      for (const intake of save.wordDestinations) choices.append(wordDestination(intake));
      for (const form of triage.corrections) {
        const entry = node('li', 'Noticed correction · ');
        const label = node('span', form);
        label.lang = 'zh';
        entry.append(label);
        choices.append(entry);
      }
      if (triage.material) choices.append(node('li', 'Practice material'));
      if (!choices.childElementCount) choices.append(node('li', 'Saved note'));
      details.append(choices);
      if (triage.reason) details.append(node('p', triage.reason));
    }
    return details;
  }

  function appendOriginalNotes(el, notes) {
    if (notes.length === 1) {
      el.append(link('Original tutor note ↗', savedPieceHref(notes[0].id), 'text-button'));
      return;
    }
    const choices = node('ul', undefined, 'external-notes');
    const seen = new Map();
    for (const note of notes) {
      const occurrence = (seen.get(note.title) || 0) + 1;
      seen.set(note.title, occurrence);
      const duplicateTitle = notes.some(other => other.id !== note.id && other.title === note.title);
      const label = duplicateTitle ? note.title + ' (' + occurrence + ')' : note.title;
      const entry = node('li');
      entry.append(link(label + ' ↗', savedPieceHref(note.id), 'text-button'));
      choices.append(entry);
    }
    el.append(node('p', 'Original tutor notes', 'small'), choices);
  }

  return { triageDetails, appendOriginalNotes };
}

export function createHomeHistory({ openPhoto, get, node, link, submit, loadReadingPreviews, wordSwitch }) {
  const list = get('history-entries');
  const earlier = get('history-earlier');
  const undated = get('history-undated');
  const batch = 15;
  let limit = batch;
  let rows = [];
  let undatedRows = [];
  let showingUndated = false;
  let entries = [];
  // Pick at most one deferred encounter from the initial History, never the
  // save that just arrived or a succession of requests to clear a backlog.
  let returningKey;
  let arrived = false;
  let datedPage = [];
  let zone;
  let state;
  let expanded;
  let current;
  let origin;
  let midnight;
  let visible;
  let sources;
  const status = node('span', '', 'sr');
  status.setAttribute('role', 'status');
  list.after(status);

  // Several saved words and the original exchange can link to one message.
  function entryKey({ key, href }) { return key || href; }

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
      if (text === 'Photo' && Number.isFinite(time)) {
        const when = new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        text = (photo.focus ? 'Marked photo' : 'Photo') + ' · ' + when;
        image.alt = 'Photo from ' + new Date(time).toLocaleString();
      }
      image.onerror = () => { image.style.visibility = 'hidden'; };
      showWhenVisible(image, photo.path + '?thumbnail');
      words.className = 'entry-with-photo';
      words.append(image);
    }
    words.append(node('span', label === 'Saved' || label === 'Noted' ? excerpt(text) : text, 'entry-text'));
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
      const trigger = preview.closest('.history-photo') || list.querySelector('.history-photo');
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
    image.alt = entry.text === 'Photo' && Number.isFinite(entry.time)
      ? 'Photo from ' + new Date(entry.time).toLocaleString()
      : 'Photo · ' + entry.text;
    frame.append(image);
    const focus = createPhotoFocus(frame);
    if (entry.photo.oval) frame.querySelector('.photo-frame').classList.add('oval');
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

  const { triageDetails, appendOriginalNotes } = createNoteDetails({ node, link, retryControl });
  function retryControl(label, action) {
    const retry = node('button', label, 'text-button');
    retry.type = 'button';
    retry.dataset.mutation = '';
    retry.dataset.retry = action.intakeId || action.noteId;
    retry.onclick = () => {
      // submit disables mutation controls. Move focus before the browser drops it.
      retry.closest('.external-triage').focus({ preventScroll: true });
      submit(action);
    };
    return retry;
  }

  function fullText(parent, text, cls) {
    if (!text) return;
    const p = node('p', text, cls);
    if (text.length > 360 || text.split('\n').length > 10) {
      const more = node('details', undefined, 'history-full');
      more.append(node('summary', 'Read in full'), p);
      parent.append(node('p', excerpt(text), 'history-excerpt'), more);
    } else parent.append(p);
    return p;
  }

  function saveDetail(parent, save, showTitle) {
    const { key, title, pinyin, meaning, example, translation, from, sentence, note, messages,
      detail, context, action, href, triage, externalNotes } = save;
    parent.dataset.saveKey = key;
    if (showTitle) {
      if (title.length > 180) fullText(parent, title);
      else {
        const term = node('strong', title);
        if (/[㐀-鿿]/.test(title)) term.lang = 'zh';
        parent.append(term);
      }
    }
    const gloss = [pinyin, meaning].filter(Boolean).join(' · ');
    if (gloss) parent.append(node('span', gloss));
    if (sentence) fullText(parent, [from, sentence].filter(Boolean).join(' · '));
    if (example) fullText(parent, example).lang = 'zh';
    fullText(parent, translation, 'history-translation');
    fullText(parent, note, 'history-note');
    fullText(parent, context, triage ? 'history-source' : 'history-note');
    const original = fullText(parent, detail, triage ? 'external-quote' : '');
    if (triage) {
      trackDisplay(original, { kind: 'external', id: save.id });
      parent.append(triageDetails(save));
    }
    for (const entry of save.photos || []) parent.append(photoPreview(entry));
    if (save.exploration) {
      const resume = node('button', 'Explore this photo', 'photo-link');
      resume.type = 'button';
      if (save.exploration.links.length) resume.textContent = 'Open ' + save.exploration.links.join('、') + ' with this photo';
      resume.onclick = () => openPhoto(save.id, () => resume.isConnected ? resume : findRow(key));
      parent.append(resume);
    }
    if (save.offer) parent.append(wordSwitch(save.offer, () => saveElement(key)));
    if (externalNotes) appendOriginalNotes(parent, externalNotes);
    for (const [index, message] of (messages || []).entries()) {
      const tutor = message.role === 'assistant';
      const line = fullText(parent, (tutor ? 'Tutor · ' : '') + message.text, tutor ? 'history-reply' : 'history-note');
      if (tutor) trackDisplay(line, { kind: 'annotation', id: key.slice('annotation:'.length), index: index + (save.firstMessageIndex || 0) });
    }
    if (action) {
      const a = link(action, href);
      if (showTitle) a.setAttribute('aria-label', action + ' · ' + excerpt(title));
      parent.append(a);
    }
  }

  function saveList(saves, reading = false) {
    const container = node('ul', undefined, reading ? 'history-words' : 'history-preview history-words');
    container.setAttribute('role', 'list');
    for (const save of saves) {
      const item = node('li');
      if (!reading && save.article) item.append(node('small', save.article));
      saveDetail(item, save, reading || saves.length > 1);
      if (!item.childElementCount) fullText(item, save.title);
      item.tabIndex = -1;
      container.append(item);
    }
    return container;
  }

  function preview(entry, { words, lines = [], url, action }) {
    if (words) return saveList(words);
    const detail = node('div', undefined, 'history-preview');
    if (entry.photo) detail.append(photoPreview(entry));
    if (entry.save) {
      saveDetail(detail, entry.save, entry.text.length > 180);
      if (!detail.childElementCount) fullText(detail, entry.text);
    }
    for (const text of lines) if (text) detail.append(node('p', excerpt(text)));
    if (url) {
      const passage = node('p');
      passage.dataset.readingPreview = url;
      detail.append(passage);
    }
    if (action) detail.append(link(action, entry.href));
    if (entry.saves?.length) {
      const saves = entry.saves;
      detail.append(node('h4', 'Saved here · ' + saves.length), saveList(saves.slice(0, 3), true));
      if (saves.length > 3) {
        const more = node('details', undefined, 'history-more');
        more.append(node('summary', (saves.length - 3) + ' more'), saveList(saves.slice(3), true));
        detail.append(more);
      }
    }
    return detail;
  }

  function saveElement(key) {
    return key && [...list.querySelectorAll('[data-save-key]')].find(el => el.dataset.saveKey === key);
  }

  // Only one row can be open. Address controls within that row by the
  // save and destination, even when several saves lead to one message.
  function locationInRow(el) {
    const save = el.closest('[data-save-key]');
    const root = save || list;
    return { save: save?.dataset.saveKey, href: el.getAttribute('href'), retry: el.dataset.retry,
      wordSwitch: el.matches('.word-switch'), outcome: Boolean(el.closest('.external-triage')),
      more: el.matches('.history-more > summary'),
      summary: el.matches('summary') ? [...root.querySelectorAll('summary')].indexOf(el) : -1 };
  }

  function controlAt(place) {
    const root = place.save ? saveElement(place.save) : list;
    if (!root) return;
    if (place.wordSwitch) return root.querySelector('.word-switch') || root;
    if (place.more) return list.querySelector('.history-more > summary');
    if (place.summary >= 0) return root.querySelectorAll('summary')[place.summary];
    if (place.href) {
      const destination = [...root.querySelectorAll('a')].find(a => a.getAttribute('href') === place.href);
      if (destination) return destination;
    }
    if (place.retry) {
      const button = [...root.querySelectorAll('[data-retry]')].find(el => el.dataset.retry === place.retry);
      if (button) return button;
    }
    if (place.outcome) return root.querySelector('.external-triage');
    return root.matches('li') ? root : undefined;
  }

  function disclosures() {
    return [...list.querySelectorAll('details[open] > summary')].map(locationInRow);
  }

  function reveal(places) {
    for (const place of places) {
      const summary = controlAt(place);
      if (summary) summary.parentElement.open = true;
    }
  }

  function photoInvitation(entry) {
    function returnTarget() {
      const row = findRow(entry.key);
      if (row) return row;
      const title = get('history-title');
      title.tabIndex = -1;
      return title;
    }
    const box = node('div', undefined, 'photo-return');
    const resume = node('button', undefined, 'photo-resume');
    const image = node('img');
    image.alt = 'Saved photo';
    showWhenVisible(image, entry.photo.path + '?thumbnail');
    const line = node('span');
    const { opening } = entry.save.exploration;
    if (opening) {
      const seal = node('span', '师', 'tutor-seal');
      seal.ariaHidden = 'true';
      line.append(seal, ' ', excerpt(opening), ' ');
    }
    line.append(node('span', 'Explore →', 'photo-go'));
    resume.append(image, line);
    resume.onclick = () => openPhoto(entry.save.id, returnTarget);
    const dismiss = node('button', '×', 'photo-dismiss');
    dismiss.title = dismiss.ariaLabel = 'Keep in date order';
    dismiss.onclick = async () => {
      if (await submit({ type: 'photoSeen', photoId: entry.save.id })) returnTarget().focus({ preventScroll: true });
    };
    for (const button of [resume, dismiss]) {
      button.type = 'button';
      button.dataset.mutation = '';
    }
    box.append(resume, dismiss);
    return box;
  }

  function showEntries() {
    if (!state) return;
    renderUndated();
    const now = new Date();
    const active = document.activeElement;
    const focused = list.contains(active) && active.dataset.historyKey;
    if (returningKey === expanded || returningKey === focused) returningKey = undefined;
    const invite = !showingUndated && returningKey && entries.find(entry => entry.key === returningKey &&
      entry.save?.exploration?.revisit && (entry.save.exploration.opening || entry.save.exploration.failed));
    datedPage = invite ? entries.filter(entry => entry !== invite) : entries;
    for (const keep of [focused, origin?.key, expanded]) {
      if (keep) limit = Math.max(limit, datedPage.findIndex(entry => entryKey(entry) === keep) + 1);
    }
    earlier.hidden = showingUndated || datedPage.length <= limit;
    const page = showingUndated ? undatedRows : datedPage.slice(0, limit);
    const open = expanded && page.find(entry => entryKey(entry) === expanded);
    const detail = open && previewFor(open, state);
    // Closed rows need only their labels and counts. A reading may have
    // hundreds of messages that have no effect on the collapsed list.
    const headers = page.map(({ key, time, href, text, label, more, words, photo }) =>
      [key, time, href, text, label, more, words?.length, photo]);
    const snapshot = JSON.stringify([zone, now.toDateString(), showingUndated, headers, invite?.key, current, open, open?.words ? null : detail]);
    if (visible === snapshot) return;
    const previous = open && findRow(expanded);
    const updating = previous?.getAttribute('aria-expanded') === 'true';
    const keepOpen = updating ? disclosures() : [];
    const focus = updating && !active.disabled && active.closest('.history-preview') && locationInRow(active);
    // Anchor a visible control or save across a refresh, including a Read
    // row moving to today after the learner followed its passage link.
    let anchor = updating && (focus && active.getBoundingClientRect().bottom > 0 ? active :
      previous.getBoundingClientRect().bottom > 0 ? previous :
      [...list.querySelectorAll('[data-save-key]')].find(el => el.getBoundingClientRect().bottom > 0));
    // A refreshed definition can gain or lose a line. Hold the visible
    // word still, even when the link below that definition has focus.
    if (open?.words && anchor === active) {
      const word = active.closest('[data-save-key]');
      if (word && word.getBoundingClientRect().top >= 0) anchor = word;
    }
    const top = anchor && anchor.getBoundingClientRect().top;
    const place = anchor && locationInRow(anchor);
    const excerpt = list.querySelector('[data-reading-preview]');
    const lastOutcome = updating && list.querySelector('.external-triage')?.innerText;
    visible = snapshot;
    clearTimeout(midnight);
    if (page.length && !showingUndated) {
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      midnight = setTimeout(showEntries, next - now);
    }
    let day;
    const items = invite ? [photoInvitation(invite)] : [];
    for (const entry of page) {
      const heading = showingUndated ? 'Undated saves' : historyDay(entry.time, now);
      if (heading !== day) items.push(node('h3', heading));
      day = heading;
      const button = row(entry, entryKey(entry));
      items.push(button);
      if (entry === open) {
        const content = preview(entry, detail);
        content.id = 'history-detail';
        button.setAttribute('aria-controls', content.id);
        items.push(content);
      }
    }
    list.replaceChildren(...items);
    reveal(keepOpen);
    const outcome = list.querySelector('.external-triage')?.innerText;
    status.textContent = lastOutcome && outcome !== lastOutcome ? outcome || '' : '';
    if (detail?.url) {
      if (excerpt?.dataset.readingPreview === detail.url)
        list.querySelector('[data-reading-preview]').textContent = excerpt.textContent;
      loadReadingPreviews();
    }
    if (anchor && list.checkVisibility()) {
      const replacement = anchor === previous ? findRow(expanded) : controlAt(place) || saveElement(place.save);
      if (replacement) window.scrollBy(0, replacement.getBoundingClientRect().top - top);
    }
    if (focus || focused) {
      const target = focus && (controlAt(focus) || list.querySelector('.external-triage'));
      (target || findRow(focused || expanded))?.focus({ preventScroll: true });
    }
  }

  function findRow(key) {
    return [...list.querySelectorAll('.history-entry')].find(button => button.dataset.historyKey === key);
  }

  function clearSaveAddress() {
    if (location.hash.startsWith('#home/save/'))
      history.replaceState(history.state, '', showingUndated ? '#home/undated' : location.href.split('#')[0]);
  }

  earlier.onclick = () => {
    const firstNew = datedPage[limit];
    limit += batch;
    showEntries();
    findRow(entryKey(firstNew)).focus();
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('.history-entry');
    if (button) {
      const key = button.dataset.historyKey;
      expanded = key === expanded ? undefined : key;
      clearSaveAddress();
      showEntries();
      const opened = findRow(key);
      opened.focus({ preventScroll: true });
      // Closing a long preview above this row can move it off screen.
      if (opened.getBoundingClientRect().top < 0) opened.scrollIntoView({ block: 'start' });
      return;
    }
    const a = event.target.closest('a');
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      // Remember the row on this Home visit, so Back works even after
      // reloading a linked exchange. Pasted links have no return marker.
      origin = { key: expanded, ...locationInRow(a), top: window.scrollY, disclosures: disclosures(),
        offset: a.getBoundingClientRect().top, limit, view: session?.view };
      history.replaceState({ ...history.state, historyReturn: origin }, '');
    }
  });
  list.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !expanded) return;
    event.preventDefault();
    const key = expanded;
    clearSaveAddress();
    expanded = undefined;
    showEntries();
    findRow(key)?.focus();
  });

  function regroup() {
    zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    entries = dailyEntries(rows);
    // A first passage visit can give an undated reading its first date.
    if (showingUndated && entries.some(entry => entryKey(entry) === expanded)) showingUndated = false;
    showEntries();
  }
  function checkZone() {
    if (state && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) regroup();
  }
  window.addEventListener('focus', checkZone);
  document.addEventListener('visibilitychange', checkZone);

  function render({ entries: dated, undated: saves }, updated) {
    rows = dated;
    if (!arrived) {
      returningKey = dated.find(row => row.save?.exploration?.revisit)?.key;
      arrived = true;
    }
    undatedRows = saves.map(row => row.word ? { ...row, words: [row.word] } : row);
    state = updated;
    const { tutor, chat } = state.undatedQuestions ?? {};
    get('home-welcome').hidden = Boolean(rows.length || saves.length || tutor || chat || state.saved.length ||
      state.threads.some(t => t.hasTurns) || Object.keys(state.reading.positions).length);
    get('history-title').hidden = get('home-history').hidden = !rows.length && !saves.length;
    if (!saves.length) showingUndated = false;
    regroup();
  }

  function renderUndated() {
    const { tutor } = state.undatedQuestions ?? {};
    const ids = new Set(state.undatedChatIds);
    const chats = state.threads.filter(t => ids.has(t.id));
    const chat = chats.length > 0;
    const saves = Boolean(undatedRows.length);
    const options = JSON.stringify([tutor, chats, saves, showingUndated]);
    if (options === sources) return;
    sources = options;
    undated.hidden = !tutor && !chat && !saves;
    undated.replaceChildren();
    const choices = get('undated-chats');
    choices.replaceChildren();
    if (!chat) choices.hidden = true;
    if (saves) undated.append(showingUndated ? link('Dated history', '#home') : link('Undated saves', '#home/undated'));
    if (!tutor && !chat) return;
    undated.append(saves ? ' · Undated ' : 'Undated ');
    if (tutor) undated.append(link('questions', '#home/words'));
    if (tutor && chat) undated.append(' and ');
    if (chat) {
      const toggle = node('button', 'chats');
      toggle.ariaLabel = 'Undated chats';
      toggle.type = 'button';
      toggle.setAttribute('aria-controls', choices.id);
      toggle.setAttribute('aria-expanded', String(!choices.hidden));
      toggle.onclick = () => {
        choices.hidden = !choices.hidden;
        toggle.setAttribute('aria-expanded', String(!choices.hidden));
      };
      undated.append(toggle);
      for (const thread of chats) {
        const item = node('li');
        item.append(link(thread.title, '#chat/thread/' + encodeURIComponent(thread.id)));
        choices.append(item);
      }
    }
  }

  function restore({ kind, id }, plainHome = false) {
    if (!state) return false;
    if (plainHome) expanded = origin = undefined;
    const { historyReturn, ...rest } = history.state || {};
    const target = historyReturn || (!kind && origin);
    origin = undefined;
    if (historyReturn) history.replaceState(rest, '');
    if (target && target.view === session?.view) {
      showingUndated = undatedRows.some(entry => entryKey(entry) === target.key);
      limit = Math.max(limit, target.limit);
      expanded = target.key;
      showEntries();
      reveal(target.disclosures || []);
      const control = target.save && controlAt(target);
      const more = control && control.closest('.history-more');
      if (more) more.open = true;
      const row = findRow(target.key);
      if (row) {
        window.scrollTo(0, control && target.top ? window.scrollY + control.getBoundingClientRect().top - target.offset : target.top);
        (control || row).focus({ preventScroll: true });
        return true;
      }
    }
    if (kind === 'undated' && undatedRows.length) {
      showingUndated = true;
      expanded = undefined;
      showEntries();
      list.querySelector('button').focus();
      return true;
    }
    if (kind === 'save' && id) {
      const matches = id.startsWith('line:')
        ? entry => entry.label === 'Chatted' && entry.href === '#chat/line/' + encodeURIComponent(id.slice('line:'.length))
        : entry => entry.save?.key === id || entry.words?.some(word => word.key === id);
      // Prefer the day over a second occurrence under a reading.
      const row = entries.find(matches) || undatedRows.find(matches) ||
        [...entries, ...undatedRows].find(entry => entry.saves?.some(save => save.key === id));
      if (row) {
        showingUndated = undatedRows.includes(row);
        expanded = entryKey(row);
        showEntries();
        const save = saveElement(id);
        const more = save?.closest('.history-more');
        if (more) more.open = true;
        const dest = save && (row.words?.length > 1 || row.saves) ? save : findRow(expanded);
        dest.focus({ preventScroll: true });
        dest.scrollIntoView({ block: 'start' });
        return true;
      }
    }
    if (kind === 'save' || kind === 'undated') {
      expanded = undefined;
      history.replaceState(rest, '', location.href.split('#')[0]);
    }
    const fromUndated = showingUndated;
    showingUndated = false;
    showEntries();
    if (fromUndated) {
      const first = list.querySelector('button') || undated.querySelector('a');
      first?.focus();
    }
    return false;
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
