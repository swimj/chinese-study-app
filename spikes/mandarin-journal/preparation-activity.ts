// Read the selecting pass only on disclosure. Keep the private snapshot, plans,
// learner submissions and judgments out of the activity response.
import type { DatabaseSync } from 'node:sqlite';
import type { ActivityRow } from './activity.ts';
import { passDecisions, reviewTriggerLabel, tutorTriggers, type RecordedAttempt } from './curation-history.ts';
import type { QueuedCard } from './journal.ts';

function writerHistory(attempts: RecordedAttempt[], jobs: ActivityRow[]) {
  // Reserve exact links first. A missing linked job must never consume a
  // different attempt's job. Older records can only suggest a pairing.
  const linked = new Set(attempts.map(a => a.activitySpanId).filter(Boolean));
  const available = jobs.filter(j => !linked.has(j.id) && j.finishedAt && j.outcome !== 'interrupted');
  const byOrder = available.length === attempts.filter(a => !a.activitySpanId).length;
  const used = new Set<string>();
  const history = attempts.map(a => {
    const job = a.activitySpanId ? jobs.find(j => j.id === a.activitySpanId) : byOrder ? available.shift() : undefined;
    if (job) used.add(job.id);
    return {
      at: a.at, outcome: a.outcome, reason: a.reason, step: a.step, draft: a.rejectedDraft ?? a.reminderDraft,
      jobId: job?.id, uncertain: !!job && !a.activitySpanId,
    };
  });
  // An interruption can leave a job (even a completed call) without a
  // committed Journal result. Do not count it as a validated attempt.
  const unmatched = jobs.filter(j => !used.has(j.id)).map(j => j.id);
  return { attempts: history, unmatched };
}

type Event = { kind: string; at: string | null };
type Serving = { reason: string; assigned: string; shown: string | null; events: Event[] };

function servingHistory(db: DatabaseSync, decision: string, card: string) {
  // Follow-ups inherit the decision. Past mistakes can reuse the card ID.
  // Display receipts and answers identify a card within one session.
  const rows = db.prepare(`SELECT s.session,s.reason,s.at AS assigned,p.at AS shown
    FROM curation_servings s LEFT JOIN practice_presentations p ON p.session_id=s.session AND p.card_id=s.card
    WHERE s.decision=? AND s.card=? ORDER BY s.rowid`).all(decision, card);
  if (!rows.length) return [];
  const actions = db.prepare(`SELECT e.at, CASE
      WHEN e.kind='answer' AND e.context_json->>'$.outcome'='revealed' THEN 'revealed'
      ELSE e.kind END AS kind, undo.at AS undone
    FROM events e LEFT JOIN events undo ON e.kind='admissionWithdrawn'
      AND undo.kind='admissionWithdrawalUndone' AND undo.ref=e.id
    WHERE (e.ref=? OR (e.kind='skip' AND e.context_json->>'$.cardId'=?))
      AND e.kind IN ('answer','lesson','refresh','reminder','knownContrast','skip','admissionWithdrawn')
      AND e.context_json->>'$.sessionId'=? ORDER BY e.seq`);
  return rows.map(({ session, reason, assigned, shown }, i): Serving => {
    // A second assignment within the same session needs a timestamp as
    // well. Don't repeat the session's single display receipt on a replay.
    const next = rows.slice(i + 1).find(row => row.session === session);
    const repeated = !!next || rows.slice(0, i).some(row => row.session === session);
    const belongs = (at: string | null) => !repeated || !!at && at >= String(assigned) && (!next || at < String(next.assigned));
    const events: Event[] = [];
    for (const row of actions.all(card, card, session)) {
      const at = row.at === null ? null : String(row.at);
      if (!belongs(at)) continue;
      events.push({ kind: String(row.kind), at });
      if (row.undone) events.push({ kind: 'admissionWithdrawalUndone', at: String(row.undone) });
    }
    return {
      reason: String(reason), assigned: String(assigned), shown: shown && belongs(String(shown)) ? String(shown) : null, events,
    };
  });
}

