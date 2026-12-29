import { journalRequest, operatorModule, readDraft, requestState, writeDraft, session as account } from './session.js';
import { trackPractice } from './practice-clock.js';
import { trackDisplay } from './display.js';
import { followKeyboardViewport, sendOnEnter, setComposerValue, watchComposer } from './composers.js';
import { withIcon } from './icons.js';
import { chatMessage, editPastes, restoreChatDraft } from './chat-drafts.js';
import { createChatRail } from './chat-rail.js';
import { captureForReply, createTutorPreviews } from './tutor-previews.js';
import { createPhotoFocus } from './photo-focus.js';
import { readChatStream } from './chat-stream.js';
import { createTurnProgress, practiceWait } from './turn-progress.js';
import { appendPracticeFormActions } from './practice-form-actions.js';
import { attachmentUrl } from './images.js';
import { createChatImages, thumbnail } from './chat-images.js';
import { createCapture, replyTarget, wordForTurn } from './capture.js';
import { answerParts, feedbackParts } from './practice-text.js';
import { createAnnotations } from './annotations.js';
import { createReading, readingLabel, readingPreviewUrl, readingTurns, referenceForSource } from './reading.js';
import { createHomeHistory } from './home-history.js';
import { createScrapbook, dailyMixSummary, exhaustedDailyMix, libraryReadings, practiceOffer, readingOffer, savedPieceHref, homeEntries } from './scrapbook.js';
import { appendMarkedText, createTeaching } from './teaching.js';
import { pinyinDisclosure } from './pinyin-disclosure.js';

// Hosted startup imports this module in parallel with mounting the journal.
// The local document already contains the journal when the module runs.
if (account) {
  await account.startup.screen;
  account.signal.throwIfAborted();
}

const get = (id) => document.getElementById(id);
const labels = { home: 'Journal', library: 'Library', scrapbook: 'Scrapbook', read: 'Reading', chat: 'Conversation', practice: 'Practice' };
const uiKey = document.body.dataset.uiKey;
function readUi() {
  try {
    return JSON.parse(readDraft(uiKey) || '{}') || {};
  } catch {
    return {};
  }
}
const ui = readUi();
// On reload, use the usual receipt recovery for an interrupted Tutor turn.
if (ui.tutorRetry && !ui.pending) {
  ui.pending = ui.tutorRetry;
  delete ui.tutorRetry;
}
delete ui.scrapView; // Discard the old table position on the next session write.
function persist() {
  try {
    writeDraft(uiKey, JSON.stringify(ui));
  } catch {
    /* The journal can still run when browser storage is disabled. */
  }
}
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(title, action, cls, mutation = false) {
  const el = node('button', title, cls);
  el.type = 'button';
  if (mutation) el.dataset.mutation = '';
  el.onclick = action;
  return el;
}
function practiceButton(key, title, action, cls, mutation = false) {
  const el = button(title, action, cls, mutation);
  if (key) el.setAttribute('aria-keyshortcuts', key);
  return el;
}
function labelled(el, name) {
  el.setAttribute('aria-label', name);
  el.title = name;
  return el;
}
for (const el of document.querySelectorAll('[data-icon]')) withIcon(el, el.dataset.icon);
function link(title, href, cls) {
  const a = node('a', title, cls);
  a.href = href;
  return a;
}
function route() {
  const [name, kind, value] = location.hash.slice(1).split('/');
  const page = name === 'saved' ? 'scrapbook' : name;
  let id;
  try { id = decodeURIComponent(value || ''); } catch { /* Malformed IDs stay distinct from an omitted ID. */ }
  return { page: Object.hasOwn(labels, page) ? page : 'home', kind, id };
}
function href(page, kind, id) {
  return '#' + page + (kind ? '/' + kind + '/' + encodeURIComponent(id) : '');
}
function sourceHref(ref) {
  if (ref.kind === 'annotation') {
    const annotation = state.annotationThreads.find(item => item.id === ref.id);
    return annotation && href(annotation.anchor.surface, 'annotation', annotation.id);
  }
  if (ref.kind === 'attempt') return href('practice', 'attempt', ref.id);
  if (ref.kind === 'reflection') return href('chat', 'reflection', ref.id);
  if (ref.kind === 'reading') return href('read', 'source', ref.id);
}
function visibleTutorNoteId(noteId) {
  if (noteId && !state.board?.deletedPieces?.some(piece => piece.kind === 'saved' && piece.pieceId === noteId))
    return noteId;
}
function practiceNote(noteId) {
  if (!visibleTutorNoteId(noteId)) return;
  const note = state.saved.find(item => item.id === noteId && item.kind === 'Note');
  if (note) return { title: note.title, source: note.source, detail: note.detail };
}

const noteDialog = get('practice-note');
noteDialog.querySelector('button').onclick = () => noteDialog.close();
noteDialog.onkeydown = event => event.stopPropagation();
function practiceNoteButton({ title, source, detail }) {
  const opener = button('Original tutor note', () => {
    const body = noteDialog.querySelector('.practice-note-body');
    body.replaceChildren(node('p', source, 'small'), node('strong', title), node('p', detail));
    // WebKit doesn't focus a tapped button. Give the dialog a return target.
    opener.focus({ preventScroll: true });
    noteDialog.showModal();
    body.scrollTop = 0;
  }, 'text-button');
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.setAttribute('aria-controls', noteDialog.id);
  return opener;
}

function thread() {
  return state.threads.find((item) => item.id === state.activeThreadId);
}
function threadReflections() {
  return state.reflections.filter((r) => r.threadId === state.activeThreadId);
}
let state;
// A position acknowledgement can arrive on either side of a full refresh.
// Order reading independently without advancing the rest of the snapshot.
let readingRevision = -1;
function readingFrom(updated) {
  if (updated.revision < readingRevision) return state.reading;
  readingRevision = updated.revision;
  return updated.reading;
}
let fullPracticeRevision;
const compactAttemptRevisions = new WeakMap();
let refreshAfterPractice = false;
let historyBootstrap = false;
function mergeAttempts(older, newer) {
  const byId = new Map(older.map(attempt => [attempt.id, attempt]));
  for (const attempt of newer) byId.set(attempt.id, attempt);
  return [...byId.values()];
}
function setFullState(updated, fromHistory = false) {
  // revision orders complete journal snapshots. Compact replies advance only
  // practiceRevision, so preserve their newer card when a slower chat lands.
  if (state && updated.revision < state.revision) return false;
  updated.reading = readingFrom(updated);
  const newerPractice = state && state.practiceRevision > updated.practiceRevision;
  fullPracticeRevision = updated.practiceRevision;
  if (newerPractice) {
    const laterNotes = state.tutor.filter(turn => turn.kind === 'observation' && !updated.tutor.some(m => m.id === turn.id));
    state = { ...updated, practice: state.practice, practiceRevision: state.practiceRevision,
      notice: state.notice, attempts: mergeAttempts(updated.attempts, state.attempts), tutor: [...updated.tutor, ...laterNotes] };
  } else state = updated;
  refreshAfterPractice = Boolean(newerPractice);
  historyBootstrap = fromHistory;
  return true;
}
let page;
let busy = false;
let deferredLine;
let pendingError = '';
const getPending = () => ({ action: ui.pending, busy, error: pendingError });
const retryPending = () => {
  const action = ui.pending || ui.tutorRetry;
  if (action) return runAction(action);
};
const tutorInterrupted = 'The tutor’s reply hasn’t arrived. Retry to recover it.';
const turnProgress = createTurnProgress({ get, retryPending });
let requestRevision = 0;
let loadFailed = false;
let focusBeforeTutor;
let renderedThread;
let renderedPractice;
let displayedPracticeCard;
const chatDraft = get('chat-draft');
const tutorDraft = get('tutor-draft');
for (const field of document.querySelectorAll('textarea')) watchComposer(field);
followKeyboardViewport();
chatDraft.addEventListener('keydown', sendOnEnter);
tutorDraft.addEventListener('keydown', sendOnEnter);
setComposerValue(tutorDraft, ui.tutorDraft || '');
tutorDraft.oninput = () => {
  if (!ui.tutorDraft && !ui.tutorContext && !ui.tutorReply) ui.tutorReply = defaultReply();
  ui.tutorDraft = tutorDraft.value;
  persist();
  renderTutorContext();
};
function writeChatDraft(id, value, pasted = []) {
  ui.chatPastes ??= {};
  if (pasted.length) ui.chatPastes[id] = pasted;
  else delete ui.chatPastes[id];
  ui.chatDrafts ??= {};
  if (value) ui.chatDrafts[id] = value;
  else delete ui.chatDrafts[id];
  if (id === state?.activeThreadId) setComposerValue(chatDraft, value);
  rail.setDraft(id, value);
  persist();
}
chatDraft.oninput = event => {
  if (state) writeChatDraft(state.activeThreadId, chatDraft.value, editPastes(ui, state.activeThreadId, chatDraft.value, event));
};

async function postJson(path, body, signal) {
  return responseJson(await journalRequest(path, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
}
function practiceVisit() {
  const target = route();
  if (target.kind === 'attempt') {
    const attempt = displayedAttempt(target.id);
    return { visit: { attemptId: target.id }, visitId: attempt?.practiceVisitId ?? target.id };
  }
  const { session, card, result } = state.practice;
  const attempt = (result || card?.refreshChoice) && state.attempts.findLast(a => a.card.id === card?.id);
  return { visit: session ? { sessionId: session.id } : undefined,
    visitId: attempt ? attempt.practiceVisitId ?? attempt.id : session?.id ?? card?.id };
}
const annotations = createAnnotations({
  getPending, retryPending, onViewChange: displayPendingError, practiceVisit,
  allQuestions: showReadingQuestions,
  askPractice(selection, opener) {
    primeTutor({ surface: 'practice', label: selection.quote, source: '', practiceSelection: selection }, opener);
  },
  askTutor(selection, opener) {
    primeTutor({ surface: 'tutor', label: selection.quote, source: '', messageSelection: selection }, opener);
  },
  lookupPassage(body) {
    if (body.source?.kind === 'practice')
      return postJson('/api/reader-lookup', { ...body, practiceVisit: practiceVisit().visit });
    return postJson('/api/reader-lookup', body);
  },
  async flagLookup(id) {
    await postJson('/api/reader-lookup/feedback', { id });
    if (Object.keys(state.historyWords ?? {}).length) {
      // An already saved selection may now need its sentence instead.
      refreshScrapbookProgress().catch(() => { /* Retry with the next full state. */ });
    }
  },
  async reportLookupShown(id, clientMs) {
    try {
      await journalRequest('/api/reader-lookup/shown', {
        method: 'POST', mode: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, clientMs }),
      });
    } catch { /* Timing is best effort and does not affect the answer. */ }
  },
  submit,
  getState: () => state,
  canSubmit: () => Boolean(state && !busy && !ui.pending),
});
async function uploadScreenshot(blob) {
  const response = await journalRequest('/api/attachments', {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob,
  }).catch(() => { throw new Error('Could not upload the screenshot. Try sending again.'); });
  const { attachmentId } = await responseJson(response);
  if (!attachmentUrl(attachmentId)) throw new Error('Could not upload the screenshot. Try sending again.');
  return attachmentId;
}
const images = createChatImages({ ui, persist, uploadScreenshot });
images.bind(chatDraft, () => state?.activeThreadId);
images.bind(tutorDraft, () => 'tutor', {
  onAttach() {
    if (!ui.tutorDraft && !ui.tutorContext && !ui.tutorReply) ui.tutorReply = defaultReply();
    renderTutorContext();
  },
});
const capture = createCapture({
  get, submit, ui, persist,
  guide: body => postJson('/api/capture-guide', body),
  savedPieceHref,
  openReading(url) { importUrl = url; location.hash = 'home/import'; },
  uploadScreenshot,
  canSubmit: () => Boolean(state && !busy && !ui.pending),
  refresh: refreshScrapbookProgress,
});
function watchScrapbookProgress() {
  const hiddenInPractice = page === 'practice' && !ui.tutorOpen;
  capture.watch(hiddenInPractice ? [] : state.wordIntakes, hiddenInPractice ? [] : state.saved);
}
async function refreshScrapbookProgress() {
  const revision = requestRevision;
  const updated = await responseJson(await journalRequest('/api/state', { cache: 'no-store' }));
  if (revision !== requestRevision || busy || ui.pending) return;
  if (['saved', 'wordIntakes', 'board', 'activity', 'tutor', 'tutorParents', 'historyExchanges', 'undatedQuestions', 'historyWords', 'annotationThreads', 'readingQuestions']
    .every(key => JSON.stringify(state[key]) === JSON.stringify(updated[key]))) return;
  state.wordIntakes = updated.wordIntakes;
  state.saved = updated.saved;
  state.reading = readingFrom(updated);
  state.board = updated.board;
  state.activity = updated.activity;
  state.tutor = updated.tutor;
  state.readingQuestions = updated.readingQuestions;
  state.historyExchanges = updated.historyExchanges;
  state.historyWords = updated.historyWords;
  state.annotationThreads = updated.annotationThreads;
  state.tutorParents = updated.tutorParents;
  state.undatedQuestions = updated.undatedQuestions;
  renderTutor();
  annotations.render();
  watchScrapbookProgress();
  renderScrapbook();
  loadReadingPreviews();
}
// A pending request from an older tab cannot start a retired session type.
if (ui.pending?.type === 'practice' && ui.pending.mode !== 'Daily mix') {
  delete ui.pending;
  persist();
}
// Older tabs stored even automatic visits in the foreground retry slot.
ui.readingPositions ??= [];
if (ui.pending?.type === 'readingPosition' && !ui.pending.setBookmark) {
  ui.readingPositions.unshift(ui.pending);
  delete ui.pending;
  persist();
}
function resumeOnReload(documentId) {
  const kind = route().kind === 'library' ? 'library' : 'source';
  const plain = href('read', kind, documentId);
  const origin = location.hash;
  if (origin === plain) return;
  history.replaceState(history.state, '', plain);
  // A Set bookmark queued or in flight on this passage still belongs here.
  for (const action of [ui.pending, ...ui.readingPositions]) {
    if (action?.bookmarkOrigin === origin && action.documentId === documentId) action.bookmarkOrigin = plain;
  }
}
const reader = createReading({
  pendingPositions: ui.readingPositions, persist, resumeOnReload,
  async savePosition(action) {
    // sendAction pauses practice polling, which may be needed for feedback.
    let updated;
    try {
      updated = await postJson('/api/action', action, AbortSignal.timeout(15_000));
    } catch (err) {
      if (err.status === 400) return 'invalid';
      return err.status === 409 ? 'conflict' : 'retry';
    }
    state.reading = readingFrom(updated);
    reader.render(state);
    renderScrapbook();
    if (page === 'library') renderLibrary();
    loadReadingPreviews();
    return 'saved';
  },
  getPending, retryPending,
  openAnnotation: id => annotations.open(id),
  refreshAnnotations: () => annotations.render(),
  host: document.querySelector('[data-page="read"]'),
  importPanel: get('home-import'),
  canSubmit: () => Boolean(state && !busy && !ui.pending),
  submit,
  async loadParagraphs(id, signal) {
    const response = await journalRequest('/api/reading/' + encodeURIComponent(id), { signal });
    return (await responseJson(response)).paragraphs;
  },
  openImported: id => { location.hash = href('read', page === 'library' ? 'library' : 'source', id); },
});
let importUrl = '';
let importReturnFocus;
const importDialog = get('home-import');
const notice = get('notice');
function dismissImport() {
  const { page, id } = route();
  location.hash = id ? href('read', 'source', id) : href(page);
}
get('close-import').onclick = dismissImport;
importDialog.oncancel = event => { event.preventDefault(); dismissImport(); };

