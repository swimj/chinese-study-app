import type { PoolClient } from 'pg';
import { snapshotDigest } from '../storage/url-import.ts';
import { messageFingerprint } from '../storage/replies.ts';
import { fingerprint } from '../capture.ts';
import { hostedId } from '../import/area.ts';
import { RecoveryError } from './archive.ts';
import { checkCatalog } from './catalog.ts';

// A validated FK says nothing about whether a damaged copy still satisfies
// it. Revisit every row, including unbound, disabled and orphaned learners.
// Run only as the offline administrator after matching the catalog.
export async function integrity(db: PoolClient) {
  await checkCatalog(db);
  async function reject(query: string, message: string) {
    if ((await db.query('select exists (' + query + ') as broken')).rows[0].broken) throw new RecoveryError(message);
  }
  const constraints = await db.query<{ probe: string }>(`
    select case when contype = 'c' then format('select from %s where not (%s)',
        conrelid::regclass, pg_get_expr(conbin,conrelid))
      else format('select from %s a where %s and not exists (select from %s b where %s)',
        conrelid::regclass, keys.present, confrelid::regclass, keys.matches) end as probe
    from pg_constraint k
    left join lateral (
      select string_agg(format('a.%I is not null', a.attname),' and ') as present,
        string_agg(format('a.%I = b.%I', a.attname,b.attname),' and ') as matches
      from unnest(k.conkey, k.confkey) pair(src,dst)
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = src
      join pg_attribute b on b.attrelid = k.confrelid and b.attnum = dst
    ) keys on true
    where connamespace in ('control'::regnamespace,'journal'::regnamespace) and contype in ('f','c')`);
  for (const { probe } of constraints.rows) await reject(probe, 'Broken link or check constraint');

  await reject(`select from journal.attachments where digest is distinct from sha256(bytes)
    or size_bytes is distinct from octet_length(bytes)`, 'Screenshot digest or length mismatch');
  await reject(`select from control.learners left join journal.settings using (learner_id) where time_zone is null
    union all select from journal.originals left join journal.pieces using (learner_id,original_id) where piece_id is null
    union all select from journal.pieces left join journal.encounters using (learner_id,piece_id)
      group by learner_id,piece_id having count(encounter_id) <> 1
    union all select from journal.attachments a where not exists (select from journal.originals o
      where o.learner_id=a.learner_id and o.attachment_id=a.attachment_id)
      and not exists (select from journal.pieces p where p.learner_id=a.learner_id and p.saved_attachment=a.attachment_id)
      and not exists (select from journal.turns t where t.learner_id=a.learner_id and t.attachment_id=a.attachment_id)
      and not exists (select from journal.tutor_messages m where m.learner_id=a.learner_id and m.attachment_id=a.attachment_id)`,
    'Missing learner settings or broken original, piece or screenshot link');
  // Board imports can represent a request before it has saved results,
  // or a deletion whose target is not a saved piece.
  await reject(`select from journal.actions a left join journal.receipts r using (learner_id, action_id)
    left join journal.reading_imports ri using (learner_id, action_id)
    left join journal.readings rd on rd.learner_id=a.learner_id and rd.document_id=ri.document_id
    left join journal.action_encounters e using (learner_id, action_id)
    left join journal.jobs j on j.learner_id=a.learner_id and j.action_id=a.action_id
      and j.encounter_id=e.encounter_id and j.kind='interpret'
    where r.request_id is null or octet_length(r.fingerprint) <> 32
      or (r.fingerprint_format='hosted-chat-v1') <> (a.kind in ('quickStart','quickSend','tutorAsk'))
      or (a.kind='importReading') <> (ri.document_id is not null)
      or (r.fingerprint_format='hosted-url-v1' and (a.kind<>'importReading'
        or rd.import_method not in ('url','paste') or r.fingerprint<>sha256(convert_to(rd.source_url,'UTF8'))))
      or (r.fingerprint_format='local-action-json-v1' and ri.preview_id is not null)
      or ((r.fingerprint_format='hosted-chat-v1' or a.kind='importReading') and e.encounter_id is not null)
      or (a.kind='quickStart' and r.fingerprint <> sha256(convert_to('quickStart','UTF8')))
      or (a.kind in ('quickSend','tutorAsk') and not exists (select from journal.jobs q
        where q.learner_id=a.learner_id and q.action_id=a.action_id and q.kind='reply'))
      or (e.encounter_id is null and r.fingerprint_format <> 'hosted-chat-v1' and not (
        a.kind='importReading' or (a.kind='deletePiece' and exists (select from journal.hidden_items h
          where h.learner_id=a.learner_id and h.action_id=a.action_id))
        or (a.kind='wordIntake' and exists (select from journal.word_intakes w
          where w.learner_id=a.learner_id and (w.initial_action_id=a.action_id
            or w.request_id::text=r.request_id or w.first_clarification_id::text=r.request_id)
            and not exists (select from journal.intake_pieces p
              where p.learner_id=w.learner_id and p.intake_id=w.intake_id)))))
      or (r.fingerprint_format='hosted-capture-v1' and (a.kind <> 'capture' or j.job_id is null))
      or (r.fingerprint_format='local-action-json-v1' and (j.job_id is not null or not exists
        (select from journal.import_ids m where m.learner_id=a.learner_id and m.kind='request'
          and m.hosted_id::text=r.request_id)))`, 'Missing or inconsistent action receipt');
  await reject(`select from journal.jobs j left join journal.interpretations i using (learner_id, job_id)
    left join journal.lookups l using (learner_id, job_id)
    left join journal.growth g using (learner_id, lookup_id)
    left join journal.wrong_flags f using (learner_id, lookup_id)
    left join lateral (select count(*) as n, max(attempt) as last from journal.trace t
      where t.learner_id=j.learner_id and t.job_id=j.job_id and t.event='published') t on true
    where (j.kind='grow') <> (l.lookup_id is not null)
       or (j.status='done' and j.kind='grow') <> (g.lookup_id is not null)
       or (j.status='done' and j.kind='interpret') <> (i.job_id is not null)
       or (f.flag_id is not null and j.status in ('queued','running'))
       or t.n <> (j.status='done')::int or t.last <> j.attempts`, 'Job, lookup or publication receipt mismatch');

  // An empty quick chat may have been closed and removed. Sends still
  // need their immutable parent, matching receipt and exactly one result if done.
  await db.query(`declare replies no scroll cursor for
    select a.kind, r.fingerprint, j.version, t.thread_id, m.piece_id, coalesce(t.body,m.body) as body,
      j.status='done' as done, coalesce(q.role,u.role) as answer
    from journal.jobs j join journal.actions a using (learner_id,action_id)
    join journal.receipts r using (learner_id,action_id)
    left join journal.turns t on t.learner_id=j.learner_id and t.message_id=j.quick_turn and t.role='user'
    left join journal.tutor_messages m on m.learner_id=j.learner_id and m.message_id=j.tutor_question and m.role='user'
    left join journal.turns q on q.learner_id=j.learner_id and q.reply_to=j.quick_turn
    left join journal.tutor_messages u on u.learner_id=j.learner_id and u.reply_to=j.tutor_question and u.piece_id=m.piece_id
    where j.kind='reply'`);
  for (;;) {
    const { rows } = await db.query('fetch 100 from replies');
    if (!rows.length) break;
    for (const row of rows) {
      const target = row.kind === 'quickSend' && row.thread_id ? { kind: 'quick' as const, threadId: row.thread_id }
        : row.kind === 'tutorAsk' && row.piece_id ? { kind: 'tutor' as const, pieceId: row.piece_id } : null;
      if (!target || row.answer !== (row.done ? 'assistant' : null) ||
          !messageFingerprint(target,row.version-1,row.body).equals(row.fingerprint)) {
        throw new RecoveryError('Broken reply link or fingerprint');
      }
    }
  }
  await db.query('close replies');

  await reject(`select from journal.growth g join journal.lookups l using (learner_id,lookup_id)
    join journal.growth root on root.learner_id=g.learner_id and root.lookup_id=g.sense_id
    join journal.lookups origin on origin.learner_id=root.learner_id and origin.lookup_id=root.lookup_id
    where root.sense_id <> root.lookup_id or root.label <> g.label or origin.word <> l.word
      or origin.pinyin <> l.pinyin or origin.decision_order > l.decision_order`, 'Broken growth receipt');
  await db.query(`declare spans no scroll cursor for
    select l.word,l.span_start,l.span_end,o.note from journal.lookups l
    join journal.encounters using (learner_id,encounter_id) join journal.pieces using (learner_id,piece_id)
    left join journal.originals o using (learner_id,original_id)`);
  for (;;) {
    const { rows } = await db.query('fetch 100 from spans');
    if (!rows.length) break;
    for (const row of rows) {
      // Reader offsets count UTF-16 code units, unlike PostgreSQL substring.
      if (!row.note || row.span_end > row.note.length || row.note.slice(row.span_start,row.span_end) !== row.word) {
        throw new RecoveryError('Broken lookup source span');
      }
    }
  }
  await db.query('close spans');

  // Bound memory when the journal contains large JPEGs.
  await db.query(`declare originals no scroll cursor for
    select r.fingerprint,o.note,a.bytes as jpeg, p.saved, j.job_id
    from journal.encounters e join journal.pieces p using (learner_id,piece_id)
    left join journal.jobs j on j.learner_id=e.learner_id and j.encounter_id=e.encounter_id and j.kind='interpret'
    left join journal.receipts r on r.learner_id=e.learner_id and r.action_id=j.action_id
    left join journal.originals o on o.learner_id=p.learner_id and o.original_id=p.original_id
    left join journal.attachments a on a.learner_id=o.learner_id and a.attachment_id=o.attachment_id`);
  for (;;) {
    const { rows } = await db.query('fetch 16 from originals');
    if (!rows.length) break;
    for (const row of rows) {
      if (row.saved === null ? !row.job_id || !fingerprint({ note: row.note, jpeg: row.jpeg }).equals(row.fingerprint)
        : row.job_id !== null) throw new RecoveryError('Capture fingerprint or original link mismatch');
    }
  }
  await db.query('close originals');
  // Progress may have moved since import. Verify its anchors and the
  // immutable snapshot counts without requiring the original bookmark.
  await reject(`select from journal.readings d
    left join journal.reading_progress p using (learner_id,document_id)
    left join journal.import_ids m on m.learner_id=d.learner_id and m.hosted_id=d.document_id and m.kind='reading'
    where p.document_id is null or (m.hosted_id is null) <> (d.snapshot_digest is not null)
      or (d.snapshot_digest is not null and not exists (
        select from journal.reading_imports i join journal.receipts using (learner_id,action_id)
        where i.learner_id=d.learner_id and i.document_id=d.document_id and fingerprint_format='hosted-url-v1'))
      or not exists (
      select from journal.reading_paragraphs b where b.learner_id=d.learner_id and b.document_id=d.document_id
      having count(*)=max(b.position)+1)
    union all select from journal.reading_paragraphs b join journal.readings d using (learner_id,document_id)
    where d.snapshot_digest is null and not exists (
      select from journal.import_ids m where m.learner_id=b.learner_id and m.hosted_id=b.paragraph_id
        and m.kind='paragraph')`, 'Broken reading snapshot or progress');
  await db.query(`declare snapshots no scroll cursor for
    select d.title,d.source_url,d.kind,d.snapshot_digest,
      (select json_agg(json_build_object('id',paragraph_id,'text',body,'heading',heading,'through',through_chars)
        order by position) from journal.reading_paragraphs b
        where b.learner_id=d.learner_id and b.document_id=d.document_id) as blocks
    from journal.readings d where d.snapshot_digest is not null`);
  for (;;) {
    const { rows } = await db.query('fetch 16 from snapshots');
    if (!rows.length) break;
    for (const row of rows) {
      if (!snapshotDigest(row.title,row.source_url,row.kind,row.blocks).equals(row.snapshot_digest)) {
        throw new RecoveryError('Broken reading snapshot digest');
      }
    }
  }
  await db.query('close snapshots');
  await reject(`select from journal.import_ids m left join journal.imports i using (learner_id)
    where i.manifest_digest is null or i.manifest_digest !~ '^[0-9a-f]{64}$'
    union all select from journal.imports i where converter not in ('board-v2','conversations-v3','readings-v4')
      or (converter='readings-v4' and (
        (report #>> '{readings,readingImports}')::int is distinct from
          (select count(*) from journal.readings where learner_id=i.learner_id and import_method<>'builtin' and snapshot_digest is null)
        or (report #>> '{readings,builtins}')::int is distinct from
          (select count(*) from journal.readings where learner_id=i.learner_id and import_method='builtin')
        or (report #>> '{readings,readingBlocks}')::int is distinct from
          (select count(*) from journal.reading_paragraphs join journal.readings using (learner_id,document_id)
            where learner_id=i.learner_id and import_method<>'builtin' and snapshot_digest is null)
        or (report #>> '{readings,readingReceipts}')::int is distinct from
          (select count(*) from journal.reading_imports join journal.receipts using (learner_id,action_id)
            where learner_id=i.learner_id and fingerprint_format='local-action-json-v1')))
      or (converter in ('conversations-v3','readings-v4') and (
        (report #>> '{conversations,reflections}')::int is distinct from
          (select count(*) from journal.reflections where learner_id=i.learner_id)
        or (report #>> '{conversations,takeaways}')::int is distinct from
          (select count(*) from journal.takeaways where learner_id=i.learner_id)
        or (report #>> '{conversations,tutorMessages}')::int is distinct from
          (select count(*) from journal.tutor_messages where learner_id=i.learner_id and piece_id is null)
        or (report #>> '{conversations,turns}')::int is distinct from
          (select count(*) from journal.turns t join journal.import_ids m
            on m.learner_id=t.learner_id and m.hosted_id=t.message_id and m.kind='turn'
            where t.learner_id=i.learner_id)))
      or report->'board' is distinct from jsonb_build_object(
        'archivedGroups', (select count(*) from journal.board_groups where learner_id=i.learner_id and disposition='archived'),
        'deletedGroups', (select count(*) from journal.board_groups where learner_id=i.learner_id and disposition='deleted'),
        'hiddenItems', (select count(*) from journal.hidden_items where learner_id=i.learner_id),
        'intakes', (select count(*) from journal.word_intakes where learner_id=i.learner_id),
        'intakePieces', (select count(*) from journal.intake_pieces where learner_id=i.learner_id),
        'media', (select count(*) from journal.media where learner_id=i.learner_id),
        'mediaDecisions', (select count(*) from journal.media_decisions where learner_id=i.learner_id),
        'mediaJobs', (select count(*) from journal.media_work where learner_id=i.learner_id),
        'pictures', 1)
      or (report #>> '{foundation,receipts}')::int is distinct from
        (select count(*) from journal.receipts r where r.learner_id=i.learner_id
          and fingerprint_format='local-action-json-v1')`, 'Invalid import receipt');
  for (const row of (await db.query('select * from journal.import_ids')).rows) {
    if (hostedId(row.learner_id, row.kind, row.source_id) !== row.hosted_id) throw new RecoveryError('Invalid import mapping');
  }
  return (await db.query(`select kind,count(*)::int as count from journal.jobs
    where status in ('queued','running') group by kind order by kind`)).rows;
}
