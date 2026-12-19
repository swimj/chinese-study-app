// Comparisons only add plans. The original decision owns the card through
// preparation, temporary holds, assignment or concrete retirement.
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { ActivityStore } from './activity.ts';
import { addPrior, appendPass, initializeHistory, type HistoricalDecision } from './curation-history.ts';
import { collectCuration, type Candidate } from './curation-pool.ts';
import { curate, honorRequests, instructions, version, type Group } from './curation-report.ts';
import { coverage, dailyOpenings, inventory, requested, type Stock } from './curation-supply.ts';
import { curationView, type CurationView } from './curation-view.ts';
import { practiceDay } from './day.ts';
import type { QueuedCard, State } from './journal.ts';
import { initializeRequests } from './practice-requests.ts';
import { transaction } from './practice-storage.ts';
import type { CardKind } from './session.ts';
import { TUTOR_MODEL, type PreparationRetry } from './tutor.ts';

type Snapshot = ReturnType<typeof collectCuration>;
export type Compare = (input: CurationView) => Promise<Group[]>;
export type Selection = Pick<HistoricalDecision, 'group' | 'members'> & { forms: string[]; events: string[]; cutoff?: number };
export type Plan = Selection & Pick<HistoricalDecision, 'id' | 'revision'>;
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
  sitting: () => boolean;
  retirement: () => (plan: Selection) => string | undefined;
  feasibility: () => (selection: Selection) => string | undefined;
  prepare: (preparation: Preparation) => Promise<Prepared>;
  checks: () => {
    invalid: (plan: Plan, card: QueuedCard) => Gap | undefined;
    hold: (plan: Plan, card: QueuedCard) => string | undefined;
  };
};
const triggers = {
  restart: 'on restart',
  rollover: 'at the start of a new learning day',
  quiet: 'quiet after changes',
  'session end': 'after a session',
  manual: 'started manually',
  request: 'learner request',
};
type Trigger = keyof typeof triggers;
const preparationKind = 'Prepare curated practice';
const QUIET_MS = 10 * 60_000;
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
  // Remember the first rejection if we restart mid-retry.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_preparations') WHERE name='attempts'").get())
    db.exec("ALTER TABLE curation_preparations ADD COLUMN attempts TEXT NOT NULL DEFAULT '[]'");
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_preparations') WHERE name='retired_in'").get()) {
    // Only the old speculative tail expires. Preserve requests, attempts
    // awaiting retry and every validated card, including a legacy fallback.
    db.exec(`ALTER TABLE curation_preparations ADD COLUMN retired_in TEXT;
      UPDATE curation_preparations SET retired_in='legacy' WHERE status='invalidated';
      UPDATE curation_preparations SET status='ready',detail='Kept on upgrade' WHERE status='reserve';
      UPDATE curation_preparations SET status='deferred',detail='Unwritten legacy ranking'
        WHERE status='selected' AND card IS NULL AND json_array_length(attempts)=0
        AND NOT EXISTS (SELECT 1 FROM practice_requests r WHERE r.decision=curation_preparations.decision)`);
  }
}

function selection(group: Selection['group'], members: Candidate[], data: Snapshot): Selection {
  return { group, members, cutoff: data.input.cutoff, forms: group.pair ?? [...new Set(members.flatMap(c => c.forms))],
    events: members.flatMap(c => [...c.events, ...(c.lookupCardEvents ?? [])].map(seq => data.eventIds[seq])) };
}

