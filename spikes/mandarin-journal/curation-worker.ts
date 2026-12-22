import { materialOnly, openWritingEnabled } from './open-writing.ts';
// Comparisons only add plans. The original decision owns the card through
// preparation, temporary holds, assignment or concrete retirement.
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { ActivityStore } from './activity.ts';
import { addPrior, appendPass, initializeHistory, reviewTriggerLabel, tutorTriggers,
  type HistoricalDecision, type ReviewTrigger } from './curation-history.ts';
import { collectCuration, type Candidate } from './curation-pool.ts';
import { curate, honorRequests, instructions, version, type Group } from './curation-report.ts';
import { coverage, dailyOpenings, inventory, requested, scheduled, scheduledTarget, type Stock } from './curation-supply.ts';
import { curationView, type CurationView } from './curation-view.ts';
import { learningDay, practiceDay } from './day.ts';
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
export type ReviewCandidate = Candidate & {
  practice: NonNullable<Candidate['practice']> & { stage: 'scheduled' | 'checkup' | 'comparison'; due: string };
};
type Options = {
  db: DatabaseSync;
  path: string;
  zone: () => string;
  compare?: Compare;
  review: (passId: string) => Promise<void>;
  background: ActivityStore['background'];
  link?: ActivityStore['link'];
  linkBatch?: ActivityStore['linkBatch'];
  sitting: () => boolean;
  reviews: (stock: Stock[], deferred: ReadonlySet<string>) => ReviewCandidate[];
  retirement: () => (plan: Selection) => string | undefined;
  feasibility: () => (selection: Selection) => string | undefined;
  prepare: (preparation: Preparation) => Promise<Prepared>;
  checks: () => {
    invalid: (plan: Plan, card: QueuedCard) => Gap | undefined;
    hold: (plan: Plan, card: QueuedCard) => string | undefined;
  };
};
type Trigger = keyof typeof tutorTriggers;
function wakesTutor(why: ReviewTrigger): why is Trigger {
  return Object.hasOwn(tutorTriggers, why);
}
const preparationKind = 'Prepare curated practice';
function reviewBatch(id: string, at: string, cause: unknown) {
  return { id, at, label: 'Scheduled reviews · ' + reviewTriggerLabel(cause) };
}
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
  // An older server may still own a comparison or request writer outside
  // SQLite. Its publication must obey the new policy even on that connection.
  if (openWritingEnabled) db.exec('DROP TRIGGER IF EXISTS pause_open_writing');
  else db.exec(`CREATE TRIGGER IF NOT EXISTS pause_open_writing
    AFTER UPDATE OF status ON curation_preparations
    WHEN NEW.status='ready' AND NEW.card->>'kind'='open'
    BEGIN
      UPDATE practice_requests SET decision=NULL WHERE decision=NEW.decision;
      UPDATE curation_preparations SET status='invalidated',detail='Open writing paused' WHERE decision=NEW.decision;
    END`);
  // A review writer can be running when Daily mix needs its next tutor batch.
  // Keep both claims on the same singleton, independent across server handles.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('curation_worker') WHERE name='review_owner'").get())
    db.exec('ALTER TABLE curation_worker ADD COLUMN review_pid INTEGER; ALTER TABLE curation_worker ADD COLUMN review_owner TEXT');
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

