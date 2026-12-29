import { trackDisplay } from './display.js';
// Scrapbook: the learner's material, clustered by what it is about.
// Everything here is derived from journal state; nothing is invented or stored.

import { importedDocument, readingPreviewUrl, readingVisibility } from './reading.js';
import { showScreenshot, attachmentUrl } from './images.js';
import { createPhotoFocus } from './photo-focus.js';

const hanzi = /[㐀-鿿]/;
const LOOSE = 'loose';
const pieceKinds = { note: 'annotation', takeaway: 'annotation', word: 'saved', saved: 'saved', line: 'line', observation: 'observation' };
const pieceLabels = { note: 'note', takeaway: 'takeaway', word: 'word', saved: 'saved item', line: 'chat line', observation: 'observation' };

function saveHref(key) {
  return '#home/save/' + encodeURIComponent(key);
}

export function savedPieceHref(id) {
  return saveHref('saved:' + id);
}

function pieceTarget(scrap) {
  return { kind: pieceKinds[scrap.kind], pieceId: scrap.id };
}

function readingPlace(reading, doc) {
  if (reading.finished[doc.id]) return { finished: true };
  return doc.progress ? { progress: doc.progress } : {};
}

// Documents are the built-ins followed by imports in the order they arrived.
function shelfDocuments({ reading, board }, shelf = 'visible') {
  const visibility = readingVisibility(board);
  return reading.documents.filter(doc => visibility(doc.id).shelf === shelf);
}

export function libraryReadings(state, shelf = 'visible') {
  const documents = shelfDocuments(state, shelf);
  // The last archive action is the easiest one to undo.
  if (shelf === 'archived') {
    const byKey = new Map(documents.map(doc => ['read:' + doc.id, doc]));
    return (state.board?.archivedGroups || []).map(key => byKey.get(key)).filter(Boolean).reverse()
      .map(doc => ({ id: doc.id, title: doc.title, ...readingPlace(state.reading, doc) }));
  }
  const inProgress = [], notStarted = [], finished = [];
  for (const doc of documents.reverse()) {
    const place = readingPlace(state.reading, doc);
    const section = place.progress ? inProgress : place.finished ? finished : notStarted;
    section.push({ id: doc.id, title: doc.title, ...place });
  }
  const recent = new Map(state.reading.recentIds?.map((id, index) => [id, index]));
  inProgress.sort((a, b) => (recent.get(a.id) ?? Infinity) - (recent.get(b.id) ?? Infinity));
  return [...inProgress, ...notStarted, ...finished];
}