function checkedGroups(groups: Group[], data: Snapshot, retired: ReturnType<Options['retirement']>,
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
    // Record the original selection even if its source was withdrawn
    // during comparison. Publication will record the retirement.
    const excludedAtCutoff = pick.forms.some(form => data.input.excluded[form]) ||
      data.input.knownContrasts?.some(pair => pair.every(form => pick.forms.includes(form)));
    if (!requested(pick) && (excludedAtCutoff || !retired(pick))) {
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

type Row = Stock & { rejection?: Rejection };
function pool(db: DatabaseSync): Row[] {
  return db.prepare(`SELECT p.plan,p.card,
      CASE WHEN p.status='selected' THEN p.attempts->0 END AS rejection FROM curation_preparations p
    JOIN curation_decisions d ON d.id=p.decision
    WHERE p.status IN ('selected','ready')
    ORDER BY EXISTS(SELECT 1 FROM practice_requests r WHERE r.decision=p.decision) DESC, d.rank, p.rowid`).all().map(row => {
      const plan: Plan = JSON.parse(String(row.plan));
      return { plan,
        rejection: row.rejection ? resumeAttempt(String(row.rejection), plan) : undefined,
        card: row.card ? JSON.parse(String(row.card)) : null,
      };
    });
}

export function waitingExercises(db: DatabaseSync) {
  return db.prepare("SELECT card FROM curation_preparations WHERE status='ready' AND card IS NOT NULL")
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
    if (event ? plan.events.includes(event) : forms.some(form => plan.forms.includes(form)))
      change(db, plan.id, 'invalidated', event ? 'Flagged evidence' : 'Withdrawn form');
  }
}

function publish(db: DatabaseSync, data: Snapshot, history: HistoricalDecision[], retired: ReturnType<Options['retirement']>) {
  const selected = history.filter(item => item.group.decision === 'selected').map((item): Plan => ({
    ...item, ...selection(item.group, item.members, data),
  }));
  const insert = db.prepare(`INSERT INTO curation_preparations(decision,revision,status,at,detail,plan)
    VALUES (?,?,'selected',?,'Awaiting preparation',?)`);
  for (const plan of selected) {
    insert.run(plan.id, plan.revision, new Date().toISOString(), JSON.stringify(plan));
    for (const member of plan.members) {
      if (!member.request) continue;
      const bound = db.prepare('UPDATE practice_requests SET decision=? WHERE event=? AND decision IS NULL')
        .run(plan.id, member.request.eventId);
      if (!bound.changes) throw new Error('Practice request already bound to a preparation');
    }
    const reason = retired(plan);
    if (reason) change(db, plan.id, requested(plan) ? 'failed' : 'invalidated', reason);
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
  const write = <T>(work: () => T) => transaction(db, 'BEGIN IMMEDIATE', work);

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
    const held: { decision: string; reason: string }[] = [];
    const rows: Row[] = [];
    for (const { row, reason, wait } of inspectPool(db, options.retirement(), options.checks())) {
      if (reason) {
        change(db, row.plan.id, 'invalidated', reason);
        continue;
      }
      if (wait) held.push({ decision: row.plan.id, reason: wait });
      rows.push(row);
    }
    return { rows, held, ...inventory(rows, dailyOpenings(db, options.zone())) };
  }

  // Reading a summary never assigns, retires or requests a card. A comparison
  // can be in flight on another handle before it has published any selections.
  function availability(held: boolean): Availability {
    for (const { row, reason, wait } of inspectPool(db, options.retirement(), options.checks())) {
      if (reason || !row.card) continue;
      if (!wait) return 'ready';
      held = true;
    }
    const worker = db.prepare('SELECT pid,owner FROM curation_worker').get()!;
    if (!held && worker.owner && alive(Number(worker.pid), String(worker.owner))) return 'preparing';
    if (!held && trigger) return 'checking';
    // A short or empty selection is a valid judgment. A batch that tried to
    // write cards and produced none is different, including rejected retries.
    const latest = db.prepare('SELECT id,failure FROM curation_passes ORDER BY seq DESC LIMIT 1').get();
    if (latest) {
      const failed = db.prepare(`SELECT count(*) FROM curation_decisions d
        JOIN curation_preparations p ON p.decision=d.id WHERE d.pass=?
        HAVING count(p.card)=0 AND
          sum(p.status='failed' OR (p.status='deferred' AND json_array_length(p.attempts)>0))>0`).get(latest.id);
      if (latest.failure !== null || failed) return 'failed';
    }
    return held ? 'later' : 'empty';
  }

  function due(why: Trigger) {
    const { supply, pending, daily, vacancies } = recheck();
    const request = db.prepare('SELECT 1 FROM practice_requests WHERE decision IS NULL LIMIT 1').get();
    if (request) return { review: true };
    if (why === 'manual') return { review: vacancies > 0 };
    if (why !== 'request' && supply + pending < daily && !options.sitting()) return { review: true };
  }

  async function pass(why: Trigger, id: string, review: boolean) {
    if (review) await options.review(id);
    if (closed) return;
    const { data, input, stock } = write(() => {
      const { rows, ...stock } = recheck();
      if (why !== 'manual' && options.sitting()) stock.vacancies = 0;
      const data = collectCuration(db, path, new Date());
      // Requests arriving during admission are already in this snapshot.
      if (trigger === 'request') trigger = undefined;
      observed = stamp();
      addPrior(db, data.input);
      const input = curationView(data.input, { vacancies: stock.vacancies, prepared: coverage(rows, data.input.candidates) });
      return { data, input, stock: { ...stock, kept: rows.filter(row => row.card).map(row => row.plan.id) } };
    });
    const info = { id, input, stock, at: data.input.asOf, trigger: why, instructions, version,
      day: practiceDay(data.input.asOf, data.input.zone), model: compare ? 'offline stub' : TUTOR_MODEL, effort: compare ? 'none' : 'medium' };
    let raw: unknown, usage: unknown;
    let groups: Group[] = [];
    try {
      if (input.candidates.length && (input.vacancies || input.candidates.some(c => c.learnerRequest))) {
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
      const current = recheck();
      const retired = options.retirement();
      // A card parked during comparison can return to stock. Never expand
      // the frozen budget if a card was taken or retired in the meantime.
      const bounded = honorRequests({ ...input, vacancies: Math.min(input.vacancies, current.vacancies),
        prepared: coverage(current.rows, data.input.candidates) }, groups);
      const checked = checkedGroups(bounded, data, retired, options.feasibility());
      const history = appendPass(db, data, { ...info, usage, raw }, checked);
      return publish(db, data, history, retired);
    });
    for (const plan of selected) options.link?.(preparationKind, plan.id);
  }

  async function prepareBatch() {
    while (!closed) {
      const next = write(() => {
        const retired = options.retirement();
        for (const row of pool(db)) {
          if (row.card) continue;
          const reason = retired(row.plan);
          if (!reason) return row;
          change(db, row.plan.id, 'invalidated', reason);
        }
      });
      if (!next) return;
      const { plan, rejection } = next;
      const preparation: Preparation = { plan, rejection };
      let result: Prepared;
      let failedWriter: WriterAttempt | undefined;
      try {
        result = await background(preparationKind, plan.id, () => options.prepare(preparation),
          { jobLabel: `${preparationKind} · ${plan.group.introduction}` });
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
        const reason = options.retirement()(plan);
        if (reason) {
          record('invalidated', reason);
          return change(db, plan.id, 'invalidated', reason);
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
        const failure = options.checks().invalid(plan, result.card);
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
      while (!closed && trigger) {
        const why = trigger;
        trigger = undefined;
        dirtyAt = undefined;
        const run = write(() => due(why));
        const id = randomUUID();
        if (run) await background('Curate practice', id, () => pass(why, id, run.review),
          { actionLabel: 'Curate practice · ' + triggers[why] });
        if (!closed) await prepareBatch();
        if (!closed && run) write(() => {
          // A source for a different card may have changed during a writer call.
          recheck();
          db.prepare(`UPDATE curation_preparations SET retired_in=?
            WHERE status='invalidated' AND retired_in IS NULL`).run(id);
        });
      }
    } finally {
      inFlight.delete(owner);
      if (!closed) db.prepare('UPDATE curation_worker SET pid=NULL,owner=NULL WHERE owner=?').run(owner);
    }
  }
  function wake(why?: Trigger) {
    if (closed) return Promise.resolve();
    if (why && trigger !== 'manual') trigger = why;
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
    } else if (!running && dirtyAt !== undefined && now.getTime() - dirtyAt >= QUIET_MS) void wake('quiet');
    else if (!running && trigger) void wake();
  }
  const timer = setInterval(tick, 15_000);
  timer.unref();
  void wake('restart');
  return {
    recheck() { write(recheck); observed = stamp(); dirtyAt = Date.now(); },
    dirty() { observed = stamp(); dirtyAt = Date.now(); },
    sessionEnd(exhausted: boolean) {
      // takeReady has already retired invalid cards. A hold or a selection
      // still being written is not consumption of the last prepared card.
      if (exhausted && db.prepare("SELECT 1 FROM curation_preparations WHERE status IN ('ready','selected') LIMIT 1").get()) return;
      void wake('session end');
    },
    availability, wake, busy: () => !!running,
    close() { closed = true; clearInterval(timer); },
  };
}

export type Availability = 'checking' | 'preparing' | 'failed' | 'later' | 'ready' | 'empty';

function* inspectPool(db: DatabaseSync, retired: ReturnType<Options['retirement']>, check: ReturnType<Options['checks']>) {
  for (const row of pool(db)) {
    const { plan, card } = row;
    const reason = retired(plan) ?? (card && check.invalid(plan, card)?.gap);
    const wait = !reason && card ? check.hold(plan, card) : undefined;
    yield { row, reason, wait };
  }
}

type Bypass = { decision: string; reason: string };
export function takeReady(db: DatabaseSync, retired: ReturnType<Options['retirement']>,
  check: ReturnType<Options['checks']>, bypassed: Bypass[]) {
  for (const { row: { plan, card }, reason, wait } of inspectPool(db, retired, check)) {
    if (reason) change(db, plan.id, 'invalidated', reason);
    if (reason || wait || !card) {
      bypassed.push({ decision: plan.id, reason: reason ?? wait ?? 'Still preparing' });
      continue;
    }
    change(db, plan.id, 'assigned', 'Taken from ready pool');
    return { card, plan };
  }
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
