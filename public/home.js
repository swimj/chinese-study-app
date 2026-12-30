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

export { attachmentUrl, readingVisibility, saveHref };