export function buildScrapbook(state) {
  const clusters = new Map();
  const cluster = (key, init) => {
    if (!clusters.has(key)) clusters.set(key, { key, scraps: [], recency: -1, also: new Set(), ...init() });
    return clusters.get(key);
  };
  const threadCluster = (id) => {
    const thread = state.threads.find((t) => t.id === id);
    return thread && cluster('chat:' + id, () => ({ kind: 'chat', id, title: thread.title }));
  };
  const documents = state.reading?.documents || [];
  const readingCluster = (id) => {
    const doc = documents.find((d) => d.id === id);
    return doc && cluster('read:' + id, () => ({ kind: 'read', id, title: doc.title, doc }));
  };
  const loose = () => cluster(LOOSE, () => ({ kind: LOOSE, title: 'Loose ends' }));

  const takeawayNotes = new Set();
  for (const reflection of state.reflections || []) {
    const home = threadCluster(reflection.threadId);
    if (!home) continue;
    home.overview = reflection.overview;
    home.reflectionId = reflection.id;
    for (const t of reflection.takeaways) {
      takeawayNotes.add(t.annotationId);
      home.scraps.push({ kind: 'takeaway', id: t.annotationId, quote: t.quote, text: t.text, href: '#chat/reflection/' + encodeURIComponent(reflection.id) });
    }
  }
  for (const note of state.annotationThreads || []) {
    if (takeawayNotes.has(note.id)) continue;
    const { surface, ownerId, quote } = note.anchor;
    const home = surface === 'chat' ? threadCluster(ownerId) : readingCluster(ownerId);
    if (!home) continue;
    const first = note.messages[0];
    home.scraps.push({
      kind: 'note', id: note.id, quote,
      text: first?.text || '', voice: first?.role === 'assistant' ? 'tutor' : 'yours',
      replies: Math.max(0, note.messages.length - 1),
      href: '#' + surface + '/annotation/' + encodeURIComponent(note.id),
    });
  }
  for (const id of Object.keys(state.reading?.positions || {})) {
    const home = readingCluster(id);
    if (!home) continue;
    Object.assign(home, readingPlace(state.reading, home.doc));
  }
  for (const message of state.tutor || []) {
    if (message.kind !== 'observation' || message.reference?.kind === 'reflection') continue;
    const ref = message.reference;
    const home = ref?.kind === 'reading' ? readingCluster(ref.id) : loose();
    (home || loose()).scraps.push({ kind: 'observation', id: message.id, text: message.text, quote: ref?.quote, reference: ref });
  }

  // A conversation underway but not yet reflected on still shows the learner's own latest line.
  const lastLine = [...(state.chat || [])].reverse().find((m) => m.role === 'user');
  const current = lastLine && threadCluster(state.activeThreadId);
  if (current && !current.scraps.length) current.scraps.push({ kind: 'line', id: lastLine.id || 'line', quote: lastLine.text, href: '#chat' });

  // A word lives where it showed up; if it showed up in several places, those are its links.
  const activeTurns = (state.chat || []).map((m) => m.text).join('\n');
  const textOf = (c) => [
    c.title, c.overview,
    ...c.scraps.map((s) => (s.quote || '') + '\n' + (s.text || '')),
    c.kind === 'chat' && c.id === state.activeThreadId ? activeTurns : '',
  ].join('\n');
  const existing = [...clusters.values()];
  for (const item of state.saved || []) {
    if (item.message) {
      const { source, author, sentence } = item.message;
      const chat = source.kind === 'chat';
      const home = chat && threadCluster(source.threadId);
      const speaker = { learner: 'You', partner: 'Partner', tutor: 'Tutor' }[author];
      (home || loose()).scraps.push({ kind: 'saved', id: item.id, title: item.title,
        from: chat ? speaker + ' in chat' : author === 'learner' ? 'You in Tutor' : 'Tutor reply', context: sentence, text: item.detail,
        href: (chat ? '#chat/line/' : '#home/exchange/') + encodeURIComponent(source.messageId) });
      continue;
    }
    if (item.practice) {
      const { cardId, visitId, sentence } = item.practice;
      const attempt = state.attempts.find(a => a.card.id === cardId && (a.practiceVisitId ?? a.id) === visitId);
      loose().scraps.push({ kind: 'saved', id: item.id, title: item.title, practice: true,
        context: sentence, text: item.detail, also: [],
        href: attempt && '#practice/attempt/' + encodeURIComponent(attempt.id) });
      continue;
    }
    const isWord = item.kind === 'Word' && item.word;
    const term = item.title;
    const homes = hanzi.test(term) ? existing.filter((c) => textOf(c).includes(term) || c.doc?.matchingSavedIds.includes(item.id)) : [];
    if (!homes.length && item.reference?.kind === 'reading') {
      const r = readingCluster(item.reference.id);
      if (r) homes.push(r);
    }
    const home = homes[0] || loose();
    home.scraps.push({
      kind: isWord ? 'word' : 'saved', id: item.id, title: term,
      attachmentId: item.attachmentId, focus: item.focus,
      pinyin: item.word?.pinyin, meaning: item.word?.meaning || (!isWord ? item.detail : ''),
      example: item.word?.example, translation: item.word?.translation,
      context: item.source && item.source !== term ? item.source : '',
      triage: item.triage,
      also: homes.slice(1).map((c) => ({ key: c.key, title: c.title })),
    });
    for (const other of homes.slice(1)) other.also.add(home.key);
  }

  // Recency comes from the activity log; the open conversation counts as now.
  (state.activity || []).forEach((entry, index) => {
    const ref = entry.reference;
    let key;
    if (ref?.threadId) key = 'chat:' + ref.threadId;
    else if (ref?.kind === 'reading') key = 'read:' + ref.id;
    else if (ref?.kind === 'annotation') {
      const note = state.annotationThreads.find((n) => n.id === ref.id);
      if (note) key = note.anchor.surface + ':' + note.anchor.ownerId;
    }
    const c = key && clusters.get(key);
    if (c) c.recency = Math.max(c.recency, index);
  });
  const active = clusters.get('chat:' + state.activeThreadId);
  if (active) active.recency = Infinity;

  // Each reading has a heading in the scrapbook, even before its first save.
  for (const doc of documents) readingCluster(doc.id);
  // A conversation can return from the archive while a different chat is open.
  // Its heading remains reachable even when it has no visible notes.
  for (const thread of state.threads) {
    if (thread.hasTurns) threadCluster(thread.id);
  }

  const visibility = readingVisibility(state.board);
  const hidden = new Set([...(state.board?.archivedGroups || []), ...(state.board?.deletedGroups || [])]
    .filter(key => key.startsWith('chat:')));
  // Keep piece addresses working on Saved items when their reading moves
  // out of the index. History dates the reading separately from its saves.
  for (const group of clusters.values()) {
    if (group.kind !== 'read' || visibility(group.id).shelf === 'visible') continue;
    hidden.add(group.key);
    for (const scrap of group.scraps) loose().scraps.push(scrap);
  }
  const deleted = new Set((state.board?.deletedPieces || []).map(({ kind, pieceId }) => kind + ':' + pieceId));
  const visible = [...clusters.values()].filter(c => !hidden.has(c.key));
  for (const c of visible) {
    c.scraps = c.scraps.filter(scrap => !deleted.has(pieceKinds[scrap.kind] + ':' + scrap.id));
    for (const scrap of c.scraps) {
      if (scrap.also) scrap.also = scrap.also.filter(other => !hidden.has(other.key));
    }
  }

  const visibleSaved = new Map(visible.flatMap(group => group.scraps
    .filter(scrap => pieceKinds[scrap.kind] === 'saved')
    .map(scrap => [scrap.id, scrap])));
  const intakes = new Map((state.wordIntakes || []).map(intake => [intake.id, intake]));
  const externalNotesByWord = new Map();
  for (const intake of intakes.values()) {
    const note = visibleSaved.get(intake.externalNoteId);
    if (!note) continue;
    for (const id of intake.savedIds || []) {
      if (!externalNotesByWord.has(id)) externalNotesByWord.set(id, new Set());
      externalNotesByWord.get(id).add(note);
    }
  }
  for (const scrap of visibleSaved.values()) {
    const notes = externalNotesByWord.get(scrap.id);
    if (notes) scrap.externalNotes = [...notes].map(({ id, title }) => ({ id, title }));
    if (scrap.triage?.status !== 'done') continue;
    scrap.wordDestinations = scrap.triage.words.map(({ form, intakeId }) => {
      const intake = intakes.get(intakeId);
      return { form, intakeId, status: intake?.status,
        words: (intake?.savedIds || []).map(id => visibleSaved.get(id)).filter(Boolean).map(({ id, title }) => ({ id, title })) };
    });
  }

  return visible
    .filter((c) => c.kind !== LOOSE || c.scraps.length)
    .sort((a, b) => (a.kind === LOOSE) - (b.kind === LOOSE) || b.recency - a.recency);
}

