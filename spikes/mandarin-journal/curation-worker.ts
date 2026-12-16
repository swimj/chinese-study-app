// A pass decides what to prepare. The replaceable queue and its single writer
// are separate from the immutable comparison and from any learner's session.
import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { addPrior, appendPass, initializeHistory, type HistoricalDecision } from './curation-history.ts';
import { collectCuration, type Candidate, type CurationInput } from './curation-pool.ts';
import { curate, decisions, instructions, version, type Group } from './curation-report.ts';
import { practiceDay } from './day.ts';
import type { QueuedCard, State } from './journal.ts';
import { transaction } from './practice-storage.ts';
import { TUTOR_MODEL } from './tutor.ts';

type Snapshot = ReturnType<typeof collectCuration>;
export type Compare = (input: CurationInput) => Promise<Group[]>;
export type Plan = HistoricalDecision & { forms: string[]; fingerprint: string; events: string[] };
type Prepared = { card: QueuedCard } | { gap: string };
type Options = {
  db: DatabaseSync;
  path: string;
  zone: () => string;
  compare?: Compare;
  review: (passId: string) => Promise<void>;
  background: <T>(name: string, ref: string, work: () => Promise<T>) => Promise<T>;
  prepare: (plan: Plan) => Promise<Prepared>;
  eligible: (plan: Plan, card: QueuedCard) => string | undefined;
};
const QUIET_MS = 10 * 60_000;
const LOW = 3;
const READY = 7;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const inFlight = new Set<string>();