const scrapbook = createScrapbook({
  host: get('scrapbook'), list: get('saved-items'), node, link, submit,
  openThread: async (id) => {
    if (id === state.activeThreadId || await submit({ type: 'selectThread', threadId: id })) location.hash = 'chat';
  },
});
get('jump-to-tools').onclick = () => {
  const tool = document.querySelector('#room-actions button:not(:disabled)');
  (tool?.checkVisibility({ visibilityProperty: true }) ? tool : get('new-quick-chat')).focus({ preventScroll: true });
};
const tutorToggle = get('tutor-toggle');
const tutorPreviews = createTutorPreviews({ get, ui, persist, openExchange });
// Keep the same composer, selection and pending turn when moving between
// the Home page, a room chat, and a full-screen phone conversation.
const desktop = window.matchMedia('(min-width: 761px)');
function inlineQuestion() { return desktop.matches && page === 'home'; }
function placeQuestion() {
  const inline = inlineQuestion();
  const active = document.activeElement;
  for (const [id, parent] of [
    ['tutor', inline ? 'home-focus' : 'layout'],
    ['tutor-announcement', inline ? 'home-reply' : 'chat-rail'],
    ['tutor-toggle', inline ? 'stash-heading' : 'chat-rail'],
  ]) {
    if (get(id).parentElement !== get(parent)) get(parent).append(get(id));
  }
  if (active && get('tutor').contains(active) && active !== document.activeElement)
    active.focus({ preventScroll: true });
}
desktop.addEventListener('change', () => {
  placeQuestion();
  labelTutorToggle();
  showQuestion();
});
function labelTutorToggle() {
  const open = tutorToggle.getAttribute('aria-expanded') === 'true';
  const waiting = page !== 'read' && (!get('tutor-questions').hidden || tutorToggle.classList.contains('needs-reply'));
  const draft = hasTutorDraft();
  const pending = ui.pending?.type === 'tutor' || ui.tutorRetry;
  tutorToggle.classList.toggle('resume', Boolean(waiting || draft || pending || ui.tutorContext));
  const title = draft ? 'Resume draft' : pending ? 'View reply' : waiting ? 'View question' : inlineQuestion() ? 'Open chat' : 'Ask';
  get('tutor-toggle-label').textContent = open ? 'Question' : title;
  labelled(tutorToggle, open ? 'Minimize question' : waiting && !draft ? 'Tutor has a question' : title);
}
const pointButton = get('tutor-point');
function setPointing(on) {
  rail.roomAccess(on);
  pointButton.setAttribute('aria-pressed', String(on));
  pointButton.textContent = on ? 'Choose a scrapbook piece' : 'Point to something';
}
pointButton.onclick = event => {
  if (pointButton.getAttribute('aria-pressed') === 'true') { scrapbook.stopPicking(); return; }
  setPointing(true);
  scrapbook.pick({
    keyboard: event.detail === 0,
    onPick: piece => primeTutor({ label: piece.label, surface: 'home', source: piece.source }),
    done: () => setPointing(false),
  });
};
function renderLibrary() {
  const list = get('library-readings');
  const focused = list.contains(document.activeElement) && document.activeElement.id;
  const readings = libraryReadings(state);
  list.hidden = !readings.length;
  get('library-empty').hidden = Boolean(readings.length);
  list.replaceChildren(...readings.map(({ id, title, progress, finished }) => {
    const row = node('li');
    const entry = link(undefined, href('read', 'library', id));
    entry.id = 'library-reading-' + id;
    const name = node('span', title, 'library-name');
    if (/\p{Script=Han}/u.test(title)) name.lang = 'zh';
    const place = progress ? 'In progress · ' + progress.percent + '%'
      : finished ? 'Finished' : 'Not started';
    entry.append(name, node('span', place, 'library-place'));
    row.append(entry);
    return row;
  }));
  if (focused) get(focused)?.focus({ preventScroll: true });
}
// Reading snapshots are immutable. Fetch the short excerpts for the visible room once.
const readingPreviews = new Map();
function loadReadingPreviews() {
  if (!['home', 'scrapbook'].includes(page)) return;
  const elements = document.querySelectorAll('[data-page="' + page + '"] [data-reading-preview]');
  for (const element of elements) {
    const url = element.dataset.readingPreview;
    if (!url || element.textContent) continue;
    if (!readingPreviews.has(url)) {
      readingPreviews.set(url, journalRequest(url).then(responseJson).then(body => body.excerpt).catch(() => {
        readingPreviews.delete(url);
      }));
    }
    readingPreviews.get(url).then(excerpt => {
      if (excerpt && element.dataset.readingPreview === url) element.textContent = excerpt;
    });
  }
}
function renderPracticeTicket({ practice, practiceTime } = practiceOffer(state.practice)) {
  const ticket = get('wall-practice');
  const offer = ticket.querySelector('.offer');
  if (offer.textContent !== (practiceTime || practice)) offer.textContent = practiceTime || practice;
  ticket.querySelector('.offer-detail').textContent = practiceTime ? practice : '';
}
let readingFadeTimer;
function renderReadingProgress(bar, progress) {
  clearTimeout(readingFadeTimer);
  bar.hidden = !progress;
  if (!progress) return;
  const { percent, exactPercent, sittingStartPercent, bookmarkedAt } = progress;
  bar.setAttribute('aria-valuenow', percent);
  bar.setAttribute('aria-valuetext', percent + '% read');
  bar.querySelector('.home-reading-fill').style.width = exactPercent + '%';
  const recent = bar.querySelector('.home-reading-recent');
  recent.hidden = sittingStartPercent === undefined || exactPercent <= sittingStartPercent;
  if (recent.hidden) return;
  recent.style.width = 100 * (exactPercent - sittingStartPercent) / exactPercent + '%';

  // Full colour for twelve hours, then fade into the grey beneath it by the next day.
  const halfDay = 12 * 60 * 60 * 1000;
  const expiresAt = Date.parse(bookmarkedAt) + 2 * halfDay;
  function fade() {
    const remaining = expiresAt - Date.now();
    recent.hidden = !(remaining > 0);
    if (recent.hidden) return;
    recent.style.opacity = Math.min(1, remaining / halfDay);
    const next = remaining > halfDay ? remaining - halfDay : Math.min(15 * 60 * 1000, remaining);
    readingFadeTimer = setTimeout(fade, next);
  }
  fade();
}
const homeHistory = createHomeHistory({ get, node, link, loadReadingPreviews });
function renderWall(clusters) {
  renderPracticeTicket();
  const reading = readingOffer(state);
  const book = get('wall-read');
  book.href = reading?.href || '#home/import';
  book.querySelector('.offer').textContent = reading?.title || 'Bring a reading';
  const detail = book.querySelector('.offer-detail');
  const preview = reading?.paragraphId ? readingPreviewUrl(reading.documentId, reading.paragraphId) : '';
  if (detail.dataset.readingPreview !== preview) {
    detail.textContent = '';
    detail.dataset.readingPreview = preview;
  }
  renderReadingProgress(book.querySelector('.home-reading-progress'), reading?.progress);
  get('continue-reading').hidden = !reading?.progress;
  get('percent-read').textContent = reading?.progress ? reading.progress.percent + '% read' : '';
  homeHistory.render(homeEntries(state, clusters), state);
}

const rail = createChatRail({
  fitReader: reader.fitWindows,
  get, node, ui, images, annotations, persist, setTutor, sendAction, writeDraft: writeChatDraft, acceptState: acceptRailState,
  async readThread(id) {
    const response = await journalRequest('/api/threads/' + encodeURIComponent(id), { cache: 'no-store' });
    if (response.status === 404) {
      acceptRailState(await responseJson(await journalRequest('/api/state', { cache: 'no-store' })), id);
    }
    return responseJson(response);
  },
});
function acceptRailState(updated, closedId) {
  if (setFullState(updated)) {
    ++requestRevision;
    renderState();
  }
  if (closedId && location.hash === href('chat', 'thread', closedId) && !state.threads.some(t => t.id === closedId)) {
    history.replaceState(null, '', '#chat');
  }
}