export function readingOffer(state) {
  const { reading } = state;
  const visible = shelfDocuments(state);
  const documents = new Map(visible.map(doc => [doc.id, doc]));
  for (const id of reading.recentIds) {
    const doc = documents.get(id);
    const progress = doc && readingPlace(reading, doc).progress;
    if (!progress) continue;
    const paragraphId = reading.positions[id];
    return {
      documentId: id, title: doc.title, paragraphId,
      progress: { ...progress, bookmarkedAt: reading.bookmarkedAt[id] },
      href: '#read/source/' + encodeURIComponent(id),
    };
  }
  const latest = visible.findLast(importedDocument);
  if (latest) return { documentId: latest.id, title: latest.title, href: '#read/source/' + encodeURIComponent(latest.id) };
}

export function exhaustedDailyMix({ done, session }) {
  return done && session?.stopped === 'exhausted' && !session.ended;
}

export function dailyMixSummary({ availability, finished }) {
  if (availability === 'ready') return {
    heading: 'More practice is ready', message: 'You can pick up again whenever you like.', start: true,
  };
  if (availability === 'failed') return {
    heading: 'Practice unavailable', message: 'I couldn’t prepare the next exercises.',
    ticket: 'Couldn’t prepare exercises',
  };
  if (availability === 'later') return {
    heading: 'More practice later', message: 'I’ve set aside your next exercises for later.',
  };
  if (!finished) return availability === 'preparing'
    ? { heading: 'Preparing practice', message: 'I’m getting some exercises ready.' }
    : { heading: 'No practice ready yet', message: 'You can ask me for practice on something you’d like to work on.' };
  return {
    heading: 'Good time for a break',
    message: 'You’ve finished the practice I had ready. ' + (availability === 'preparing'
      ? 'While you take a break, I’m using what I saw today to tailor your next exercises.'
      : 'A break gives me time to tailor your next exercises to what I saw today.'),
  };
}