function preparedExercises(db: DatabaseSync, decision: string, card: QueuedCard) {
  const exercise = (c: QueuedCard) => ({
    kind: c.kind, prompt: c.prompt, hint: c.hint, translation: c.translation, choices: c.choices,
    instruction: c.kind === 'revision' ? c.instruction : undefined,
    expected: c.kind === 'lesson' || c.kind === 'refresh' ? undefined : c.answer || c.readCheck?.meaning || c.reminder?.meaning,
    explanation: c.explanation || c.refresher?.note || c.teaching?.map(b => b.parts.map(p => p.text).join(' ')).join('\n'),
    // Older sources can contain private planning notes instead of an encounter.
    source: c.sourceIsEncounter ? c.source : undefined, servings: servingHistory(db, decision, c.id),
  });
  const paired = card.followUp ?? card.contrastQuiz ?? (card.correctionRecall && {
    ...card.correctionRecall, kind: 'recall' as const, choices: [], source: card.source, sourceIsEncounter: card.sourceIsEncounter,
  });
  return paired ? [exercise(card), exercise(paired)] : [exercise(card)];
}

export function preparationTrace(db: DatabaseSync, action: ActivityRow, spans: ActivityRow[]) {
  const legacyWriter = action.label === 'Previously queued · Prepare curated practice';
  const legacyComparison = action.label === 'Previously queued · Curate practice';
  if (!legacyWriter && !legacyComparison && !action.label.startsWith('Scheduled reviews · ') &&
      !action.label.startsWith('Curate practice · ')) return;
  const writers = spans.filter(s => s.kind === 'job' && s.label.startsWith('Prepare curated practice'));
  const reference = action.reference ?? writers[0]?.reference;
  if (!reference || !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='curation_passes'").get()) return null;
  // Before scheduled checks had a row, the fallback action covered just one
  // decision. Don't attribute its costs or calls to the rest of that pass.
  const single = legacyWriter && db.prepare('SELECT pass FROM curation_decisions WHERE id=?').get(reference);
  const id = single ? String(single.pass) : reference;
  const pass = db.prepare('SELECT trigger,review_cause,failure FROM curation_passes WHERE id=?').get(id);
  if (!pass) return null;
  const scheduled = pass.trigger === 'schedule';
  const trigger = scheduled ? reviewTriggerLabel(pass.review_cause)
    : tutorTriggers[pass.trigger as keyof typeof tutorTriggers] ?? 'Trigger not recorded';
  const decisions = passDecisions(db, id).filter(d => !single || d.id === reference);
  const cards = decisions.filter(d => d.group.decision === 'selected').map(d => {
    const p = d.preparation;
    const attempts = p?.attempts ?? [];
    // The current status and timestamp are overwritten on assignment,
    // return and retirement. Only a saved card or receipt establishes success.
    const ready = !!p?.card || attempts.some(a => a.outcome === 'ready') || p?.status === 'assigned' || p?.status === 'ready';
    const result = ready ? 'ready' : p?.status === 'selected' ? 'incomplete' : p?.status ?? 'unknown';
    const review = scheduled ? p?.plan?.members?.[0]?.practice : undefined;
    return {
      due: review?.due, stage: review?.stage,
      focus: d.group.focus, forms: d.forms, rationale: d.group.rationale, adjustment: d.group.adjustment,
      result, status: p?.status, statusAt: p?.at, detail: p?.detail,
      ...writerHistory(attempts, writers.filter(j => j.reference === d.id)),
      exercises: p?.card ? preparedExercises(db, d.id, p.card) : [],
    };
  });
  const others = decisions.filter(d => d.group.decision !== 'selected').map(({ group }) => ({
    focus: group.focus, decision: group.decision, rationale: group.rationale, reason: group.infeasibilityReason,
  }));
  return { scheduled, trigger, legacyComparison, single: !!single, failure: pass.failure, cards, others };
}
