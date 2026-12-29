import type { PoolClient } from 'pg';
import type { JournalWorkspace } from '../../src/storage/journal-storage.ts';
import { appendOnly, type Unit } from '../../src/storage/unit.ts';
import { decode, encode, fresh, type Dataset } from './journal.ts';
import { names, relations, type Relation } from './relations.ts';

// All identifiers below come from the closed schema, never from journal content.
// Postgres validates each batch against the destination composite type. Keep
// evidence JSON in its original representation when presenting it to the rules.
const quote = (key: string) => '"' + key + '"';
function readStatement(audit: boolean) {
  return (
    names
      .map((name) => {
        const { columns, serialized } = relations[name];
        const passes = !audit && name === 'curation_passes';
        const fields = passes ? 'id seq at day trigger failure review_cause' : columns;
        const json: readonly string[] = serialized;
        const select = fields
          .split(' ')
          .map((key) => (json.includes(key) ? `${quote(key)}::text as ${quote(key)}` : quote(key)));
        // Members include closed subjects. Only IDs in the frozen model
        // input were open. Leave the evidence and prompt in Postgres.
        if (passes) select.push(`case when seq=(select max(seq) from journal.curation_passes
          where learner_id=$1 and trigger<>'schedule') then json_build_object(
            'vacancies', input_json->'vacancies',
            'ids', array(select c->>'id' from json_array_elements(input_json->'candidates') c)
          ) end as "openList"`);
        // Retention can leave holes in the worker's positional sequence.
        const order = name === 'dev_notes' ? 'id as sequence' : 'sequence';
        return `select '${name}' as name, v.sequence, row_to_json(v) as value from
      (select ${order},${select.join()} from journal.${name} where learner_id=$1) v`;
      })
      .join(' union all ') + ' order by name, sequence'
  );
}
const workingRead = readStatement(false),
  auditRead = readStatement(true);
async function read(client: PoolClient, owner: string, audit: boolean) {
  const data = Object.fromEntries(names.map((name) => [name, []])) as unknown as Dataset;
  const result = await client.query<{ name: Relation; value: Record<string, unknown> }>(
    audit ? auditRead : workingRead,
    [owner],
  );
  for (const { name, value } of result.rows) {
    delete value.sequence;
    (data[name] as object[]).push(value);
  }
  return decode(data);
}

type Batch = { count: number; source?: object; rows: Map<string, string>; keys: Map<string, unknown[]> };
type Baseline = Map<Relation, Batch>;
function snapshot(unit: Unit, previous?: Baseline, loading = false) {
  const encoded = encode(unit);
  const result: Baseline = new Map();
  for (const name of names) {
    const prior = previous?.get(name);
    const source = name === 'practice_attempts' ? unit.attempts : undefined;
    if (prior && source && prior.source === source) {
      result.set(name, prior);
      continue;
    }
    const { keys } = relations[name];
    const collection: object[] =
      name in encoded ? encoded[name as keyof typeof encoded] : unit.rows[name as keyof typeof unit.rows];
    const batch: Batch = { count: collection.length, source, rows: new Map(), keys: new Map() };
    let sequence = appendOnly.has(name) ? (loading ? collection.length : (prior?.count ?? 0)) : 0;
    if (sequence > collection.length) throw new Error('Truncated evidence in ' + name);
    while (sequence < collection.length) {
      const value = collection[sequence];
      const row: Record<string, unknown> = { ...value, sequence: sequence++ };
      const parts = keys.map((key) => row[key]);
      const id = JSON.stringify(parts);
      if (batch.rows.has(id)) throw new Error('Duplicate identity in ' + name);
      batch.rows.set(id, JSON.stringify(row));
      batch.keys.set(id, parts);
    }
    result.set(name, batch);
  }
  return result;
}

type Save = (client: PoolClient, owner: string) => Promise<void>;
function changes(previous: Baseline, current: Baseline, insertOnly: boolean): Save[] {
  const work: Save[] = [];
  for (const name of names) {
    const before = previous.get(name),
      after = current.get(name)!;
    if (after === before) continue;
    const keys = relations[name].keys;
    const table = 'journal.' + name;
    const removed = before && !appendOnly.has(name) ? [...before.keys].filter(([id]) => !after.rows.has(id)) : [];
    if (removed.length) {
      const rows = removed.map(([, parts]) => Object.fromEntries(keys.map((key, i) => [key, parts[i]])));
      const match = keys.map((key) => `t.${quote(key)}=d.${quote(key)}`).join(' and ');
      work.push(async (client, owner) => {
        await client.query(
          `delete from ${table} t using json_populate_recordset(null::${table},$2) d
          where t.learner_id=$1 and ${match}`,
          [owner, JSON.stringify(rows)],
        );
      });
    }
    const updated: string[] = [];
    for (const [id, row] of after.rows) {
      const prior = before?.rows.get(id);
      if (prior === row) continue;
      if (name === 'dev_notes' && prior) {
        // The only edit is a replay supplying a missing screenshot. Never
        // upsert an old note that retention may already have removed.
        const note = JSON.parse(row) as Unit['rows']['dev_notes'][number];
        work.push(async (client, owner) => {
          await client.query(`update journal.dev_notes set attachment_id=$3
            where learner_id=$1 and id=$2 and attachment_id is null`, [owner, note.id, note.attachment_id]);
        });
      } else updated.push(row);
    }
    if (!updated.length) continue;
    // Only fields declared by the codec are columns. The codec places any
    // open-ended data under a fixed JSON field.
    const columns = ['sequence', ...relations[name].columns.split(' ')];
    const cols = columns.map(quote).join();
    const serialized: readonly string[] = relations[name].serialized;
    const values = columns.map((key) => (serialized.includes(key) ? `(v.item->>'${key}')::json` : 'r.' + quote(key)));

    const conflict =
      insertOnly || appendOnly.has(name) || name === 'dev_notes'
        ? ''
        : `on conflict (${['learner_id', ...keys.map(quote)].join()})
      do update set (${cols}) = row(${columns.map((key) => 'excluded.' + quote(key)).join()})`;
    work.push(async (client, owner) => {
      await client.query(
        `insert into ${table}(learner_id,${cols})
        select $1,${values.join()} from json_array_elements($2) v(item)
        cross join lateral json_populate_record(null::${table},v.item) r ${conflict}`,
        [owner, '[' + updated.join() + ']'],
      );
    });
  }
  return work;
}

