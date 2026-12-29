import { importedDocument, readingVisibility } from './reading.js';
import { attachmentUrl } from './images.js';

function saveHref(key) {
  return '#home/save/' + encodeURIComponent(key);
}

export function savedPieceHref(id) {
  return saveHref('saved:' + id);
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

// Keep learner replies on a past reflection accessible in chat without
// displaying the generated takeaway that started the discussion.
export function visibleAnnotations(state) {
  const takeaways = new Set(state.reflections.flatMap(r => r.takeaways.map(t => t.annotationId)));
  const notes = [];
  for (const thread of state.annotationThreads) {
    if (!takeaways.has(thread.id)) notes.push(thread);
    else if (thread.messages.length > 1)
      notes.push({ ...thread, messages: thread.messages.slice(1), firstMessageIndex: 1 });
  }
  return notes;
}

function saveLinks(visibleSaved, wordIntakes) {
  const intakes = new Map((wordIntakes || []).map(intake => [intake.id, intake]));
  const externalNotesByWord = new Map();
  for (const intake of intakes.values()) {
    if (intake.switchTo && intake.savedIds?.length === 1) {
      const word = visibleSaved.get(intake.savedIds[0]);
      if (word) word.offer = { id: intake.id, switchTo: intake.switchTo };
    }
    const note = visibleSaved.get(intake.externalNoteId);
    if (!note) continue;
    for (const id of intake.savedIds || []) {
      if (!externalNotesByWord.has(id)) externalNotesByWord.set(id, new Set());
      externalNotesByWord.get(id).add(note);
    }
  }
  for (const save of visibleSaved.values()) {
    const notes = externalNotesByWord.get(save.id);
    if (notes) save.externalNotes = [...notes].map(({ id, title }) => ({ id, title }));
    if (save.triage?.status !== 'done') continue;
    save.wordDestinations = save.triage.words.map(({ form, intakeId }) => {
      const intake = intakes.get(intakeId);
      return { form, intakeId, status: intake?.status,
        words: (intake?.savedIds || []).map(id => visibleSaved.get(id)).filter(Boolean).map(({ id, title }) => ({ id, title })) };
    });
  }
}

function messageSource({ author, source }) {
  const chat = source.kind === 'chat';
  const speaker = { learner: 'You', partner: 'Partner', tutor: 'Tutor' }[author];
  return {
    from: chat ? speaker + ' in chat' : author === 'learner' ? 'You in Tutor' : 'Tutor reply',
    href: (chat ? '#chat/line/' : '#home/exchange/') + encodeURIComponent(source.messageId),
  };
}

export function homeEntries(state) {
  const entries = [], undated = [];
  const deleted = new Set((state.board?.deletedPieces || []).map(p => p.kind + ':' + p.pieceId));
  const deletedGroups = new Set(state.board?.deletedGroups);
  const notes = new Map(state.annotationThreads.filter(({ id, anchor }) =>
    !deleted.has('annotation:' + id) && !(anchor.surface === 'chat' && deletedGroups.has('chat:' + anchor.ownerId)))
    .map(thread => [thread.id, thread]));
  const saved = new Map();
  for (const item of state.saved) {
    const source = item.message?.source;
    if (deleted.has('saved:' + item.id) || (source?.kind === 'chat' && deletedGroups.has('chat:' + source.threadId))) continue;
    saved.set(item.id, { ...item });
  }
  saveLinks(saved, state.wordIntakes);
  const hiddenContext = new Set();
  // Join by saved word ID. The spelling alone can't identify the learner's sense.
  for (const item of state.saved) {
    if (!item.photo) continue;
    for (const turn of item.photo.turns) {
      if (!turn.wordId) continue;
      // The image evidence is for admission. Unlinking shouldn't expose it as a note.
      hiddenContext.add(turn.wordId);
      const word = turn.linked && saved.has(item.id) && saved.get(turn.wordId);
      if (word) (word.photos ??= []).push({ key: 'saved:' + item.id, text: word.title,
        photo: { path: attachmentUrl(item.attachmentId), focus: turn.focus, oval: true } });
    }
  }
  const readings = new Map(state.reading.documents.map(doc => [doc.id, { title: doc.title, saves: [] }]));
  const visibility = readingVisibility(state.board);
  // A routed word may carry a copy of its source note. A reused word
  // keeps its own original context, even if a later note was deleted.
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
  for (const { id, anchor, capturedAt, messages, firstMessageIndex } of notes.values()) {
    const key = 'annotation:' + id;
    const lookup = state.historyWords?.[key];
    const read = anchor.surface === 'read';
    record({ key, title: anchor.quote, word: Boolean(lookup), ...lookup, messages, firstMessageIndex,
      href: '#' + anchor.surface + '/annotation/' + encodeURIComponent(id), action: read ? 'Open passage' : 'Open discussion' },
      capturedAt || messages[0]?.at, read ? anchor.ownerId : undefined);
  }
  for (const item of saved.values()) {
    const key = 'saved:' + item.id;
    const lookup = state.historyWords?.[key];
    const save = { key, title: item.title, word: !item.attachmentId && (item.kind === 'Word' || Boolean(lookup)),
      ...lookup, ...item.word, offer: item.offer, attachmentId: item.attachmentId, focus: item.focus,
      triage: item.triage, wordDestinations: item.wordDestinations, externalNotes: item.externalNotes, id: item.id };
    if (item.photos) save.photos = item.photos;
    if (item.photo) {
      save.exploration = { revisit: item.photo.revisit, opening: item.photo.turns[0]?.reply,
        failed: !!item.photo.failed, links: item.photo.turns.filter(turn => turn.linked).map(turn => turn.word.form) };
    }
    if (item.attachmentId && item.title === 'Photo' && item.source) save.title = item.source;
    if (item.message || item.practice) {
      if (item.message) Object.assign(save, messageSource(item.message));
      else {
        const { cardId, visitId } = item.practice;
        const attempt = state.attempts.find(a => a.card.id === cardId && (a.practiceVisitId ?? a.id) === visitId);
        save.from = 'Practice';
        if (attempt) save.href = '#practice/attempt/' + encodeURIComponent(attempt.id);
      }
      save.sentence = item.source || (item.message || item.practice).sentence;
      save.note = item.detail;
      if (save.href) save.action = item.message ? 'Open message' : 'Open answer';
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
      if (!note) delete save.context;
      else {
        if (note.anchor.surface === 'read') documentId = note.anchor.ownerId;
        save.href = '#' + note.anchor.surface + '/annotation/' + encodeURIComponent(ref.id);
        save.action = documentId ? 'Open passage' : 'Open message';
      }
    } else if (ref?.kind === 'reflection') {
      // Tutor context here is serialized JSON including all takeaways.
      save.context = ref.label;
      save.href = '#chat/reflection/' + encodeURIComponent(ref.id);
      save.action = 'Open chat';
    } else if (ref?.kind === 'attempt') {
      save.context = [ref.label, ref.quote].filter(Boolean).join(' · ');
      save.href = '#practice/attempt/' + encodeURIComponent(ref.id);
      save.action = 'Open answer';
    }
    record(save, item.savedAt, documentId);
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