// Use the server's existing exchange boundaries. A delayed word reply can
// follow unrelated messages, so DOM adjacency alone isn't enough.
function questionId(index) {
  const turn = state.tutor[index];
  const id = turn.role === 'user' ? turn.id
    : turn.wordIntakeId || turn.captureQuestionId || state.tutor[index - 1]?.id;
  return state.tutorParents?.[id] || id;
}
function showQuestion() {
  if (!state) return;
  const focused = inlineQuestion() && ui.tutorOpen && ui.questionId;
  homeHistory.focusQuestion(focused);
  const log = get('tutor-history');
  if (log.dataset.reading) return;
  state.tutor.forEach((turn, i) => {
    const row = log.children[i];
    const parent = focused && questionId(i);
    if (row) row.hidden = Boolean(focused && parent !== focused && !ui.questionTurns?.includes(parent));
  });
}
function foldQuestion() {
  if (!inlineQuestion() || !ui.questionId || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  const dest = homeHistory.destination(ui.questionId);
  if (!dest) return;
  const to = dest.getBoundingClientRect();
  const from = get('tutor').getBoundingClientRect();
  if (!from.width || to.bottom < 0 || to.top > window.innerHeight) return;
  // Move just the opening line. Never clone a live form, lookup or attachment.
  const line = node('div', dest.querySelector('.entry-text').textContent, 'folding-question');
  Object.assign(line.style, { top: from.top + 'px', left: from.left + 'px', width: from.width + 'px' });
  line.setAttribute('aria-hidden', 'true');
  document.body.append(line);
  const flight = line.animate([{ opacity: 1 }, {
    transform: 'translate(' + (to.left - from.left) + 'px,' + (to.top - from.top) + 'px) scale(.55)', opacity: 0,
  }], { duration: 420, easing: 'ease-in-out' });
  flight.onfinish = flight.oncancel = () => line.remove();
  dest.animate([{ backgroundColor: '#ede9ff' }, { backgroundColor: 'transparent' }], { duration: 850, delay: 280 });
}
function setTutor(open, focus = false, remember = true, opener = document.activeElement) {
  if (remember) {
    if (!open && ui.tutorOpen) {
      foldQuestion();
      if (!hasTutorDraft() && !ui.tutorRetry && ui.pending?.type !== 'tutor') {
        delete ui.questionId;
        delete ui.questionTurns;
      }
    }
    ui.tutorOpen = open;
    persist();
    if (!open && location.hash.startsWith('#home/exchange/')) {
      // A linked exchange is a panel over Home. A pasted link has no Home entry to pop.
      if (focus && history.state?.fromHome) history.back();
      else history.replaceState(null, '', location.href.split('#')[0]);
    }
  }
  if (!open && typeof scrapbook !== 'undefined') { scrapbook.stopPicking(); scrapbook.clearAsked(); }
  const body = get('tutor-body');
  const changed = tutorToggle.getAttribute('aria-expanded') !== String(open);
  if (!open && body.contains(document.activeElement)) tutorToggle.focus({ preventScroll: true });
  get('layout').classList.toggle('with-tutor', open);
  tutorToggle.setAttribute('aria-expanded', String(open));
  if (open) tutorPreviews.opened();
  else get('tutor-history').querySelector('.selected-exchange')?.classList.remove('selected-exchange');
  labelTutorToggle();
  rail.tutorChanged(open);
  showQuestion();
  if (state) watchScrapbookProgress();
  body.inert = !open;
  body.setAttribute('aria-hidden', String(!open));
  displayPendingError();
  if (open) {
    if (changed) get('tutor-messages').scrollTop = get('tutor-messages').scrollHeight;
    if (focus) {
      focusBeforeTutor = opener;
      if (inlineQuestion()) get('tutor').scrollIntoView({ block: 'nearest' });
      tutorDraft.focus({ preventScroll: true });
    }
  } else if (focus) {
    const fallback = inlineQuestion() ? get('word-form').querySelector('textarea:not([hidden])') || get('stash-question') : tutorToggle;
    (focusBeforeTutor?.offsetParent && !body.contains(focusBeforeTutor) ? focusBeforeTutor : fallback).focus({ preventScroll: true });
  }
}
function captureContext(turn, reply) {
  const source = [turn.text, turn.sourceLabel, turn.source, 'Tutor: ' + reply.text].filter(Boolean).join('\n');
  return { surface: 'home', label: turn.text || 'your photo', source: source.slice(0, 12000) };
}
// Each clarification follows its learner turn. Later clarifications still
// point back to the capture that started the exchange.
function clarifies(turn, index, id) {
  if (turn.role !== 'assistant') return false;
  if (turn.wordIntakeId === id) return Boolean(replyTarget(state, turn));
  return turn.captureQuestionId && !turn.captureResolved &&
    (turn.captureQuestionId === id || state.tutor[index - 1]?.captureOriginId === id);
}
// A waiting clarification or preview from Home can still open the original
// exchange. The next ordinary Ask in Read returns to this article.
function showReadingQuestions(opener) {
  renderTutor(true);
  setTutor(true, true, true, opener);
  followConversation('tutor');
}
function openExchange(id) {
  if (!id) return false;
  const index = state.tutor.findIndex(turn => turn.id === id);
  if (index < 0) return false;
  if (page === 'read') renderTutor(false);
  const turn = state.tutor[index];
  const root = questionId(index);
  if (root !== ui.questionId) delete ui.questionTurns;
  ui.questionId = root;
  // Previews link an answer. History links the learner's original.
  const question = turn.role === 'user' ? state.tutor.findLast((item, i) => clarifies(item, i, id)) : turn;
  const reply = replyTarget(state, question);
  if (reply && !hasTutorDraft()) chooseReply(reply);
  else {
    if (turn.role === 'user' && !hasTutorDraft()) {
      delete ui.tutorReply;
      expireUnusedAbout();
      renderTutorContext();
    }
    setTutor(true, true);
  }
  const history = get('tutor-history');
  const target = history.children[index];
  history.querySelector('.selected-exchange')?.classList.remove('selected-exchange');
  target.classList.add('selected-exchange');
  const messages = get('tutor-messages');
  messages.scrollTop += target.getBoundingClientRect().top - messages.getBoundingClientRect().top - 16;
  return true;
}
tutorToggle.onclick = event => {
  if (page === 'read' && get('tutor-body').inert && state) return showReadingQuestions(event.currentTarget);
  if (get('tutor-body').inert && !hasTutorDraft() && tutorToggle.classList.contains('needs-reply')) {
    openExchange(ui.newTutorQuestions.at(-1));
  } else setTutor(get('tutor-body').inert, true, true, event.currentTarget);
};
get('tutor-back').onclick = () => setTutor(false, true);
get('tutor').addEventListener('click', e => {
  const link = e.target.closest('a[href^="#"]');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (get('tutor-history').dataset.reading && link.hash.startsWith('#read/annotation/')) {
    // Return directly to the marker even if this is already the current URL.
    setTutor(false);
    if (annotations.open(decodeURIComponent(link.hash.split('/')[2]))) e.preventDefault();
  } else if (window.matchMedia('(max-width: 760px)').matches) setTutor(false);
});
get('tutor').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); setTutor(false, true); }
});
function defaultReply() {
  if (page !== 'home' || ui.pending?.type === 'tutor' || ui.tutorRetry || ui.tutorContext || !state || importDialog.open) return;
  const reply = replyTarget(state, state.tutor.at(-1));
  const target = route();
  if (target.kind === 'exchange' && reply && !clarifies(state.tutor.at(-1), state.tutor.length - 1, target.id)) return;
  if (target.kind === 'words' && target.id && reply?.wordReplyTo?.intakeId !== target.id) return;
  if (reply && (reply.captureQuestionId || reply.wordReplyTo.requestId) !== ui.dismissedQuestion) return reply;
}
function activeReply() {
  return ui.tutorReply || (!tutorDraft.value.trim() && defaultReply());
}
function hasTutorDraft() {
  return Boolean(tutorDraft.value.trim()) || images.attached('tutor');
}
function expireUnusedAbout() {
  if (!ui.tutorContext || hasTutorDraft()) return;
  delete ui.tutorContext;
  scrapbook.clearAsked();
  persist();
  renderTutorContext();
}
function feedbackInRoom() {
  const target = route();
  if (page === 'practice' && target.kind === 'attempt') return displayedAttempt(target.id);
}
function renderTutorContext() {
  const source = ui.tutorContext;
  get('tutor-context').hidden = !source;
  get('tutor-context-label').textContent = source ? 'About ' + source.label : '';

  const reply = !source && activeReply();
  const feedback = !source && !reply && feedbackInRoom();
  get('tutor-feedback-context').hidden = !feedback;
  if (feedback || source) tutorDraft.setAttribute('aria-describedby', feedback ? 'tutor-feedback-context' : 'tutor-context-label');
  else tutorDraft.removeAttribute('aria-describedby');
  const prompt = reply ? 'Reply about ' + reply.label
    : !source && get('tutor-history').dataset.reading ? 'Ask about the reading' : 'Message tutor';
  tutorDraft.placeholder = prompt + '…';
  get('tutor-draft-label').textContent = prompt;
  const clear = get('clear-reply');
  clear.hidden = !reply;
  if (reply) clear.title = clear.ariaLabel = 'Stop replying about ' + reply.label;
}
function primeTutor(context, opener) {
  delete ui.pendingTutorContext;
  delete ui.tutorReply;
  ui.tutorContext = context;
  renderTutorContext();
  setTutor(true, true, true, opener);
}
function chooseReply(reply) {
  delete ui.pendingTutorContext;
  scrapbook.clearAsked();
  delete ui.tutorContext;
  ui.tutorReply = reply;
  const legacyDraft = ui.wordReplies?.[reply.wordReplyTo?.intakeId];
  const item = state.wordIntakes.find(i => i.id === reply.wordReplyTo?.intakeId);
  if (item && !tutorDraft.value && legacyDraft && legacyDraft.question === item.question) {
    ui.tutorDraft = legacyDraft.text;
    setComposerValue(tutorDraft, legacyDraft.text);
  }
  renderTutorContext();
  setTutor(true, true);
}
function clearTutorTarget() {
  scrapbook.clearAsked();
  delete ui.tutorContext;
  delete ui.tutorReply;
  // Clearing an older reply must also leave the latest question unselected.
  const reply = defaultReply();
  if (reply) ui.dismissedQuestion = reply.captureQuestionId || reply.wordReplyTo.requestId;
  persist();
  renderTutorContext();
  tutorDraft.focus();
}
get('clear-context').onclick = clearTutorTarget;
get('clear-reply').onclick = clearTutorTarget;
function showError(message) {
  if (account?.signal.aborted) return;
  get('error-message').textContent = message;
  get('notice').hidden = !message;
  get('retry').hidden = !(loadFailed || ui.pending || ui.tutorRetry);
  if (message) get('notice').scrollIntoView({ block: 'nearest' });
}
function renderPending() {
  if (!state) return;
  renderConversationTurn();
  turnProgress.render({ ...getPending(), state });
}
function markBusy(value) {
  if (account?.signal.aborted) return;
  busy = value;
  get('retry').disabled = value;
  schedulePracticePoll();
  const waiting = value || !state || Boolean(ui.pending);
  const chatting = value && (ui.pending?.type === 'chat' || ui.pending?.type === 'tutor');
  get('pending').textContent = chatting ? 'Waiting for a reply…' : '';
  renderPending();
  for (const el of document.querySelectorAll(
    '#chat-form .primary, #thread-form button[type="submit"], #thread-form button:not([type]), #practice-body form button, [data-mutation]',
  )) el.disabled = waiting;
  get('tutor-form').querySelector('button[type="submit"]').disabled = waiting || Boolean(ui.tutorRetry);
  images.refresh();
  get('wrap-practice').disabled = waiting || Boolean(state?.practice.pendingRecall);
  reader.setBusy(waiting);
  if (state) annotations.render();
}
function messageNode(message, casual = false) {
  const observation = message.kind === 'observation';
  const el = node('div', undefined, 'message' + (observation ? ' observation' : message.role === 'user' ? ' out' : ''));
  if (casual && message.id) {
    el.id = 'chat-line-' + message.id;
    el.tabIndex = -1;
  }
  if (!observation) el.append(node('span', message.role === 'user' ? 'You: ' : casual ? 'Conversation partner: ' : 'Tutor: ', 'sr'));
  if (observation) el.append(node('span', 'Tutor’s note', 'small'));
  const ref = message.reference;
  if (ref && sourceHref(ref)) {
    const a = link(ref.label + ' ↗', sourceHref(ref), 'source-link');
    a.dataset.lookupIgnore = '';
    if (ref.quote) a.append(node('span', ref.quote, 'source-quote'));
    el.append(a);
  } else if (message.sourceLabel) el.append(node('span', message.sourceLabel, 'message-source'));
  const open = message.role === 'user' && thumbnail(message.attachmentId);
  if (open) {
    if (message.focus) createPhotoFocus(open).set(message.focus);
    el.append(open);
  }
  if (message.text) {
    const words = node('span', message.text, 'message-text');
    el.append(words);
    if (message.annotationId)
      trackDisplay(words, { kind: 'annotation', id: message.annotationId, index: message.index });
    // Only committed messages have stable text. Intake status lines are replaced.
    if (message.id && !message.lookingInto) {
      annotations.message(words, message.id, casual ? state.activeThreadId : undefined);
      if (!casual && message.role === 'assistant' && !message.captureQuestionId)
        trackDisplay(words, { kind: 'tutor', id: message.id });
    }
  }
  return el;
}
// The visible draft turn sits beside the live history. Only committed messages
// enter that history, so assistive technology gets one reply announcement.
function renderConversationTurn() {
  for (const kind of ['chat', 'tutor']) {
    const interrupted = kind === 'tutor' && ui.tutorRetry;
    const action = interrupted || ui.pending;
    const error = interrupted ? tutorInterrupted : pendingError;
    const box = get(kind + '-turn');
    const history = kind === 'tutor' ? state.tutor : state.chat;
    const relevant = action?.type === kind && !history.some(m => m.id === action.id)
      && (kind === 'tutor' || !action.threadId || action.threadId === state.activeThreadId);
    if (!relevant) {
      if (!box.hidden) { box.hidden = true; box.replaceChildren(); delete box.dataset.action; }
      continue;
    }
    const follow = followsConversation(kind);
    if (box.dataset.action !== action.id) {
      box.dataset.action = action.id;
      const sourceLabel = action.wordReplyTo || action.captureQuestionId ? action.source : action.sourceLabel;
      const outgoing = messageNode({ role: 'user', text: action.message, attachmentId: action.attachmentId, sourceLabel });
      const incoming = node('div', 'Replying…', 'message turn-status');
      incoming.dataset.preview = '';
      const failure = node('p', undefined, 'turn-error');
      failure.append(node('span'), button('Retry', retryPending, 'text-button'));
      failure.firstChild.setAttribute('role', 'status');
      failure.lastChild.dataset.turnRetry = '';
      failure.lastChild.dataset.lookupIgnore = '';
      box.replaceChildren(outgoing, incoming, failure);
      if (kind === 'tutor') get('tutor-history').querySelector(':scope > .sub')?.remove();
    }
    box.hidden = false;
    const incoming = box.querySelector('[data-preview]');
    incoming.hidden = Boolean(error) && incoming.classList.contains('turn-status');
    const failure = box.lastChild;
    failure.hidden = !error;
    failure.firstChild.textContent = error;
    failure.lastChild.disabled = busy || Boolean(interrupted && ui.pending);
    if (follow) followConversation(kind);
  }
}
function followsConversation(kind) {
  if (kind === 'chat') {
    const bottom = get('chat-messages').getBoundingClientRect().bottom;
    return page === 'chat' && bottom > 0 && bottom <= window.innerHeight + 48;
  }
  const log = get('tutor-messages');
  return !get('tutor-body').inert && log.scrollHeight - log.scrollTop - log.clientHeight < 48;
}
function followConversation(kind) {
  if (annotations.activeIn(get(kind + '-messages'))) return;
  if (kind === 'chat') get('chat-form').scrollIntoView({ block: 'nearest' });
  else get('tutor-messages').scrollTop = get('tutor-messages').scrollHeight;
}
function appendConversationText(kind, text) {
  if (!text) return;
  const follow = followsConversation(kind);
  const bubble = get(kind + '-turn').querySelector('[data-preview]');
  if (!bubble) return;
  if (bubble.classList.contains('turn-status')) {
    bubble.classList.remove('turn-status');
    bubble.replaceChildren();
    if (kind === 'chat') bubble.lang = 'zh';
  }
  bubble.append(document.createTextNode(text));
  if (follow) followConversation(kind);
}
function renderTutor(reading = Boolean(get('tutor-history').dataset.reading)) {
  // A full refresh (for example on leaving practice) can also bring the receipt.
  if (ui.tutorRetry && hasCommittedTurn(ui.tutorRetry)) {
    delete ui.tutorRetry;
    delete ui.pendingTutorContext;
    persist();
    if (get('error-message').textContent === tutorInterrupted) showError('');
  }
  const scroll = get('tutor-messages');
  const log = get('tutor-history');
  const atEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;
  const target = route();
  const documentId = reading && page === 'read' && readingReference(target, routeAnnotation(target))?.split('/')[0];
  const turns = documentId ? readingTurns(state, documentId) : state.tutor;
  const changed = log.dataset.reading !== (documentId || '');
  log.dataset.reading = documentId || '';
  if (changed) log.replaceChildren();
  const existing = [...log.querySelectorAll('[data-turn]')];
  turns.forEach((message, i) => {
    const item = wordForTurn(state, message);
    const originalNote = visibleTutorNoteId(item?.externalNoteId);
    const stamp = JSON.stringify([message, item?.status, originalNote, message.reference && sourceHref(message.reference)]);
    if (existing[i]?.dataset.turn === stamp) return;
    const el = messageNode(message);
    if (originalNote) {
      const original = link('Original tutor note ↗', savedPieceHref(originalNote), 'text-button');
      original.dataset.lookupIgnore = '';
      el.append(original);
    }
    const reply = replyTarget(state, message);
    const origin = captureForReply(turns, i);
    if (origin && !reply && item?.status !== 'failed') {
      el.append(button('Follow up', () => primeTutor(captureContext(origin, message)), 'text-button capture-follow-up'));
    }
    if (reply || item?.status === 'failed') {
      const actions = node('div', undefined, 'options word-choices');
      actions.dataset.lookupIgnore = '';
      if (reply) {
        for (const choice of item?.suggestions || []) {
          actions.append(button(choice, () => submit({ type: 'tutor', message: choice, surface: 'home', source: item.text, wordReplyTo: reply.wordReplyTo }), '', true));
        }
        actions.append(button('Reply', () => chooseReply(reply), 'text-button'));
      } else {
        actions.append(button('Retry', () => submit({ type: 'retryWord', intakeId: item.id }), '', true));
      }
      el.append(actions);
    }
    el.dataset.turn = stamp;
    if (existing[i]) existing[i].replaceWith(el);
    else {
      if (!i) log.replaceChildren();
      log.append(el);
    }
  });
  for (const extra of existing.slice(turns.length)) extra.remove();
  showQuestion();
  tutorPreviews.render(state);
  labelTutorToggle();
  if (!turns.length && ui.pending?.type !== 'tutor' && !ui.tutorRetry)
    log.replaceChildren(node('p', documentId ? readingLabel(state, documentId) : 'What’s on your mind?', 'sub'));
  if ((atEnd || !existing.length) && !annotations.activeIn(scroll)) scroll.scrollTop = scroll.scrollHeight;
  renderTutorContext();
}
function reflectionSummary(reflection) {
  const el = node('details', undefined, 'reflection-summary');
  el.id = 'reflection-' + reflection.id;
  const count = reflection.takeaways.length;
  el.append(node('summary', count ? 'Reflection · ' + count + (count === 1 ? ' note' : ' notes') : 'Reflection'));
  el.append(trackDisplay(node('p', reflection.overview), { kind: 'reflection', id: reflection.id }));
  for (const takeaway of reflection.takeaways) {
    el.append(link('“' + takeaway.quote + '”', href('chat', 'annotation', takeaway.annotationId), 'reflection-quote'));
  }
  el.append(button('Discuss reflection', () => primeTutor({
    surface: 'chat', referenceId: reflection.id, source: reflection.overview, label: 'this reflection',
  }), 'text-button'));
  return el;
}
function showReflection(id) {
  const el = get('reflection-' + id);
  if (!el) return false;
  el.open = true;
  focusTarget(el.querySelector('summary'));
  return true;
}
function renderChat() {
  const picker = get('thread-picker');
  picker.replaceChildren(...state.threads.map((t) => new Option(t.title, t.id)));
  picker.value = state.activeThreadId;
  const byEnd = new Map(threadReflections().map((snapshot) => [snapshot.end, snapshot]));
  const log = get('chat-history');
  if (renderedThread !== state.activeThreadId) {
    renderedThread = state.activeThreadId;
    log.replaceChildren();
  }
  // Keep existing turns in the live log. A reflection’s visible notes can change when the learner deletes a piece.
  const entries = [];
  state.chat.forEach((message, i) => {
    entries.push({ key: 'turn-' + message.id, message });
    const snapshot = byEnd.get(i + 1);
    if (snapshot) entries.push({ key: 'reflection-' + snapshot.id, snapshot });
  });
  const matches = Array.from(log.children).every((el, i) => el.dataset.entry === entries[i]?.key);
  if (!matches) log.replaceChildren();
  entries.forEach((entry, i) => {
    const existing = log.children[i];
    const noteCount = entry.snapshot && String(entry.snapshot.takeaways.length);
    if (existing && existing.dataset.noteCount === noteCount) return;
    const el = entry.snapshot ? reflectionSummary(entry.snapshot) : messageNode(entry.message, true);
    el.dataset.entry = entry.key;
    if (entry.snapshot) {
      el.dataset.noteCount = noteCount;
      el.open = existing?.open || false;
    }
    if (existing) existing.replaceWith(el);
    else log.append(el);
  });
  setComposerValue(chatDraft, ui.chatDrafts?.[state.activeThreadId] || '');
}
function renderRevealHook(el, hook, card, attemptId) {
  if (el.dataset.status === hook.status) return;
  const focused = el.parentElement?.querySelector('.feedback-actions :focus');
  const bounds = focused?.getBoundingClientRect();
  el.dataset.status = hook.status;
  el.replaceChildren(hook.status === 'ready' ? hook.text
    : hook.status === 'pending' ? practiceWait('Preparing a memory hook…') : 'The tutor couldn’t prepare a memory hook.');
  if (hook.status === 'ready') {
    annotations.practicePart(el, card, 'hook');
    trackDisplay(el, { kind: 'hook', id: attemptId });
  }
  // A longer hook can push a visible, focused control behind the floating tutor.
  if (bounds && bounds.top >= 0 && bounds.top < innerHeight) focused.scrollIntoView({ block: 'nearest' });
}
function practiceAnswer(tag, text, cls, reading) {
  const el = node(tag, text, cls);
  if (!reading) return el;
  const { form } = reading;
  const { before, after, prepend } = answerParts(text, reading);
  const hanzi = node('span', form);
  hanzi.lang = 'zh';
  const disclosure = pinyinDisclosure(reading);
  if (prepend) el.replaceChildren(hanzi, disclosure, after);
  else el.replaceChildren(before, hanzi, after, disclosure);
  return el;
}