export type Workspace = JournalWorkspace & {
  version: number;
  before: Baseline;
  knownImages: Map<string, Buffer>;
  knownReceipts: Set<string>;
};
export async function hydrate(
  client: PoolClient,
  owner: string,
  zone: string,
  initialized: boolean,
  options: { version?: number; workingSet?: boolean } = {},
): Promise<Workspace> {
  const db = initialized ? await read(client, owner, !options.workingSet) : fresh(zone);
  if (!options.workingSet) {
    const images = await client.query('select kind,id,bytes from journal.images where learner_id=$1', [owner]);
    for (const { kind, id, bytes } of images.rows) db.images.set(kind + '/' + id, bytes);
  }
  for (const { id, fingerprint, status, result } of (
    await client.query('select id,fingerprint,status,result from journal.lookup_receipts where learner_id=$1', [owner])
  ).rows)
    db.lookupReceipts.set(id, { fingerprint, status, result });
  db.dirty = false;
  return {
    db,
    lookupRevision: 0n,
    version:
      options.version ??
      Number((await client.query('select version from journal.settings where learner_id=$1', [owner])).rows[0].version),
    before: initialized ? snapshot(db, undefined, true) : new Map(),
    knownImages: new Map(db.images),
    knownReceipts: new Set(db.lookupReceipts.keys()),
  };
}

function appendImages(db: Unit, known?: Map<string, Buffer>): Save[] {
  const writes: Save[] = [];
  for (const [key, bytes] of db.images) {
    const [kind, id] = key.split('/');
    // A new developer upload can have the same content ID within one burst.
    const previous = known?.get(key);
    if (previous && (kind !== 'developer' || previous === bytes)) continue;
    known?.set(key, bytes);
    writes.push(async (client, owner) => {
      const upload = known && kind === 'developer';
      await client.query(upload ? `insert into journal.images (learner_id,kind,id,bytes,uploaded_at) values ($1,$2,$3,$4,now())
        on conflict (learner_id,kind,id) do update set uploaded_at=excluded.uploaded_at`
        : 'insert into journal.images (learner_id,kind,id,bytes) values ($1,$2,$3,$4) on conflict do nothing', [
        owner,
        kind,
        id,
        bytes,
      ]);
    });
  }
  return writes;
}

// Capture immutable parameters before yielding to another action. Failure
// invalidates the workspace. Never retry a delta against a newer baseline.
export function detach(ws: Workspace): Save | undefined {
  const { db } = ws;
  if (db.isTransaction) throw new Error('Cannot publish an incomplete action');
  const after = snapshot(db, ws.before);
  const writes = [...appendImages(db, ws.knownImages), ...changes(ws.before, after, false)];
  for (const [id, { fingerprint, status, result }] of db.lookupReceipts) {
    if (ws.knownReceipts.has(id)) continue;
    ws.knownReceipts.add(id);
    writes.push(async (client, owner) => {
      await client.query('insert into journal.lookup_receipts values ($1,$2,$3,$4,$5)', [
        owner,
        id,
        fingerprint,
        status,
        result,
      ]);
    });
  }
  db.dirty = false;
  if (!writes.length) return;
  ws.before = after;
  const version = ws.version++,
    zone = db.journal.settings.timeZone;
  return async (client, owner) => {
    const claim = await client.query(
      `update journal.settings set initialized=true,time_zone=$2,version=version+1
      where learner_id=$1 and version=$3`,
      [owner, zone, version],
    );
    if (!claim.rowCount) throw new Error('Stale journal write');
    for (const write of writes) await write(client, owner);
  };
}

export async function insertJournal(client: PoolClient, owner: string, db: Unit) {
  for (const write of [...appendImages(db), ...changes(new Map(), snapshot(db), true)])
    await write(client, owner);
}
