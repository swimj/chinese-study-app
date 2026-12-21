import type { PoolClient } from 'pg';
import type { MediaAnchor } from '../../media/model.ts';
import { compareRows, type Area } from './area.ts';
import { boardState, mediaDecision, mediaItem, mediaJob, settings, wordIntake } from './records.ts';

export const boardTables = ['board_groups','hidden_items','word_intakes','intake_pieces',
  'media','media_decisions','media_work'] as const;

// Only fixed table names enter SQL. Load complete rows, then read every
// column back independently, including nullable links and ordered arrays.
function relation<Row extends object>(table: typeof boardTables[number], rows: Row[], key: (row: Row) => string) {
  return {
    async load(db: PoolClient, owner: string) {
      await db.query(`insert into journal.${table}
        select * from jsonb_populate_recordset(null::journal.${table}, $1::jsonb)`,
      [JSON.stringify(rows.map(row => ({ ...row, learner_id: owner })))]);
    },
    async compare(db: PoolClient, owner: string) {
      const actual = await db.query<{ value: Row }>(
        `select to_jsonb(t) - 'learner_id' as value from journal.${table} t where learner_id=$1`, [owner]);
      compareRows(rows, actual.rows.map(r => r.value), key);
    },
  };
}

export const board: Area = ({ state, rows }, id) => {
  const { pictures } = settings.parse(state.settings);
  const { archivedGroups, deletedGroups, deletedPieces } = boardState.parse(state.board);
  function groups(keys: string[], disposition: string) {
    return keys.map((key, position) => {
      const kind = key.slice(0, 4);
      if (key[4] !== ':' || (kind !== 'chat' && kind !== 'read')) throw new Error('Unknown board group');
      return { group_id: id(kind === 'chat' ? 'thread' : 'reading', key.slice(5)), kind, disposition, position };
    });
  }
  const hidden = deletedPieces.flatMap(({ kind, pieceId, actionId }, position) => {
    if (kind === 'saved') return []; // Foundation retains these on the pieces themselves.
    const target = kind === 'line' ? 'turn' : kind === 'observation' ? 'tutor' : kind;
    return [{ target_id: id(target, pieceId), kind, position, action_id: actionId ? id('action', actionId) : null }];
  });

  const receipts = new Set(rows.receipts.map(row => row.id));
  const intakes = state.wordIntakes.map(item => wordIntake.parse(item));
  const requests = intakes.map((item, position) => {
    const { id: key, requestId, firstClarificationId, externalNoteId, savedIds, status, ...content } = item;
    return { intake_id: id('intake', key), position,
      initial_action_id: receipts.has(key) ? id('action', key) : null, request_id: id('request', requestId),
      first_clarification_id: firstClarificationId ? id('request', firstClarificationId) : null,
      external_note_id: externalNoteId ? id('piece', externalNoteId) : null, status, content };
  });
  const results = intakes.flatMap(item => (item.savedIds ?? []).map((key, position) => ({
    intake_id: id('intake', item.id), position, piece_id: id('piece', key),
  })));

  function target(anchor: MediaAnchor) {
    return { anchor_kind: anchor.kind, anchor_id: id(anchor.kind === 'word' ? 'piece' : anchor.kind, anchor.id) };
  }
  const media = state.media.map((item, position) => {
    const { id: key, anchor, caption, credit, license, reactions, source: { pageUrl, ...source }, ...content } = mediaItem.parse(item);
    return { media_id: id('media', key), position, ...target(anchor), caption, page_url: pageUrl,
      credit: credit ?? null, license: license ?? null, reactions, content: { ...content, source } };
  });
  const decisions = state.mediaDecisions.map((item, position) => {
    const { anchor, mediaId, ...content } = mediaDecision.parse(item);
    return { position, ...target(anchor), media_id: mediaId ? id('media', mediaId) : null, content };
  });
  const work = state.mediaJobs.map((item, position) => {
    const { id: key, anchor, status, ...content } = mediaJob.parse(item);
    return { work_id: id('mediaJob', key), position, ...target(anchor), status, content };
  });

  const tables = [
    relation('board_groups', [...groups(archivedGroups, 'archived'), ...groups(deletedGroups, 'deleted')], r => r.group_id),
    relation('hidden_items', hidden, r => r.target_id),
    relation('word_intakes', requests, r => r.intake_id),
    relation('intake_pieces', results, r => r.intake_id + ':' + r.position),
    relation('media', media, r => r.media_id),
    relation('media_decisions', decisions, r => String(r.position)),
    relation('media_work', work, r => r.work_id),
  ];
  return {
    loaded: { archivedGroups: archivedGroups.length, deletedGroups: deletedGroups.length, hiddenItems: hidden.length,
      intakes: intakes.length, intakePieces: results.length, media: media.length, mediaDecisions: decisions.length,
      mediaJobs: work.length, pictures: 1 },
    unknown: { missingItemActions: hidden.filter(row => !row.action_id).length },
    async load(db, owner) {
      await db.query('update journal.settings set pictures=$2 where learner_id=$1', [owner, pictures]);
      for (const table of tables) await table.load(db, owner);
    },
    async compare(db, owner) {
      const actual = await db.query('select pictures from journal.settings where learner_id=$1', [owner]);
      compareRows([{ pictures }], actual.rows, r => r.pictures);
      for (const table of tables) await table.compare(db, owner);
    },
  };
};
