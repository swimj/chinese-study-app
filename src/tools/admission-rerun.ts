// Revisit earlier admissions and reading encounters with the current judge.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  activeWithdrawals, admitted, admissionSource, EXPLICIT_SOURCE, isAdmission, legacyAdmissionEvent, legacySaves, withEncounterEvidence,
  type AdmissionBody, type AdmissionInput,
} from './src/intake/admission.ts';
import { hasPracticeSlice, invalidatePractice } from './src/storage/practice-storage.ts';
import { engine, judgeAdmission, readAdmissionHistory } from './journal.ts';
import {
  admittedWithLookups, lookupCandidates, lookupOutcomes, lookupRequest, lookupReviews, storeLookupReview, type LookupReview,
} from './src/intake/lookup-admission.ts';
import { describeLookupSources, readingEvidence } from './src/reading/lookup-encounters.ts';
import { demoTutor, practiceHistoryByForm } from './src/practice/practice.ts';
import {
  addJudgment, appendEvent, events, hasRecord, judgments, meta, targets,
  type JudgmentRecord, type NewEvent, type RecordedEvent, type Target,
} from './src/storage/record.ts';
import { copyPath, fixturePath, isPrimaryCheckout, livePath } from './src/storage/storage.ts';
import { describeSaved, type WordIntake } from './src/intake/word-intake.ts';

type History = ReturnType<typeof readAdmissionHistory>;
type Saved = History['saved'][number];
type Backend = NonNullable<Parameters<typeof judgeAdmission>[1]>;
type Candidate = {
  eventId: string;
  legacyEvent?: NewEvent;
  input: AdmissionInput;
  excludeIds: string[];
};
type Planned = { candidate: Candidate; judgment: JudgmentRecord & { body: AdmissionBody } };

function readBasis(db: DatabaseSync, path: string) {
  if (!hasRecord(db))
    throw new Error('This journal predates the event record. Open a disposable copy with the current journal before rejudging it.');
  const row = db.prepare('SELECT revision FROM journal WHERE id=1').get();
  if (!row) throw new Error('This database has no journal.');
  const targetList = targets(db);
  const read = readingEvidence(path);
  const basis = {
    revision: row.revision, eventList: events(db), judgmentList: judgments(db), targetList,
    admitFrom: meta(db, 'admit_from'), legacyTargets: legacySaves(db, targetList),
    lookups: read(), reviews: lookupReviews(db),
  };
  const fingerprint = createHash('sha256').update(JSON.stringify(basis)).digest('hex');
  return { ...basis, fingerprint, supports: read.supports };
}

function readSnapshot(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('BEGIN');
    return { ...readBasis(db, path), history: readAdmissionHistory(db) };
  } finally {
    db.close();
  }
}

function inputFor(
  history: History,
  forms: string[],
  targetByForm: Map<string, Target>,
  explicit: boolean | null,
  event?: RecordedEvent,
  intake?: WordIntake,
): AdmissionInput {
  const context = intake?.context || textValue(event?.context.context) || textValue(event?.context.respondingTo);
  const items = forms.map((form) => {
    const matching = history.saved.filter((item) => item.kind === 'Word' && item.title === form);
    return matching.find((item) => intake?.savedIds?.includes(item.id)) ??
      matching.find((item) => context && item.source === context) ??
      matching[0];
  });
  const prepared = items.filter((item): item is Saved => item !== undefined);

  const sourceContext = context || prepared.find(item => item.source && item.source !== item.title)?.source;
  const linkedReply = intake && history.tutor.findLast((turn) =>
    turn.role === 'assistant' && turn.wordIntakeId === intake.id && turn.wordRequestId === intake.requestId,
  )?.text;
  // Older ready replies described the queue, and newer replies can name practice as a suffix.
  const explanation = linkedReply?.replace(/\n\nI’ll also bring [^\n]+ into practice\.$/, '').trim();
  const explainedByReply = explanation && !explanation.startsWith('Ready for vocabulary practice:') ? explanation : undefined;
  return {
    explicit,
    forms: forms.map((form, index) => {
      const item = items[index];
      const target = targetByForm.get(form);
      return {
        form,
        pinyin: item?.word?.pinyin ?? target?.pinyin ?? '',
        gloss: item?.word?.meaning ?? item?.detail ?? target?.gloss ?? '',
        example: item?.word?.example ?? '',
      };
    }),
    sent: textValue(event?.context.sent) || event?.text || intake?.text || '',
    ...(sourceContext ? { context: sourceContext } : {}),
    replies: intake?.history?.map(({ reply }) => reply) ?? [],
    explanation: explainedByReply || textValue(event?.context.tutorSaid) || prepared.map(describeSaved).join('\n\n'),
  };
}

