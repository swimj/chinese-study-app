import type { State } from '../journal.ts';
import type { exchangeHistory } from '../tutor/exchanges.ts';
import type { historyWords } from './history-words.ts';
import { attachmentUrl, readingVisibility, saveHref, visibleAnnotations } from '../../public/home.js';

type Item = State['saved'][number];
type Note = State['annotationThreads'][number] & { firstMessageIndex?: number };
type Destination = Pick<Item, 'id' | 'title'>;
type Links = {
  stashIds?: string[];
  photos?: { key: string; text: string; photo: { path?: string; focus?: Item['focus']; oval: true } }[];
  offer?: Pick<State['wordIntakes'][number], 'id' | 'switchTo'>;
  externalNotes?: Destination[];
  wordDestinations?: { form: string; intakeId: string; status?: string; words: Destination[] }[];
};
type Save = Links & Partial<Pick<Item, 'attachmentId' | 'focus' | 'triage' | 'detail' | 'id'> & NonNullable<Item['word']>> & {
  key: string; title: string; word: boolean;
  exploration?: { revisit: boolean; opening?: string; failed: boolean; links: string[] };
  messages?: Note['messages']; firstMessageIndex?: number; sentence?: string; note?: string;
  article?: string; context?: string; from?: string; action?: string; href?: string; time?: number;
};
type Row = {
  key?: string; time: number; label: string; text: string; href?: string; more?: number;
  save?: Save; saves?: Save[]; word?: Save; words?: Save[]; threadId?: string;
  photo?: { path: string; focus?: Item['focus'] };
};
export type HistorySource = Pick<State, 'board' | 'saved' | 'wordIntakes' | 'reflections'> & {
  reading: { documents: { id: string; title: string }[]; bookmarkedAt: Record<string, string> };
  attempts: { id: string; practiceVisitId?: string; card: { id: string } }[];
  annotationThreads: Note[];
  historyWords: ReturnType<typeof historyWords>;
  historyExchanges: ReturnType<typeof exchangeHistory>['historyExchanges'];
};

function saveLinks(visibleSaved: Map<string, Item & Links>, wordIntakes: State['wordIntakes']) {
  const intakes = new Map((wordIntakes || []).map(intake => [intake.id, intake]));
  const externalNotesByWord = new Map<string, Set<Item>>();
  for (const intake of intakes.values()) {
    // An intake can reuse an earlier save or prepare more than one word.
    for (const id of intake.savedIds || []) {
      const saved = visibleSaved.get(id);
      if (saved) (saved.stashIds ??= []).push(intake.id);
    }
    if (intake.switchTo && intake.savedIds?.length === 1) {
      const word = visibleSaved.get(intake.savedIds[0]);
      if (word) word.offer = { id: intake.id, switchTo: intake.switchTo };
    }
    if (!intake.externalNoteId) continue;
    const note = visibleSaved.get(intake.externalNoteId);
    if (!note) continue;
    for (const id of intake.savedIds || []) {
      if (!externalNotesByWord.has(id)) externalNotesByWord.set(id, new Set());
      externalNotesByWord.get(id)!.add(note);
    }
  }
  for (const save of visibleSaved.values()) {
    const notes = externalNotesByWord.get(save.id);
    if (notes) save.externalNotes = [...notes].map(({ id, title }) => ({ id, title }));
    if (save.triage?.status !== 'done') continue;
    save.wordDestinations = save.triage.words.map(({ form, intakeId }) => {
      const intake = intakes.get(intakeId);
      return { form, intakeId, status: intake?.status,
        words: (intake?.savedIds || []).map(id => visibleSaved.get(id)).filter(item => item !== undefined).map(({ id, title }) => ({ id, title })) };
    });
  }
}

function messageSource({ author, source }: NonNullable<Item['message']>) {
  const chat = source.kind === 'chat';
  const speaker = { learner: 'You', partner: 'Partner', tutor: 'Tutor' }[author];
  return {
    from: chat ? speaker + ' in chat' : author === 'learner' ? 'You in Tutor' : 'Tutor reply',
    href: (chat ? '#chat/line/' : '#home/exchange/') + encodeURIComponent(source.messageId),
  };
}

