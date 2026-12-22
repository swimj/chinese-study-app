import type { DatabaseSync } from 'node:sqlite';
import type { RecordedAttempt } from './curation-history.ts';
import type { QueuedCard } from './journal.ts';

export type CardWriting = { writtenAt: string; writerVersion: string };

export function pairedExercise(card: QueuedCard): QueuedCard | undefined {
  return card.followUp ?? card.contrastQuiz ?? (card.correctionRecall && {
    ...card.correctionRecall, kind: 'recall', choices: [], source: card.source, sourceIsEncounter: card.sourceIsEncounter,
  });
}

function hasActivity(db: DatabaseSync) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE name='activity_spans'").get();
}

// A successful provider response can still be a rejected draft. Start at the
// committed attempt and follow only its exact job link, never timeline order.
export function preparedWriting(db: DatabaseSync, decision: string, root: QueuedCard,
  card: QueuedCard, attempts: RecordedAttempt[]): Partial<CardWriting> | undefined {
  const saved = root.id === card.id ? root : pairedExercise(root);
  if (saved?.id !== card.id || saved.prompt !== card.prompt || saved.answer !== card.answer) return;
  if (saved.writing) return saved.writing;
  const ready = attempts.find(a => a.outcome === 'ready');
  if (!ready || root.kind === 'read') return;

  // A word lesson survives a rejected first recall. Other pairs are written
  // together by one call, including the accompanying quiz or recall.
  const lesson = root.kind === 'lesson' && !root.correction && !root.contrastPair && root.id === card.id;
  const retained = attempts.find(a => a.step === 'firstRecall' && a.acceptedLesson?.id === root.id);
  const receipt = lesson && retained ? retained : ready;
  const writer = root.kind === 'reminder' ? 'reminder' : root.kind === 'refresh' ? 'refresh'
    : root.correction ? 'correctionLesson' : root.contrastPair ? 'contrastLesson'
    : lesson ? 'teach' : 'practiceGen';
  if (receipt.activitySpanId && hasActivity(db)) {
    const calls = db.prepare(`SELECT r.label,r.finishedAt FROM activity_spans j JOIN activity_spans r
      ON r.actionId=j.actionId AND r.parentId=j.id
      WHERE j.id=? AND j.reference=? AND j.kind='job' AND r.kind IN ('run','model') AND r.outcome='ok'
        AND r.finishedAt IS NOT NULL`)
      .all(receipt.activitySpanId, decision)
      .filter(r => String(r.label).split('-')[0] === writer);
    if (calls.length === 1)
      return { writerVersion: String(calls[0].label), writtenAt: String(calls[0].finishedAt) };
  }
  // The attempt time records acceptance for its final writer. It cannot
  // date an earlier teaching call that ran before the first recall.
  if (!lesson) return { writtenAt: receipt.at };
}

// An old callback event identifies both the actual cue and the answer whose
// feedback wrote it. A retry can share that answer ID while showing another cue.
export function callbackWriting(db: DatabaseSync, card: QueuedCard): Partial<CardWriting> | undefined {
  if (!card.sourceAnswerId) return;
  const event = db.prepare(`SELECT ref FROM events WHERE kind='callback'
    AND context_json->>'$.cardId'=? AND context_json->>'$.prompt'=?`).get(card.id, card.prompt);
  if (!event?.ref) return;
  if (hasActivity(db)) {
    const calls = db.prepare(`SELECT r.label,r.finishedAt FROM activity_spans a JOIN activity_spans r
      ON r.actionId=a.actionId AND r.parentId=a.id
      WHERE a.reference=? AND a.kind IN ('action','job') AND r.kind IN ('run','model') AND r.outcome='ok'
        AND (r.label='feedback' OR r.label GLOB 'feedback-v[0-9]*')`).all(event.ref);
    if (calls.length === 1 && calls[0].finishedAt)
      return { writerVersion: String(calls[0].label), writtenAt: String(calls[0].finishedAt) };
  }
  const judgment = db.prepare(`SELECT at,body_json->>'$.prompt' AS prompt FROM judgments
    WHERE event_id=? AND source='tutor' AND body_json->>'$.kind'='retry'`).get(event.ref);
  if (judgment?.prompt) return { writerVersion: String(judgment.prompt), writtenAt: String(judgment.at) };
}
