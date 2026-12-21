import { readingDocuments } from '../../reading.ts';
import { compareRows, relation, type Area } from './area.ts';
import { instant, mapReference } from './foundation.ts';
import { conversationState } from './records.ts';

export const conversationTables = ['threads','active_thread','reflections','tutor_messages','turns','takeaways'] as const;

export const conversations: Area = ({ state }, id) => {
  const { threads, activeThreadId, reflections, tutor } = conversationState.parse(state);
  const readings = new Set(state.reading.imports.map(doc => doc.id));
  // Local Talk stores a whole built-in as title + all paragraphs. Only
  // an exact snapshot identifies one. Titles and excerpts alone are ambiguous.
  const builtinSources = new Map(readingDocuments.map(doc => [
    [doc.title, ...doc.paragraphs.map(p => p.text)].join('\n'), doc.id,
  ]));
  const chats = threads.map((t, position) => {
    const key = t.source && (readings.has(t.source) ? t.source : builtinSources.get(t.source));
    const reading = key ? id('reading', key) : null;
    return { thread_id: id('thread', t.id), position, title: t.title, source: reading ? null : t.source ?? null,
      reading_id: reading, quick_chat_at: instant(t.quickChatAt), hidden_from_bar: !!t.hiddenFromBar };
  });
  function message(m: Omit<typeof tutor[number], 'id'>, position: number) {
    const { role, text, kind, attachmentId, wordIntakeId, wordRequestId, lookingInto,
      captureOriginId, captureQuestionId, reference, ...details } = m;
    const mapped = reference && mapReference(reference, id);
    const { id: target, threadId, ...excerpt } = mapped ?? {};
    return {
      position, reply_to: null, role, body: text, kind: kind ?? null,
      attachment_id: attachmentId ? id('attachment', attachmentId) : null,
      intake_id: wordIntakeId ? id('intake', wordIntakeId) : null,
      request_id: wordRequestId ? id('request', wordRequestId) : null,
      looking_into: lookingInto ? id('intake', lookingInto) : null,
      capture_origin_id: captureOriginId ? id('tutor', captureOriginId) : null,
      capture_question_id: captureQuestionId ? id('tutor', captureQuestionId) : null,
      reference_thread_id: threadId ?? null,
      reflection_id: mapped?.kind === 'reflection' ? target : null,
      deferred_id: mapped && mapped.kind !== 'reflection' ? target : null,
      reading_id: mapped?.documentId ?? null, paragraph_id: mapped?.paragraphId ?? null,
      content: { ...details, ...(mapped && { reference: excerpt }) },
    };
  }
  const messages = tutor.map(({ id: key, ...m }, i) => ({
    piece_id: null, message_id: key ? id('tutor', key) : null, ...message(m, i),
  }));
  const turns = threads.flatMap((t, index) => t.turns.map(({ id: key, ...m }, i) => {
    const chat = chats[index];
    // Chat about an imported document can repeat its key as the turn
    // source. Leave free-form sources and built-in excerpts alone.
    if (chat.reading_id && m.source && readings.has(m.source) && m.source === t.source) m.source = chat.reading_id;
    return { thread_id: chat.thread_id, message_id: id('turn', key), ...message(m, i) };
  }));
  const summaries = reflections.map((r, position) => ({
    reflection_id: id('reflection', r.id), thread_id: id('thread', r.threadId), position,
    overview: r.overview, end_position: r.end,
  }));
  const takeaways = reflections.flatMap(r => r.takeaways.map((t, position) => ({
    reflection_id: id('reflection', r.id), position, thread_id: id('thread', r.threadId),
    turn_id: id('turn', t.messageId), annotation_id: id('annotation', t.annotationId), quote: t.quote, body: t.text,
  })));
  const tables = [
    relation('active_thread', [{ thread_id: id('thread', activeThreadId) }], r => r.thread_id),
    relation('reflections', summaries, r => r.reflection_id),
    relation('tutor_messages', messages, r => String(r.position)),
    relation('turns', turns, r => r.message_id),
    relation('takeaways', takeaways, r => r.reflection_id + ':' + r.position),
  ];
  const hidden = state.board.deletedPieces;
  return {
    loaded: { threads: chats.length, hiddenThreads: chats.filter(t => t.hidden_from_bar).length,
      quickChats: chats.filter(t => t.quick_chat_at).length, activeThread: 1,
      turns: turns.length, hiddenTurns: hidden.filter(p => p.kind === 'line').length,
      reflections: summaries.length, takeaways: takeaways.length, tutorMessages: messages.length,
      hiddenObservations: hidden.filter(p => p.kind === 'observation').length },
    unknown: { tutorMessageIds: messages.filter(m => !m.message_id).length },
    async load(db, owner) {
      for (const t of chats) {
        await db.query('insert into journal.threads values ($1,$2,$3,$4,$5,$6,$7,$8)',
          [owner,t.thread_id,t.position,t.title,t.source,t.reading_id,t.quick_chat_at,t.hidden_from_bar]);
      }
      for (const table of tables) await table.load(db, owner);
    },
    async compare(db, owner) {
      const actual = await db.query(`
        select thread_id,position,title,source,reading_id,quick_chat_at,hidden_from_bar,
          quick_chat_at is distinct from date_trunc('milliseconds', quick_chat_at) as submillisecond
        from journal.threads where learner_id=$1`, [owner]);
      compareRows(chats.map(t => ({ ...t, submillisecond: false })), actual.rows, r => r.thread_id);
      for (const table of tables) await table.compare(db, owner);
    },
  };
};
