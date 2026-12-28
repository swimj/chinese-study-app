import { eventById } from './src/storage/record.ts';
import { consistentRead } from './src/storage/journal-repository.ts';
import type { DatabaseSync } from 'node:sqlite';
import { openLocal } from './src/storage/unit.ts';
import { callbackWriting, pairedExercise, preparedWriting, type CardWriting } from './src/practice/card-writing.ts';
import { reviewTriggerLabel } from './src/practice/curation-history.ts';
import { preparationWorkers, type Plan } from './src/practice/curation-worker.ts';
import { inspectSupply, removablePracticeForms, type QueuedCard, type State } from './journal.ts';

const maxBytes = 64 * 1024;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const endpoints = {
  activity: ['hours', 'limit', 'before'],
  trace: ['id'],
  supply: [],
  card: ['id'],
};

function positive(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  return /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value) : undefined;
}

export function diagnostics(path: string, url: string) {
  const [route] = url.split('?');
  const name = route.slice('/api/diagnostics/'.length);
  if (!Object.hasOwn(endpoints, name)) return { status: 404, body: { error: 'Unknown diagnostic.' } };
  const allowed: readonly string[] = endpoints[name as keyof typeof endpoints];
  const invalid = { status: 400, body: { error: 'Invalid diagnostic parameters.' } };
  const raw = url.slice(route.length + 1);
  if (raw && raw.split('&').some(pair => !/^[^?=&]+=[^&]+$/.test(pair))) return invalid;
  const query = new URLSearchParams(raw);
  for (const [key, value] of query) {
    if (!allowed.includes(key) || query.getAll(key).length !== 1 || !idPattern.test(value)) return invalid;
  }
  const hours = positive(query.get('hours'), 24, 720);
  const limit = positive(query.get('limit'), 20, 100);
  const id = query.get('id');
  if (!hours || !limit || (allowed.includes('id') && !id) || url.includes('#')) return invalid;

  const now = new Date();
  const output = responseBudget(now);
  using db = openLocal(path, { readOnly: true });
  const body = consistentRead(db, () => {
    switch (name) {
      case 'activity': return activity(db, output, now, hours, limit, query.get('before'));
      case 'trace': return trace(db, output, id!);
      case 'supply': return supply(db, output, path, now);
      case 'card': return card(db, output, id!);
      default: throw new Error('Missing diagnostic handler');
    }
  });
  if (Buffer.byteLength(JSON.stringify(body)) >= maxBytes)
    return { status: 200, body: output.reply({ truncated: true, message: 'Record exceeds the diagnostic size limit.' }) };
  return { status: 200, body };
}