function practiceText(card, part, tag, text, cls, reading) {
  return annotations.practicePart(practiceAnswer(tag, text, cls, reading), card, part);
}

const refreshLabels = { remembered: 'I know it', checked: 'Let me check', refreshed: 'Refresh my memory' };
const checkLabels = { confirmed: 'I had it right', forgotten: 'I’d forgotten' };

function refreshPrompt(card, tag) {
  const prompt = node(tag, undefined, 'prompt');
  prompt.lang = 'zh';
  appendMarkedText(prompt, card.prompt, card.refreshTargetRanges);
  return annotations.practicePart(prompt, card, 'prompt');
}

function reminderContent(card, headingTag) {
  const body = node('div', undefined, 'reminder-content');
  const { form, meaning, context } = card.reminder;
  // Older reminders used the tracked form as their prompt and could show a source line.
  const headline = card.prompt || form;
  const inHeading = headline.includes(form);
  const heading = practiceText(card, 'form', headingTag, headline, 'prompt', inHeading ? card.answerReading : undefined);
  if (headline === form) heading.lang = 'zh';
  body.append(heading);
  if (context) body.append(practiceText(card, 'context', 'p', context, 'sub'));
  body.append(practiceText(card, 'meaning', 'p', meaning, 'reminder-meaning',
    !inHeading && meaning.includes(form) ? card.answerReading : undefined));
  return body;
}
function readCheckContent(card, headingTag) {
  const { form, context, contextStart, meaning, pinyin } = card.readCheck;
  const body = node('div', undefined, 'read-check');
  const cue = node(headingTag, form, 'prompt');
  cue.lang = 'zh';
  const start = contextStart ?? context?.indexOf(form) ?? -1;
  if (start >= 0) {
    cue.replaceChildren(context.slice(0, start), node('mark', form), context.slice(start + form.length));
  }
  if (card.readRevealed) annotations.practicePart(cue, card, start >= 0 ? 'context' : 'form');
  body.append(node('p', 'Read check', 'small card-type'), cue);
  if (card.readRevealed) {
    const answer = node('div', undefined, 'read-answer');
    if (pinyin) {
      const reading = node('p', pinyin);
      reading.lang = 'zh-Latn-pinyin';
      answer.append(reading);
    }
    answer.append(practiceText(card, 'meaning', 'p', meaning));
    body.append(answer);
  }
  return body;
}

function appendAcceptedRecall(box, attempt, card, result, next) {
  const { feedback: reference, response: different, comment } = feedbackParts(attempt, result);
  if (different) {
    const response = practiceText(card, 'response', 'span', attempt.answer, 'answer-text');
    response.lang = 'zh';
    const line = node('p', undefined, 'recall-response');
    line.append(node('span', 'You wrote', 'small'), ' ', response);
    box.append(line);
  } else {
    box.append(practiceText(card, 'feedback', 'p', reference, 'result', card.answerReading));
  }
  if (comment) {
    const note = practiceText(card, 'comment', 'p', comment, 'result');
    if (!attempt.pendingFeedback) trackDisplay(note, { kind: 'feedback', id: attempt.id });
    box.append(note);
  }
  if (!different) return;

  const option = node('p', undefined, 'recall-option');
  const word = practiceText(card, 'feedback', 'span', reference, undefined, card.answerReading);
  word.lang = 'zh';
  option.append(node('span', 'Another option', 'small'), ' ', word);
  box.append(option);

  // Focus moves straight to Continue. Omit lookup and pinyin controls from its description.
  if (next) {
    const summary = node('span', [`Correct. You wrote “${attempt.answer}”.`, comment, `Another option “${reference}”.`]
      .filter(Boolean).join(' '));
    summary.hidden = true;
    summary.id = 'recall-summary';
    box.append(summary);
    next.setAttribute('aria-describedby', [summary.id, next.getAttribute('aria-describedby')].filter(Boolean).join(' '));
  }
}

function attemptContent(attempt, card, result, next) {
  const box = node('div', undefined, 'feedback');
  const selfReported = card.kind === 'reminder' || card.kind === 'read' || card.kind === 'refresh';
  const revealed = result.outcome === 'revealed';
  if (selfReported) {
    if (attempt) {
      const response = card.kind === 'refresh'
        ? checkLabels[attempt.checkOutcome] ?? refreshLabels[attempt.answer]
        : attempt.answer;
      box.append(practiceText(card, 'response', 'p', response, 'practice-judgment'));
    }
  } else if (revealed) {
    const answer = practiceText(card, 'feedback', 'p', result.feedback, 'answer-text', card.answerReading);
    const hook = node('p', undefined, 'reveal-hook');
    hook.setAttribute('role', 'status');
    renderRevealHook(hook, result.hook, card, attempt?.id);
    box.append(node('strong', 'Revealed'), answer, hook);
    if (next) {
      const hanzi = answer.querySelector('[lang="zh"]') ?? answer;
      hanzi.id = 'revealed-answer';
      next.setAttribute('aria-describedby', hanzi.id);
    }
  } else {
    const verdict = node('strong', result.correct === true ? 'Correct' : result.correct === false ? 'Review' : 'Tutor feedback');
    if (result.oneCorrectLeft && next && !attempt?.flagged) {
      const progress = node('span', undefined, 'word-progress');
      progress.id = 'word-progress';
      progress.setAttribute('role', 'img');
      progress.setAttribute('aria-label', '1 more correct answer to finish this word');
      next.setAttribute('aria-describedby', progress.id);
      verdict.append(progress);
    }
    if (card.kind === 'recall' && result.correct === true && attempt) {
      box.append(verdict);
      appendAcceptedRecall(box, attempt, card, result, next);
    } else {
      const tutorCredit = result.correct === true && attempt?.gradeSource === 'tutor';
      const { feedback: text, response } = attempt ? feedbackParts(attempt, result) : { feedback: result.feedback };
      if (response !== undefined)
        box.append(node('p', 'Your answer', 'small'), practiceText(card, 'response', 'p', response, 'answer-text'));
      box.append(verdict);
      if (tutorCredit) box.append(node('p', card.kind === 'revision' ? 'One possible revision' : 'The card’s answer', 'small'));
      const explanation = practiceText(card, 'feedback', 'p', text, 'result', card.answerReading);
      if (attempt && !attempt.pendingFeedback && (!result.correct || tutorCredit))
        trackDisplay(explanation, { kind: 'feedback', id: attempt.id });
      box.append(explanation);
    }
  }
  if (!attempt) {
    if (next) box.append(next);
    return box;
  }
  const actions = node('div', undefined, 'feedback-actions');
  if (!selfReported) {
    actions.append(withIcon(labelled(practiceButton(next && 'A', 'Ask', () => primeTutor({
      surface: 'practice', referenceId: attempt.id, label: revealed ? 'the revealed answer' : 'your practice answer',
      source: [card.prompt, attempt.answer, result.feedback].filter(Boolean).join('\n'),
    }), 'text-button'), 'Ask the tutor about this answer'), 'ask'));
  }
  // A bad exercise counts neither for nor against the learner.
  if (attempt.flagged) actions.append(withIcon(node('p', 'Flagged · won’t count', 'small flagged'), 'flag'));
  else actions.append(withIcon(labelled(practiceButton(next && 'F', 'Flag', () => submit({ type: 'flagExercise', attemptId: attempt.id }), 'text-button quiet'), 'Flag as a bad exercise'), 'flag'));
  if (card.kind === 'open' && !revealed && !attempt.pendingFeedback && attempt.answer) {
    if (attempt.topicPreference) {
      const saved = node('span', 'Topic preference saved', 'small quiet topic-preference-saved');
      if (next) {
        saved.id = 'topic-preference-saved';
        next.setAttribute('aria-describedby', [next.getAttribute('aria-describedby'), saved.id].filter(Boolean).join(' '));
      }
      actions.append(saved);
    } else if (attempt.canDownplayTopic) {
      actions.append(button('Less of this topic', () => submit({ type: 'lessOfThisTopic', attemptId: attempt.id }),
        'text-button quiet', true));
    }
  }
  if (next) actions.append(next);
  box.append(actions);
  return box;
}
function renderSessionProgress({ daily, done, session, pendingRecall }) {
  const bar = get('session-progress');
  const wrap = get('wrap-practice');
  bar.hidden = !daily || !session || done;
  wrap.hidden = !session || done || session.wrappingUp;
  wrap.disabled = busy || Boolean(ui.pending || pendingRecall);
  get('wrapping-practice').hidden = !session?.wrappingUp || done;
  if (bar.hidden) return;
  const { spentSeconds, targetSeconds } = daily;
  const remaining = Math.ceil((targetSeconds - spentSeconds) / 60);
  const met = remaining <= 0;
  const label = met ? 'Daily target met' : remaining + ' min to target';
  const caption = get('session-time');
  caption.textContent = met ? '✓ Daily target' : label;
  const meter = get('session-meter');
  meter.max = targetSeconds;
  meter.value = Math.min(spentSeconds, targetSeconds);
  meter.setAttribute('aria-valuetext', label);
  meter.title = label;
}
// Update the live text without moving focus off the action or either link.
function updateDailyMixSummary(end, session) {
  const { heading, message, start } = dailyMixSummary(session);
  const title = end.querySelector('h2');
  const detail = end.querySelector('#mix-message');
  const check = end.querySelector('button');
  if (title.textContent !== heading) title.textContent = heading;
  if (detail.textContent !== message) detail.textContent = message;
  const label = start ? 'Continue practice' : 'Check again';
  if (check.textContent !== label) check.textContent = label;
  check.className = start ? 'primary' : 'text-button';
  end.querySelector('a[href="#home"]').classList.toggle('primary', !start);
}

