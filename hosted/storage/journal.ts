import { initial, type State } from '../../src/journal.ts';
import { discardOldPictures } from '../../src/storage/legacy-pictures.ts';
import { Unit, type Records } from '../../src/storage/unit.ts';
import { evidence } from './relations.ts';

export const recordNames = Object.keys(evidence) as (keyof typeof evidence)[];

function progress(reading: State['reading']) {
  const { bookmarkedAt, positions, sittingStarts, finished } = reading;
  const ids = new Set([bookmarkedAt, positions, sittingStarts, finished].flatMap((map) => Object.keys(map ?? {})));
  return Array.from(ids, (document_id) => ({
    document_id,
    bookmark: bookmarkedAt[document_id] ?? null,
    paragraph: positions[document_id] ?? null,
    has_start: Object.hasOwn(sittingStarts ?? {}, document_id),
    sitting_start: sittingStarts?.[document_id] ?? null,
    finished: !!finished[document_id],
  }));
}

// The JSON remainder of a value belongs to that value. Adding a message
// doesn't change its parent. Reading progress has no document payload.
export function encode(db: Unit) {
  const j = db.journal;
  const { cards, mode, index, ...session } = db.practice;
  return {
    journal_head: [
      {
        revision: db.journalRevision,
        practice_revision: db.practiceRevision,
        active_thread: j.activeThreadId,
        preferences: j.settings,
        board: j.board,
        had_learning: !!j.learning,
        had_sittings: !!j.reading.sittingStarts,
        high_water: db.highWater,
        compared: db.rows.curation_worker[0].compared,
      },
    ],
    threads: j.threads.map(({ id, title, turns, ...body }) => ({ id, title, body })),
    turns: j.threads.flatMap((t) =>
      t.turns.map(({ id, role, text, ...body }) => ({ thread_id: t.id, id, role, content: text, body })),
    ),
    margin_threads: j.annotationThreads.map(({ id, anchor, messages, ...body }) => ({ id, anchor, body })),
    margin_messages: j.annotationThreads.flatMap((t) =>
      t.messages.map(({ role, text, ...body }) => ({ thread_id: t.id, role, content: text, body })),
    ),
    tutor_messages: j.tutor.map(({ id, role, text, ...body }) => ({
      message_id: id ?? null,
      role,
      content: text,
      body,
    })),
    reflections: j.reflections.map(({ id, threadId, ...body }) => ({ id, thread_id: threadId, body })),
    saved_items: j.saved.map(({ id, kind, title, detail, source, ...body }) => ({
      id,
      kind,
      title,
      detail,
      source,
      body,
    })),
    word_intakes: j.wordIntakes.map(({ id, status, ...body }) => ({ id, status, body })),
    observations: j.activity.map((body) => ({ body })),
    legacy_learning: (j.learning ?? []).map((body) => ({ body })),
    documents: j.reading.imports.map(({ id, title, ...body }) => ({ id, title, body })),
    reading_progress: progress(j.reading),
    annotations: j.reading.annotations.map(({ id, documentId, ...body }) => ({ id, document_id: documentId, body })),
    practice_session: [{ mode, cursor_index: index, notice: db.notice, body: session }],
    practice_cards: [
      ...cards.map((body) => ({ queue: 'deck', card_id: body.id, body })),
      ...db.pending.map((body) => ({ queue: 'pending', card_id: body.id, body })),
    ],
    get practice_attempts() {
      return db.attempts.map(({ id, card, answer, result, ...body }) => ({ id, card, answer, result, body }));
    },
    practice_credits: db.practiceTime.map(({ at, sessionId, seconds }) => ({
      at,
      session_id: sessionId ?? null,
      seconds,
    })),
    catalog: (db.catalog?.entries ?? []).map(({ wordId, ...body }) => ({ word_id: wordId, body })),
    catalog_receipts: (db.catalog?.receipts ?? []).map(({ decisionId, ...body }) => ({
      decision_id: decisionId,
      body,
    })),
    lookups: Array.from(db.lookups.values(), ({ id, feedback, ...body }) => ({ id, body, feedback })),
    reading_previews: Array.from(db.previews, ([token, { created_at, body }]) => ({
      token,
      created_at,
      body: JSON.parse(body) as unknown,
    })),
  };
}