export function homeEntries(state: HistorySource) {
  const entries: Row[] = [], undated: Row[] = [];
  const deleted = new Set((state.board?.deletedPieces || []).map(p => p.kind + ':' + p.pieceId));
  const deletedGroups = new Set(state.board?.deletedGroups);
  const notes = new Map(state.annotationThreads.filter(({ id, anchor }) =>
    !deleted.has('annotation:' + id) && !(anchor.surface === 'chat' && deletedGroups.has('chat:' + anchor.ownerId)))
    .map(thread => [thread.id, thread]));
  const saved = new Map<string, Item & Links>();
  for (const item of state.saved) {
    const source = item.message?.source;
    if (deleted.has('saved:' + item.id) || (source?.kind === 'chat' && deletedGroups.has('chat:' + source.threadId))) continue;
    saved.set(item.id, { ...item });
  }
  saveLinks(saved, state.wordIntakes);
  const hiddenContext = new Set<string>();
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
  const readings = new Map(state.reading.documents.map(doc => [doc.id, { title: doc.title, saves: [] as Save[] }]));
  const visibility = readingVisibility(state.board);
  // A routed word may carry a copy of its source note. A reused word
  // keeps its own original context, even if a later note was deleted.
  for (const intake of state.wordIntakes || []) {
    if (!intake.externalNoteId || !deleted.has('saved:' + intake.externalNoteId)) continue;
    for (const id of intake.savedIds || []) {
      if (saved.get(id)?.source === intake.context) hiddenContext.add(id);
    }
  }
  function photo({ attachmentId, focus }: Pick<Item, 'attachmentId' | 'focus'>) {
    const path = attachmentUrl(attachmentId);
    if (path) return { photo: { path, focus } };
  }
  function record(save: Save, at?: string, documentId?: string) {
    const time = Date.parse(at ?? '');
    const reading = documentId ? readings.get(documentId) : undefined;
    if (reading) {
      save.article = reading.title;
      reading.saves.push({ ...save, time });
    }
    // Longer selections and discussions live under the reading. If its
    // row is hidden, the saved passage still has a home of its own.
    if (save.messages && reading && visibility(documentId!).inHistory && Number.isFinite(time) && !save.word) return;
    const label = save.messages && !save.word ? 'Noted' : 'Saved';
    const row: Row = { key: save.key, label, text: save.title, time, more: 0,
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
    const save: Save = { key, title: item.title, word: !item.attachmentId && (item.kind === 'Word' || Boolean(lookup)),
      ...lookup, ...item.word, offer: item.offer, attachmentId: item.attachmentId, focus: item.focus,
      triage: item.triage, wordDestinations: item.wordDestinations, externalNotes: item.externalNotes, id: item.id };
    // Short notes kept as words already carry their submission ID.
    if (save.word) save.stashIds = item.kind === 'Note' && !item.message && !item.practice ? [item.id] : item.stashIds;
    if (item.photos) save.photos = item.photos;
    if (item.photo) {
      save.exploration = { revisit: item.photo.revisit, opening: item.photo.turns[0]?.reply,
        failed: !!item.photo.failed, links: item.photo.turns.flatMap(turn => turn.linked && turn.word ? [turn.word.form] : []) };
    }
    if (item.attachmentId && item.title === 'Photo' && item.source) save.title = item.source;
    if (item.message || item.practice) {
      if (item.message) Object.assign(save, messageSource(item.message));
      else {
        const { cardId, visitId } = item.practice!;
        const attempt = state.attempts.find(a => a.card.id === cardId && (a.practiceVisitId ?? a.id) === visitId);
        save.from = 'Practice';
        if (attempt) save.href = '#practice/attempt/' + encodeURIComponent(attempt.id);
      }
      save.sentence = item.source || (item.message || item.practice)!.sentence;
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
    const time = Number.isFinite(visit) ? visit : saves[0]?.time ?? NaN;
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
      threadId: exchange.threadId, href: path + encodeURIComponent(exchange.id), more: exchange.more || 0, ...photo(exchange) });
  }
  return { entries: entries.sort((a, b) => b.time - a.time), undated };
}

// Input is newest first. Keep the newest slot and group before paging.
// The local date also identifies a singleton when the second word arrives.
export function dailyEntries(rows: Row[], zone?: string) {
  const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days = new Map<string, Row & { words: Save[] }>();
  const entries: Row[] = [];
  for (const row of rows) {
    if (!row.word) {
      entries.push(row);
      continue;
    }
    const key = 'words:' + calendar.format(row.time);
    if (!days.has(key)) {
      const entry = { key, time: row.time, label: row.label, text: '', words: [] };
      days.set(key, entry);
      entries.push(entry);
    }
    days.get(key)!.words.push({ ...row.word, title: row.text });
  }
  for (const entry of days.values()) {
    const sample = entry.words.slice(0, 3).map(word => word.title);
    entry.text = sample.join('、') + (entry.words.length > sample.length ? '…' : '');
  }
  return entries;
}