// The state of practice with no card in front of the learner. Returns the element to focus.
function renderSessionEnd(body, done, session, pendingRecall) {
  if (session?.waiting || pendingRecall) {
    const waiting = node('p', undefined, 'session-waiting');
    waiting.setAttribute('role', 'status');
    waiting.append(practiceWait(pendingRecall ? 'Checking your answer…' : 'Preparing the next exercise…'));
    body.append(waiting);
    return waiting;
  }
  if (!done || !session) {
    const start = practiceButton('P', 'Start practice', () => startPractice(), 'primary', true);
    body.append(start);
    return start;
  }
  const failed = session.stopped === 'failed';
  const exhausted = exhaustedDailyMix(state.practice);
  const end = node('section', undefined, 'session-end');
  const heading = node('h2', failed ? 'Practice paused' : 'Session complete');
  if (exhausted) {
    const status = node('div');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    const detail = node('p');
    detail.id = 'mix-message';
    heading.setAttribute('aria-describedby', detail.id);
    status.append(heading, detail);
    end.append(status);
  } else end.append(heading);
  if (exhausted && state.practice.daily?.spentSeconds > 0) {
    const minutes = Math.round(state.practice.daily.spentSeconds / 60);
    end.append(node('p', (minutes || '<1') + ' min of practice today', 'sub'));
  } else if (session.exercises) {
    const count = session.exercises === 1 ? '1 exercise' : session.exercises + ' exercises';
    end.append(node('p', count + ' · ' + session.spentMinutes + ' min', 'sub'));
  }
  const actions = node('div', undefined, 'session-actions');
  if (exhausted) actions.append(link('Back home', '#home'),
    practiceButton('P', 'Check again', async () => {
      if (await startPractice() && heading.isConnected && page === 'practice') focusTarget(heading);
    }, 'text-button', true), link('Open Library', '#library'));
  else if (failed) actions.append(practiceButton('P', 'Try again', () => startPractice(true), 'primary', true));
  else actions.append(link('Back home', '#home'),
    practiceButton('P', 'Practice again', () => startPractice(), 'text-button', true));
  end.append(actions);
  if (exhausted) updateDailyMixSummary(end, session);
  body.append(end);
  return heading;
}
let practiceFocused = false;
document.addEventListener('focusin', (e) => {
  practiceFocused = get('practice-body').contains(e.target) || e.target === get('wrap-practice');
});
// Cards and reveal hooks can finish after the action returns.
let practicePoll;
let practiceWaiting = false;
let actionRequests = 0;
let attemptPage;
let attemptRequest;
function readAttempt(id, signal) {
  const params = new URLSearchParams({ attemptId: id });
  return journalRequest('/api/practice/attempt?' + params, { cache: 'no-store', signal }).then(responseJson);
}
function displayedAttempt(id) {
  if (attemptPage?.attempt?.id !== id) return;
  // Flag can land before or after an attempt read. A newer deck alone says
  // nothing about this answer unless its response included the attempt.
  if (state.practiceRevision > attemptPage.revision) {
    const cached = state.attempts.find(a => a.id === id);
    const revision = compactAttemptRevisions.get(cached) ?? fullPracticeRevision;
    if (revision > attemptPage.revision) return cached;
  }
  return attemptPage.attempt;
}

async function openAttemptPage(id) {
  const hash = location.hash;
  const controller = new AbortController();
  attemptRequest = controller;
  if (attemptPage?.attempt?.id !== id) attemptPage = undefined;
  renderPractice();
  let detail;
  try {
    detail = await readAttempt(id, controller.signal);
  } catch (err) {
    detail = { error: err.status === 404 ? 'This practice answer could not be found.' : 'Could not open feedback.',
      retry: err.status !== 404 };
  }
  if (location.hash !== hash || controller.signal.aborted) return false;
  attemptPage = detail;
  renderPractice();
  if (!ui.tutorOpen && document.activeElement === document.body) {
    const record = get('attempt-detail');
    focusTarget(record.querySelector('h2, p'));
  }
  return true;
}
function cancelPracticePoll() {
  if (!practicePoll) return;
  clearTimeout(practicePoll.timer);
  practicePoll.controller.abort();
  practicePoll = undefined;
}
function mergePracticeView({ revision, practice, attempts, notice, observations }) {
  // Activity and scrapbook links can still open an older attempt during this visit.
  if (revision < state.practiceRevision) return;
  state = { ...state, practiceRevision: revision, practice, notice, attempts: mergeAttempts(state.attempts, attempts) };
  for (const attempt of attempts) compactAttemptRevisions.set(attempt, revision);
  renderPracticeTicket();
  const latest = observations.filter(note => !state.tutor.some(turn => turn.id === note.id));
  if (latest.length) {
    state.tutor = [...state.tutor, ...latest];
    renderTutor();
  }
}
function schedulePracticePoll() {
  if (account?.signal.aborted) return cancelPracticePoll();
  const target = route();
  const refill = (page === 'home' || page === 'practice' && target.kind !== 'attempt') &&
    ['checking', 'preparing'].includes(state?.practice.session?.availability);
  if ((!refill && (!practiceWaiting || page !== 'practice')) || target.page !== page || busy || ui.pending || actionRequests) {
    cancelPracticePoll();
    return;
  }
  const hash = location.hash;
  const revision = state.practiceRevision;
  if (practicePoll?.hash === hash && practicePoll.revision === revision) return;
  cancelPracticePoll();
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    let updated;
    try {
      if (target.kind === 'attempt') updated = await readAttempt(target.id, controller.signal);
      else {
        // Pool writes are independent of the deck revision. Only watch an active refill.
        const url = refill ? '/api/practice' : '/api/practice?revision=' + revision;
        const response = await journalRequest(url, { cache: 'no-store', signal: controller.signal });
        if (response.status !== 304) updated = await responseJson(response);
      }
    } catch { /* Retry while this card still needs a result. */ }
    if (controller.signal.aborted || location.hash !== hash) return;
    practicePoll = undefined;
    if (updated) {
      const recovering = state.practice.pendingRecall && !state.practice.card;
      if (target.kind === 'attempt') attemptPage = updated;
      else mergePracticeView(updated);
      renderPractice();
      if (recovering && page === 'practice' && !target.kind && practiceOffer(state.practice).start)
        startPractice();
    } else schedulePracticePoll();
  }, refill && state.practice.session.availability === 'preparing' ? 5000 : 900);
  practicePoll = { hash, revision, timer, controller };
}
// A draft belongs to a particular showing of a card.
function currentPracticeDraft(card) {
  const draft = ui.practiceDraft;
  return card && draft?.id === card.id && (!draft.shownAt || draft.shownAt === card.shownAt) ? draft : {};
}
const practiceClock = trackPractice();
function renderPractice() {
  const { card, result, done, skipItems = [], removalForms = [], undoRemoval } = state.practice;
  const notice = get('session-notice');
  const message = [state.notice, undoRemoval && `Removed ${undoRemoval.form} from practice.`].filter(Boolean).join(' ');
  if (get('session-message').textContent !== message) get('session-message').textContent = message;
  notice.hidden = !message;
  get('undo-removal').hidden = !undoRemoval;
  const target = route();
  const historical = target.page === 'practice' && target.kind === 'attempt';
  if (page === 'practice') {
    // Both compact practice updates and full journal snapshots can change the card.
    const current = historical ? 'attempt/' + target.id : card?.id ?? null;
    if (displayedPracticeCard !== undefined && displayedPracticeCard !== current) expireUnusedAbout();
    displayedPracticeCard = current;
    renderTutorContext();
  }
  const record = get('attempt-detail');
  get('active-practice').hidden = historical;
  record.hidden = !historical;
  const attempt = historical ? displayedAttempt(target.id)
    : result && state.attempts.findLast((a) => a.card.id === card?.id);
  const session = state.practice.session;
  practiceClock.show(page === 'practice' && target.page === 'practice' && !historical &&
    (card || session?.waiting) ? session?.id : undefined);
  renderSessionProgress(state.practice);
  const hook = (historical ? attempt?.result : card && result)?.hook;
  const pendingRecall = state.practice.pendingRecall;
  practiceWaiting = Boolean(attempt?.pendingFeedback || hook?.status === 'pending' || (!historical && (pendingRecall || session?.waiting)));
  schedulePracticePoll();
  // The hook has its own live region. Update it in place so a waiting learner keeps
  // keyboard focus and can still use Ask, Flag or Continue as the hook arrives.
  const displayed = historical ? attempt?.card : card;
  const originalNote = practiceNote(displayed?.externalNoteId);
  const readingLink = readingOriginHref(displayed);
  const attemptError = attemptPage?.error;
  const canResume = Boolean(card || session?.waiting);
  const exhausted = exhaustedDailyMix(state.practice);
  const content = historical ? [target.id, attempt, originalNote, attemptError, canResume, exhausted]
    : [card, result, done, attempt, originalNote, pendingRecall, skipItems, removalForms, currentPracticeDraft(card).pausedAnswer,
      session && { ...session, ready: undefined, availability: undefined, spentMinutes: done ? session.spentMinutes : undefined }];
  const stamp = JSON.stringify([content, readingLink], (key, value) => key === 'hook' ? undefined : value);
  if (renderedPractice === stamp) {
    if (!historical && exhausted) updateDailyMixSummary(get('practice-body'), session);
    if (hook) renderRevealHook((historical ? record : get('practice-body')).querySelector('.reveal-hook'), hook, historical ? attempt.card : card, attempt?.id);
    return;
  }
  renderedPractice = stamp;
  if (historical) {
    record.replaceChildren();
    if (attempt) {
      record.append(node('p', 'Earlier attempt', 'small'));
      if (attempt.card.kind === 'revision') record.append(node('p', attempt.card.instruction, 'sub'));
      record.append(
        attempt.card.kind === 'reminder' ? reminderContent(attempt.card, 'h2')
          : attempt.card.kind === 'read' ? readCheckContent(attempt.card, 'h2')
          : attempt.card.kind === 'refresh' ? refreshPrompt(attempt.card, 'h2')
          : exercisePrompt(attempt.card, 'h2', true),
        attemptContent(attempt, attempt.card, attempt.result));
      if (originalNote) record.append(practiceNoteButton(originalNote));
    } else {
      record.append(node('p', attemptError || 'Opening feedback…'));
      if (attemptError && attemptPage.retry) record.append(button('Retry', () => navigate(), 'text-button'));
    }
    if (canResume) record.append(link('Return to current practice →', '#practice', 'text-button'));
    else if (exhausted) record.append(link('Return to session summary', '#practice/session', 'text-button'));
    else record.append(link('Return to practice', '#practice', 'text-button'));
    return;
  }
  const body = get('practice-body');
  // A learner moving through the session by keyboard keeps their place when the body
  // is replaced. A control disabled during the request drops focus to the page, so
  // the last focus inside the session is what counts.
  const hadFocus = practiceFocused || body.contains(document.activeElement);
  body.replaceChildren();
  const settleFocus = (el) => {
    if (!hadFocus || !el) return;
    if (!el.matches('button, a[href], textarea, input, select')) el.tabIndex = -1;
    // A completed request reenables its controls at the end of this render.
    queueMicrotask(() => {
      if (el.isConnected && page === 'practice') el.focus();
    });
  };
  if (!card) {
    settleFocus(renderSessionEnd(body, done, session, pendingRecall));
    return;
  }
  renderPracticeCard(body, card, result, attempt, session, hadFocus, settleFocus);
  if (session?.id) trackDisplay(body.firstElementChild, { kind: 'card', session: session.id, id: card.id });
  if (originalNote) body.append(practiceNoteButton(originalNote));
  if (!pendingRecall) appendPracticeFormActions(body, {
    card, skipItems, removalForms, answered: !!result || !!card.refreshChoice,
  }, submit);
}

function renderPracticeCard(body, card, result, attempt, session, hadFocus, settleFocus) {
  if (card.kind === 'lesson') {
    renderLesson(body, card, hadFocus);
    return;
  }
  // A Continue that ends the session says so.
  const continueLabel = session?.last ? 'Finish session →' : 'Continue →';
  if (card.kind === 'refresh') {
    const refresh = renderRefresh(card, continueLabel);
    body.append(refresh);
    settleFocus(refresh.querySelector('.practice-next') ?? refresh.querySelector('.prompt'));
    return;
  }
  const exercise = renderExercise(card, result, attempt, continueLabel);
  const focusExercise = () => settleFocus(exercise.querySelector(result ? '.practice-next'
    : card.kind === 'read' && card.readRevealed ? '.options button' : 'input, textarea') ?? exercise.querySelector('.prompt'));
  const beats = card.teaching?.length ? card.teaching : null;
  if (!beats) {
    body.append(exercise);
    focusExercise();
    return;
  }
  const step = ui.teaching?.id === card.id ? ui.teaching : null;
  const taught = !!result || !!step?.done;
  const teaching = createTeaching(beats, {
    shown: step?.shown,
    markPart: (el, part) => annotations.practicePart(el, card, part),
    done: taught,
    onAdvance(shown) {
      ui.teaching = { id: card.id, shown };
      persist();
    },
    onDone() {
      ui.teaching = { id: card.id, shown: beats.length, done: true };
      persist();
      teaching.element.after(exercise);
      const first = exercise.querySelector('.options button, textarea, input');
      first?.focus({ preventScroll: true });
      exercise.scrollIntoView({ block: 'nearest' });
    },
  });
  body.append(teaching.element);
  if (taught) {
    body.append(exercise);
    focusExercise();
    return;
  }
  // Opening a taught card puts Continue under the learner's hand, unless they are typing elsewhere.
  const active = document.activeElement;
  if (teaching.control && page === 'practice' && (hadFocus || !active || active === document.body || body.contains(active)))
    teaching.control.focus({ preventScroll: true });
}
// A lesson teaches in beats and asks nothing: its last Continue moves the session on.
function renderLesson(body, card, hadFocus) {
  const beats = card.teaching ?? [];
  const step = ui.teaching?.id === card.id ? ui.teaching : null;
  const teaching = createTeaching(beats, {
    shown: step?.shown,
    markPart: (el, part) => annotations.practicePart(el, card, part),
    onAdvance(shown) {
      ui.teaching = { id: card.id, shown };
      // Keep the pair feedback above the fixed Tutor bar as the second example appears.
      if (card.canDismissContrast) body.querySelector('.practice-skip-actions')?.scrollIntoView({ block: 'nearest' });
      persist();
    },
    async onDone() {
      if (await submit({ type: 'next', cardId: card.id })) return;
      // The lesson stays in front of the learner when moving on fails.
      renderedPractice = null;
      renderPractice();
    },
  });
  body.append(teaching.element);
  const active = document.activeElement;
  if (teaching.control && page === 'practice' && (hadFocus || !active || active === document.body || body.contains(active)))
    teaching.control.focus({ preventScroll: true });
}
function practiceNext(card, label) {
  return practiceButton('Space', label, () => submit({ type: 'next', cardId: card.id }), 'primary practice-next', true);
}
function renderRefresh(card, continueLabel) {
  const body = node('div', undefined, 'exercise');
  body.append(refreshPrompt(card, 'p'));
  if (!card.refreshChoice) {
    const choices = node('div', undefined, 'options refresh-choices');
    for (const [index, [choice, label]] of Object.entries(refreshLabels).entries()) {
      choices.append(practiceButton(String(index + 1), label,
        () => submit({ type: 'refreshChoice', cardId: card.id, choice }), '', true));
    }
    body.append(choices);
    return body;
  }
  const details = node('div', undefined, 'practice-refresher');
  const note = practiceText(card, 'note', 'p', card.refreshMeaning ?? card.refresher.note, 'refresher-note', card.answerReading);
  note.id = 'refresher-note';
  details.append(note);
  if (card.refresher) {
    const callback = practiceText(card, 'callback', 'p', card.refresher.callback, 'refresher-callback');
    callback.id = 'refresher-callback';
    details.append(callback);
  }
  const checked = card.refreshChoice === 'checked';
  const actions = node('div', undefined, checked ? 'options refresh-choices' : 'feedback-actions');
  if (checked) {
    actions.append(
      practiceButton('Space', checkLabels.confirmed, () => submit({ type: 'next', cardId: card.id }), 'practice-next', true),
      practiceButton('2', checkLabels.forgotten, () => submit({ type: 'next', cardId: card.id, checkOutcome: 'forgotten' }), '', true),
    );
  } else {
    actions.append(practiceNext(card, continueLabel));
  }
  const description = [...details.children].map(part => part.id).join(' ');
  for (const action of actions.children) action.setAttribute('aria-describedby', description);
  body.append(details, actions);
  return body;
}
get('undo-removal').onclick = () => submit({
  type: 'undoAdmissionWithdrawal', withdrawalId: state.practice.undoRemoval.withdrawalId,
});
function readingOriginHref(card) {
  const origin = card?.kind === 'open' && card.readingOrigin;
  if (origin && state.reading.documents.some(doc => doc.id === origin.documentId))
    return href('read', 'source', origin.documentId);
}
function exercisePrompt(card, tag, answered) {
  const sentence = practiceText(card, 'prompt', tag, card.prompt, 'prompt');
  if (card.kind === 'open' && card.readingOrigin) {
    const prompt = document.createDocumentFragment();
    const note = node('p', 'You met ', 'reading-origin');
    const form = node('span', card.readingOrigin.form);
    form.lang = 'zh';
    const url = readingOriginHref(card);
    note.append(form, ' in ', url ? link('this reading', url) : 'a reading', '.');
    prompt.append(sentence, note);
    return prompt;
  }
  if (!card.hint) return sentence;
  sentence.lang = 'zh';
  const cue = node('div', undefined, 'cloze');
  cue.append(node('p', card.hint, 'cloze-hint'), sentence);
  if (answered) cue.append(node('p', card.translation, 'cloze-translation'));
  return cue;
}

