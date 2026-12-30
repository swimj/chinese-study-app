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
    const threadId = entry.threadId;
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

export function createHomeHistory({ stashes, openPhoto, get, node, link, submit, loadReadingPreviews, readHistory, wordSwitch }) {
  const list = get('history-entries');
  const earlier = get('history-earlier');
  const undated = get('history-undated');
  let lastSnapshot;
  let extended = false;
  let loaded;
  let openedRow;
  let generation = 0;
  let loading = false;
  let refreshDue = false;
  let undatedRows = [];
  let showingUndated = false;
  let entries = [];
  // Pick at most one deferred encounter from the initial History, never the
  // save that just arrived or a succession of requests to clear a backlog.
  let returningKey;
  let arrived = false;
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

  function row({ label, text, more, photo, time, wordCount }, key, answer) {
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
    if (answer && expanded !== key) words.append(node('span', excerpt(answer), 'stash-answer'));
    if (wordCount > 1) words.append(node('small', wordCount + ' words'));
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
      resume.onclick = () => resumePhoto(save.id, () => resume.isConnected ? resume : findRow(key));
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

  function resumePhoto(id, returnTo) {
    const hash = location.hash;
    request({ photo: id }, ({ photoSession }) => {
      if (hash === location.hash && photoSession) openPhoto(photoSession, returnTo);
    });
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
    stashes.mark(resume, [entry.id]);
    const image = node('img');
    image.alt = 'Saved photo';
    showWhenVisible(image, entry.photo.path + '?thumbnail');
    const line = node('span');
    const { opening } = entry;
    if (opening) {
      const seal = node('span', '师', 'tutor-seal');
      seal.ariaHidden = 'true';
      line.append(seal, ' ', excerpt(opening), ' ');
    }
    line.append(node('span', 'Explore →', 'photo-go'));
    resume.append(image, line);
    resume.onclick = () => resumePhoto(entry.id, returnTarget);
    const dismiss = node('button', '×', 'photo-dismiss');
    dismiss.title = dismiss.ariaLabel = 'Keep in date order';
    dismiss.onclick = async () => {
      if (await submit({ type: 'photoSeen', photoId: entry.id })) returnTarget().focus({ preventScroll: true });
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
    const candidate = loaded?.invitation;
    const invite = !showingUndated && returningKey && returningKey === candidate?.key &&
      (candidate.opening || candidate.failed) && candidate;
    const dated = invite ? entries.filter(entry => entry.key !== returningKey) : entries;
    earlier.hidden = showingUndated || !loaded?.next;
    const page = showingUndated ? undatedRows : dated;
    const open = expanded && page.some(entry => entryKey(entry) === expanded) && openedRow;
    const detail = open && previewFor(open, state);
    // A word can stay in the same Asked row when the tutor needs clarification.
    const exchanges = page.map(entry => {
      if (entry.label !== 'Asked') return;
      const id = decodeURIComponent(entry.href.split('/').at(-1));
      if (!state.wordIntakes.some(word => word.id === id && word.status === 'pending')) return id;
    });
    const replies = exchanges.map((id, index) => {
      if (id && stashes.inHistory(id)) return previewFor(page[index], state).lines?.[0];
    });
    const snapshot = JSON.stringify([exchanges, replies, zone, now.toDateString(), showingUndated, page, invite, current, open, open?.words ? null : detail]);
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
    if (!anchor && focused && active.getBoundingClientRect().bottom > 0) anchor = active;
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
    for (const [index, entry] of page.entries()) {
      const heading = showingUndated ? 'Undated saves' : historyDay(entry.time, now);
      if (heading !== day) items.push(node('h3', heading));
      day = heading;
      const button = row(entry, entryKey(entry), replies[index]);
      if (entry.stashIds) stashes.mark(button, entry.stashIds);
      else if (entry.key?.startsWith('saved:')) stashes.mark(button, [entry.key.slice(6)]);
      else if (exchanges[index]) stashes.mark(button, [exchanges[index]]);
      items.push(button);
      if (open && entryKey(entry) === expanded) {
        const content = preview(open, detail);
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
    if (anchor && !active.closest('.capture') && list.checkVisibility()) {
      const replacement = anchor.dataset.historyKey ? findRow(anchor.dataset.historyKey) : controlAt(place) || saveElement(place.save);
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

  function windowQuery() {
    return { ...(returningKey && { invite: returningKey }), ...(loaded?.edge && { through: loaded.edge }), ...(expanded && { open: expanded }),
      ...(showingUndated && { undated: '1' }) };
  }

  const failure = node('p');
  failure.hidden = true;
  failure.setAttribute('role', 'alert');
  earlier.after(failure);

  // Superseded reads must not fold a newer row, move focus or replace a
  // receipt. Keep the last good window until its replacement is complete.
  async function request(query, accept) {
    const ticket = ++generation;
    loading = true;
    failure.hidden = true;
    list.setAttribute('aria-busy', 'true');
    try {
      const page = await readHistory(query);
      if (ticket !== generation || session?.signal.aborted) return;
      return accept(page);
    } catch {
      if (ticket !== generation || session?.signal.aborted) return;
      const retry = node('button', 'Retry', 'text-button');
      retry.type = 'button';
      retry.onclick = () => request(query, accept);
      failure.replaceChildren('Could not load History. ', retry);
      failure.hidden = false;
    } finally {
      if (ticket === generation) {
        loading = false;
        list.removeAttribute('aria-busy');
        if (refreshDue) {
          refreshDue = false;
          refresh();
        }
      }
    }
  }

  earlier.onclick = () => {
    const previous = new Set(entries.map(entryKey));
    const boundary = entries.at(-1);
    request({ after: loaded.next, revision: loaded.revision, ...(returningKey && { invite: returningKey }),
      ...(expanded && { open: expanded }) }, page => {
      apply(page);
      const firstNew = entries.find(entry => entry.time <= boundary.time && !previous.has(entryKey(entry)) && findRow(entryKey(entry)));
      if (firstNew) findRow(entryKey(firstNew))?.focus();
    });
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('.history-entry');
    if (button) {
      const key = button.dataset.historyKey;
      clearSaveAddress();
      function toggle(row) {
        openedRow = row;
        expanded = row && key;
        showEntries();
        const opened = findRow(key);
        opened?.focus({ preventScroll: true });
        // Closing a long preview above this row can move it off screen.
        if (opened?.getBoundingClientRect().top < 0) opened.scrollIntoView({ block: 'start' });
      }
      const header = (showingUndated ? undatedRows : entries).find(entry => entryKey(entry) === key);
      if (key === expanded || header.label === 'Asked' || header.label === 'Chatted') {
        cancel();
        toggle(key === expanded ? undefined : header);
      } else request({ open: key }, page => toggle(page.detail));
      return;
    }
    const a = event.target.closest('a');
    if (a && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      // Remember the row on this Home visit, so Back works even after
      // reloading a linked exchange. Pasted links have no return marker.
      origin = { key: expanded, ...locationInRow(a), top: window.scrollY, disclosures: disclosures(),
        offset: a.getBoundingClientRect().top, through: loaded.edge, view: session?.view };
      history.replaceState({ ...history.state, historyReturn: origin }, '');
    }
  });
  list.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !expanded) return;
    event.preventDefault();
    const key = expanded;
    cancel();
    clearSaveAddress();
    expanded = undefined;
    showEntries();
    findRow(key)?.focus();
  });

  function cancel() {
    ++generation;
    loading = false;
    refreshDue = false;
    failure.hidden = true;
    list.removeAttribute('aria-busy');
  }

  function apply(page) {
    loaded = page;
    extended = page.append || page.entries.length > 15;
    zone = page.zone;
    entries = page.append ? entries.concat(page.entries) : page.entries;
    undatedRows = page.undated || [];
    if ('detail' in page) {
      openedRow = page.detail;
      expanded = openedRow ? entryKey(openedRow) : undefined;
    }
    if (!page.hasUndated || (expanded && entries.some(entry => entryKey(entry) === expanded))) showingUndated = false;
    const { tutor, chat } = state.undatedQuestions ?? {};
    get('home-welcome').hidden = Boolean(entries.length || page.hasUndated || tutor || chat || page.hasSaved ||
      state.threads.some(t => t.hasTurns) || Object.keys(state.reading.positions).length);
    visibility();
    showEntries();
  }

  function visibility() {
    get('history-title').hidden = get('home-history').hidden =
      !entries.length && !loaded?.hasUndated && !get('history-stashes').childElementCount;
  }

  function refresh() {
    if (!loaded) return;
    // A bookmark reply can land while Back is restoring an earlier row.
    // Finish the user’s navigation before refreshing its new range.
    if (loading) {
      refreshDue = true;
      return;
    }
    const query = windowQuery();
    if (expanded && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone && openedRow?.words) {
      query.save = document.activeElement.closest('[data-save-key]')?.dataset.saveKey || openedRow.words[0].key;
      delete query.open;
    }
    return request(query, apply);
  }
  function checkZone() {
    if (loaded && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) refresh();
  }
  window.addEventListener('focus', checkZone);
  document.addEventListener('visibilitychange', checkZone);

  function render(updated) {
    if (!arrived) {
      returningKey = updated.history.invitation?.key;
      arrived = true;
    }
    state = updated;
    if (state.history === lastSnapshot) return showEntries();
    lastSnapshot = state.history;
    if (loading || expanded || showingUndated || extended ||
        (returningKey && lastSnapshot.invitation && lastSnapshot.invitation.key !== returningKey)) return refresh();
    cancel();
    apply(lastSnapshot);
  }

  async function progress(params, accept) {
    if (loading) return;
    const ticket = generation;
    const result = await readHistory({ ...windowQuery(), ...params });
    if (ticket !== generation || !result || !accept(result)) return;
    lastSnapshot = state.history;
    apply(result);
  }

  function renderUndated() {
    const { tutor } = state.undatedQuestions ?? {};
    const ids = new Set(state.undatedChatIds);
    const chats = state.threads.filter(t => ids.has(t.id));
    const chat = chats.length > 0;
    const saves = loaded?.hasUndated;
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

  async function restore({ kind, id }, plainHome = false) {
    if (!state) return false;
    if (plainHome) expanded = origin = undefined;
    const { historyReturn, ...rest } = history.state || {};
    const back = historyReturn || (!kind && origin);
    const target = back?.view === session?.view && back;
    const hash = location.hash;
    const query = windowQuery();
    delete query.open;
    delete query.undated;
    if (target) {
      query.open = target.key;
      if (target.through) query.through = target.through;
    } else if (kind === 'save' && id) query.save = id;
    else if (kind === 'undated') query.undated = '1';
    else {
      const fromUndated = showingUndated;
      showingUndated = false;
      if (fromUndated) expanded = undefined;
      showEntries();
      if (fromUndated) (list.querySelector('button') || undated.querySelector('a'))?.focus();
      return false;
    }

    return request(query, page => {
      if (hash !== location.hash) return;
      origin = undefined;
      if (historyReturn) history.replaceState(rest, '');
      const row = page.detail;
      expanded = row && entryKey(row);
      showingUndated = !!page.undated?.length;
      apply(page);
      if (row && target) {
        reveal(target.disclosures || []);
        const control = target.save && controlAt(target);
        const more = control && control.closest('.history-more');
        if (more) more.open = true;
        window.scrollTo(0, control && target.top ? window.scrollY + control.getBoundingClientRect().top - target.offset : target.top);
        (control || findRow(expanded))?.focus({ preventScroll: true });
        return true;
      }
      if (kind === 'undated' && showingUndated) {
        list.querySelector('button').focus();
        return true;
      }
      if (row && kind === 'save') {
        const save = saveElement(id);
        const more = save?.closest('.history-more');
        if (more) more.open = true;
        const dest = save && (row.words?.length > 1 || row.saves) ? save : findRow(expanded);
        dest.focus({ preventScroll: true });
        dest.scrollIntoView({ block: 'start' });
        return true;
      }
      if (kind === 'save' || kind === 'undated') history.replaceState(rest, '', location.href.split('#')[0]);
      return false;
    });
  }
  const exchangeKey = id => '#home/exchange/' + encodeURIComponent(id);
  function focusQuestion(id) {
    const key = id ? exchangeKey(id) : undefined;
    if (key === current) return;
    current = key;
    if (expanded === current) expanded = undefined;
    if (key && loaded?.next && !findRow(key)) request({ locate: key }, apply);
    showEntries();
  }
  return { render, visibility, restore, focusQuestion, refresh, progress, destination: id => findRow(exchangeKey(id)) };
}