export type HistoryQuery = {
  zone?: string; extend?: boolean; after?: string; through?: string; undated?: string;
  save?: string; open?: string; locate?: string; invite?: string;
};

function key(row: Row) {
  return row.key ?? row.href!;
}

function excerpt(text: string) {
  if (text.length <= 180) return text;
  const characters = Array.from(text.trim());
  return characters.length > 180 ? characters.slice(0, 179).join('') + '…' : text.trim();
}

function header({ key, time, href, label, text, more, photo, words, threadId }: Row) {
  // The complete title belongs in the open row, including long photo captions.
  if (label === 'Saved' || label === 'Noted') text = excerpt(text);
  const stashIds = words && [...new Set(words.flatMap(word => word.stashIds ?? []))];
  return { key, time, href, label, text, more, photo, wordCount: words?.length, threadId,
    ...(stashIds?.length && { stashIds }) };
}

const batch = 15;
function cursor(row: Row) {
  return row.time + ':' + key(row);
}

// A bookmark can name either occurrence of a save. Prefer the day to its
// duplicate in a reading, but Back can explicitly name the reading itself.
export function historyPage(state: HistorySource, query: HistoryQuery,
  definitions?: (keys: Set<string>) => HistorySource['historyWords']) {
  const { zone, after, through, save, open, locate } = query;
  const rows = homeEntries({ ...state, annotationThreads: visibleAnnotations(state) });
  const entries = dailyEntries(rows.entries, zone);
  const undated = rows.undated.map(row => row.word ? { ...row, words: [row.word] } : row);
  // The single invitation can be older than the first page. Pin it to the
  // initial visit even when a newer photo finishes while paging.
  const invitation = entries.find(row => row.save?.exploration?.revisit && (!query.invite || row.key === query.invite));
  const exploration = invitation?.save?.exploration;
  const all = [...entries, ...undated];
  const target = save ? all.find(row => key(row) === save || row.words?.some(w => w.key === save) ||
      (save.startsWith('line:') && row.label === 'Chatted' && row.href === '#chat/line/' + encodeURIComponent(save.slice(5)))) ??
    all.find(row => row.saves?.some(s => s.key === save)) :
    all.find(row => key(row) === (open || locate));

  // Preserve the original stable order for ties. On deletion or movement
  // of the boundary, rebuild the prefix including the rest of its timestamp.
  function boundary(token: string) {
    const index = entries.findIndex(row => cursor(row) === token);
    if (index >= 0) return index + 1;
    const time = Number(token.split(':', 1)[0]);
    return entries.findLastIndex(row => row.time >= time) + 1;
  }
  const offset = after ? boundary(after) : 0;
  const append = !!after && offset > 0 && cursor(entries[offset - 1]) === after;
  const start = append ? offset : 0;
  let end = Math.max(offset + batch, through ? boundary(through) + (query.extend ? batch : 0) : 0);
  if (target && (locate || save || through)) end = Math.max(end, entries.indexOf(target) + 1);
  const page = entries.slice(start, end);
  const last = page.at(-1);
  const edge = last && cursor(last);
  const showUndated = query.undated || (target && undated.includes(target));
  const detail = open || save ? target ?? null : undefined;
  if (detail && definitions && (detail.words || detail.saves)) {
    const pieces = detail.words ?? detail.saves ?? [];
    const words = definitions(new Set(pieces.filter(p => p.word).map(p => p.key)));
    for (const piece of pieces) {
      const preview = words[piece.key];
      // Saved word content and the exact message sentence take precedence.
      if (preview) Object.assign(piece, { ...preview, ...piece });
    }
  }
  return {
    zone, entries: page.map(header), edge, next: end < entries.length ? edge : undefined, append,
    hasSaved: !!state.saved.length, hasUndated: !!undated.length,
    invitation: invitation?.photo && exploration ? {
      key: invitation.key, id: invitation.save?.id, photo: invitation.photo, failed: exploration.failed,
      opening: exploration.opening && excerpt(exploration.opening),
    } : undefined,
    pendingPhotos: state.saved.some(item => item.photo?.pending &&
      !state.board?.deletedPieces?.some(piece => piece.kind === 'saved' && piece.pieceId === item.id)) || undefined,
    pendingWord: state.saved.findLast(item => item.dictionary?.pending)?.id,
    pendingNotes: state.saved.some(item => item.triage?.status === 'pending'),
    undated: showUndated ? undated.map(header) : undefined,
    detail,
  };
}