function translationDisclosure(card, draft, saveDraft) {
  const box = node('div', undefined, 'translation-disclosure');
  const text = node('p', card.translation, 'cloze-translation');
  text.id = 'practice-translation';
  const toggle = practiceButton('T', '', () => {
    draft.translationVisible = text.hidden;
    if (draft.translationVisible) draft.translationOpened = true;
    saveDraft();
    update();
  }, 'text-button');
  toggle.setAttribute('aria-controls', text.id);
  function update() {
    text.hidden = !draft.translationVisible;
    toggle.setAttribute('aria-expanded', String(!text.hidden));
    toggle.textContent = text.hidden ? 'Show translation' : 'Hide translation';
  }
  update();
  box.append(toggle, text);
  return box;
}

function renderExercise(card, result, attempt, continueLabel) {
  const body = node('div', undefined, 'exercise');
  const reminder = card.kind === 'reminder';
  const read = card.kind === 'read';
  if (reminder) body.append(reminderContent(card, 'p'));
  else if (read) body.append(readCheckContent(card, 'p'));
  else {
    if (card.kind === 'revision') body.append(node('p', card.instruction, 'small card-type'));
    body.append(exercisePrompt(card, 'p', result || state.practice.pendingRecall));
  }
  if (result) {
    body.append(attemptContent(attempt, card, result, practiceNext(card, continueLabel)));
    return body;
  }
  if (state.practice.pendingRecall) {
    // This tab's own submission already has an inline progress message.
    if (ui.pending?.id === state.practice.pendingRecall.id) return body;
    body.append(node('p', 'Your answer', 'small'), node('p', state.practice.pendingRecall.answer, 'answer-text'));
    const status = node('p', undefined, 'sub');
    status.setAttribute('role', 'status');
    status.append(practiceWait('Waiting for tutor feedback…'));
    body.append(status);
    return body;
  }
  const draft = { ...currentPracticeDraft(card), id: card.id, shownAt: card.shownAt };
  const evidence = () => card.hint ? { translationOpened: !!draft.translationOpened } : {};
  function saveDraft() {
    ui.practiceDraft = draft;
    persist();
  }
  function answer(value) {
    if (value.trim()) return submit({ type: 'answer', cardId: card.id, answer: value.trim(), ...evidence(),
      ...(card.shownAt && { shownAt: card.shownAt }), ...(draft.pausedAnswer && { afterTypoPause: true }) });
  }
  const reveal = () => practiceButton('R', read ? 'Reveal answer' : 'Show me', () => submit({ type: 'reveal', cardId: card.id, ...evidence() }), 'text-button show-me', true);
  if (read && !card.readRevealed) {
    body.append(reveal());
  } else if (card.kind === 'choice' || reminder || read) {
    const choices = node('div', undefined, 'options');
    for (const [index, choice] of card.choices.entries())
      choices.append(practiceButton(String(index + 1), choice, () => answer(choice), '', true));
    if (read) {
      const answer = body.querySelector('.read-answer');
      answer.id = 'read-check-answer';
      choices.firstElementChild.setAttribute('aria-describedby', answer.id);
    }
    body.append(choices);
    if (card.kind === 'choice') body.append(reveal());
  } else {
    const recall = card.kind === 'recall';
    const form = node('form', undefined, 'practice-response');
    const label = node('label');
    label.append(node('span', recall ? 'Your answer' : card.kind === 'revision' ? 'Your revision' : 'Your reply', 'sr'));
    const field = node(recall ? 'input' : 'textarea');
    field.lang = 'zh';
    field.required = true;
    field.maxLength = recall ? 80 : 1600;
    if (recall) {
      field.type = 'text';
      field.autocomplete = 'off';
      field.spellcheck = false;
    } else {
      field.rows = 1;
      watchComposer(field);
    }
    field.value = draft.text ?? '';
    const send = node('button', recall || card.kind === 'revision' ? 'Check answer' : 'Send reply', 'primary');
    const note = recall && draft.pausedAnswer ? node('p', 'Did you mean to type that?', 'recall-typo-note') : null;
    function updatePause() {
      if (!note) return;
      note.hidden = field.value.trim() !== draft.pausedAnswer;
      send.textContent = note.hidden ? 'Check answer' : 'Submit anyway';
      if (note.hidden) field.removeAttribute('aria-describedby');
      else field.setAttribute('aria-describedby', note.id);
    }
    field.oninput = () => {
      draft.text = field.value;
      updatePause();
      saveDraft();
    };
    send.setAttribute('aria-keyshortcuts', recall ? 'Enter' : 'Control+Enter Meta+Enter');
    if (!recall) {
      send.title = 'Send with Ctrl+Enter or ⌘+Enter';
      field.onkeydown = (e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey ||
            e.repeat || e.isComposing || e.keyCode === 229 || send.disabled || annotations.practiceOpen()) return;
        e.preventDefault();
        form.requestSubmit(send);
      };
    }
    label.append(field);
    form.append(label);
    if (card.hint) form.append(translationDisclosure(card, draft, saveDraft));
    if (recall) {
      if (note) {
        note.id = 'recall-typo-note';
        form.append(note);
        updatePause();
      }
      const actions = node('div', undefined, 'recall-actions');
      actions.append(reveal(), send);
      form.append(actions);
    } else form.append(send);
    form.onsubmit = (e) => { e.preventDefault(); answer(field.value); };
    body.append(form);
  }
  return body;
}
function renderScrapbook() {
  renderWall(scrapbook.render(state));
  const activity = get('activity-list');
  const focused = activity.contains(document.activeElement) && document.activeElement.href;
  activity.replaceChildren();
  for (const item of [...state.activity].reverse()) {
    const row = node('li');
    const date = new Date(item.at);
    if (Number.isFinite(date.getTime())) {
      const time = node('time', date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), 'small');
      time.dateTime = date.toISOString();
      row.append(time);
    }
    row.append(node('p', item.text));
    if (item.reference && sourceHref(item.reference)) row.append(link(item.reference.label + ' ↗', sourceHref(item.reference), 'text-button'));
    else if (item.source) row.append(node('span', item.source, 'sub'));
    activity.append(row);
  }
  if (focused) [...activity.querySelectorAll('a')].find(a => a.href === focused)?.focus({ preventScroll: true });
  if (!state.activity.length) activity.append(node('li', 'No activity yet.', 'sub'));
}
function renderState() {
  rail.render(state);
  get('demo-footer').hidden = state.mode !== 'demo';
  renderTutor();
  renderChat();
  renderPractice();
  watchScrapbookProgress();
  reader.render(state);
  renderScrapbook();
  if (page === 'library') renderLibrary();
  markBusy(busy);
  loadReadingPreviews();
}
function focusTarget(el, scrollTarget = el) {
  if (!el) return;
  if (!el.matches('summary, a[href], button, input, textarea, select')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  scrollTarget.scrollIntoView({ block: 'center' });
}
function focusScrapbookTarget(target) {
  // Keep focus on the piece even when its notes are taller than the screen.
  const destination = target.querySelector('.saved-photo') || target;
  focusTarget(target, destination);
  let scrollTop = window.scrollY;
  const documentTop = () => target.getBoundingClientRect().top + window.scrollY;
  let pieceTop = documentTop();
  const observer = new ResizeObserver(() => {
    // Reflow can move both the piece and the browser's scroll anchor, by
    // different amounts. A manual scroll leaves the piece at its document offset.
    const scrolledAway = window.scrollY !== scrollTop && Math.abs(documentTop() - pieceTop) <= 1;
    if (document.activeElement !== target || scrolledAway) {
      observer.disconnect();
      return;
    }
    destination.scrollIntoView({ block: 'nearest' });
    scrollTop = window.scrollY;
    pieceTop = documentTop();
  });
  observer.observe(get('scrapbook'));
  target.addEventListener('blur', () => observer.disconnect(), { once: true });
}
function routeAnnotation(target) {
  return target.kind === 'annotation' && state.annotationThreads.find(note => note.id === target.id && note.anchor.surface === target.page);
}
function readingReference(target, note) {
  if (target.page !== 'read') return;
  if (note) return note.anchor.ownerId + '/' + note.anchor.startId;
  if (target.kind === 'source' || target.kind === 'library') return target.id;
}
async function navigate(initial = false) {
  if (account?.signal.aborted) return;
  const previous = page;
  const previousAttempt = attemptPage?.attempt?.id;
  attemptRequest?.abort();
  cancelPracticePoll();
  practiceWaiting = false;
  if ((previous === 'read' || previous === 'scrapbook') && !ui.pending && !loadFailed) showError('');
  if (noteDialog.open) noteDialog.close();
  if (get('board-actions').open) get('board-actions').close();
  // Let native fragment navigation create the history entry, then clean it
  // before any request snapshots the route. A trailing # also has an empty hash.
  if (location.hash === '#home' || (!location.hash && location.href.endsWith('#'))) {
    history.replaceState(history.state, '', location.href.split('#')[0]);
  } else if (location.hash === '#read/import' || location.hash === '#read/import/') {
    history.replaceState(null, '', '#home/import');
  }
  let target = route();
  if (target.page !== 'practice' || target.kind === 'attempt') practiceClock.show(undefined);
  const documentLink = target.kind === 'source' || target.kind === 'library';
  const bare = !target.kind || (documentLink && target.id === '');
  // Another tab may have bookmarked a reading or imported a source since this tab loaded.
  const checkReading = state && target.page === 'read' && !initial && (bare ||
    (documentLink && !readingLabel(state, target.id)) ||
    (target.kind === 'annotation' && !state.annotationThreads.some(note => note.id === target.id)));
  // A waking day can roll over while the learner is elsewhere in the journal.
  const revisitPractice = state && !historyBootstrap && (previous !== 'practice' || previousAttempt) && target.page === 'practice' &&
    (!target.kind || target.kind === 'session') && !initial && !busy && !ui.pending;
  // Another tab's journal edits are invisible to practice polls, including a 304.
  // Remember the exit if an in-flight action postpones this read.
  if (previous === 'practice' && target.page !== 'practice') refreshAfterPractice = true;
  const historical = target.page === 'practice' && target.kind === 'attempt';
  let refreshed = false;
  if (checkReading || revisitPractice || (state && !busy && !historical && (historyBootstrap ||
      (target.page !== 'practice' && refreshAfterPractice) || (attemptPage && state.practiceRevision < attemptPage.revision)))) {
    const hash = location.hash;
    const before = state;
    try {
      const fresh = await responseJson(await journalRequest(revisitPractice ? '/api/practice' : '/api/state', { cache: 'no-store' }));
      if (location.hash !== hash) return;
      if (state !== before) return navigate();
      if (revisitPractice) mergePracticeView(fresh);
      else {
        setFullState(fresh);
        renderState();
        refreshed = true;
      }
    } catch (err) {
      if (location.hash !== hash) return;
      showError(err.message);
    }
  }
  if (state && target.page === 'read') {
    if (bare) {
      const offer = readingOffer(state);
      const kind = target.kind === 'library' ? 'library' : 'source';
      history.replaceState(null, '', offer ? href('read', kind, offer.documentId) : '#home/import');
      target = route();
    }
  }
  const importing = (target.page === 'home' || target.page === 'library') && target.kind === 'import';
  if (importDialog.open && !importing) {
    reader.closeImport();
    get('layout').before(notice);
    if (target.page === previous && !target.kind) importReturnFocus?.focus({ preventScroll: true });
  }
  annotations.close();
  if (target.page !== 'practice' || target.kind !== 'attempt') attemptPage = undefined;
  page = target.page;
  // Scrapbook visits have explicit destinations, including Back from a reading.
  if (page === 'scrapbook') history.scrollRestoration = 'manual';
  else if (previous === 'scrapbook') history.scrollRestoration = 'auto';
  if (previous === 'read' && page !== 'read') reader.leave();
  if (previous && previous !== page) {
    displayedPracticeCard = undefined;
    expireUnusedAbout();
  }
  for (const section of document.querySelectorAll('[data-page]')) section.hidden = section.dataset.page !== page;
  document.body.dataset.view = page;
  if (page === 'home') get('rail-home').setAttribute('aria-current', 'page');
  else get('rail-home').removeAttribute('aria-current');
  placeQuestion();
  get('tutor-point').hidden = page !== 'scrapbook';
  if (page !== 'scrapbook') scrapbook.stopPicking();
  // A restored full-screen chat would make the linked destination inert on a phone.
  if (get('content').inert && ((page === 'scrapbook' && target.kind) || (page === 'chat' && target.kind === 'line'))) {
    ui.quickOpen = [];
    ui.tutorOpen = false;
  }
  if (state && (page === 'read' || previous === 'read')) renderTutor(page === 'read');
  setTutor(Boolean(ui.tutorOpen), false, false);
  if (initial && page === 'home' && !target.kind && !ui.tutorOpen && !get('word-context').hidden
      && document.activeElement === document.body) get('word-context').focus();
  renderTutorContext();
  persist();
  const restored = page === 'home' && !target.kind && homeHistory.restore();
  if (!initial && !restored && (previous !== page || page === 'scrapbook') && !target.kind) {
    window.scrollTo(0, 0);
    const heading = document.querySelector('[data-page="' + page + '"] h1');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }
  if (!state) return;
  if (page === 'home') schedulePracticePoll();
  if (zoneReportDue && !(page === 'practice' && target.kind === 'attempt')) {
    zoneReportDue = false;
    reportTimeZone();
  }
  if (!refreshed && !initial && previous !== page && page === 'scrapbook' && !busy && !ui.pending) {
    const hash = location.hash;
    try { await refreshScrapbookProgress(); } catch { /* The last loaded scrapbook is still available. */ }
    if (location.hash !== hash) return;
  }
  if (page === 'scrapbook') {
    let scrapbookTarget;
    if (target.kind === 'piece') {
      scrapbookTarget = scrapbook.piece(target.id);
      if (!scrapbookTarget) {
        focusTarget(get('scrapbook').querySelector('h1'));
        showError('This piece is no longer in your saved items.');
      }
    } else if (target.kind === 'archive') {
      const archive = get('board-archive');
      archive.open = !archive.hidden;
      scrapbookTarget = archive.hidden ? get('scrapbook').querySelector('h1') : archive.querySelector('summary');
    } else if (previous === 'read' && !target.kind) {
      scrapbookTarget = scrapbook.groupTitle('read:' + reader.documentId());
    }
    if (scrapbookTarget) focusScrapbookTarget(scrapbookTarget);
  }
  if (page === 'chat' && target.kind === 'thread' && target.id !== state.activeThreadId) {
    if (!state.threads.some(t => t.id === target.id)) { showError('This conversation could not be found.'); return; }
    if (!await submit({ type: 'selectThread', threadId: target.id }) || location.hash !== href('chat', 'thread', target.id)) return;
  }
  if (page === 'library') {
    renderLibrary();
    if (previous === 'read' && !target.kind) get('library-reading-' + reader.documentId())?.focus();
  }
  if (importing) {
    if (!importDialog.open) {
      if (page === 'library') importReturnFocus = get('library-import');
      else importReturnFocus = importUrl ? capture.activeField() : get('wall-read');
      importDialog.append(notice);
      reader.openImport(importUrl, target.id, Boolean(importUrl));
      importUrl = '';
    }
  }
  if (page === 'home' && target.kind === 'exchange' && !openExchange(target.id)) {
    showError('This exchange could not be found.');
  }
  if (page === 'home' && target.kind === 'words') {
    const waiting = state.tutor.findLast(turn => {
      const reply = replyTarget(state, turn);
      return target.id ? reply?.wordReplyTo?.intakeId === target.id : reply;
    });
    if (waiting && !hasTutorDraft()) chooseReply(replyTarget(state, waiting));
    else {
      if (target.id && !hasTutorDraft()) {
        delete ui.tutorReply;
        renderTutorContext();
      }
      setTutor(true, true);
    }
  }
  const note = routeAnnotation(target);
  if (target.kind === 'annotation' && !note) {
    if (page === 'read') reader.enter('');
    showError('This annotation could not be found.');
    return;
  }
  if (page === 'chat' && target.kind === 'thread') chatDraft.focus({ preventScroll: true });
  if (page === 'read') {
    const requested = readingReference(target, note);
    const hash = location.hash;
    try {
      const opened = await reader.enter(requested);
      if (location.hash !== hash || opened === undefined) return;
      if (!opened) { showError('This reading location could not be found.'); return; }
    } catch (err) {
      if (location.hash === hash) showError(err.message);
      return;
    }
  }
  if (note) {
    if (page === 'chat' && note.anchor.ownerId !== state.activeThreadId) {
      if (!await submit({ type: 'selectThread', threadId: note.anchor.ownerId })) return;
      if (location.hash !== href(page, 'annotation', note.id)) return;
    }
    const source = [...get('content').querySelectorAll('[data-annotation-block]')].find(el =>
      el.dataset.annotationSurface === page && el.dataset.annotationOwner === note.anchor.ownerId &&
      el.dataset.annotationBlock === note.anchor.startId);
    source?.scrollIntoView({block:'nearest'});
    annotations.render();
    annotations.open(note.id);
  }
  if (page === 'chat' && target.kind === 'reflection') {
    const reflection = state.reflections.find((r) => r.id === target.id);
    if (reflection && reflection.threadId !== state.activeThreadId) {
      if (!await submit({ type: 'selectThread', threadId: reflection.threadId })) return;
      if (location.hash !== href('chat', 'reflection', reflection.id)) return;
    }
    if (!showReflection(target.id)) showError('This reflection could not be found.');
  }
  if (page === 'chat' && target.kind === 'line') {
    if (target.id && !state.chat.some(turn => turn.id === target.id)) {
      // A Stash receipt may still be in flight. Wait for the action slot
      // before selecting a different conversation.
      if (busy) { deferredLine = location.hash; return; }
      const hash = location.hash;
      if (!await submit({ type: 'selectThread', messageId: target.id }) || location.hash !== hash) return;
    }
    const el = get('chat-line-' + target.id);
    if (el) focusTarget(el);
    else showError('This message could not be found.');
  }
  loadReadingPreviews();
  annotations.render();
  if (page === 'practice') {
    if (target.kind === 'attempt') {
      if (!await openAttemptPage(target.id)) return;
    } else {
      renderPractice();
      if (!target.kind && practiceOffer(state.practice).start && !ui.pending && !busy) startPractice();
    }
  }
  renderPending();
  displayPendingError();
}
window.addEventListener('hashchange', event => {
  const previous = event.oldURL && new URL(event.oldURL).hash;
  if (!previous && location.hash.startsWith('#home/exchange/')) {
    history.replaceState({ ...history.state, fromHome: true }, '');
  }
  if (previous?.startsWith('#home/exchange/') && !location.hash && ui.tutorOpen) setTutor(false, true);
  navigate();
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (!a || a.target || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (a.id === 'rail-home' && get('content').inert) {
    ui.quickOpen = [];
    setTutor(false);
  }
  // Revisiting plain Home must not add a second entry for the same address.
  if (a.hash === '#home' && !location.hash) e.preventDefault();
  // An already-open bookmark still brings its source back into view.
  if (a.hash === location.hash && route().kind) {
    e.preventDefault();
    navigate();
  }
});
async function responseJson(response) {
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(typeof body.error === 'string' ? body.error : 'Request failed (' + response.status + ').');
    error.status = response.status;
    if (response.status === 422) {
      error.preview = body.preview;
      error.canPaste = body.canPaste === true;
    }
    throw error;
  }
  return body;
}
async function load(initialState) {
  ++requestRevision;
  loadFailed = false;
  markBusy(true);
  showError('');
  try {
    const target = route();
    const history = target.page === 'practice' && target.kind === 'attempt' && !ui.pending;
    const { response, receivedAt } = await (initialState && !history ? initialState : requestState(history));
    practiceClock.align(response.headers.get('X-Journal-Time'), receivedAt);
    setFullState(await responseJson(response), history);
    if (ui.chatDraft) {
      ui.chatDrafts ??= {};
      ui.chatDrafts[state.activeThreadId] ??= ui.chatDraft;
      delete ui.chatDraft;
      persist();
    }
    renderState();
  } catch (err) {
    loadFailed = true;
    showError(err.message || 'Could not open the journal.');
  } finally {
    markBusy(false);
  }
  if (state && !loadFailed) {
    await navigate(true);
    if (ui.pending && !busy) {
      if (hasCommittedTurn(ui.pending)) await runAction(ui.pending);
      else showPendingError('The previous request was interrupted. Retry to recover it.');
    }
  }
}
// Learning days are the learner's local days: the journal keeps the zone this
// browser is in, and a new zone (travel, a moved machine) replaces it.
let zoneReportDue = true;
async function reportTimeZone() {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!timeZone || state.settings?.timeZone === timeZone) return;
  try {
    await sendAction({ id: crypto.randomUUID(), type: 'timeZone', timeZone });
    state.settings = { ...state.settings, timeZone };
  } catch {
    // The server's zone stands in until a later visit reports this one.
  }
}
function hasCommittedTurn(action) {
  if (action.type === 'capturePractice' || action.type === 'captureMessage' || action.type === 'capture' && action.captureIntent === 'keep') return state.saved.some(item => item.id === action.id);
  if (action.type === 'chat') return state.chat.some(m => m.id === action.id);
  if (action.type === 'tutor' || action.type === 'capture') return state.tutor.some(m => m.id === action.id);
  if (action.type === 'annotationPost') return state.annotationThreads.some(t => t.messages.some(m => m.id === action.id));
  if (action.type === 'withdrawAdmission' && state.practice.undoRemoval?.withdrawalId === action.id) return true;
  if (action.type === 'answer' && state.practice.pendingRecall?.id === action.id) return true;
  if (action.type === 'answer' || action.type === 'reveal' || action.type === 'refreshChoice')
    return state.attempts.some(a => a.id === action.id);
  if (action.type === 'lessOfThisTopic') return state.attempts.some(a => a.id === action.attemptId && a.topicPreference);
  return false;
}
function showPendingError(message) {
  // Keep one unanswered Tutor turn beside its preview, outside the foreground
  // slot. Practice can use that slot (including its own Retry) independently.
  if (ui.pending?.type === 'tutor') {
    ui.tutorRetry = ui.pending;
    delete ui.pending;
    persist();
  } else pendingError = message;
  markBusy(false);
  displayPendingError();
}
function displayPendingError() {
  const error = ui.pending ? pendingError : ui.tutorRetry && !busy ? tutorInterrupted : '';
  if (!error) return;
  const surface = document.querySelector('dialog[open]') || document;
  const inline = [...surface.querySelectorAll('[data-turn-retry]')].some(el => !el.disabled && el.checkVisibility() && !el.closest('[inert]'));
  const message = inline ? '' : error;
  if (get('error-message').textContent !== message) showError(message);
}
// Answer also has a compact reply, but grading may wait on a model.
const quickPracticeTypes = new Set(['reveal', 'next', 'skipExercise', 'skipForToday', 'withdrawAdmission', 'undoAdmissionWithdrawal',
  'contrastFeedback', 'refreshChoice', 'flagExercise', 'wrapPractice']);