// The ticket and a bare Practice URL make the same offer, even on a tab left open overnight.
export function practiceOffer(view) {
  const { card, result, session, done, daily, pendingRecall } = view;
  const remaining = daily && Math.ceil((daily.targetSeconds - daily.spentSeconds) / 60);
  const practiceTime = !done && remaining > 0 ? remaining + ' min to target' : '';
  if (card) return { practice: result ? 'Continue after feedback' : 'Resume practice', practiceTime };
  if (session?.waiting || pendingRecall) return { practice: 'Return to your session', practiceTime };
  if (exhaustedDailyMix(view)) {
    const { heading, ticket, start } = dailyMixSummary(session);
    return { practice: ticket || heading, start };
  }
  if (done) return { practice: 'Revisit your session' };
  return { practice: 'Start a session', practiceTime, start: true };
}

// Use the scrapbook's visible pieces for deletion and conversation rules.
// Its text matches are for browsing related material, never provenance.
export function homeEntries(state, clusters) {
  const entries = [], undated = [];
  const saved = new Map(state.saved.map(item => [item.id, item]));
  const notes = new Map(state.annotationThreads.map(thread => [thread.id, thread]));
  const readings = new Map(state.reading.documents.map(doc => [doc.id, { title: doc.title, saves: [] }]));
  const visibility = readingVisibility(state.board);
  const deleted = new Set((state.board?.deletedPieces || []).map(p => p.kind + ':' + p.pieceId));
  // A routed word may carry a copy of its source note. A reused word
  // keeps its own original context, even if a later note was deleted.
  const hiddenContext = new Set();
  for (const intake of state.wordIntakes || []) {
    if (!intake.externalNoteId || !deleted.has('saved:' + intake.externalNoteId)) continue;
    for (const id of intake.savedIds || []) {
      if (saved.get(id)?.source === intake.context) hiddenContext.add(id);
    }
  }
  function photo({ attachmentId, focus }) {
    const path = attachmentUrl(attachmentId);
    if (path) return { photo: { path, focus } };
  }
  function record(save, at, documentId) {
    const time = Date.parse(at);
    const reading = readings.get(documentId);
    if (reading) {
      save.article = reading.title;
      reading.saves.push({ ...save, time });
    }
    // Longer selections and discussions live under the reading. If its
    // row is hidden, the saved passage still has a home of its own.
    if (save.messages && reading && visibility(documentId).inHistory && Number.isFinite(time) && !save.word) return;
    const label = save.messages && !save.word ? 'Noted' : 'Saved';
    const row = { key: save.key, label, text: save.title, time, more: 0,
      href: save.href || saveHref(save.key), ...photo(save) };
    if (save.word) row.word = save;
    else row.save = save;
    (Number.isFinite(time) ? entries : undated).push(row);
  }
  for (const group of clusters) {
    for (const piece of group.scraps) {
      const key = pieceKey(piece);
      const lookup = state.historyWords?.[key];
      if (piece.kind === 'note') {
        const { anchor, capturedAt, messages } = notes.get(piece.id);
        const read = anchor.surface === 'read';
        record({ key, title: anchor.quote, word: Boolean(lookup), ...lookup, messages,
          href: piece.href, action: read ? 'Open passage' : 'Open discussion' },
          capturedAt || messages[0]?.at, read ? anchor.ownerId : undefined);
        continue;
      }
      if (pieceKinds[piece.kind] !== 'saved') continue;
      const item = saved.get(piece.id);
      const save = { key, title: item.title, word: !item.attachmentId && (item.kind === 'Word' || Boolean(lookup)),
        ...lookup, ...item.word, attachmentId: item.attachmentId, focus: item.focus,
        triage: piece.triage, wordDestinations: piece.wordDestinations, externalNotes: piece.externalNotes, id: item.id };
      if (item.attachmentId && item.title === 'Photo' && item.source) save.title = item.source;
      if (item.message || item.practice) {
        save.from = piece.from || 'Practice';
        save.sentence = item.source || piece.context;
        save.note = item.detail;
        save.href = piece.href;
        if (piece.href) save.action = item.message ? 'Open message' : 'Open answer';
      } else {
        if (!item.word) save.detail = item.detail;
        if (!hiddenContext.has(item.id) && item.source !== save.title && item.source !== item.detail)
          save.context = item.source;
      }
      const ref = item.reference;
      let documentId;
      if (ref?.kind === 'reading') {
        const [ownerId, paragraph, annotation] = ref.id.split('/');
        documentId = ownerId;
        const hidden = annotation && deleted.has('annotation:' + annotation);
        if (hidden) delete save.context;
        save.href = '#read/source/' + encodeURIComponent(hidden ? ownerId + '/' + paragraph : ref.id);
        save.action = 'Open passage';
      } else if (ref?.kind === 'annotation') {
        const note = notes.get(ref.id);
        if (!note || deleted.has('annotation:' + ref.id)) delete save.context;
        else {
          if (note.anchor.surface === 'read') documentId = note.anchor.ownerId;
          save.href = '#' + note.anchor.surface + '/annotation/' + encodeURIComponent(ref.id);
          save.action = documentId ? 'Open passage' : 'Open message';
        }
      } else if (ref?.kind === 'reflection') {
        // Tutor context here is serialized JSON including all takeaways.
        save.context = ref.label;
      } else if (ref?.kind === 'attempt') {
        save.context = [ref.label, ref.quote].filter(Boolean).join(' · ');
        save.href = '#practice/attempt/' + encodeURIComponent(ref.id);
        save.action = 'Open answer';
      }
      record(save, item.savedAt, documentId);
    }
  }
  for (const [id, { title, saves }] of readings) {
    if (!visibility(id).inHistory) continue;
    saves.sort((a, b) => (b.time || 0) - (a.time || 0));
    const visit = Date.parse(state.reading.bookmarkedAt[id]);
    const time = Number.isFinite(visit) ? visit : saves[0]?.time;
    if (!Number.isFinite(time) && !saves.length) continue;
    (Number.isFinite(time) ? entries : undated).push({
      time, label: 'Read', text: title, href: '#read/source/' + encodeURIComponent(id), more: 0, saves,
    });
  }
  for (const exchange of state.historyExchanges ?? []) {
    const chat = Boolean(exchange.threadId);
    const path = chat ? '#chat/line/' : '#home/exchange/';
    const time = Date.parse(exchange.at);
    if (Number.isFinite(time)) entries.push({ time, label: chat ? 'Chatted' : 'Asked', text: exchange.text,
      href: path + encodeURIComponent(exchange.id), more: exchange.more || 0, ...photo(exchange) });
  }
  return { entries: entries.sort((a, b) => b.time - a.time), undated };
}

