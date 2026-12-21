import { z } from 'zod';
import type { RecordedEvent } from '../../record.ts';
import { hiddenByGroup } from './visibility.ts';
import { originalContext, savedItem } from './records.ts';
import { sha256 } from '../source/manifest.ts';
import { compareRows, type Area, type Resolve } from './area.ts';

export function instant(value?: string | null) {
  if (value == null) return null;
  // Local instants have at most millisecond precision. Don't silently round.
  z.iso.datetime({ offset: true }).parse(value);
  if (/\.\d{4}/.test(value)) throw new Error('Unsupported time precision');
  return new Date(value);
}

// Reading references can address the document, a passage or an annotation.
export function mapReference(ref: NonNullable<z.infer<typeof savedItem>['reference']>, id: Resolve) {
  const [document, paragraph, annotation] = ref.id.split('/');
  return { ...ref, id: id(ref.kind, ref.id), available: ref.kind === 'reflection' || (ref.kind === 'reading' && !annotation),
    ...(ref.threadId && { threadId: id('thread', ref.threadId) }),
    ...(ref.kind === 'reading' && {
      documentId: id('reading', document),
      ...(paragraph && { paragraphId: id('paragraph', document + '/' + paragraph) }),
      ...(annotation && { annotationId: id('annotation', annotation) }),
    }),
  };
}