const practiceTimeoutMs = 10_000;
// Grading and the first text can both wait on a model. Bound silence at the
// page, including the final receipt, without limiting a progressing stream.
const replySilenceMs = 90_000;
async function sendAction(action, append = text => appendConversationText(action.type, text)) {
  actionRequests++;
  cancelPracticePoll();
  const chat = action.type === 'chat' || action.type === 'tutor';
  const limit = quickPracticeTypes.has(action.type) ? practiceTimeoutMs
    : chat || action.type === 'answer' ? replySilenceMs : 0;
  const controller = new AbortController();
  const expired = Promise.withResolvers();
  let timeout;
  function resetTimeout() {
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      expired.reject(new Error(chat ? 'The reply hasn’t arrived. Retry to recover it.' : 'The journal hasn’t confirmed this yet.'));
      controller.abort();
    }, limit);
  }
  async function receive() {
    const interval = practiceClock.report();
    const response = await journalRequest('/api/action', {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(chat ? { Accept: 'application/x-ndjson' } : {}),
        ...(interval && { 'X-Practice-Interval': JSON.stringify(interval) }) },
      body: JSON.stringify(action),
    });
    if (chat && response.ok && response.headers.get('content-type')?.startsWith('application/x-ndjson'))
      return readChatStream(response, text => {
        controller.signal.throwIfAborted();
        if (text) resetTimeout();
        append(text);
      });
    return responseJson(response);
  }
  try {
    if (!limit) return await receive();
    resetTimeout();
    // Also settle if a hosted token refresh or response reader ignores abort.
    return await Promise.race([receive(), expired.promise]);
  } finally {
    clearTimeout(timeout);
    actionRequests--;
    schedulePracticePoll();
  }
}
async function runAction(action) {
  if (busy || !state) return false;
  ++requestRevision;
  const startingHash = location.hash;
  const isImport = action.type === 'importReading' || action.type === 'importPdf';
  const tracksImport = isImport && reader.trackImport(action);
  const currentImport = () => tracksImport && tracksImport() && location.hash === startingHash;
  const isRetry = ui.pending?.id === action.id || ui.tutorRetry?.id === action.id;
  if (action === ui.tutorRetry) delete ui.tutorRetry;
  if (!isRetry && action.type === 'chat' && chatDraft.value.trim() === action.message) {
    writeChatDraft(action.threadId || state.activeThreadId, '');
  }
  if (!isRetry && action.type === 'capture') expireUnusedAbout();
  if (page === 'read' && action.type === 'tutor' && action.surface !== 'read')
    renderTutor(false);
  if (!isRetry && action.type === 'tutor') {
    // The action owns the wire destination across retries. Keep the bar only
    // for rejection, until the learner chooses another target.
    if (action.wordReplyTo || action.captureQuestionId) delete ui.tutorReply;
    else if (ui.tutorContext) {
      ui.pendingTutorContext = ui.tutorContext;
      delete ui.tutorContext;
      scrapbook.clearAsked();
    }
    if (tutorDraft.value.trim() === action.message) {
      setComposerValue(tutorDraft, '');
      delete ui.tutorDraft;
    }
  }
  ui.pending = action;
  if (action.attachmentId && !isRetry && (action.type === 'tutor' || action.type === 'chat'))
    images.clear(action.type === 'tutor' ? 'tutor' : action.threadId);
  if (action.type === 'tutor') renderTutorContext();
  pendingError = '';
  // A retry may follow a partially streamed answer.
  if (isRetry && (action.type === 'chat' || action.type === 'tutor')) delete get(action.type + '-turn').dataset.action;
  persist();
  markBusy(true);
  // Keep the minimized Tutor's notice in place. Showing it again on the next
  // pointerdown would move the practice controls out from under the click.
  if (!ui.tutorRetry || get('error-message').textContent !== tutorInterrupted) showError('');
  try {
    // Keep the originating reading link with the pending bookmark for a retry, and off the wire.
    const { bookmarkOrigin, ...request } = action;
    const { documentId, recallPaused, ...updated } = await sendAction(request);
    const follow = (action.type === 'chat' || action.type === 'tutor') && followsConversation(action.type);
    if (isImport && !documentId) throw new Error('The journal did not return a reading link.');
    const practiceOnly = action.type === 'answer' || quickPracticeTypes.has(action.type);
    if (practiceOnly) {
      mergePracticeView(updated);
      // A retry can finish in another room after the original exit refresh.
      if (route().page !== 'practice') refreshAfterPractice = true;
    } else setFullState(updated);
    if (action.type === 'capture' && updated.captureResult?.id !== action.id) {
      throw new Error('The journal did not return a result for this input.');
    }
    if (action.type === 'capture') tutorPreviews.track(updated.captureResult);
    if (action.type === 'tutor' && action.wordReplyTo && ui.wordReplies) delete ui.wordReplies[action.wordReplyTo.intakeId];
    if (action.type === 'answer' && recallPaused) {
      ui.practiceDraft = { ...currentPracticeDraft(state.practice.card), id: action.cardId, shownAt: state.practice.card.shownAt, text: action.answer, pausedAnswer: action.answer };
    } else if (action.type === 'answer' || action.type === 'reveal' ||
        (['skipExercise', 'skipForToday', 'contrastFeedback', 'withdrawAdmission'].includes(action.type) && ui.practiceDraft?.id === action.cardId)) {
      delete ui.practiceDraft;
    }
    delete ui.pending;
    if (action.type === 'tutor') {
      delete ui.pendingTutorContext;
      if (ui.questionId) {
        // An explicit Follow up or a long pause can start another dated
        // entry. Keep the reply in view for the rest of this conversation.
        const parent = state.tutorParents?.[action.id] || action.id;
        if (parent !== ui.questionId && !ui.questionTurns?.includes(parent))
          (ui.questionTurns ??= []).push(parent);
      }
    }
    persist();
    if (practiceOnly) renderPractice();
    else renderState();
    if ((action.type === 'capturePractice' || action.type === 'captureMessage') && action.note)
      annotations.selectionNoteSaved(action);
    if (page === 'practice' && !get('active-practice').hidden) {
      if (action.type === 'withdrawAdmission') queueMicrotask(() => get('undo-removal').focus());
      if (action.type === 'undoAdmissionWithdrawal')
        queueMicrotask(() => focusTarget(get('practice-body').querySelector('.prompt, .teaching-next, h2, p')));
    }
    if (action.type === 'lessOfThisTopic' && location.hash === startingHash && route().kind === 'attempt' &&
        document.activeElement === document.body)
      focusTarget(get('attempt-detail').querySelector('.topic-preference-saved'));
    if (follow) followConversation(action.type);
    if (currentImport()) reader.imported(documentId);
    if (action.type === 'readingPosition' && action.setBookmark && page === 'read' &&
        reader.documentId() === action.documentId && location.hash === (action.bookmarkOrigin ?? startingHash)) {
      resumeOnReload(action.documentId);
      reader.bookmarkSaved();
    }
    if (action.type === 'capture') {
      const result = updated.captureResult;
      const atCapture = page === 'home' && location.hash === startingHash && !importDialog.open
        && !get('word-text').value.trim() && !get('word-context').value.trim() && !capture.hasAttachment();
      if (result.kind === 'kept') capture.kept(action);
      else if (result.kind === 'reading') {
        if (atCapture) {
          importUrl = result.url;
          location.hash = 'home/import';
        } else capture.offerReading(action);
      }
    }
    return true;
  } catch (err) {
    if (account?.signal.aborted) return false;
    if (isImport && err.status) {
      delete ui.pending;
      persist();
      if (currentImport()) {
        if (action.type === 'importPdf') reader.pdfMessage(err.message);
        else reader.importError(action.url, err.message, err.preview, err.canPaste, action.pastedText);
      }
      return false;
    }
    if (err.status === 400 || err.status === 409 || (err.status === 404 && action.attachmentId)) {
      if (action.type === 'annotationPost' && action.askTutor) annotations.restore(action);
      if (action.type === 'capture') capture.restore(action);
      // Restore a rejected message beside the next draft in its original conversation.
      if (action.type === 'chat') {
        const id = action.threadId || state.activeThreadId;
        images.restore(id, action.attachmentId);
        restoreChatDraft(ui, id, action, writeChatDraft);
      }
      if (action.type === 'tutor') {
        images.restore('tutor', action.attachmentId);
        if (!ui.tutorContext && !ui.tutorReply) {
          if (ui.pendingTutorContext) ui.tutorContext = ui.pendingTutorContext;
          else if (action.captureQuestionId || action.wordReplyTo)
            ui.tutorReply = { label: action.source, captureQuestionId: action.captureQuestionId, wordReplyTo: action.wordReplyTo };
        }
        delete ui.pendingTutorContext;
        tutorDraft.value = [action.message, tutorDraft.value].filter(Boolean).join('\n');
        tutorDraft.dispatchEvent(new Event('input'));
      }
      delete ui.pending;
      persist();
      // Reloading a missing message link would submit the same failed selection again.
      if (action.type !== 'selectThread' || !action.messageId) await load();
      // A stale send can still point to an open question. Only release the
      // restored target if the refreshed journal no longer offers that reply.
      const targetId = action.captureQuestionId || action.wordReplyTo?.requestId;
      if (targetId && targetId === (ui.tutorReply?.captureQuestionId || ui.tutorReply?.wordReplyTo?.requestId)
          && !state.tutor.some(turn => {
            const target = replyTarget(state, turn);
            return targetId === (target?.captureQuestionId || target?.wordReplyTo?.requestId);
          })) clearTutorTarget();
      showError(err.message);
    } else showPendingError(err.message || 'Could not complete this action.');
    return false;
  } finally {
    markBusy(false);
    if (ui.tutorRetry && !ui.pending) displayPendingError();
    // The learner may have left the card before its small response arrived.
    const target = route();
    const openLine = deferredLine === location.hash;
    deferredLine = undefined;
    if (openLine || (refreshAfterPractice && target.page !== 'practice')) await navigate();
  }
}
function submit(fields) {
  if (busy || !state) return;
  if (fields.type === 'tutor' && ui.tutorRetry) {
    showError(tutorInterrupted);
    return;
  }
  if (ui.pending) {
    const { id, ...old } = ui.pending;
    if (JSON.stringify(old) === JSON.stringify(fields)) return runAction(ui.pending);
    showError('Retry the previous action before starting another.');
    return;
  }
  return runAction({ id: crypto.randomUUID(), ...fields });
}
get('retry').onclick = () => {
  if (loadFailed || !state) load();
  else retryPending();
};
function startPractice(retry = false) {
  return submit({ type: 'practice', mode: 'Daily mix', ...(retry ? { continue: true } : {}) });
}
get('wrap-practice').onclick = () => submit({ type: 'wrapPractice', sessionId: state.practice.session.id });
document.addEventListener('keydown', (e) => {
  if (account?.signal.aborted || page !== 'practice' || noteDialog.open || e.defaultPrevented) return;
  const session = get('active-practice');
  const target = e.target instanceof Element ? e.target : document.activeElement;
  const current = route();
  if (session.hidden || current.page !== 'practice' || current.kind === 'attempt') return;
  if (target !== document.body && !target.closest('[data-page="practice"]')) return;
  if (annotations.practiceOpen()) {
    // A focused Continue or answer field can also activate natively.
    if (e.key === 'Enter' || e.key === ' ' && target.closest('button')) e.preventDefault();
    return;
  }
  if (target.closest('input, textarea, select, [contenteditable], [role="textbox"], dialog, [role="dialog"]')) return;
  const space = e.key === ' ';
  if (e.repeat || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
      busy || ui.pending || actionRequests || practiceWaiting) {
    // A focused Continue would otherwise receive a native Space click on keyup.
    if (space && target.matches('[aria-keyshortcuts="Space"]')) e.preventDefault();
    return;
  }
  // Space on a focused interactive element keeps its native activation.
  if (space && target.closest('button, a[href], summary')) return;
  if (!space && !/^[a-z0-9]$/i.test(e.key)) return;
  const key = space ? 'Space' : e.key.toUpperCase();
  const shortcut = `[aria-keyshortcuts="${key}"]`;
  const disclosure = session.querySelector('details:not([open]) > summary' + shortcut);
  if (disclosure?.checkVisibility()) {
    e.preventDefault();
    disclosure.click();
    disclosure.parentElement.querySelector('button').focus();
    return;
  }
  const buttons = [...session.querySelectorAll('button:not(:disabled)' + shortcut)].filter(el => el.checkVisibility());
  if (!buttons.length) return;
  e.preventDefault();
  // Several words can be eligible. Cycle focus and let Enter confirm the named word.
  if (buttons.length > 1) {
    buttons[(buttons.indexOf(document.activeElement) + 1) % buttons.length].focus();
    return;
  }
  const control = buttons[0];
  control.focus({ preventScroll: true });
  control.click();
});
function openThreadForm(open) {
  get('thread-form').hidden = !open;
  get('new-thread').setAttribute('aria-expanded', String(open));
  (open ? get('thread-title') : get('new-thread')).focus();
}
get('new-thread').onclick = () => openThreadForm(get('thread-form').hidden);
get('cancel-thread').onclick = () => openThreadForm(false);
get('thread-picker').onchange = async (e) => {
  const id = e.target.value;
  if (await submit({ type: 'selectThread', threadId: id })) {
    history.replaceState(null, '', '#chat');
    chatDraft.focus();
  } else get('thread-picker').value = state.activeThreadId;
};
get('thread-form').onsubmit = async (e) => {
  e.preventDefault();
  const title = get('thread-title').value.trim();
  if (title && await submit({ type: 'newThread', title })) {
    get('thread-title').value = '';
    openThreadForm(false);
    history.replaceState(null, '', '#chat');
    chatDraft.focus();
  }
};
get('chat-form').onsubmit = (e) => {
  e.preventDefault();
  const message = chatDraft.value.trim();
  if (!state || busy || ui.pending) return;
  chatDraft.focus({ preventScroll: true });
  const threadId = state.activeThreadId;
  const action = { type: 'chat', ...chatMessage(ui, threadId, chatDraft.value), threadId, expectedLastTurnId: state.chat.at(-1)?.id ?? null,
    source: thread().source || thread().title };
  images.send(threadId, message, attachmentId => {
    if (threadId === state.activeThreadId && chatDraft.value.trim() === message) submit({ ...action, attachmentId });
  });
};
function tutorDestination() {
  const target = route();
  const reading = page === 'read' ? reader.tutorContext(readingReference(target, routeAnnotation(target))) : undefined;
  let source = reading?.source ?? labels[page];
  let referenceId = reading?.referenceId;
  if (page === 'chat') source = [thread().title, ...state.chat.slice(-2).map((m) => m.text)].join('\n');
  if (page === 'practice') {
    if (target.kind === 'attempt') {
      const attempt = feedbackInRoom();
      if (attempt) { source = attempt.card.prompt; referenceId = attempt.id; }
    } else source = state.practice.card?.prompt || 'Practice';
  }
  const reply = activeReply();
  if (reply && !ui.tutorContext) {
    const { label, ...target } = reply;
    return { surface: 'home', source: label, ...target };
  }
  const context = ui.tutorContext || { surface: page === 'scrapbook' || page === 'library' ? 'home' : page, source, referenceId };
  const sourceLabel = context.label || (page === 'chat' ? thread().title : reading?.title);
  return { source: context.source, surface: context.surface, referenceId: context.referenceId, sourceLabel,
    practiceSelection: context.practiceSelection, messageSelection: context.messageSelection };
}
get('tutor-form').onsubmit = (e) => {
  e.preventDefault();
  if (!state || busy || ui.pending || ui.tutorRetry) return;
  tutorDraft.focus({ preventScroll: true });
  const message = tutorDraft.value.trim();
  const expectedLastTurnId = state.tutor.at(-1)?.id ?? null;
  const destination = tutorDestination();
  images.send('tutor', message, attachmentId => {
    if (tutorDraft.value.trim() !== message || JSON.stringify(destination) !== JSON.stringify(tutorDestination())) return;
    submit({ type: 'tutor', message, ...destination, attachmentId, expectedLastTurnId });
  });
};
document.querySelector('.home-grid').style.visibility = '';
navigate(true);
load(account?.startup.state);
if (account) delete account.startup.state;

if (get('dev-notes-style')) {
  operatorModule('dev-notes.js').then(({ mountDevNotes }) => mountDevNotes(() => {
    const target = route();
    return {
      room: page || target.page, screen: target.kind,
      revision: state?.revision, practiceRevision: state?.practiceRevision,
      practice: page === 'practice' ? state?.practice : undefined,
      attempt: page === 'practice' && target.kind === 'attempt' ? displayedAttempt(target.id) : undefined,
      reading: page === 'read' ? reader.currentPosition() : undefined,
    };
  }));
}
