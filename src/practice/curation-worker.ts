import { pairedExercise } from './card-writing.ts';
import { exerciseError } from './cue-content.ts';
import { atomic } from '../storage/journal-repository.ts';
import type { JournalStorage } from '../storage/journal-storage.ts';
import { materialOnly, openWritingEnabled } from './open-writing.ts';
// Comparisons only add plans. The original decision owns the card through
// preparation, temporary holds, assignment or concrete retirement.
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { Store } from '../storage/unit.ts';
import * as storage from './curation-storage.ts';
export { initializeCuration, waitingExercises } from './curation-storage.ts';
import type { ActivityStore } from '../activity/activity.ts';
import { addPrior, appendPass, reviewTriggerLabel, tutorTriggers,
  type HistoricalDecision, type ReviewTrigger } from './curation-history.ts';
import { collectCuration, recheckList, type Candidate } from './curation-pool.ts';
import { curate, honorRequests, instructions, version, type Group } from './curation-report.ts';
import { dailyOpenings, inventory, requested, scheduled, scheduledTarget, type Stock } from './curation-supply.ts';
import { curationView, type CurationView } from './curation-view.ts';
import { addDays, learningDay, practiceDay } from './day.ts';
import { READ_CHECK_KNOWN_DAYS } from './read-checks.ts';
import type { QueuedCard, State } from '../journal.ts';
import type { CardKind } from './session.ts';
import { TUTOR_MODEL, type PreparationRetry } from '../tutor/tutor.ts';

type Snapshot = Pick<ReturnType<typeof collectCuration>, 'input' | 'eventIds'>;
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
  db: Store;
  path: JournalStorage;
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
const RETRY_MS = 5 * 60_000;
const NEW_SUBJECTS = 3;
const inFlight = new Set<string>();

class ComparisonFailed extends Error {}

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

// Never guess which half of an older word lesson failed.
function resumeAttempt(json: string, plan: Plan): Rejection {
  const prior: Rejection = JSON.parse(json);
  if (prior.step) return prior;
  const { introduction } = plan.group;
  const step = introduction === 'refresh' ? introduction
    : introduction === 'lesson' ? undefined : 'exercise';
  return { step, reason: prior.reason, kind: prior.kind };
}

const heldPrefix = 'Held · ';
type Row = Stock & { rejection?: Rejection; heldSince?: string };
function pool(db: Store): Row[] {
  return storage.currentPreparations(db).map(row => {
    const plan: Plan = JSON.parse(String(row.plan));
    return { plan,
      heldSince: String(row.detail).startsWith(heldPrefix) ? String(row.at) : undefined,
      rejection: row.rejection ? resumeAttempt(String(row.rejection), plan) : undefined,
      card: row.card ? JSON.parse(String(row.card)) : null,
    };
  });
}