// Tutor ranks are local to a comparison. A new batch's first review
// must not jump ahead of an older review still waiting from another batch.
function orderedPool(db: DatabaseSync, preferReview: boolean) {
  const priority = ({ plan, card }: Row) => requested(plan) ? 0 : scheduled(plan, card) === preferReview ? 1 : 2;
  return pool(db).sort((a, b) => {
    const order = priority(a) - priority(b);
    if (order) return order;
    const left = scheduledTarget(a.plan), right = scheduledTarget(b.plan);
    if (!left || !right) return 0;
    return Number(left.stage === 'comparison') - Number(right.stage === 'comparison') ||
      (left.due ?? '').localeCompare(right.due ?? '') || left.id - right.id;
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

// Run in the same startup transaction as deck cleanup. A writer already
// outside SQLite will see the changed status before publishing its result.
// Return unanswered requests to comparison, retaining the original decision,
// card and attempt log. Never detach a request from an answered card.
export function retireOpenWriting(db: DatabaseSync, removed: Set<string>) {
  for (const { plan, card, rejection } of pool(db)) {
    if (card?.kind === 'open' || !card && !requested(plan) &&
        (rejection?.kind === 'open' || materialOnly(plan.group, plan.members))) removed.add(plan.id);
  }
  for (const decision of removed) {
    db.prepare('UPDATE practice_requests SET decision=NULL WHERE decision=?').run(decision);
    change(db, decision, 'invalidated', 'Open writing paused');
  }
}

// Discard work already written or being written under the old schedule.
// A saved learner request is independent of an automatic review.
export function retireReviews(db: DatabaseSync, forms: string[]) {
  for (const { plan } of pool(db)) {
    const review = scheduledTarget(plan);
    if (review && forms.includes(review.form)) change(db, plan.id, 'invalidated', 'Good answer left the target untested');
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

export function preparationWorkers(db: DatabaseSync) {
  const row = db.prepare('SELECT pid,owner,review_pid,review_owner FROM curation_worker').get()!;
  return { tutor: !!row.owner && alive(Number(row.pid), String(row.owner)),
    schedule: !!row.review_owner && alive(Number(row.review_pid), String(row.review_owner)) };
}

export function curationWorker(options: Options) {
  const { db, path, compare, background } = options;
  let closed = false;
  type Work = 'tutor' | 'schedule';
  const running: Partial<Record<Work, Promise<void>>> = {};
  let reviewsPending: ReviewTrigger | undefined;
  let trigger: Trigger | undefined;
  let dirtyAt: number | undefined;
  let day = practiceDay(new Date(), options.zone());
  // Moving through the deck may open room for another review, but should
  // never keep retrying a failed writer. A later routine check can try again.
  const deferredReviews = new Set<string>();
  let calendar = learningDay(new Date(), options.zone());
  const write = <T>(work: () => T) => transaction(db, 'BEGIN IMMEDIATE', work);

  // The SQLite row coordinates all handles, including another server. A dead
  // owner cannot strand the queue after a crash. No wall-clock lease can lapse
  // in the middle of an unusually long comparison.
  function claim(owner: string, prefix: '' | 'review_') {
    return write(() => {
      const row = db.prepare(`SELECT ${prefix}pid AS pid, ${prefix}owner AS owner FROM curation_worker`).get()!;
      if (row.owner && alive(Number(row.pid), String(row.owner))) return false;
      db.prepare(`UPDATE curation_worker SET ${prefix}pid=?,${prefix}owner=?`).run(process.pid, owner);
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
    let reviewHeld = false;
    for (const { row, reason, wait } of inspectPool(db, options.retirement(), options.checks())) {
      if (reason || !row.card) continue;
      if (!wait) return 'ready';
      if (scheduled(row.plan, row.card)) reviewHeld = true;
      else held = true;
    }
    const worker = db.prepare('SELECT pid,owner FROM curation_worker').get()!;
    if (!held && worker.owner && alive(Number(worker.pid), String(worker.owner))) return 'preparing';
    if (!held && trigger) return 'checking';
    // A short or empty selection is a valid judgment. A batch that tried to
    // write cards and produced none is different, including rejected retries.
    const latest = db.prepare("SELECT id,failure FROM curation_passes WHERE trigger!='schedule' ORDER BY seq DESC LIMIT 1").get();
    if (latest) {
      const failed = db.prepare(`SELECT count(*) FROM curation_decisions d
        JOIN curation_preparations p ON p.decision=d.id WHERE d.pass=?
        HAVING count(p.card)=0 AND
          sum(p.status='failed' OR (p.status='deferred' AND json_array_length(p.attempts)>0))>0`).get(latest.id);
      if (latest.failure !== null || failed) return 'failed';
    }
    return held || reviewHeld ? 'later' : 'empty';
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

  // The same history and preparations own local decisions. Only snapshot
  // the due targets, under separate keys so these never become tutor priors.
  function scheduleReviews(reviewCause: ReviewTrigger) {
    const retired = options.retirement();
    const rows = pool(db).filter(({ plan, card }) => {
      if (!scheduled(plan, card)) return true;
      const reason = retired(plan);
      if (reason) change(db, plan.id, 'invalidated', reason);
      return !reason;
    });
    const candidates = options.reviews(rows, deferredReviews);
    if (!candidates.length) return;
    const now = new Date(), zone = options.zone();
    const input: Snapshot['input'] = {
      asOf: now.toISOString(), today: learningDay(now, zone), zone,
      cutoff: Number(db.prepare('SELECT max(seq) AS n FROM events').get()!.n),
      candidates, excluded: {}, evidence: [], lookupLedger: false,
    };
    const eventIds: Snapshot['eventIds'] = {};
    for (const seq of candidates.flatMap(c => c.events))
      eventIds[seq] = String(db.prepare('SELECT id FROM events WHERE seq=?').get(seq)!.id);
    const data = { input, eventIds };
    const groups = candidates.map((c, i): Group => {
      const rationale = c.practice.stage === 'comparison'
        ? 'Comparison retired · one typed recall due ' + c.practice.due
        : 'Review schedule · ' + c.practice.stage + ' due ' + c.practice.due;
      return { id: c.id, members: [{ id: c.id, rationale }], rationale, focus: c.label,
        objectives: ['production'], introduction: c.practice.refresh ? 'refresh' : 'direct',
        taughtAt: null, decision: 'selected', rank: i + 1 };
    });
    const id = randomUUID();
    const history = appendPass(db, data, {
      id, at: input.asOf, day: practiceDay(now, zone), trigger: 'schedule', reviewCause,
      model: 'local rule', version: 'schedule-v1', effort: 'none', instructions: '',
      input: curationView(input, { vacancies: 0, prepared: [] }),
    }, groups);
    const selected = publish(db, data, history, retired);
    return { batch: reviewBatch(id, input.asOf, reviewCause), decisions: selected.map(plan => plan.id) };
  }

  // The queue can contain unfinished selections from several checks, even
  // when this wake selected nothing. Never infer ownership from the wake.
  function selectingCheck(decision: string) {
    const pass = db.prepare(`SELECT c.id,c.at,c.review_cause FROM curation_decisions d
      JOIN curation_passes c ON c.id=d.pass WHERE d.id=? AND c.trigger='schedule'`).get(decision);
    if (pass) return reviewBatch(String(pass.id), String(pass.at), pass.review_cause);
  }

  async function prepareBatch(kind: Work) {
    while (!closed) {
      const next = write(() => {
        const retired = options.retirement();
        for (const row of orderedPool(db, true)) {
          if (row.card || scheduled(row.plan) !== (kind === 'schedule')) continue;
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
      let activitySpanId: string | undefined;
      try {
        result = await background(preparationKind, plan.id, span => {
          activitySpanId = span?.id;
          return options.prepare(preparation);
        }, {
          jobLabel: `${preparationKind} · ${plan.group.introduction}`,
          recoverBatch: kind === 'schedule' ? () => selectingCheck(plan.id) : undefined,
        });
      } catch (error) {
        if (preparation.attempt) failedWriter = { step: preparation.attempt.step };
        result = finalGap(error instanceof Error ? error.message.slice(0, 200) : 'Generation failed');
      }
      if (closed) return;
      write(() => {
        function record(outcome: string, reason: string, attempt?: WriterAttempt) {
          db.prepare(`UPDATE curation_preparations SET attempts=json_insert(attempts,'$[#]',json(?)) WHERE decision=?`)
            .run(JSON.stringify({ at: new Date().toISOString(), outcome, reason, ...attempt, activitySpanId }), plan.id);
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
          if (scheduled(plan)) for (const form of plan.forms) deferredReviews.add(form);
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

  async function work(kind: Work) {
    const owner = randomUUID();
    const prefix = kind === 'schedule' ? 'review_' : '';
    if (closed || !claim(owner, prefix)) return;
    try {
      if (kind === 'schedule') {
        while (!closed && reviewsPending) {
          const cause = reviewsPending;
          reviewsPending = undefined;
          const check = write(() => scheduleReviews(cause));
          if (check) options.linkBatch?.(check.batch, preparationKind, check.decisions);
          await prepareBatch(kind);
        }
        return;
      }
      while (!closed && trigger) {
        const why = trigger;
        trigger = undefined;
        dirtyAt = undefined;
        const run = write(() => due(why));
        const id = randomUUID();
        if (run) await background('Curate practice', id, () => pass(why, id, run.review),
          { actionLabel: 'Curate practice · ' + tutorTriggers[why] });
        if (!closed) await prepareBatch(kind);
        if (!closed && run) write(() => {
          // A source for a different card may have changed during a writer call.
          recheck();
          db.prepare(`UPDATE curation_preparations SET retired_in=?
            WHERE status='invalidated' AND retired_in IS NULL`).run(id);
        });
      }
    } finally {
      inFlight.delete(owner);
      if (!closed) db.prepare(`UPDATE curation_worker SET ${prefix}pid=NULL,${prefix}owner=NULL WHERE ${prefix}owner=?`).run(owner);
    }
  }

  function start(kind: Work) {
    return running[kind] ??= new Promise<void>(resolve => setImmediate(resolve)).then(() => work(kind))
      .catch(() => {
        // A schedule-only check must never request a discretionary refill.
        if (kind === 'tutor') dirtyAt = Date.now();
        console.warn('[journal] Curation storage unavailable. Will retry on a later check.');
      })
      .finally(() => { delete running[kind]; });
  }

  async function wake(why: ReviewTrigger) {
    if (closed) return;
    // The first wake queues the check. Later wakes share it until claim.
    reviewsPending ??= why;
    if (!wakesTutor(why)) return start('schedule');
    deferredReviews.clear();
    if (trigger !== 'manual') trigger = why;
    await Promise.all([start('schedule'), start('tutor')]);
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
    const zone = options.zone();
    const current = practiceDay(now, zone);
    const latest = stamp();
    if (latest !== observed) {
      observed = latest;
      dirtyAt = now.getTime();
    }
    const today = learningDay(now, zone);
    if (calendar !== today) {
      calendar = today;
      deferredReviews.clear();
      void wake('calendar');
    }
    if (day !== current) {
      day = current;
      void wake('rollover');
    } else if (!running.tutor && dirtyAt !== undefined && now.getTime() - dirtyAt >= QUIET_MS) void wake('quiet');
    else if (!running.tutor && trigger) void start('tutor');
    if (!running.schedule && reviewsPending) void start('schedule');
  }
  // A crash may have left a committed selection without its action. Repair
  // it before the first check can retire the pick without calling a writer.
  if (options.linkBatch) {
    const pending = db.prepare(`SELECT c.id,c.at,c.review_cause,p.decision FROM curation_preparations p
      JOIN curation_decisions d ON d.id=p.decision JOIN curation_passes c ON c.id=d.pass
      WHERE p.status='selected' AND c.trigger='schedule' AND c.review_cause IS NOT NULL`).all();
    for (const row of pending) options.linkBatch(reviewBatch(String(row.id), String(row.at), row.review_cause),
      preparationKind, [String(row.decision)]);
  }
  const timer = setInterval(tick, 15_000);
  timer.unref();
  void wake('restart');
  return {
    recheck() { write(recheck); observed = stamp(); dirtyAt = Date.now(); },
    dirty() { observed = stamp(); dirtyAt = Date.now(); },
    sessionEnd(exhausted: boolean) {
      // takeReady already retired invalid cards. Only held or unfinished
      // tutor work can defer a refill when the learner runs out.
      if (exhausted && pool(db).some(row => !scheduled(row.plan, row.card))) return;
      void wake('session end');
    },
    availability, wake, busy: () => !!running.tutor || !!running.schedule,
    close() { closed = true; clearInterval(timer); },
  };
}

export type Availability = 'checking' | 'preparing' | 'failed' | 'later' | 'ready' | 'empty';

export function* inspectPool(db: DatabaseSync, retired: ReturnType<Options['retirement']>, check: ReturnType<Options['checks']>,
  preferReview = true) {
  for (const row of orderedPool(db, preferReview)) {
    const { plan, card } = row;
    const reason = retired(plan) ?? (card && check.invalid(plan, card)?.gap);
    const wait = !reason && card ? check.hold(plan, card) : undefined;
    yield { row, reason, wait };
  }
}

type Bypass = { decision: string; reason: string };
export function takeReady(db: DatabaseSync, retired: ReturnType<Options['retirement']>,
  check: ReturnType<Options['checks']>, bypassed: Bypass[], preferReview: boolean) {
  for (const { row: { plan, card }, reason, wait } of inspectPool(db, retired, check, preferReview)) {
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
    parent || card.stage === 'first' ? 'Owed follow-up' :
    card.purpose === 'settle' && !db.prepare('SELECT 1 FROM practice_requests WHERE decision=?').get(decision)
      ? 'Review schedule' : card.curation ? 'Prepared opening' :
      card.purpose ? 'Resumed deck' : 'Explicit queue';
  db.prepare('INSERT OR IGNORE INTO curation_servings VALUES (?,?,?,?,?,?,?)')
    .run(session.id, card.id, p.index, new Date().toISOString(), decision, reason,
      JSON.stringify({ ...detail, parent, sourceAnswerId: card.sourceAnswerId, actual: card }));
}