export type Dataset = ReturnType<typeof encode> & Omit<Records, 'curation_worker'>;
export function fresh(zone: string) {
  const state = initial();
  state.settings = { timeZone: zone };
  const rows = Object.fromEntries(recordNames.map((key) => [key, []])) as unknown as Records;
  rows.curation_worker = [worker(null)];
  return new Unit(state, rows);
}
function worker(compared: string | null) {
  return { id: 1, owner: null, pid: null, review_pid: null, review_owner: null, compared };
}

function byThread<T extends { thread_id: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.thread_id);
    if (group) group.push(row);
    else groups.set(row.thread_id, [row]);
  }
  return groups;
}

export function decode(data: Dataset) {
  const [head] = data.journal_head;
  const [deck] = data.practice_session;
  const reading: State['reading'] = {
    bookmarkedAt: {},
    positions: {},
    finished: {},
    ...(head.had_sittings && { sittingStarts: {} }),
    imports: data.documents.map(({ id, title, body }) => ({ id, title, ...body })),
    annotations: data.annotations.map(({ id, document_id, body }) => ({ id, documentId: document_id, ...body })),
  };
  for (const p of data.reading_progress) {
    if (p.bookmark !== null) reading.bookmarkedAt[p.document_id] = p.bookmark;
    if (p.paragraph !== null) reading.positions[p.document_id] = p.paragraph;
    if (p.finished) reading.finished[p.document_id] = true;
    if (p.has_start) reading.sittingStarts![p.document_id] = p.sitting_start;
  }
  const turns = byThread(data.turns);
  const messages = byThread(data.margin_messages);
  const state: State = {
    activeThreadId: head.active_thread,
    settings: { ...head.preferences },
    board: head.board,
    reading,
    saved: data.saved_items.map(({ body, ...item }) => ({ ...item, ...body })),
    wordIntakes: data.word_intakes.map(({ id, status, body }) => ({ id, status, ...body })),
    tutor: data.tutor_messages.map(({ message_id, role, content, body }) => ({
      ...(message_id !== null && { id: message_id }),
      role,
      text: content,
      ...body,
    })),
    activity: data.observations.map((row) => row.body),
    ...(head.had_learning && { learning: data.legacy_learning.map((row) => row.body) }),
    threads: data.threads.map(({ id, title, body }) => ({
      id,
      title,
      ...body,
      turns: (turns.get(id) ?? []).map(({ id, role, content, body }) => ({ id, role, text: content, ...body })),
    })),
    annotationThreads: data.margin_threads.map(({ id, anchor, body }) => ({
      id,
      anchor,
      ...body,
      messages: (messages.get(id) ?? []).map(({ role, content, body }) => ({ role, text: content, ...body })),
    })),
    reflections: data.reflections.map(({ id, thread_id, body }) => ({ id, threadId: thread_id, ...body })),
    notice: deck.notice,
    practice: {
      mode: deck.mode,
      index: deck.cursor_index,
      ...deck.body,
      cards: data.practice_cards.filter((c) => c.queue === 'deck').map((c) => c.body),
    },
    pending: data.practice_cards.filter((c) => c.queue === 'pending').map((c) => c.body),
    practiceTime: data.practice_credits.map(({ at, session_id, seconds }) => ({
      at,
      seconds,
      ...(session_id !== null && { sessionId: session_id }),
    })),
    attempts: data.practice_attempts.map(({ id, card, answer, result, body }) => ({
      id,
      card,
      answer,
      result,
      ...body,
    })),
  };
  // Earlier hosted imports wrote the retired preference into the journal head.
  discardOldPictures(state);
  const records = Object.fromEntries(recordNames.map((name) => [name, data[name]])) as Omit<Records, 'curation_worker'>;
  const db = new Unit(state, { ...records, curation_worker: [worker(head.compared)] });
  db.highWater = head.high_water;
  db.journalRevision = Number(head.revision);
  db.practiceRevision = Number(head.practice_revision);
  if (data.catalog.length || data.catalog_receipts.length)
    db.catalog = {
      version: 1,
      entries: data.catalog.map(({ word_id, body }) => ({ wordId: word_id, ...body })),
      receipts: data.catalog_receipts.map(({ decision_id, body }) => ({ decisionId: decision_id, ...body })),
    };
  for (const { id, body, feedback } of data.lookups) db.lookups.set(id, { id, ...body, feedback });
  for (const { token, created_at, body } of data.reading_previews)
    db.previews.set(token, { created_at, body: JSON.stringify(body) });
  return db;
}