// Tutor ranks are local to a comparison. A new batch's first review
// must not jump ahead of an older review still waiting from another batch.
function orderedPool(db: Store, preferReview: boolean) {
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

// Waiting pairs enter the deck together. Check the cue even when the lesson
// itself asks nothing, before it can claim a review slot or a request.
export function waitingCardError(card: QueuedCard) {
  const paired = pairedExercise(card);
  return exerciseError(card) ?? (paired && exerciseError(paired));
}

function change(db: Store, id: string, status: string, detail: string, card?: QueuedCard) {
  storage.changeStatus(db, id, status, detail, card);
  if (status === 'failed' || status === 'invalidated') {
    for (const row of storage.requestTitles(db, id)) {
      const activity = { id: randomUUID(), at: new Date().toISOString(), source: 'Practice',
        text: 'Couldn’t prepare the practice you requested for ' + row.title + '.' };
      storage.addActivity(db, activity);
    }
  }
}

// Run in the same startup transaction as deck cleanup. A writer already
// outside SQLite will see the changed status before publishing its result.
// Return unanswered requests to comparison, retaining the original decision,
// card and attempt log. Never detach a request from an answered card.
export function retireUnsupportedPractice(db: Store, removed: Map<string, string>) {
  for (const { plan, card, rejection } of pool(db)) {
    if (card?.kind === 'reminder' || plan.group.introduction === 'reminder')
      removed.set(plan.id, 'Reminder retired');
    else if (!openWritingEnabled && (card?.kind === 'open' || !card && !requested(plan) &&
        (rejection?.kind === 'open' || materialOnly(plan.group, plan.members))))
      removed.set(plan.id, 'Open writing paused');
  }
  for (const [decision, reason] of removed) {
    storage.releaseRequests(db, decision);
    change(db, decision, 'invalidated', reason);
  }
}

export function invalidatePlans(db: Store, forms: string[], event?: string) {
  for (const { plan } of pool(db)) {
    if (event ? plan.events.includes(event) : forms.some(form => plan.forms.includes(form)))
      change(db, plan.id, 'invalidated', event ? 'Flagged evidence' : 'Withdrawn form');
  }
}

function publish(db: Store, data: Snapshot, history: HistoricalDecision[], retired: ReturnType<Options['retirement']>) {
  const selected = history.filter(item => item.group.decision === 'selected').map((item): Plan => ({
    ...item, ...selection(item.group, item.members, data),
  }));
  for (const plan of selected) {
    storage.addPreparation(db, plan);
    for (const member of plan.members) {
      if (!member.request) continue;
      if (!storage.bindRequest(db, member.request.eventId, plan.id))
        throw new Error('Practice request already bound to a preparation');
    }
    const reason = retired(plan);
    if (reason) change(db, plan.id, requested(plan) ? 'failed' : 'invalidated', reason);
  }
  return selected;
}

function alive(lease: ReturnType<typeof storage.holder>) {
  if (!lease) return false;
  const { pid, owner } = lease;
  if (pid === null || pid === process.pid) return inFlight.has(owner);
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

export function preparationWorkers(db: Store) {
  return { tutor: alive(storage.holder(db, '')), schedule: alive(storage.holder(db, 'review_')) };
}

export function curationWorker(options: Options) {
  const { db, path, compare, background } = options;
  let closed = false;
  type Work = 'tutor' | 'schedule';
  const running: Partial<Record<Work, Promise<void>>> = {};
  let reviewsPending: ReviewTrigger | undefined;
  let trigger: Trigger | undefined;
  const previous = typeof path === 'string' ? undefined : path.continuation;
  let dirtyAt = previous?.quietAt === undefined ? undefined : previous.quietAt - QUIET_MS;
  let observedPass: string | undefined;
  let retryAt: number | undefined;
  let day = previous?.day ?? practiceDay(new Date(), options.zone());
  // Moving through the deck may open room for another review, but should
  // never keep retrying a failed writer. A later routine check can try again.
  const deferredReviews = new Set<string>();
  let calendar = previous?.calendar ?? learningDay(new Date(), options.zone());
  const write = <T>(work: () => T) => atomic(db, work);

  // The SQLite row coordinates all handles, including another server. A dead
  // owner cannot strand the queue after a crash. No wall-clock lease can lapse
  // in the middle of an unusually long comparison.
  function claim(owner: string, prefix: '' | 'review_') {
    return write(() => {
      if (alive(storage.holder(db, prefix))) return false;
      storage.acquire(db, prefix, owner);
      inFlight.add(owner);
      return true;
    });
  }

  function recheck() {
    const held: { decision: string; reason: string }[] = [];
    const rows: Row[] = [];
    const zone = options.zone();
    const today = learningDay(new Date(), zone);
    for (const { row, reason, wait, releaseRequest } of inspectPool(db, options.retirement(), options.checks())) {
      if (reason) {
        if (releaseRequest) storage.releaseRequests(db, row.plan.id);
        change(db, row.plan.id, 'invalidated', reason);
        continue;
      }
      // Give temporary holds a full recognition cooldown to clear. Otherwise
      // a persistent duplicate or correction can tie up a subject forever.
      // Use the ready row's transition time. An available card never ages out.
      if (row.card && !requested(row.plan) && !scheduled(row.plan, row.card)) {
        if (wait && row.heldSince && addDays(learningDay(row.heldSince, zone), READ_CHECK_KNOWN_DAYS) <= today) {
          change(db, row.plan.id, 'invalidated', 'Still held after ' + READ_CHECK_KNOWN_DAYS + ' days · ' + wait);
          continue;
        }
        if (wait && !row.heldSince) change(db, row.plan.id, 'ready', heldPrefix + wait);
        if (!wait && row.heldSince) change(db, row.plan.id, 'ready', 'Validated');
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
    if (!held && alive(storage.holder(db, ''))) return 'preparing';
    if (!held && (trigger === 'session end' || trigger === 'request' || trigger === 'manual')) return 'checking';
    // A short or empty selection is a valid judgment. A batch that tried to
    // write cards and produced none is different, including rejected retries.
    const latest = storage.latestComparison(db);
    if (latest) {
      const attempts = storage.preparationResults(db, String(latest.id));
      const failed = !attempts.some(row => row.prepared) &&
        attempts.some(row => row.status === 'failed' || row.status === 'deferred' && Number(row.attempts) > 0);
      if (latest.failure !== null || failed) return 'failed';
    }
    return held || reviewHeld ? 'later' : 'empty';
  }

  // A different local handle can finish a comparison and then close.
  // Observe its result independently from learner changes. A failed retry
  // has its own pass and never arms another timer.
  function observeComparison() {
    const last = storage.latestComparison(db);
    if (observedPass !== last?.id) {
      observedPass = last?.id;
      retryAt = last && last.failure !== null && last.trigger !== 'retry' ? Date.parse(last.at) + RETRY_MS : undefined;
    }
    return last;
  }

  // Check under the tutor claim, before even reading admission can make a
  // model call. Another handle may have satisfied this wake in the meantime.
  function due(why: Trigger) {
    const { supply, pending, daily, vacancies } = recheck();
    const waiting = storage.hasWaitingRequest(db);
    if (why === 'manual') return { why, review: waiting || vacancies > 0 };
    if (why === 'request' && !waiting) return;

    const last = observeComparison();
    const retry = retryAt !== undefined && Date.now() >= retryAt;
    if (retry) retryAt = undefined;
    if (why === 'retry' && !retry) return;
    const refill = supply + pending < daily && !options.sitting();
    if (!waiting && !refill) return;
    const run = { why, review: true };
    if (!last || why === 'session end' || last.day !== practiceDay(new Date(), options.zone())) return run;
    if (waiting && last.failure === null) return run;

    const seen = storage.comparedSubjects(db, last.id);
    if (!seen.size) return run;
    // A failed comparison leaves requests unbound. Only a request missing
    // from that input is a new instruction to compare immediately.
    const candidates = collectCuration(db, path, new Date()).input.candidates;
    if (waiting && candidates.some(c => c.request && !seen.has(c.key))) return { why: 'request' as const, review: true };
    if (retry) return { why: 'retry' as const, review: true };
    if (retryAt !== undefined || !refill) return;

    // A session can commit its last assignment and stop before the
    // background refill runs. Recover a drop through the daily threshold.
    const used = storage.assignedOpenings(db).filter(row => row.purpose !== 'settle' && String(row.at) > last.at);
    if (supply + pending + new Set(used.map(row => row.card)).size >= daily) return run;
    // Reading positions supply incidental passage context, even without
    // a save, lookup or question. Only newly open subjects count.
    const fresh = candidates.filter(c => c.eligibility?.open && !c.request &&
      !c.key.startsWith('reading:') && c.key !== 'everyday' && !seen.has(c.key));
    if (fresh.length < NEW_SUBJECTS) return;
    if (why === 'quiet') return run;
    // A cold restart has no quiet deadline. Observe quiet from discovery.
    dirtyAt = Date.now();
  }

  async function pass(why: Trigger, id: string, review: boolean) {
    if (review) await options.review(id);
    if (closed) return;
    const { data, input, stock } = write(() => {
      const { rows, ...stock } = recheck();
      if (why !== 'manual' && options.sitting()) stock.vacancies = 0;
      let data = collectCuration(db, path, new Date());
      if (data.detached.length) {
        for (const decision of data.detached) {
          storage.releaseRequests(db, decision);
          change(db, decision, 'invalidated', 'Left the deck unseen');
        }
        data = collectCuration(db, path, new Date());
      }
      // Requests arriving during admission are already in this snapshot.
      if (trigger === 'request') trigger = undefined;
      observed = stamp();
      addPrior(db, data.input);
      const input = curationView(data.input, stock);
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
      if (closed) return;
      // Date the failure when it happened so a slow call still gets the
      // full delay. input.asOf remains the frozen comparison cutoff.
      write(() => appendPass(db, data, { ...info, at: new Date().toISOString(), raw, usage,
        failure: error instanceof Error ? error.message.slice(0, 200) : 'Comparison failed' }, []));
      throw new ComparisonFailed();
    }
    if (closed) return;
    const selected = write(() => {
      const current = recheck();
      const retired = options.retirement();
      // A card parked during comparison can return to stock. Never expand
      // the frozen budget if a card was taken or retired in the meantime.
      const { closed: taken, pairs } = groups.length ? recheckList(db, data.input.candidates)
        : { closed: new Set<string>(), pairs: [] };
      const bounded = honorRequests({ ...input, vacancies: Math.min(input.vacancies, current.vacancies),
        candidates: input.candidates.filter(c => !taken.has(c.id)) }, groups, pairs);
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
      const reason = retired(plan) ?? (card && waitingCardError(card));
      if (reason) change(db, plan.id, 'invalidated', reason);
      return !reason;
    });
    const candidates = options.reviews(rows, deferredReviews);
    if (!candidates.length) return;
    const now = new Date(), zone = options.zone();
    const input: Snapshot['input'] = {
      asOf: now.toISOString(), today: learningDay(now, zone), zone,
      cutoff: storage.latestEvent(db),
      candidates, excluded: {}, evidence: [], lookupLedger: false,
    };
    const eventIds = storage.eventReferences(db, candidates.flatMap(c => c.events));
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
      input: curationView(input, { vacancies: 0 }),
    }, groups);
    const selected = publish(db, data, history, retired);
    return { batch: reviewBatch(id, input.asOf, reviewCause), decisions: selected.map(plan => plan.id) };
  }

  // The queue can contain unfinished selections from several checks, even
  // when this wake selected nothing. Never infer ownership from the wake.
  function selectingCheck(decision: string) {
    const pass = storage.selectingPass(db, decision);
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
          storage.recordAttempt(db, plan.id, { at: new Date().toISOString(), outcome, reason, ...attempt, activitySpanId });
        }
        const row = storage.selectionStatus(db, plan.id);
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
        if (why !== 'retry') dirtyAt = undefined;
        const run = write(() => due(why));
        const id = randomUUID();
        if (run) {
          try {
            await background('Curate practice', id, () => pass(run.why, id, run.review),
              { actionLabel: 'Curate practice · ' + tutorTriggers[run.why] });
          } catch (error) {
            // Let activity finish both the job and action as errors. A
            // recorded comparison failure must not strand existing picks.
            if (!(error instanceof ComparisonFailed)) throw error;
          }
        }
        if (!closed) await prepareBatch(kind);
        if (!closed && run) write(() => {
          // A source for a different card may have changed during a writer call.
          recheck();
          storage.markRetired(db, id);
        });
      }
    } finally {
      inFlight.delete(owner);
      if (!closed) storage.release(db, prefix, owner);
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
    const counts = storage.evidenceStamp(db);
    return JSON.stringify(counts) + '/' + (typeof path === 'string' ? statSync(path + '.lookups', { throwIfNoEntry: false, bigint: true })?.mtimeNs : path.lookupRevision);
  }
  let observed = stamp();
  function tick() {
    if (closed) return;
    const now = new Date();
    const zone = options.zone();
    const current = practiceDay(now, zone);
    observeComparison();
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
    } else if (!running.tutor && trigger) void start('tutor');
    else if (!running.tutor && retryAt !== undefined && now.getTime() >= retryAt) {
      trigger = 'retry';
      void start('tutor');
    } else if (!running.tutor && dirtyAt !== undefined && now.getTime() - dirtyAt >= QUIET_MS) void wake('quiet');
    if (!running.schedule && reviewsPending) void start('schedule');
  }
  // A crash may have left a committed selection without its action. Repair
  // it before the first check can retire the pick without calling a writer.
  if (options.linkBatch) {
    const pending = storage.pendingCheckLinks(db);
    for (const row of pending) options.linkBatch(reviewBatch(String(row.id), String(row.at), row.review_cause),
      preparationKind, [String(row.decision)]);
  }
  const timer = setInterval(tick, 15_000);
  timer.unref();
  // Releasing an idle working set isn't a restart. Carry the quiet
  // deadline and both learner-local day keys across the handoff.
  if (typeof path !== 'string') path.park = () => {
    observeComparison();
    if (observed !== stamp()) dirtyAt = Date.now();
    return { calendar, day, quietAt: dirtyAt === undefined ? undefined : dirtyAt + QUIET_MS, retryAt };
  };
  if (previous) tick();
  else void wake('restart');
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

export function* inspectPool(db: Store, retired: ReturnType<Options['retirement']>, check: ReturnType<Options['checks']>,
  preferReview = true) {
  for (const row of orderedPool(db, preferReview)) {
    const { plan, card } = row;
    const retiredReason = retired(plan);
    const defect = !retiredReason && card && waitingCardError(card);
    const reason = retiredReason ?? (defect || (card && check.invalid(plan, card)?.gap));
    const wait = !reason && card ? check.hold(plan, card) : undefined;
    yield { row, reason, wait, releaseRequest: !!defect && requested(plan) };
  }
}

type Bypass = { decision: string; reason: string };
export function takeReady(db: Store, retired: ReturnType<Options['retirement']>,
  check: ReturnType<Options['checks']>, bypassed: Bypass[], preferReview: boolean) {
  for (const { row: { plan, card }, reason, wait, releaseRequest } of inspectPool(db, retired, check, preferReview)) {
    if (releaseRequest) storage.releaseRequests(db, plan.id);
    if (reason) change(db, plan.id, 'invalidated', reason);
    if (reason || wait || !card) {
      bypassed.push({ decision: plan.id, reason: reason ?? wait ?? 'Still preparing' });
      continue;
    }
    change(db, plan.id, 'assigned', 'Taken from ready pool');
    return { card, plan };
  }
}

export function recordServing(db: Store, s: State, card: QueuedCard, detail: object) {
  const p = s.practice;
  const session = p.session!;
  const opener = p.cards.slice(0, p.index).find(c => c.followUp?.id === card.id || c.retry?.id === card.id ||
    c.correctionRecall?.id === card.id || c.id === card.followUpTo);
  const parent = opener?.id ?? card.followUpTo ?? card.retryOf;
  const decision = card.curation?.decision ?? opener?.curation?.decision ??
    storage.parentDecision(db, parent ?? card.id) ?? null;
  const reason = card.retryOf ? 'Retry' :
    parent || card.stage === 'first' ? 'Owed follow-up' :
    card.purpose === 'settle' && (!decision || !storage.requestTitles(db, decision).length)
      ? 'Review schedule' : card.curation ? 'Prepared opening' :
      card.purpose ? 'Resumed deck' : 'Explicit queue';
  storage.saveServing(db, { session: session.id, card: card.id, position: p.index, at: new Date().toISOString(),
    decision, reason, detail: JSON.stringify({ ...detail, parent, sourceAnswerId: card.sourceAnswerId, actual: card }) });
}