export const foundation: Area = (source, id) => {
  const { state, rows, events } = source;
  const zone = source.manifest.timeZone;
  const images = new Map<string, Buffer>();
  function attachment(key?: string) {
    if (key === undefined) return null;
    const bytes = source.sidecars.attachments.get(key);
    if (!bytes) throw new Error('Missing image');
    const mapped = id('attachment', key);
    images.set(mapped, bytes);
    return mapped;
  }

  // Use one byte store and comparison for all areas, including images
  // which never produced a saved piece.
  for (const message of state.tutor) attachment(message.attachmentId);
  for (const thread of state.threads) for (const turn of thread.turns) attachment(turn.attachmentId);

  // Only explicit saved-piece links establish an original. In particular
  // neither a Tutor-generated title nor "Photo" is the learner's input.
  const captures = new Map<string, RecordedEvent>();
  const items = state.saved.map(item => savedItem.parse(item));
  const saved = new Set(items.map(item => item.id));
  for (const event of events) {
    if (!(event.kind === 'capture' && event.surface === 'home' || event.kind === 'externalLearningMoment')) continue;
    if (!event.ref || !saved.has(event.ref)) continue;
    if (captures.has(event.ref)) throw new Error('Ambiguous original');
    captures.set(event.ref, event);
  }

  const receipts = new Map(rows.receipts.map(r => [r.id, r]));
  type Action = { kind: string; recorded_at: Date | null; pieces: Set<string> };
  const linked = new Map<string, Action>();
  const missing = new Set<string>();
  function link(request: string, kind: string, piece?: string, at?: string | null) {
    if (!receipts.has(request)) {
      missing.add(request);
      return null;
    }
    const action = linked.get(request) ?? { kind, recorded_at: instant(at), pieces: new Set<string>() };
    if (action.kind !== kind) throw new Error('Conflicting action types');
    if (piece) action.pieces.add(piece);
    linked.set(request, action);
    return id('action', request);
  }

  const missingDeletion = new Map<string, string>();
  const hidden = new Map<string, { hidden_order: number; hidden_by: string | null }>();
  for (const [i, entry] of state.board.deletedPieces.entries()) {
    if (entry.kind !== 'saved') {
      if (entry.actionId) link(entry.actionId, 'deletePiece');
      continue;
    }
    if (hidden.has(entry.pieceId)) throw new Error('Duplicate hidden piece');
    const hidden_by = entry.actionId ? link(entry.actionId, 'deletePiece', entry.pieceId) : null;
    if (!hidden_by && entry.actionId) missingDeletion.set(entry.pieceId, id('action', entry.actionId));
    hidden.set(entry.pieceId, { hidden_order: i, hidden_by });
  }
  for (const { action_id } of rows.reading_import_receipts) link(action_id, 'importReading');
  const wordTimes = new Map(events.filter(e => e.kind === 'addWord').map(e => [e.id, e.at]));
  for (const intake of state.wordIntakes) {
    // Preserve actual receipts even before a result exists. An external
    // review can also create an intake without a learner request.
    for (const key of new Set([intake.id, intake.requestId, intake.firstClarificationId])) {
      if (!key || !receipts.has(key)) continue;
      link(key, 'wordIntake', undefined, wordTimes.get(key));
      for (const piece of intake.savedIds ?? []) link(key, 'wordIntake', piece);
    }
  }

  const originals = [...captures].map(([piece, event]) => {
    link(event.id, event.kind, piece, event.at);
    const { attachmentId, ...context } = originalContext.parse(event.context);
    return { original_id: id('original', event.id), note: event.text, attachment_id: attachment(attachmentId),
      capture: { kind: event.kind, surface: event.surface, context, seq: event.seq } };
  });
  const grouped = hiddenByGroup(state);
  const pieces = items.map((item, saved_order) => {
    const { id: key, savedAt, attachmentId, reference, triage, ...display } = item;
    const event = captures.get(key);
    const saved = {
      ...display,
      ...(missingDeletion.has(key) && { missingDeletion: missingDeletion.get(key) }),
      ...(reference && { reference: mapReference(reference, id) }),
      ...(triage && { triage: triage.status === 'done' ? { ...triage, words: triage.words.map(word =>
        ({ ...word, intakeId: id('intake', word.intakeId) })) } : triage.status === 'pending'
        ? { status: triage.status, requestId: id('request', triage.requestId) } : triage }),
    };
    if (triage?.status === 'pending' && triage.requestId !== event?.id) link(triage.requestId, 'externalReview', key);
    return { piece_id: id('piece', key), original_id: event ? id('original', event.id) : null,
      saved, saved_order, group_hidden: grouped.has(key), saved_at: instant(savedAt), saved_attachment: attachment(attachmentId),
      ...(hidden.get(key) ?? { hidden_order: null, hidden_by: null }) };
  });
  const encounters = items.map(item => ({
    encounter_id: id('encounter', item.id), piece_id: id('piece', item.id),
    occurred_at: instant(captures.get(item.id)?.at),
  }));
  const requests = rows.receipts.filter(row => linked.has(row.id)).map(row => {
    const action = linked.get(row.id)!;
    const action_id = id('action', row.id);
    return {
      action: { action_id, kind: action.kind, recorded_at: action.recorded_at, recorded_order: row.rowid },
      receipt: { action_id, request_id: id('request', row.id),
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/).parse(row.fingerprint), fingerprint_format: 'local-action-json-v1' },
      edges: [...action.pieces].map(key => ({ action_id, encounter_id: id('encounter', key) })),
    };
  });
  const edges = requests.flatMap(r => r.edges);
  const linkedEncounters = new Set(edges.map(e => e.encounter_id));

  return {
    loaded: { settings: 1, attachments: images.size, originals: originals.length, saved: pieces.length,
      hiddenPieces: hidden.size, hiddenByGroup: grouped.size, encounters: encounters.length, actions: requests.length,
      receipts: requests.length, actionEncounters: edges.length },
    unknown: { missingDeletionActions: [...hidden.values()].filter(h => !h.hidden_by).length,
      missingOriginals: pieces.length - originals.length, missingReceipts: missing.size,
      unlinkedEncounters: encounters.filter(e => !linkedEncounters.has(e.encounter_id)).length,
      savedTimes: pieces.filter(p => !p.saved_at).length, encounterTimes: encounters.filter(e => !e.occurred_at).length,
      actionTimes: requests.filter(r => !r.action.recorded_at).length },
    async load(db, owner) {
      await db.query('update journal.settings set time_zone=$2 where learner_id=$1', [owner, zone]);
      for (const [key, bytes] of images) {
        await db.query('insert into journal.attachments(learner_id,attachment_id,bytes) values ($1,$2,$3)', [owner,key,bytes]);
      }
      for (const o of originals) {
        await db.query('insert into journal.originals values ($1,$2,$3,$4,$5)',
          [owner,o.original_id,o.note,o.attachment_id,o.capture]);
      }
      for (const { action: a, receipt: r } of requests) {
        await db.query('insert into journal.actions values ($1,$2,$3,$4,$5)',
          [owner,a.action_id,a.kind,a.recorded_at,a.recorded_order]);
        await db.query("insert into journal.receipts values ($1,$2,$3,decode($4,'hex'),$5)",
          [owner,r.request_id,r.action_id,r.fingerprint,r.fingerprint_format]);
      }
      for (const p of pieces) {
        await db.query(`insert into journal.pieces(learner_id,piece_id,original_id,saved,saved_order,saved_at,
          saved_attachment,hidden_order,hidden_by,group_hidden) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [owner,p.piece_id,p.original_id,p.saved,p.saved_order,p.saved_at,p.saved_attachment,p.hidden_order,p.hidden_by,p.group_hidden]);
      }
      for (const e of encounters) {
        await db.query('insert into journal.encounters values ($1,$2,$3,$4)', [owner,e.encounter_id,e.piece_id,e.occurred_at]);
      }
      for (const e of edges) {
        await db.query('insert into journal.action_encounters values ($1,$2,$3)', [owner,e.action_id,e.encounter_id]);
      }
    },
    async compare(db, owner) {
      // The driver rounds timestamps to milliseconds. Reject finer values
      // before comparing Date objects so even a one-microsecond edit fails.
      const precision = await db.query(`
        select from journal.actions where learner_id=$1 and recorded_at <> date_trunc('milliseconds', recorded_at)
        union all select from journal.pieces where learner_id=$1 and saved_at <> date_trunc('milliseconds', saved_at)
        union all select from journal.encounters where learner_id=$1 and occurred_at <> date_trunc('milliseconds', occurred_at)
        limit 1`, [owner]);
      if (precision.rowCount) throw new Error('Comparison failed');
      const read = async (columns: string, table: string) =>
        (await db.query(`select ${columns} from journal.${table} where learner_id=$1`, [owner])).rows;
      compareRows([{ time_zone: zone }], await read('time_zone', 'settings'), r => r.time_zone);
      compareRows([...images].map(([attachment_id, bytes]) => ({
        attachment_id, digest: sha256(bytes), media_type: 'image/jpeg', size_bytes: bytes.length,
      })), await read("attachment_id,encode(sha256(bytes),'hex') as digest,media_type,size_bytes", 'attachments'), r => r.attachment_id);
      compareRows(originals, await read('original_id,note,attachment_id,capture', 'originals'), r => r.original_id);
      compareRows(pieces, await read('piece_id,original_id,saved,saved_order,saved_at,saved_attachment,hidden_order,hidden_by,group_hidden',
        'pieces'), r => r.piece_id);
      compareRows(encounters, await read('encounter_id,piece_id,occurred_at', 'encounters'), r => r.encounter_id);
      compareRows(requests.map(r => r.action), await read('action_id,kind,recorded_at,recorded_order::float8', 'actions'),
        r => r.action_id);
      compareRows(requests.map(r => r.receipt), await read(
        "action_id,request_id,encode(fingerprint,'hex') as fingerprint,fingerprint_format", 'receipts'), r => r.request_id);
      compareRows(edges, await read('action_id,encounter_id', 'action_encounters'), r => r.action_id + r.encounter_id);
    },
  };
};
