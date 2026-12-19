// A pass decides what to prepare. The replaceable queue and its single writer
// are separate from the immutable comparison and from any learner's session.
import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { ActivityStore } from './activity.ts';
import { addPrior, appendPass, initializeHistory, type HistoricalDecision } from './curation-history.ts';
import { collectCuration, type Candidate } from './curation-pool.ts';
import { curate, honorRequests, instructions, version, type Group } from './curation-report.ts';
import { curationView, type CurationView } from './curation-view.ts';
import { practiceDay } from './day.ts';
import type { QueuedCard, State } from './journal.ts';
import { initializeRequests } from './practice-requests.ts';
import { transaction } from './practice-storage.ts';
import type { CardKind } from './session.ts';
import { TUTOR_MODEL, type PreparationRetry } from './tutor.ts';

type Snapshot = ReturnType<typeof collectCuration>;
export type Compare = (input: CurationView) => Promise<Group[]>;
export type Selection = Pick<HistoricalDecision, 'group' | 'members'> & { forms: string[]; events: string[] };
export type Plan = Selection & Pick<HistoricalDecision, 'id' | 'revision'> & { fingerprint: string };
// Only the writer's own output goes back into a request. The accepted lesson
// belongs to the worker until it can publish the complete card.
export type WriterAttempt = Omit<PreparationRetry, 'reason'> & { kind?: CardKind; acceptedLesson?: QueuedCard };
// Older attempts can lack a step.
type Rejection = Partial<WriterAttempt> & { reason: string };
export type Preparation = {
  plan: Plan;
  rejection?: Rejection;
  acceptedLesson?: QueuedCard;
  // Kept until the worker finishes checking the rendered card. Only a
  // rejection persists the draft in the private attempt log.
  attempt?: WriterAttempt;
};
export type Gap = { gap: string; retryable: boolean };
export const contentGap = (gap: string): Gap => ({ gap, retryable: true });
export const finalGap = (gap: string): Gap => ({ gap, retryable: false });
type Prepared = { card: QueuedCard } | Gap;
type Options = {
  db: DatabaseSync;
  path: string;
  zone: () => string;
  compare?: Compare;
  review: (passId: string) => Promise<void>;
  background: ActivityStore['background'];
  link?: ActivityStore['link'];
  feasibility: () => (selection: Selection) => string | undefined;
  prepare: (preparation: Preparation) => Promise<Prepared>;
  checks: () => (plan: Plan, card: QueuedCard, serving: boolean) => Gap | undefined;
};
const triggers = {
  restart: 'on restart',
  rollover: 'at the start of a new learning day',
  quiet: 'quiet after changes',
  'session end': 'after a session',
  manual: 'started manually',
};
type Trigger = keyof typeof triggers;
const preparationKind = 'Prepare curated practice';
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
      status TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL, card TEXT, plan TEXT NOT NULL,
      attempts TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS curation_prepared ON curation_preparations(status);
    CREATE TABLE IF NOT EXISTS curation_servings(
      session TEXT NOT NULL, card TEXT NOT NULL, position INTEGER NOT NULL, at TEXT NOT NULL,
      decision TEXT REFERENCES curation_decisions(id), reason TEXT NOT NULL, detail TEXT NOT NULL,
      PRIMARY KEY(session,card,position));
    CREATE TABLE IF NOT EXISTS curation_worker(
      id INTEGER PRIMARY KEY CHECK (id=1), pid INTEGER, owner TEXT, compared TEXT);
    INSERT OR IGNORE INTO curation_worker(id) VALUES (1);
  `);
  initializeRequests(db);
  // Queue status changes on assignment and replacement. Keep the completed
  // attempts separately, including the rejection if we restart mid-retry.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_preparations') WHERE name='attempts'").get())
    db.exec("ALTER TABLE curation_preparations ADD COLUMN attempts TEXT NOT NULL DEFAULT '[]'");
}

function snapshot(db: DatabaseSync, path: string, now: Date) {
  return collectCuration(db, path, now);
}

// Ignore local response IDs and the preceding pass. A change of sense,
// source, flag, judgment, eligibility or receipt changes this member's seal.
function index(data: Snapshot) {
  const evidence = new Map(data.input.evidence.map(e => [e.seq, e]));
  // A private explanation for an absent check does not change the evidence.
  const seals = new Map(data.input.candidates.map(({ id, prior, readCheckCooling, ...c }) => [c.key,
    hash([c, [...c.events, ...(c.lookupCardEvents ?? [])].map(seq => evidence.get(seq))])]));
  return {
    whole: hash([version, data.input.zone, [...seals], data.input.excluded, data.input.knownContrasts]),
    for: (members: Candidate[]) => hash(members.map(c => seals.get(c.key))),
  };
}

function selection(group: Selection['group'], members: Candidate[], data: Snapshot): Selection {
  return { group, members, forms: group.pair ?? [...new Set(members.flatMap(c => c.forms))],
    events: members.flatMap(c => [...c.events, ...(c.lookupCardEvents ?? [])].map(seq => data.eventIds[seq])) };
}

function checkedGroups(groups: Group[], data: Snapshot, original: ReturnType<typeof index>, current: ReturnType<typeof index>,
  check: ReturnType<Options['feasibility']>): Group[] {
  const candidates = new Map(data.input.candidates.map(c => [c.id, c]));
  let rank = 0;
  let contrastSelected = false;
  return groups.toSorted((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity)).map(group => {
    if (group.decision !== 'selected') return group;
    const members = group.members.map(({ id }) => {
      const member = candidates.get(id);
      if (!member) throw new Error('Missing curation candidate ' + id);
      return member;
    });
    const pick = selection(group, members, data);
    // Changed evidence belongs to publication's invalidation path. Never
    // explain the frozen choice using a different set of evidence.
    if (!requested(pick) && original.for(members) === current.for(members)) {
      const infeasibilityReason = check(pick);
      if (infeasibilityReason) return { ...group, decision: 'deferred', rank: null, infeasibilityReason };
    }
    if (group.introduction === 'contrastLesson') {
      if (contrastSelected) return { ...group, decision: 'deferred', rank: null,
        infeasibilityReason: 'Only one contrast lesson per pass' };
      contrastSelected = true;
    }
    return { ...group, rank: ++rank };
  });
}

// Older records stored only a reason, an optional exercise kind and,
// for reminders, the copy. Never guess which half of a word lesson failed.
function resumeAttempt(json: string, plan: Plan): Rejection {
  const prior: Rejection & { reminderDraft?: unknown } = JSON.parse(json);
  if (prior.step) return prior;
  const { introduction } = plan.group;
  const step = introduction === 'reminder' || introduction === 'refresh' ? introduction
    : introduction === 'lesson' ? undefined : 'exercise';
  return { step, reason: prior.reason, kind: prior.kind,
    rejectedDraft: prior.reminderDraft && { reminder: prior.reminderDraft } };
}

export function requested(plan: Pick<Selection, 'members'>) {
  return plan.members.some(c => c.request);
}

type Row = { status: string; rejection?: Rejection; plan: Plan; card: QueuedCard | null };
function pool(db: DatabaseSync): Row[] {
  return db.prepare(`SELECT p.status,p.plan,p.card,
      CASE WHEN p.status='selected' THEN p.attempts->0 END AS rejection FROM curation_preparations p
    JOIN curation_decisions d ON d.id=p.decision
    WHERE p.status IN ('selected','ready','reserve')
    ORDER BY EXISTS(SELECT 1 FROM practice_requests r WHERE r.decision=p.decision) DESC, p.status='reserve', d.rank, p.rowid`).all().map(row => {
      const plan: Plan = JSON.parse(String(row.plan));
      return { plan,
        status: String(row.status), rejection: row.rejection ? resumeAttempt(String(row.rejection), plan) : undefined,
        card: row.card ? JSON.parse(String(row.card)) : null,
      };
    });
}

export function waitingExercises(db: DatabaseSync) {
  return db.prepare("SELECT card FROM curation_preparations WHERE status IN ('ready','reserve') AND card IS NOT NULL")
    .all().map(row => JSON.parse(String(row.card)) as QueuedCard);
}

function change(db: DatabaseSync, id: string, status: string, detail: string, card?: QueuedCard) {
  db.prepare('UPDATE curation_preparations SET status=?, at=?, detail=?, card=coalesce(?,card) WHERE decision=?')
    .run(status, new Date().toISOString(), detail, card ? JSON.stringify(card) : null, id);
  if (status === 'failed' || status === 'invalidated') {
    for (const row of db.prepare('SELECT title FROM practice_requests WHERE decision=?').all(id)) {
      const activity = { id: randomUUID(), at: new Date().toISOString(), source: 'Practice',
        text: 'Couldn’t prepare the practice you requested for ' + row.title + '.' };
      db.prepare("UPDATE journal SET body=json_insert(body,'$.activity[#]',json(?)),revision=revision+1 WHERE id=1")
        .run(JSON.stringify(activity));
    }
  }
}

export function invalidatePlans(db: DatabaseSync, forms: string[], event?: string) {
  for (const { plan } of pool(db)) {
    if (forms.some(form => plan.forms.includes(form)) || event && plan.events.includes(event))
      change(db, plan.id, 'invalidated', event ? 'Flagged evidence' : 'Withdrawn form');
  }
}

// Keep the last usable batch while replacements are being generated. Only
// carry the actual exercise into a new decision for an identical revision.
function publish(db: DatabaseSync, data: Snapshot, history: HistoricalDecision[],
  original: ReturnType<typeof index>, current: ReturnType<typeof index>) {
  // A request owns its original preparation through retry, assignment or failure.
  const previous = pool(db).filter(row => !requested(row.plan));
  const selected = history.filter(item => item.group.decision === 'selected').map((item): Plan => ({
    ...item, ...selection(item.group, item.members, data), fingerprint: original.for(item.members),
  }));
  for (const { plan, card } of previous) {
    // A deliberate decline, regrouping or change of introduction must also
    // stop the old card. In particular an obsolete refresh cannot stand in
    // for a lesson the tutor now wants to teach.
    if (card && plan.fingerprint === current.for(plan.members) && selected.some(next =>
      next.fingerprint === plan.fingerprint && next.group.introduction === plan.group.introduction))
      change(db, plan.id, 'reserve', 'Waiting for replacement batch');
    else change(db, plan.id, 'superseded', 'Later comparison');
  }
  const insert = db.prepare(`INSERT INTO curation_preparations(decision,revision,status,at,detail,card,plan)
    VALUES (?,?,?,?,?,?,?)`);
  for (const plan of selected) {
    const stale = current.for(plan.members) !== plan.fingerprint;
    const reused = !stale && previous.find(row => row.card && row.plan.fingerprint === plan.fingerprint &&
      row.plan.revision === plan.revision && row.plan.group.taughtAt === plan.group.taughtAt);
    if (reused) change(db, reused.plan.id, 'superseded', 'Carried into a later comparison');
    const card = reused && reused.card ? { ...reused.card, curation: { decision: plan.id, forms: plan.forms } } : undefined;
    insert.run(plan.id, plan.revision, stale ? 'invalidated' : card ? 'ready' : 'selected', new Date().toISOString(),
      stale ? 'Evidence changed during comparison' : card ? 'Carried over' : 'Awaiting preparation',
      card ? JSON.stringify(card) : null, JSON.stringify(plan));
    if (!stale) for (const member of plan.members) {
      if (!member.request) continue;
      const bound = db.prepare('UPDATE practice_requests SET decision=? WHERE event=? AND decision IS NULL')
        .run(plan.id, member.request.eventId);
      if (!bound.changes) throw new Error('Practice request already bound to a preparation');
    }
  }
  return selected;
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
  let trigger: Trigger | undefined;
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

  function recheck() {
    const data = read();
    const seals = index(data);
    const check = options.checks();
    for (const { plan, card } of pool(db)) {
      if ((!requested(plan) && plan.fingerprint !== seals.for(plan.members)) || card && check(plan, card, false))
        change(db, plan.id, 'invalidated', 'Stale evidence or eligibility');
    }
    return data;
  }

  async function pass(why: Trigger, id: string) {
    await options.review(id);
    if (closed) return;
    const frozen = write(() => {
      const data = recheck();
      observed = stamp();
      // A new date can move a due window, but it does not itself require
      // another model judgment. Remove stale plans and use the remaining
      // ranked work. A changed journal or a depleted queue gets a full pass.
      const compared = hash([version, observed, data.input.zone]);
      if ((why === 'restart' || why === 'rollover') &&
          db.prepare('SELECT compared FROM curation_worker').get()?.compared === compared && pool(db).length) return;
      addPrior(db, data.input);
      return { data, compared };
    });
    if (!frozen) return;
    const { data, compared } = frozen;
    const input = curationView(data.input);
    const info = { id, input, at: data.input.asOf, trigger: why, instructions, version,
      day: practiceDay(data.input.asOf, data.input.zone), model: compare ? 'offline stub' : TUTOR_MODEL, effort: compare ? 'none' : 'medium' };
    let raw: unknown, usage: unknown;
    let groups: Group[] = [];
    try {
      if (input.candidates.length) {
        if (compare) groups = honorRequests(input, await compare(input));
        else {
          const result = await curate(input, (response, metered) => {
            raw = response;
            usage = metered;
          });
          groups = result.groups;
        }
      }
    } catch (error) {
      if (!closed) write(() => appendPass(db, data, { ...info, raw, usage,
        failure: error instanceof Error ? error.message.slice(0, 200) : 'Comparison failed' }, []));
      return;
    }
    if (closed) return;
    const selected = write(() => {
      const current = index(recheck());
      const original = index(data);
      const checked = checkedGroups(groups, data, original, current, options.feasibility());
      const history = appendPass(db, data, { ...info, usage, raw }, checked);
      const plans = publish(db, data, history, original, current);
      if (original.whole !== current.whole) dirtyAt = Date.now();
      db.prepare('UPDATE curation_worker SET compared=?').run(compared);
      return plans;
    });
    // Link even picks below the ready window. A failed activity write must never roll back the comparison.
    for (const plan of selected) options.link?.(preparationKind, plan.id);
  }

  async function replenish() {
    while (!closed) {
      const next = write(() => {
        const rows = pool(db);
        const check = options.checks();
        // Count distinct usable openings in *this order*. Carried cards
        // below the first unprepared pick cannot displace a new top pick.
        const ready = new Set<string>();
        for (const row of rows) {
          if (row.status === 'reserve') continue;
          if (!requested(row.plan) && ready.size >= READY) break;
          if (!row.card) return row;
          if (!check(row.plan, row.card, true)) ready.add(openingKey(row.card));
        }
        // Never strand the learner if all generation calls failed. Once the
        // replacement is usable the previous decisions are historical only.
        if (ready.size) for (const row of rows) {
          if (row.status === 'reserve') change(db, row.plan.id, 'superseded', 'Later comparison');
        }
      });
      if (!next) return;
      const { plan, rejection } = next;
      const preparation: Preparation = { plan, rejection };
      let result: Prepared;
      let failedWriter: WriterAttempt | undefined;
      try {
        // prepare reads its inputs synchronously before its first model await.
        const subject = plan.forms.join(' / ') || plan.group.focus;
        result = await background(preparationKind, plan.id, () => options.prepare(preparation),
          { jobLabel: `${preparationKind} · ${plan.group.introduction} ${subject}` });
      } catch (error) {
        if (preparation.attempt) failedWriter = { step: preparation.attempt.step };
        result = finalGap(error instanceof Error ? error.message.slice(0, 200) : 'Generation failed');
      }
      if (closed) return;
      write(() => {
        function record(outcome: string, reason: string, attempt?: WriterAttempt) {
          db.prepare(`UPDATE curation_preparations SET attempts=json_insert(attempts,'$[#]',json(?)) WHERE decision=?`)
            .run(JSON.stringify({ at: new Date().toISOString(), outcome, reason, ...attempt }), plan.id);
        }
        const row = db.prepare('SELECT status,detail FROM curation_preparations WHERE decision=?').get(plan.id)!;
        if (row.status !== 'selected') return record(String(row.status), String(row.detail));
        if (!requested(plan) && index(read()).for(plan.members) !== plan.fingerprint) {
          const reason = 'Evidence changed during preparation';
          record('invalidated', reason);
          change(db, plan.id, 'invalidated', reason);
          dirtyAt = Date.now();
          return;
        }
        function reject({ gap, retryable }: Gap) {
          const attempt = retryable ? preparation.attempt : failedWriter;
          if (retryable && !attempt) throw new Error('Content rejection without a writer');
          if (retryable && !rejection) {
            // Leave this pick selected at the head of the unprepared queue.
            record('rejected', gap, attempt);
            return change(db, plan.id, 'selected', 'Retrying after rejection · ' + gap);
          }
          const status = requested(plan) ? 'failed' : 'deferred';
          record(status, gap, attempt);
          return change(db, plan.id, status, rejection ? `First attempt failed · ${rejection.reason}. Retry failed · ${gap}` : gap);
        }
        if ('gap' in result) return reject(result);
        const failure = options.checks()(plan, result.card, false);
        if (failure) return reject(failure);
        result.card.curation = { decision: plan.id, forms: plan.forms };
        record('ready', 'Validated');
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
          await background('Curate practice', id, () => pass(why, id),
            { actionLabel: 'Curate practice · ' + triggers[why] });
        }
        if (!closed) await replenish();
      }
    } finally {
      inFlight.delete(owner);
      if (!closed) db.prepare('UPDATE curation_worker SET pid=NULL,owner=NULL WHERE owner=?').run(owner);
    }
  }
  function wake(why?: Trigger) {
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
      (SELECT max(id) FROM targets) AS f, (SELECT revision FROM journal) AS journal`).get();
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lookup_admissions'").get())
      Object.assign(counts!, db.prepare('SELECT max(rowid) AS admission FROM lookup_admissions').get());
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
    recheck() { write(recheck); observed = stamp(); dirtyAt = Date.now(); },
    dirty() { observed = stamp(); dirtyAt = Date.now(); },
    wake, busy: () => !!running,
    close() { closed = true; clearInterval(timer); },
  };
}