function pieceKey(piece) {
  const { kind, pieceId } = pieceTarget(piece);
  return kind + ':' + pieceId;
}

export function createNoteDetails({ node, link, retryControl, wordHref = savedPieceHref }) {
  function wordDestination({ form, intakeId, status, words }, scrap) {
    const entry = node('li', 'Word intake · ');
    const formLabel = node('span', form);
    formLabel.lang = 'zh';
    if (words.length === 1 && words[0].title === form) {
      const word = link(form, wordHref(words[0].id));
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
        retryControl('Retry word intake', { type: 'retryWord', intakeId }, scrap));
    }
    if (status === 'ready') {
      if (!words.length) entry.append(node('span', 'Word is no longer in your saved items.', 'external-intake-status'));
      for (const word of words) {
        const destination = link(word.title, wordHref(word.id), 'external-intake-status');
        destination.lang = 'zh';
        entry.append(destination);
      }
    }
    return entry;
  }

  function triageDetails(scrap) {
    const triage = scrap.triage;
    const details = node('div', undefined, 'external-triage');
    details.tabIndex = -1;
    if (triage.status === 'pending') {
      details.append(node('p', 'Checking where this note fits…'));
    } else if (triage.status === 'failed') {
      details.append(node('p', 'Couldn’t review this note.'),
        retryControl('Retry note review', { type: 'retryExternalTriage', noteId: scrap.id }, scrap));
    } else {
      const choices = node('ul');
      for (const intake of scrap.wordDestinations) choices.append(wordDestination(intake, scrap));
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

export function createScrapbook({ host, list, node, link, openThread, submit }) {
  // Home builds these same clusters for History. Load the originals only
  // when entering Saved items, preserving that page’s existing layout.
  const pendingPhotos = [];
  function showPhotos() {
    for (const load of pendingPhotos.splice(0)) load();
  }
  const archive = document.getElementById('board-archive');
  const home = document.getElementById('rail-home');
  function piece(key) {
    return list.querySelector('[data-piece="' + CSS.escape(key) + '"] .scrap');
  }
  function groupTitle(key) {
    return list.querySelector('[data-key="' + CSS.escape(key) + '"] .cluster-title');
  }

  function control(label, action) {
    const b = node('button', label, 'board-action');
    b.type = 'button';
    b.dataset.mutation = '';
    b.onclick = action;
    return b;
  }
  const dialog = document.getElementById('board-actions');
  const archiveAction = document.getElementById('board-archive-action');
  const deleteAction = document.getElementById('board-delete-action');
  document.getElementById('board-cancel-action').onclick = () => dialog.close();

  function moreButton(label, scrap) {
    const more = node('button', '•••', 'board-more');
    more.type = 'button';
    more.dataset.mutation = '';
    const name = 'Options for ' + (scrap ? pieceLabels[scrap.kind] + ' · ' : '') + label;
    more.setAttribute('aria-label', name);
    more.setAttribute('aria-haspopup', 'dialog');
    more.title = name;
    more.onclick = () => {
      const parentKey = more.closest('.cluster').dataset.key;
      const neighbor = more.closest('.cluster').nextElementSibling?.dataset.key;
      async function applyChange(action) {
        dialog.close();
        if (!await submit(action) || !host.checkVisibility() || document.activeElement !== document.body) return;
        (groupTitle(parentKey) || (neighbor && groupTitle(neighbor)) || list.querySelector('.cluster-title') || home).focus();
      }
      document.getElementById('board-action-title').textContent = label;
      let description = 'Archive this group to restore it later, or delete its scrapbook entry permanently. The source and learning history stay in the journal.';
      if (!scrap && parentKey.startsWith('read:')) description = document.getElementById('library-consequences').textContent;
      if (scrap) {
        description = pieceKinds[scrap.kind] === 'annotation'
          ? 'Delete this note from your saved items and its margin.'
          : 'Delete this piece from your saved items.';
        description += scrap.kind === 'word' ? ' The journal keeps the word and its practice history.' : ' Its learning history stays in the journal.';
      }
      document.getElementById('board-action-description').textContent = description;
      archiveAction.hidden = Boolean(scrap);
      archiveAction.onclick = () => applyChange({ type: 'boardGroup', key: parentKey, disposition: 'archived' });
      deleteAction.onclick = () => applyChange(scrap ? { type: 'deletePiece', ...pieceTarget(scrap) }
        : { type: 'boardGroup', key: parentKey, disposition: 'deleted' });
      dialog.showModal();
    };
    return more;
  }
  function scrapNode(scrap) {
    const holder = node('div', undefined, 'scrap-holder');
    holder.dataset.piece = pieceKey(scrap);
    holder.append(scrapElement(scrap));
    holder.append(moreButton(scrap.title || scrap.quote || scrap.text || 'Tutor note', scrap));
    return holder;
  }
  function retryControl(label, action, scrap) {
    const retry = control(label, async () => {
      const restoreFocus = document.activeElement === retry;
      await submit(action);
      if (restoreFocus && document.activeElement === document.body && host.checkVisibility()) {
        piece(pieceKey(scrap))?.querySelector('.external-triage')?.focus({ preventScroll: true });
      }
    });
    retry.dataset.retry = action.intakeId || action.noteId;
    return retry;
  }

  const { triageDetails, appendOriginalNotes } = createNoteDetails({ node, link, retryControl,
    wordHref: id => '#scrapbook/piece/' + encodeURIComponent('saved:' + id) });

  function scrapElement(scrap) {
    const tag = scrap.href ? 'a' : 'article';
    const el = node(tag, undefined, 'scrap scrap-' + scrap.kind);
    if (scrap.href) el.href = scrap.href;
    else el.tabIndex = picking ? 0 : -1;
    if (scrap.kind === 'line') {
      el.append(node('q', scrap.quote, 'yours zh-line'));
    } else if (scrap.kind === 'takeaway') {
      el.append(node('q', scrap.quote, 'yours zh-line'));
      el.append(trackDisplay(tutorLine(scrap.text), { kind: 'annotation', id: scrap.id, index: 0 }));
    } else if (scrap.kind === 'note') {
      el.append(node('mark', scrap.quote, 'zh-line'));
      if (scrap.text) el.append(scrap.voice === 'tutor' ? tutorLine(scrap.text) : node('p', scrap.text, 'yours-note'));
      if (scrap.replies) el.append(node('small', scrap.replies + (scrap.replies === 1 ? ' reply' : ' replies'), 'sub'));
    } else if (scrap.kind === 'word' || scrap.kind === 'saved') {
      const head = node('div', undefined, 'word-head');
      const term = node('strong', scrap.title);
      if (hanzi.test(scrap.title)) term.lang = 'zh';
      head.append(term);
      if (scrap.pinyin) head.append(node('span', scrap.pinyin, 'pinyin'));
      el.append(head);
      if (scrap.practice || scrap.from) {
        el.append(node('p', scrap.context, 'example'));
        if (scrap.text) el.append(node('p', scrap.text, 'gloss'));
        const label = scrap.from ? scrap.from + ' ↗' : scrap.href ? 'Practice answer ↗' : 'From practice';
        el.append(node('small', label, 'sub'));
        return el;
      }
      const photo = attachmentUrl(scrap.attachmentId);
      if (photo) {
        const open = link(undefined, photo, 'saved-photo');
        open.target = '_blank';
        open.rel = 'noopener';
        open.ariaLabel = 'Open saved photo in a new tab';
        const image = node('img');
        pendingPhotos.push(() => showScreenshot(image, photo, open));
        image.alt = 'Saved photo';
        open.append(image);
        createPhotoFocus(open).set(scrap.focus);
        el.append(open);
      }
      if (scrap.meaning) {
        const meaning = node('p', scrap.meaning, 'gloss' + (scrap.triage ? ' external-quote' : ''));
        if (scrap.triage) trackDisplay(meaning, { kind: 'external', id: scrap.id });
        el.append(meaning);
      }
      if (scrap.example) {
        const ex = node('p', scrap.example, 'example');
        ex.lang = 'zh';
        el.append(ex);
        if (scrap.translation) el.append(node('p', scrap.translation, 'translation'));
      }
      if (scrap.context) {
        const ctx = node('p', scrap.context, 'yours-note');
        if (hanzi.test(scrap.context)) ctx.lang = 'zh';
        el.append(ctx);
      }
      if (scrap.triage) el.append(triageDetails(scrap));
      if (scrap.externalNotes) appendOriginalNotes(el, scrap.externalNotes);
      if (scrap.also.length) el.append(node('small', 'also in ' + scrap.also.map((a) => a.title).join(', '), 'also'));
    } else if (scrap.kind === 'observation') {
      if (scrap.quote) el.append(node('mark', scrap.quote, 'zh-line'));
      el.append(trackDisplay(tutorLine(scrap.text), { kind: 'tutor', id: scrap.id }));
    }
    for (const el2 of el.querySelectorAll('.zh-line')) el2.lang = 'zh';
    return el;
  }
  function tutorLine(text) {
    const p = node('p', undefined, 'tutor-note');
    p.append(node('span', '师', 'seal-mini'), node('span', text));
    p.firstChild.setAttribute('aria-label', 'Tutor:');
    p.firstChild.lang = 'zh';
    return p;
  }
  function header(c) {
    const head = node('header', undefined, 'cluster-head');
    const kinds = { chat: 'Conversation', read: 'Reading', [LOOSE]: '' };
    if (kinds[c.kind]) head.append(node('span', kinds[c.kind], 'small'));
    let title;
    if (c.kind === 'chat') {
      title = link(c.title, '#chat', 'cluster-title');
      title.onclick = (e) => { e.preventDefault(); openThread(c.id); };
    } else if (c.kind === 'read') title = link(c.title, '#read/source/' + encodeURIComponent(c.id), 'cluster-title');
    else {
      title = node('span', c.title, 'cluster-title loose-title');
      title.tabIndex = picking ? 0 : -1;
    }
    if (hanzi.test(c.title)) title.lang = 'zh';
    const h = node('h2');
    h.append(title);
    head.append(h);
    if (c.kind !== LOOSE) head.append(moreButton(c.title));
    if (c.kind === 'read') {
      if (!c.scraps.length) {
        const excerpt = node('p', '', 'excerpt');
        excerpt.lang = 'zh';
        excerpt.dataset.readingPreview = readingPreviewUrl(c.id);
        head.append(excerpt);
      }
      if (c.finished) {
        const mark = node('span', '✓', 'reading-finished');
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', 'Finished');
        head.append(mark);
      } else if (c.progress) {
        const bar = node('div', undefined, 'progress');
        const percent = c.progress.percent + '%';
        bar.style.setProperty('--done', percent);
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', percent + ' read');
        head.append(bar);
      }
    }
    if (c.overview) head.append(trackDisplay(tutorLine(c.overview), { kind: 'reflection', id: c.reflectionId }));
    return head;
  }

  let picking;
  function describe(piece) {
    const cluster = piece.closest('.cluster');
    const title = cluster?.querySelector('.cluster-title')?.textContent || '';
    const lead = (piece.querySelector('q, mark, strong, .cluster-title') || piece).textContent.trim();
    const text = [...piece.children].filter(child => child.checkVisibility() && !child.matches('.board-more'))
      .map(child => child.innerText).join(' ').replace(/\s+/g, ' ').trim();
    return { label: lead.length > 24 ? lead.slice(0, 23) + '…' : lead, source: [title, text].filter(Boolean).join('\n').slice(0, 12000) };
  }
  function setPicking(active) {
    host.classList.toggle('picking', active);
    document.body.classList.toggle('picking-piece', active);
    for (const el of list.querySelectorAll('article.scrap, .loose-title')) el.tabIndex = active ? 0 : -1;
  }
  function stopPicking() {
    if (!picking) return;
    setPicking(false);
    const done = picking.done;
    picking = undefined;
    done?.();
  }
  function clearAsked() {
    for (const el of list.querySelectorAll('.asked')) el.classList.remove('asked');
  }
  list.addEventListener('click', (e) => {
    if (!picking) return;
    const piece = e.target.closest('.scrap, .cluster-head');
    if (!piece) return;
    e.preventDefault();
    e.stopPropagation();
    clearAsked();
    piece.classList.add('asked');
    const onPick = picking.onPick;
    stopPicking();
    onPick(describe(piece));
  }, true);
  list.addEventListener('keydown', (e) => {
    if (picking && ['Enter', ' '].includes(e.key) && e.target.matches('.scrap, .cluster-title')) {
      e.preventDefault();
      e.target.click();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (picking && e.key === 'Escape') {
      e.preventDefault();
      stopPicking();
      document.getElementById('tutor-point').focus({ preventScroll: true });
    }
  });

  function clusterNode(c) {
    const section = node('section', undefined, 'cluster cluster-' + c.kind);
    section.dataset.key = c.key;
    section.append(header(c));
    const pieces = node('div', undefined, 'pieces');
    pieces.append(...c.scraps.map(scrapNode));
    if (c.scraps.length) section.append(pieces);
    return section;
  }

  // Bookmark writes and intake updates can arrive while the learner browses.
  // Restore the control within its piece or group without revisiting the URL.
  function rememberFocus() {
    const active = document.activeElement;
    if (active.matches('[data-restore]')) {
      const key = active.dataset.restore;
      return () => archive.querySelector('[data-restore="' + CSS.escape(key) + '"]')?.focus({ preventScroll: true });
    }
    if (!list.contains(active)) return;
    const key = active.closest('[data-piece]')?.dataset.piece;
    const group = active.closest('.cluster').dataset.key;
    return () => {
      const root = key ? piece(key) : groupTitle(group);
      if (!root) return;
      let target;
      if (active.matches('.board-more')) {
        target = root.closest('.scrap-holder, .cluster-head').querySelector('.board-more');
      } else if (active.matches('[data-retry]')) {
        target = root.querySelector('[data-retry="' + CSS.escape(active.dataset.retry) + '"]') || root.querySelector('.external-triage');
      } else if (active.matches('.external-triage')) {
        target = root.querySelector('.external-triage');
      } else if (active.matches('a')) {
        target = [...root.querySelectorAll('a')].find(a => a.href === active.href);
      }
      (target || root).focus({ preventScroll: true });
    };
  }

  return {
    piece, groupTitle, showPhotos,
    render(state) {
      const restoreFocus = rememberFocus();
      const clusters = buildScrapbook(state);
      pendingPhotos.length = 0;
      list.replaceChildren(...clusters.map(clusterNode));
      if (!host.hidden) showPhotos();
      document.getElementById('tutor-point').disabled = !clusters.length;
      if (!clusters.length) list.append(node('p', 'Nothing kept yet.', 'sub'));
      const archived = state.board?.archivedGroups || [];
      archive.hidden = !archived.length;
      archive.querySelector('ul').replaceChildren(...archived.map(key => {
        const chat = key.startsWith('chat:');
        const source = (chat ? state.threads : state.reading.documents).find(item => item.id === key.slice(5));
        const row = node('li');
        const label = node('span', source.title);
        if (hanzi.test(source.title)) label.lang = 'zh';
        const restore = control('Restore', async () => {
          if (await submit({ type: 'boardGroup', key, disposition: 'visible' }) && document.activeElement === document.body && host.checkVisibility()) {
            (groupTitle(key) || home).focus();
          }
        });
        restore.dataset.restore = key;
        restore.setAttribute('aria-label', 'Restore ' + source.title);
        row.append(label, restore);
        return row;
      }));
      restoreFocus?.();
      return clusters;
    },
    pick({ keyboard, onPick, done }) {
      stopPicking();
      picking = { onPick, done };
      setPicking(true);
      if (keyboard) (list.querySelector('.scrap') || list.querySelector('.cluster-title'))?.focus();
    },
    stopPicking,
    clearAsked,
  };
}