type Output = ReturnType<typeof responseBudget>;
function responseBudget(now: Date) {
  let truncated = false;
  // Only projected fields reach this boundary. Also withhold apparent secrets
  // and local paths embedded in otherwise displayable learner or tutor text.
  function text(value: unknown, cap = 160) {
    if (typeof value !== 'string') return null;
    const credential = /\b(?:bearer\s|sk-|gh[pousr]_|github_pat_|api[_ -]?key|password|(?:secret|token)\s*[:=])|:\/\/[^/\s]+@/i;
    const localPath = /(?:^|[\s("'=:\uFF1A])(?:~?\/[^\s/]|\.\.?\/|[a-z]:\\)|file:\/\//i;
    if (credential.test(value) || localPath.test(value)) return '[withheld]';
    if (value.length <= cap) return value;
    truncated = true;
    return value.slice(0, cap).replace(/[\uD800-\uDBFF]$/, '') + '…';
  }
  const reply = (data: object) => ({ observedAt: now.toISOString(), truncated, ...data });
  function page<T>(items: T[], limit: number) {
    // Reserve space for the action, totals and continuation outside the list.
    let remaining = maxBytes - 8192;
    for (const [index, item] of items.entries()) {
      remaining -= Buffer.byteLength(JSON.stringify(item)) + 1;
      if (index === limit || remaining < 0) {
        truncated = true;
        return items.slice(0, index);
      }
    }
    return items;
  }

  function span(row: Record<string, unknown>) {
    const label = String(row.label).replace(/^(Prepare curated practice · \S+) [\s\S]*$/, '$1');
    return { ...row, id: String(row.id), label: text(label), outcome: text(row.outcome) ?? 'unfinished',
      durationMs: row.finishedAt ? Date.parse(String(row.finishedAt)) - Date.parse(String(row.startedAt)) : null };
  }

  function action(row: Record<string, unknown>) {
    const { latestAt, ...fields } = row;
    const { durationMs: ownMs, ...summary } = span(fields);
    return { ...summary, ownMs, throughMs: Date.parse(String(latestAt)) - Date.parse(String(row.startedAt)) };
  }

  const list = (values?: string[]) => {
    if (values && values.length > 8) truncated = true;
    return values?.slice(0, 8).map(value => text(value, 100));
  };
  return { text, list, page, span, action, reply };
}

const spanFields = 's.id,s.kind,s.label,s.phase,s.startedAt,s.finishedAt,s.outcome';
// Every span in the group, including the action, uses the same actionId and UTC ISO timestamps.
const actionFields = `${spanFields},
  (SELECT max(coalesce(finishedAt,startedAt)) FROM activity_spans WHERE actionId=s.id) AS latestAt,
  (SELECT count(*) FROM activity_spans WHERE actionId=s.id AND finishedAt IS NULL) AS unfinishedSpans,
  (SELECT count(*) FROM activity_spans WHERE actionId=s.id AND kind='model') AS calls,
  (SELECT coalesce(sum(costUsd),0) FROM activity_spans WHERE actionId=s.id AND kind='model') AS knownUsd,
  (SELECT count(*) FROM activity_spans WHERE actionId=s.id AND kind='model' AND costUsd IS NULL) AS unpriced,
  (SELECT count(*) FROM activity_spans WHERE actionId=s.id AND kind!='action' AND
    (lower(outcome) IN ('error','interrupted','incomplete','feedback unavailable','rejected before execution',
      'openai declined the decision') OR outcome LIKE 'HTTP %' OR outcome LIKE '%failed' OR outcome LIKE '%timed out'
      OR outcome LIKE 'Invalid %' OR outcome LIKE 'Missing %' OR outcome LIKE 'Unexpected %'
      OR outcome LIKE 'Incomplete %' OR outcome LIKE 'Inconsistent %')) AS failedSteps`;

const actionTimingNote = 'ownMs is the server reply time for foreground actions and the first segment for background actions. ' +
  'throughMs covers all recorded work through the latest finish or unfinished start. ' +
  'unfinishedSpans counts the action and steps with no finish. When this count is above zero, throughMs is incomplete. ' +
  'Unfinished spans may be running or interrupted, as their outcome shows.';

function activity(db: DatabaseSync, { reply, page, action }: Output, now: Date, hours: number, limit: number, before: string | null) {
  const since = new Date(+now - hours * 3600000).toISOString();
  const cursor = before && db.prepare("SELECT startedAt,rowid FROM activity_spans WHERE kind='action' AND id=?").get(before);
  if (before && !cursor) return reply({ message: 'No recorded action for this page cursor.' });
  const totals = db.prepare(`SELECT count(*) FILTER (WHERE kind='action') AS actions,
      count(*) FILTER (WHERE kind='model') AS calls,
      count(*) FILTER (WHERE kind='model' AND costUsd IS NULL) AS unpriced,
      coalesce(sum(costUsd) FILTER (WHERE kind='model'),0) AS knownUsd
    FROM activity_spans WHERE kind IN ('action','model') AND startedAt BETWEEN ? AND ?`).get(since, now.toISOString());
  const rows = db.prepare(`SELECT ${actionFields} FROM activity_spans s
    WHERE kind='action' AND startedAt>=? AND startedAt<=?
    ${cursor ? 'AND (startedAt,rowid)<(?,?)' : ''} ORDER BY startedAt DESC,rowid DESC LIMIT ?`)
    .all(since, now.toISOString(), ...(cursor ? [cursor.startedAt, cursor.rowid] : []), limit + 1);
  const actions = page(rows.map(action), limit);
  const nextBefore = rows.length > actions.length ? actions.at(-1)?.id : null;
  return reply({ since, totals, actions, nextBefore, note: actionTimingNote, ...(!actions.length && {
    message: 'No recorded actions in this part of the window.' }) });
}

function trace(db: DatabaseSync, { reply, page, span, action, text }: Output, id: string) {
  const root = db.prepare(`SELECT ${actionFields} FROM activity_spans s WHERE kind='action' AND id=?`).get(id);
  if (!root) return reply({ message: 'No recorded action with that ID.' });
  const steps = db.prepare(`SELECT ${spanFields},parentId,provider,model,costUsd,costSource
    FROM activity_spans s WHERE actionId=? AND kind!='action' ORDER BY startedAt,rowid LIMIT 201`).all(id);
  return reply({ action: action(root), steps: page(steps.map(step => ({
    ...span(step), model: text(step.model), provider: text(step.provider),
  })), 200), note: actionTimingNote });
}

function supply(db: DatabaseSync, { reply, page }: Output, path: string, now: Date) {
  const inventory = inspectSupply(db, path, now);
  const workers = preparationWorkers(db);
  const comparisons = page(history(db, false), 10);
  const scheduledReviews = page(history(db, true), 3);
  const latest = comparisons[0];
  const { deck, pool } = inventory;
  const reason = deck.current ? 'The current deck has a card.'
    : deck.wrappingUp ? 'Only owed follow-ups are eligible during wrap-up.'
    : deck.stopped === 'failed' ? 'The session stopped after preparation failures.'
    : pool.ready || deck.queueEligible ? 'Cards are available for Daily mix.'
    : workers.tutor || workers.schedule ? 'A practice worker is active.'
    : pool.preparing ? 'Selections await preparation.'
    : latest?.result === 'failed' ? 'The latest recorded comparison failed.'
    : (latest?.rejected || latest?.failedPreparations) && !latest.written ? 'Preparation failed to produce cards for the latest comparison.'
    : pool.invalid || deck.retired ? 'Ineligible cards were excluded from these counts.'
    : pool.waiting || deck.queued ? 'Cards are waiting for eligibility.'
    : !latest ? 'No comparison recorded.'
    : !latest.selected ? 'The latest comparison selected no cards.'
    : 'No eligible cards remain.';
  return reply({ ...inventory, workers, reason, comparisons, scheduledReviews,
    note: 'Routine checks without a comparison are not recorded. Null counts were not recorded. ' +
      'Preparing counts unfinished selections. Workers indicate current activity.' });
}

// Match the private curation trace's counts without loading its frozen prompt,
// candidates, drafts or provider errors. Count cards, not individual retries.
function history(db: DatabaseSync, schedule: boolean) {
  // A read-only report may run before the journal has upgraded this copy.
  const cause = schedule && db.prepare("SELECT 1 FROM pragma_table_info('curation_passes') WHERE name='review_cause'").get()
    ? 'review_cause' : 'NULL';
  const rows = db.prepare(`SELECT id,at,trigger,${cause} AS review_cause,failure IS NOT NULL AS failed,
      stock_json->>'$.supply' AS supply,stock_json->>'$.target' AS target,
      stock_json->>'$.pending' AS pending,stock_json->>'$.vacancies' AS vacancies,
      json_array_length(stock_json,'$.held') AS held,json_array_length(stock_json,'$.kept') AS kept
    FROM curation_passes WHERE trigger${schedule ? '=' : '!='}'schedule' ORDER BY seq DESC LIMIT ?`)
    .all(schedule ? 4 : 11);
  const counts = db.prepare(`SELECT count(*) AS selected,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM json_each(p.attempts) a WHERE a.value->>'$.outcome'='ready')) AS written,
      count(*) FILTER (WHERE p.attempts->>'$[#-1].outcome' IN ('failed','deferred')) AS rejected,
      count(*) FILTER (WHERE json_array_length(p.attempts)>1) AS retried,
      count(*) FILTER (WHERE p.status='failed') AS failed
    FROM curation_decisions d JOIN curation_preparations p ON p.decision=d.id WHERE d.pass=?`);
  const retired = db.prepare('SELECT count(*) AS n FROM curation_preparations WHERE retired_in=?');
  return rows.map(row => {
    const c = counts.get(row.id)!;
    const recorded = schedule || row.kept !== null;
    return { id: row.id, at: row.at, trigger: row.trigger, result: row.failed ? 'failed' : 'complete',
      ...(schedule && { reviewCause: reviewTriggerLabel(row.review_cause) }),
      supply: row.supply, target: row.target, pending: row.pending, vacancies: row.vacancies,
      kept: row.kept, held: row.held, selected: c.selected,
      written: recorded ? c.written : null, rejected: recorded ? c.rejected : null,
      retried: recorded ? c.retried : null, failedPreparations: c.failed,
      retired: row.kept !== null ? retired.get(row.id)!.n : null };
  });
}

function card(db: DatabaseSync, { reply, text, list }: Output, id: string) {
  const record = findCard(db, id);
  if (!record) return reply({ message: 'No recorded card or answer with that ID.' });
  const { exercise: c, attempt, pending, served, plan } = record;
  const source = c.correction && eventById(db, c.correction.eventId);
  return reply({
    card: { id: c.id, kind: c.kind, prompt: text(c.prompt, 1600), hint: text(c.hint, 400),
      translation: text(c.translation, 400),
      instruction: c.kind === 'revision' ? text(c.instruction, 400) : undefined,
      choices: list(c.choices), expectedAnswer: text(c.answer || c.readCheck?.meaning || c.reminder?.meaning, 800),
      accepted: list(c.accepted), targets: list(removablePracticeForms(c)),
      purpose: c.purpose, rationale: text(c.rationale ?? plan?.group.rationale, 200),
      writtenAt: text(record.writing.writtenAt) ?? 'not recorded', writerVersion: text(record.writing.writerVersion) ?? 'not recorded',
      selection: text(served?.reason), assignedAt: served?.at ?? null, displayedAt: served?.displayed ?? null,
      ...(source?.kind === 'chat' && { chat: { threadId: text(source.ref), messageId: text(source.id), quick: !!source.context.quick } }),
      sourceKinds: list(sourceKinds(c, plan)) ?? null },
    answer: attempt || pending ? { id: attempt?.id ?? pending?.id, text: text(attempt?.answer ?? pending?.answer, 1200),
      outcome: attempt?.result.outcome, correct: attempt?.result.correct, feedback: text(attempt?.result.feedback, 1200),
      pending: !!pending || !!attempt?.pendingFeedback, flagged: !!attempt?.flagged } : null,
    note: 'Null details are unrecorded or inapplicable. Assignment alone does not confirm display.',
  });
}

function sourceKinds(c: QueuedCard, plan?: Plan) {
  const kinds = new Set<string>();
  for (const member of plan?.members ?? []) {
    for (const kind of member.sources) kinds.add(kind);
    if (member.material?.reading) kinds.add('reading');
  }
  if (c.externalNoteId) kinds.add('external');
  if (c.readingSense) kinds.add(c.readingSense.source?.kind ?? 'reading');
  if (c.readCheck) kinds.add('read-check');
  if (c.savedWordId) kinds.add('word-piece');
  if (!kinds.size && c.sourceIsEncounter) kinds.add('encounter');
  return kinds.size ? [...kinds] : undefined;
}

function findCard(db: DatabaseSync, id: string) {
  const state = db.prepare('SELECT practice,pending FROM practice_state WHERE id=1').get()!;
  const p: State['practice'] = JSON.parse(String(state.practice));
  const exact = db.prepare('SELECT body FROM practice_attempts WHERE id=?').get(id);
  const pending = !exact && (p.pendingRecall?.id === id || p.pendingRecall?.card.id === id) ? p.pendingRecall : undefined;
  const current = p.cards[p.index];
  const unanswered = current?.id === id && !p.result && !p.session?.ended;
  // Historical replays reused card IDs. Bind a specific answer to its original
  // serving and never borrow that answer for a later unanswered assignment.
  const answer = exact ?? (!pending && !unanswered && db.prepare(`SELECT body FROM practice_attempts
    WHERE body->>'$.card.id'=? ORDER BY position DESC LIMIT 1`).get(id));
  let attempt: State['attempts'][number] | undefined = answer ? JSON.parse(String(answer.body)) : undefined;
  const cardId = attempt?.card.id ?? pending?.card.id ?? id;
  const session = attempt && db.prepare("SELECT context_json->>'$.sessionId' AS session FROM events WHERE id=?").get(attempt.id)?.session;
  const served = db.prepare(`SELECT s.at,s.reason,s.session,s.decision,s.detail->'$.actual' AS actual,p.at AS displayed
    FROM curation_servings s LEFT JOIN practice_presentations p ON p.card_id=s.card AND p.session_id=s.session
    WHERE s.card=? ${exact && session ? 'AND s.session=?' : ''} ORDER BY s.rowid DESC LIMIT 1`)
    .get(cardId, ...(exact && session ? [session] : []));
  if (!exact && session && served && session !== served.session) attempt = undefined;
  const queued: QueuedCard[] = JSON.parse(String(state.pending));
  const deck = [...p.cards, ...queued];
  let exercise: QueuedCard | undefined = attempt?.card ?? pending?.card ??
    (unanswered ? current : undefined) ?? (served?.actual ? JSON.parse(String(served.actual)) : undefined) ??
    deck.find(card => card.id === id);
  // A reserved follow-up may not yet have a serving, or even a deck slot.
  if (!exercise) {
    for (const opener of deck) {
      const next = [opener.retry, opener.secondFollowUp, pairedExercise(opener)].find(card => card?.id === id);
      if (next) { exercise = next; break; }
    }
  }
  const decision = exercise?.curation?.decision ?? served?.decision;
  const record = decision
    ? db.prepare('SELECT decision,plan,card,attempts FROM curation_preparations WHERE decision=?').get(decision)
    : !exercise?.writing && db.prepare(`SELECT decision,plan,card,attempts FROM curation_preparations
        WHERE ? IN (card->>'$.id',card->>'$.followUp.id',card->>'$.contrastQuiz.id',card->>'$.correctionRecall.id') LIMIT 1`).get(cardId);
  const plan: Plan | undefined = record ? JSON.parse(String(record.plan)) : undefined;
  let writing: Partial<CardWriting> | undefined = exercise?.writing;
  if (!writing && record && record.card) {
    const root: QueuedCard = JSON.parse(String(record.card));
    exercise ??= root.id === cardId ? root : pairedExercise(root);
    if (exercise) writing = preparedWriting(db, String(record.decision), root, exercise, JSON.parse(String(record.attempts)));
  }
  if (!exercise || exercise.id !== cardId) return;
  writing ??= callbackWriting(db, exercise) ?? {};
  return { exercise, attempt, pending, served, plan, writing };
}