// Count the same openings even when their display headlines differ.
const openingKey = (card: QueuedCard) => card.reminder?.form ?? card.prompt;

type Bypass = { decision: string; reason: string };
export function takeReady(db: DatabaseSync, path: string, eligible: (plan: Plan, card: QueuedCard) => string | undefined,
  bypassed: Bypass[], replenish: () => void) {
  const rows = pool(db);
  if (!rows.length) return;
  const seals = index(snapshot(db, path, new Date()));
  let ready: { card: QueuedCard; plan: Plan } | undefined;
  const remaining = new Set<string>();
  for (const { plan, card } of rows) {
    if (!requested(plan) && seals.for(plan.members) !== plan.fingerprint) {
      change(db, plan.id, 'invalidated', 'Changed since preparation');
      if (!ready) bypassed.push({ decision: plan.id, reason: 'Stale evidence' });
      continue;
    }
    const reason = card ? eligible(plan, card) : 'Still preparing';
    if (reason || !card) {
      if (!ready) bypassed.push({ decision: plan.id, reason: reason ?? 'Unavailable' });
      continue;
    }
    if (ready) {
      if (openingKey(card) !== openingKey(ready.card) && !(ready.card.kind === 'lesson' && card.kind === 'lesson')) remaining.add(openingKey(card));
      if (remaining.size >= LOW) break;
      continue;
    }
    change(db, plan.id, 'assigned', 'Taken from ready pool');
    ready = { card, plan };
  }
  if (remaining.size < LOW) replenish();
  return ready;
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