function textValue(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

function candidates(snapshot: ReturnType<typeof readSnapshot>): Candidate[] {
  const { eventList, judgmentList, targetList, admitFrom, legacyTargets, history } = snapshot;
  const eventById = new Map(eventList.map((event) => [event.id, event]));
  const targetByForm = new Map(targetList.map((target) => [target.form, target]));
  const intakeByEvent = new Map<string, WordIntake>();
  const savedById = new Map(history.saved.map((item) => [item.id, item]));
  const earlyIntakes = new Map<string, { intake: WordIntake; event?: RecordedEvent }>();

  for (const intake of history.wordIntakes) {
    if (intake.status !== 'ready') continue;
    const event = eventById.get(intake.id) ?? eventById.get('history-word-' + intake.id);
    if (event) intakeByEvent.set(event.id, intake);
    if (admitFrom && event?.at && event.at > admitFrom) continue;
    for (const id of intake.savedIds ?? []) {
      const item = savedById.get(id);
      if (item?.kind === 'Word' && !earlyIntakes.has(item.title)) earlyIntakes.set(item.title, { intake, event });
    }
  }

  // A model decision from a later rerun leaves the original rule as the evidence
  // for why this event belongs to the operator's review.
  const ruledForms = new Map<string, Set<string>>();
  for (const entry of judgmentList) {
    if (entry.source !== EXPLICIT_SOURCE) continue;
    const forms = ruledForms.get(entry.eventId) ?? new Set<string>();
    for (const decision of (entry.body as AdmissionBody).decisions)
      if (decision.admit) forms.add(decision.form);
    if (forms.size) ruledForms.set(entry.eventId, forms);
  }
  const out: Candidate[] = [];
  for (const [eventId, forms] of ruledForms) {
    const event = eventById.get(eventId);
    if (!event) throw new Error('An admission rule refers to a missing event ' + eventId);
    out.push({
      eventId, excludeIds: [eventId],
      input: inputFor(history, [...forms], targetByForm, true, event, intakeByEvent.get(eventId)),
    });
  }
  const legacyIds = new Set(legacyTargets.map(legacyAdmissionEvent));
  const lookupForms = new Set(snapshot.lookups.map(({ form }) => form));
  const reviewedEvents = new Set<string>();
  // Revisit an ask whose previous decision used reading evidence even if the
  // learner has since flagged all of that evidence.
  const previouslyUsedLookups = new Set<string>();
  for (const j of judgmentList) {
    if (!isAdmission(j.source)) continue;
    const body = j.body as AdmissionBody;
    if (body.failed) continue;
    if (body.request?.forms.some(w => w.encounters?.lookups?.length)) previouslyUsedLookups.add(j.eventId);
    else previouslyUsedLookups.delete(j.eventId);
  }
  for (const entry of judgmentList) {
    if (!isAdmission(entry.source) || ruledForms.has(entry.eventId) || legacyIds.has(entry.eventId) || reviewedEvents.has(entry.eventId)) continue;
    const request = (entry.body as AdmissionBody).request;
    if (!request || !(request.explicit === true || previouslyUsedLookups.has(entry.eventId) ||
        request.forms.some(w => lookupForms.has(w.form)))) continue;
    // Keep the first stored request for the action. The evidence from other
    // encounters is rebuilt as of this review, including for failed judgments.
    reviewedEvents.add(entry.eventId);
    // v1 judged bare asks and recorded deliberate saves separately by rule.
    const explicit = request.explicit === undefined ? false : request.explicit;
    out.push({ eventId: entry.eventId, excludeIds: [entry.eventId], input: { ...request, explicit } });
  }
  for (const target of legacyTargets) {
    const eventId = legacyAdmissionEvent(target);
    const source = earlyIntakes.get(target.form);
    const intent = source?.intake.intent ?? source?.event?.context.intent;
    // Older Home captures saved bare questions automatically. The presence of
    // a legacy target alone cannot tell us that the learner deliberately saved it.
    const explicit = intent === 'save' ? true : intent === 'ask' ? false : null;
    out.push({
      eventId,
      legacyEvent: eventById.has(eventId) ? undefined : {
        id: eventId, at: null, kind: 'addWord', surface: 'operator', text: target.form,
        context: { legacyAdmissionTarget: target.id, originalEventId: source?.event?.id },
      },
      excludeIds: source?.event ? [eventId, source.event.id] : [eventId],
      input: inputFor(history, [target.form], targetByForm, explicit, source?.event, source?.intake),
    });
  }
  return out;
}

function appendPlan(
  path: string, fingerprint: string, plan: Planned[], lookupPlan: LookupReview[],
) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    try {
      if (readBasis(db, path).fingerprint !== fingerprint)
        throw new Error('The journal changed during review. Rerun the command against the current journal.');
      for (const { candidate, judgment } of plan) {
        if (candidate.legacyEvent) appendEvent(db, candidate.legacyEvent);
        addJudgment(db, judgment);
      }
      for (const review of lookupPlan)
        storeLookupReview(db, review.encounter, review.source, review.body, review.at);
      if (hasPracticeSlice(db)) invalidatePractice(db);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
}

export async function rejudgeAdmissions(path: string, {
  apply = false, backend = engine, live = false,
}: { apply?: boolean; backend?: Backend; live?: boolean } = {}) {
  verifyPath(path, live);
  const database = realpathSync(path);
  const snapshot = readSnapshot(database);
  const { eventList, judgmentList, legacyTargets, fingerprint, lookups, reviews } = snapshot;
  const source = admissionSource(backend.mode);
  const withdrawn = activeWithdrawals(eventList);
  const before = admittedWithLookups(admitted(judgmentList, legacyTargets), lookupOutcomes(lookups, reviews, snapshot.supports), withdrawn);
  const plan: Planned[] = [];
  for (const candidate of candidates(snapshot)) {
    // A multi-form encounter has one replacement judgment. Preserve its full
    // evidence when reviewing a sibling; the withdrawal still overrides it.
    if (candidate.input.forms.every(w => withdrawn.has(w.form))) continue;
    const request = withEncounterEvidence(candidate.input, eventList, judgmentList, candidate.excludeIds, lookups);
    const body = await judgeAdmission(request, backend);
    const previousAt = judgmentList.findLast((entry) => entry.eventId === candidate.eventId)?.at;
    const at = new Date(Math.max(Date.now(), previousAt ? Date.parse(previousAt) + 1 : 0)).toISOString();
    const judgment = { id: randomUUID(), eventId: candidate.eventId, at, source, body };
    plan.push({ candidate, judgment });
  }
  const lookupPlan: LookupReview[] = [];
  for (const encounter of lookupCandidates(lookups.filter(e => !withdrawn.has(e.form)), reviews, source, true)) {
    const body = await judgeAdmission(lookupRequest(encounter, eventList, judgmentList), backend);
    lookupPlan.push({ encounter, source, body, at: new Date().toISOString() });
  }
  const afterEvents = admitted([...judgmentList, ...plan.map(({ judgment }) => judgment)], legacyTargets);
  const after = admittedWithLookups(afterEvents, lookupOutcomes(lookups, [...reviews, ...lookupPlan], snapshot.supports), withdrawn);
  const rejected = new Map<string, Set<string>>();
  const failures = [];
  const results = [
    ...plan.map(({ candidate, judgment }) => ({
      eventId: candidate.eventId, forms: candidate.input.forms.map(w => w.form), body: judgment.body,
    })),
    ...lookupPlan.map(({ encounter, body }) => ({ eventId: null, forms: [encounter.form], body })),
  ];
  for (const { eventId, forms, body } of results) {
    if (body.failed) {
      failures.push({ eventId, forms, reason: body.failed });
      continue;
    }
    for (const decision of body.decisions) {
      if (decision.admit) continue;
      const reasons = rejected.get(decision.form) ?? new Set<string>();
      reasons.add(decision.reason);
      rejected.set(decision.form, reasons);
    }
  }
  const history = practiceHistoryByForm(eventList);
  const removed = [...before.keys()].filter((form) => !after.has(form)).map((form) => ({
    form, reasons: [...(rejected.get(form) ?? [])], practiceEvents: history.get(form)?.length ?? 0,
  }));
  const gained = [...after].filter(([form]) => !before.has(form)).map(([form, reason]) => ({ form, reason }));
  const lookupDecisions = lookupPlan.flatMap(({ encounter, body }) => body.decisions.map(decision => ({
    ...decision, acceptedSenseId: encounter.acceptedSenseId, lookupCount: encounter.count, readingCount: encounter.readingCount,
    ...(encounter.practiceCardCount && { practiceCardCount: encounter.practiceCardCount }),
    ...(encounter.messageCount && { messageCount: encounter.messageCount }),
  })));
  if (apply && results.length) appendPlan(database, fingerprint, plan, lookupPlan);
  return { reviewed: results.length, written: apply ? results.length : 0, gained, removed, learnerRemoved: [...withdrawn.keys()].sort(), failures, lookupDecisions };
}

const usage = 'Usage: npm run journal:rejudge -- [--copy | --live] [--apply] [--demo]';
const checkout = dirname(fileURLToPath(import.meta.url));
function verifyPath(path: string, allowLive: boolean) {
  if (allowLive && !isPrimaryCheckout(checkout))
    throw new Error('Rejudge the live journal from the primary checkout. Use --copy or the default fixture in a worktree.');
  if (!existsSync(path)) throw new Error('Journal does not exist at ' + path);
  const live = livePath();
  if (!existsSync(live)) return;
  const candidate = statSync(path);
  const original = statSync(live);
  if (!allowLive && candidate.dev === original.dev && candidate.ino === original.ino)
    throw new Error('The selected file is the live journal. Select it explicitly with --live from the primary checkout.');
}

async function main() {
  const { values } = parseArgs({ options: {
    copy: { type: 'boolean' }, live: { type: 'boolean' }, apply: { type: 'boolean' },
    demo: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (values.copy && values.live) throw new Error(usage);
  const profile = values.live ? 'live' : values.copy ? 'copy' : process.env.JOURNAL_PROFILE || 'fixture';
  if (process.env.JOURNAL_DB || (profile !== 'fixture' && profile !== 'copy' && profile !== 'live'))
    throw new Error('Rejudge accepts fixture, copy or live profiles. ' + usage);
  const paths = { fixture: fixturePath(checkout), copy: copyPath(checkout), live: livePath() };
  const path = paths[profile];
  const backend: Backend = values.demo
    ? { ...engine, mode: 'demo', tutor: async (input) => demoTutor(input) }
    : engine;
  if (backend.mode === 'demo' && !values.demo)
    throw new Error('Configure OPENAI_API_KEY for the current model or explicitly pass --demo to use the offline judge.');
  const result = await rejudgeAdmissions(path, { apply: values.apply, backend, live: profile === 'live' });
  const mode = values.apply ? 'Applied' : 'Dry run';
  console.log(`${mode} (${admissionSource(backend.mode)}) · ${result.reviewed} reviewed · ${result.written} judgments written`);
  console.log(`Losing admission and leaving all practice · ${result.removed.length}`);
  for (const { form, reasons, practiceEvents } of result.removed) {
    const history = practiceEvents ? ` · practice history (${practiceEvents} ${practiceEvents === 1 ? 'event' : 'events'})` : '';
    console.log(`  ${form}${history} — ${reasons.join(' / ')}`);
  }
  console.log(`Removed by the learner · ${result.learnerRemoved.length}`);
  for (const form of result.learnerRemoved) console.log(`  ${form} · removed in practice`);
  console.log(`Gaining admission · ${result.gained.length}`);
  for (const { form, reason } of result.gained) console.log(`  ${form} — ${reason}`);
  if (result.lookupDecisions.length) console.log(`Lookup decisions · ${result.lookupDecisions.length}`);
  for (const decision of result.lookupDecisions) {
    const { form, acceptedSenseId, lookupCount, admit, reason } = decision;
    const label = acceptedSenseId ? `${form} (${acceptedSenseId})` : form;
    console.log(`  ${label} · ${lookupCount} lookups in ${describeLookupSources(decision)} · ${admit ? 'teach' : 'recognition'} — ${reason}`);
  }
  for (const { eventId, forms, reason } of result.failures)
    console.error(`Review failed for ${forms.join('、')} (${eventId ?? 'lookup'}) — ${reason}`);
  if (result.failures.length) process.exitCode = 1;
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