export function initializeCuration(db: DatabaseSync) {
  initializeHistory(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS curation_preparations(
      decision TEXT PRIMARY KEY REFERENCES curation_decisions(id), revision TEXT NOT NULL,
      status TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL, card TEXT, plan TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS curation_prepared ON curation_preparations(status);
    CREATE TABLE IF NOT EXISTS curation_servings(
      session TEXT NOT NULL, card TEXT NOT NULL, position INTEGER NOT NULL, at TEXT NOT NULL,
      decision TEXT REFERENCES curation_decisions(id), reason TEXT NOT NULL, detail TEXT NOT NULL,
      PRIMARY KEY(session,card,position));
    CREATE TABLE IF NOT EXISTS curation_worker(
      id INTEGER PRIMARY KEY CHECK (id=1), pid INTEGER, owner TEXT, compared TEXT);
    INSERT OR IGNORE INTO curation_worker(id) VALUES (1);
  `);
}

function snapshot(db: DatabaseSync, path: string, now: Date) {
  return collectCuration(db, path, now);
}

// Ignore local response IDs and the preceding pass. A change of sense,
// source, flag, judgment, eligibility or receipt changes this member's seal.
function index(data: Snapshot) {
  const evidence = new Map(data.input.evidence.map(e => [e.seq, e]));
  const seals = new Map(data.input.candidates.map(({ id, prior, ...c }) => [c.key,
    hash([c, [...c.events, ...(c.lookupCardEvents ?? [])].map(seq => evidence.get(seq))])]));
  return {
    whole: hash([version, data.input.zone, [...seals], data.input.excluded]),
    for: (members: Candidate[]) => hash(members.map(c => seals.get(c.key))),
  };
}

function makePlan(d: HistoricalDecision, data: Snapshot, seals: ReturnType<typeof index>): Plan {
  return { ...d, forms: [...new Set(d.members.flatMap(c => c.forms))],
    events: d.members.flatMap(c => [...c.events, ...(c.lookupCardEvents ?? [])].map(seq => data.eventIds[seq])),
    fingerprint: seals.for(d.members) };
}

type Row = { status: string; plan: Plan; card: QueuedCard | null };
function pool(db: DatabaseSync): Row[] {
  return db.prepare(`SELECT p.status,p.plan,p.card FROM curation_preparations p
    JOIN curation_decisions d ON d.id=p.decision
    WHERE p.status IN ('selected','ready') ORDER BY d.rank`).all().map(row => ({
      status: String(row.status), plan: JSON.parse(String(row.plan)), card: row.card ? JSON.parse(String(row.card)) : null,
    }));
}

function change(db: DatabaseSync, id: string, status: string, detail: string, card?: QueuedCard) {
  db.prepare('UPDATE curation_preparations SET status=?, at=?, detail=?, card=coalesce(?,card) WHERE decision=?')
    .run(status, new Date().toISOString(), detail, card ? JSON.stringify(card) : null, id);
}

export function invalidatePlans(db: DatabaseSync, forms: string[], event?: string) {
  for (const { plan } of pool(db)) {
    if (forms.some(form => plan.forms.includes(form)) || event && plan.events.includes(event))
      change(db, plan.id, 'invalidated', event ? 'Flagged evidence' : 'Withdrawn form');
  }
}

// A new successful comparison replaces speculative work atomically. Carry a
// prepared card only for the same evidence and teaching intention.
function publish(db: DatabaseSync, data: Snapshot, history: HistoricalDecision[], current: ReturnType<typeof index>) {
  const original = index(data);
  const previous = pool(db);
  for (const row of previous) change(db, row.plan.id, 'superseded', 'Later comparison');
  const insert = db.prepare('INSERT INTO curation_preparations VALUES (?,?,?,?,?,?,?)');
  for (const item of history) {
    if (item.group.decision !== 'selected') continue;
    const plan = makePlan(item, data, original);
    const stale = current.for(item.members) !== plan.fingerprint;
    const reused = !stale && previous.find(row => row.card && row.plan.fingerprint === plan.fingerprint &&
      row.plan.revision === item.revision)?.card;
    const card = reused ? { ...reused, curation: { decision: item.id, forms: plan.forms } } : undefined;
    insert.run(item.id, item.revision, stale ? 'invalidated' : card ? 'ready' : 'selected', new Date().toISOString(),
      stale ? 'Evidence changed during comparison' : card ? 'Carried over' : 'Awaiting preparation',
      card ? JSON.stringify(card) : null, JSON.stringify(plan));
  }
}

function alive(pid: number, owner: string) {
  if (pid === process.pid) return inFlight.has(owner);
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

export function curationWorker(options: Options) {
  const { db, path, compare, background } = options;
  let closed = false;
  let running: Promise<void> | undefined;
  let trigger: string | undefined;
  let dirtyAt: number | undefined;
  let day = practiceDay(new Date(), options.zone());
  let topUp = false;
  const write = <T>(work: () => T) => transaction(db, 'BEGIN IMMEDIATE', work);
  const read = () => snapshot(db, path, new Date());
  // The SQLite row coordinates all handles, including another server. A dead
  // owner cannot strand the queue after a crash. No wall-clock lease can lapse
  // in the middle of an unusually long comparison.
  function claim(owner: string) {
    return write(() => {
      const row = db.prepare('SELECT pid,owner FROM curation_worker').get()!;
      if (row.owner && alive(Number(row.pid), String(row.owner))) return false;
      db.prepare('UPDATE curation_worker SET pid=?,owner=?').run(process.pid, owner);
      inFlight.add(owner);
      return true;
    });
  }

  async function pass(why: string, id: string) {
    await options.review(id);
    if (closed) return;
    const data = write(() => {
      const data = read();
      const seals = index(data);
      for (const { plan, card } of pool(db)) {
        if (plan.fingerprint !== seals.for(plan.members) || card && options.eligible(plan, card))
          change(db, plan.id, 'invalidated', 'Stale evidence or eligibility');
      }
      // A restart or clock tick with no evidence or due-state change only
      // replenishes the existing selections. Session ends still get a fresh vote.
      if ((why === 'restart' || why === 'rollover') &&
          db.prepare('SELECT compared FROM curation_worker').get()?.compared === seals.whole && pool(db).length) return;
      addPrior(db, data.input);
      return data;
    });
    if (!data) return;
    const info = { id, at: data.input.asOf, trigger: why, instructions, version,
      day: practiceDay(data.input.asOf, data.input.zone), model: compare ? 'offline stub' : TUTOR_MODEL, effort: compare ? 'none' : 'medium' };
    let raw: unknown, usage: unknown;
    let groups: Group[] = [];
    try {
      if (data.input.candidates.length) {
        if (compare) groups = await compare(data.input);
        else {
          const result = await curate(data.input);
          raw = result.raw;
          usage = result.usage;
          groups = decisions(data.input, raw);
        }
      }
    } catch (error) {
      if (!closed) write(() => appendPass(db, data, { ...info, raw, usage,
        failure: error instanceof Error ? error.message.slice(0, 200) : 'Comparison failed' }, []));
      return;
    }
    if (closed) return;
    write(() => {
      const current = index(read());
      const history = appendPass(db, data, { ...info, usage, raw }, groups);
      publish(db, data, history, current);
      const compared = index(data).whole;
      if (compared !== current.whole) dirtyAt = Date.now();
      db.prepare('UPDATE curation_worker SET compared=?').run(compared);
    });
  }

  async function replenish() {
    while (!closed) {
      const rows = pool(db);
      if (rows.filter(row => row.card).length >= READY) return;
      const next = rows.find(row => !row.card);
      if (!next) return;
      const { plan } = next;
      let result: Prepared;
      try {
        // prepare reads its inputs synchronously before its first model await.
        result = await background('Prepare curated practice', plan.id, () => options.prepare(plan));
      } catch (error) {
        result = { gap: error instanceof Error ? error.message.slice(0, 200) : 'Generation failed' };
      }
      if (closed) return;
      write(() => {
        if (!db.prepare("SELECT 1 FROM curation_preparations WHERE decision=? AND status='selected'").get(plan.id)) return;
        if (index(read()).for(plan.members) !== plan.fingerprint) {
          change(db, plan.id, 'invalidated', 'Evidence changed during preparation');
          dirtyAt = Date.now();
          return;
        }
        if ('gap' in result) return change(db, plan.id, 'deferred', result.gap);
        const reason = options.eligible(plan, result.card);
        if (reason) return change(db, plan.id, 'deferred', reason);
        result.card.curation = { decision: plan.id, forms: plan.forms };
        change(db, plan.id, 'ready', 'Validated', result.card);
      });
    }
  }

  async function work() {
    const owner = randomUUID();
    if (closed || !claim(owner)) return;
    try {
      while (!closed && (trigger || topUp)) {
        const why = trigger;
        trigger = undefined;
        topUp = false;
        if (why) {
          dirtyAt = undefined;
          const id = randomUUID();
          await background('Curate practice', id, () => pass(why, id));
        }
        if (!closed) await replenish();
      }
    } finally {
      inFlight.delete(owner);
      if (!closed) db.prepare('UPDATE curation_worker SET pid=NULL,owner=NULL WHERE owner=?').run(owner);
    }
  }
  function wake(why?: string) {
    if (closed) return Promise.resolve();
    if (why) trigger = why;
    else topUp = true;
    if (!running) running = new Promise<void>(resolve => setImmediate(resolve)).then(work)
      .catch(() => { dirtyAt = Date.now(); console.warn('[journal] Curation storage unavailable. Will retry after quiet time.'); })
      .finally(() => { running = undefined; });
    return running;
  }

  // Monitor committed evidence, including judgments made on other connections
  // and the immutable lookup directory. Reading positions also call dirty().
  function stamp() {
    const counts = db.prepare(`SELECT (SELECT max(seq) FROM events) AS e,
      (SELECT max(rowid) FROM judgments) AS j, (SELECT max(id) FROM teaching_events) AS t,
      (SELECT max(id) FROM targets) AS f`).get();
    return JSON.stringify(counts) + '/' + statSync(path + '.lookups', { throwIfNoEntry: false, bigint: true })?.mtimeNs;
  }
  let observed = stamp();
  function tick() {
    if (closed) return;
    const now = new Date();
    const current = practiceDay(now, options.zone());
    const latest = stamp();
    if (latest !== observed) {
      observed = latest;
      dirtyAt = now.getTime();
    }
    if (day !== current) {
      day = current;
      void wake('rollover');
    } else if (dirtyAt !== undefined && now.getTime() - dirtyAt >= QUIET_MS) void wake('quiet');
    else if (!running && (trigger || topUp)) void wake();
  }
  const timer = setInterval(tick, 15_000);
  timer.unref();
  void wake('restart');
  return {
    dirty() { observed = stamp(); dirtyAt = Date.now(); },
    wake, tick, busy: () => !!running,
    close() { closed = true; clearInterval(timer); },
  };
}

type Bypass = { decision: string; reason: string };
export function takeReady(db: DatabaseSync, path: string, eligible: (plan: Plan, card: QueuedCard) => string | undefined,
  bypassed: Bypass[], replenish: () => void) {
  const rows = pool(db);
  if (!rows.length) return;
  const seals = index(snapshot(db, path, new Date()));
  let remaining = rows.filter(row => row.card).length;
  for (const { plan, card } of rows) {
    if (seals.for(plan.members) !== plan.fingerprint) {
      change(db, plan.id, 'invalidated', 'Changed since preparation');
      bypassed.push({ decision: plan.id, reason: 'Stale evidence' });
      if (card) remaining--;
      continue;
    }
    const reason = card ? eligible(plan, card) : 'Still preparing';
    if (reason || !card) {
      bypassed.push({ decision: plan.id, reason: reason ?? 'Unavailable' });
      continue;
    }
    change(db, plan.id, 'assigned', 'Taken from ready pool');
    if (--remaining < LOW) replenish();
    return card;
  }
  if (remaining < LOW || rows.some(r => !r.card)) replenish();
}

export function recordServing(db: DatabaseSync, s: State, card: QueuedCard, detail: object) {
  const p = s.practice;
  const session = p.session!;
  const opener = p.cards.slice(0, p.index).find(c => c.followUp?.id === card.id || c.retry?.id === card.id ||
    c.correctionRecall?.id === card.id || c.id === card.followUpTo);
  const parent = opener?.id ?? card.followUpTo ?? card.retryOf;
  const decision = card.curation?.decision ?? opener?.curation?.decision ??
    db.prepare('SELECT decision FROM curation_servings WHERE card=? AND decision IS NOT NULL ORDER BY rowid DESC LIMIT 1')
      .get(parent ?? card.id)?.decision ?? null;
  const reason = p.mode === 'Past mistakes' ? 'Past mistakes' : card.retryOf ? 'Retry' :
    parent || card.stage === 'first' ? 'Owed follow-up' : card.curation ? 'Prepared opening' :
      card.purpose ? 'Resumed deck' : 'Explicit queue';
  db.prepare('INSERT OR IGNORE INTO curation_servings VALUES (?,?,?,?,?,?,?)')
    .run(session.id, card.id, p.index, new Date().toISOString(), decision, reason,
      JSON.stringify({ ...detail, parent, sourceAnswerId: card.sourceAnswerId, actual: card }));
}
