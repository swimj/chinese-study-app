// Delivery is separate from the tutor's inferences and from exercise assignment.
// A browser receipt identifies a stored reply. The browser never supplies its
// contents, learner, objective, timestamp or apparent teaching history.
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { State } from './journal.ts';
import { practiceContext, transaction } from './practice-storage.ts';
import { eventById, meta, setMeta } from './record.ts';
import { currentCard } from './session.ts';
import type { Beat } from './teaching.ts';

const id = z.string().min(1).max(512);
export const displayInput = z.array(z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('card'), session: id, id }),
  z.strictObject({ kind: z.literal('annotation'), id, index: z.number().int().nonnegative() }),
  z.strictObject({ kind: z.enum(['tutor', 'reflection', 'feedback', 'hook', 'external']), id }),
])).min(1).max(100);
type Display = z.infer<typeof displayInput>[number];

export function initializeTeaching(db: DatabaseSync) {
  transaction(db, 'BEGIN IMMEDIATE', () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS practice_presentations(
        session_id TEXT NOT NULL, card_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(session_id,card_id));
      CREATE TABLE IF NOT EXISTS teaching_events(
        id INTEGER PRIMARY KEY, receipt TEXT NOT NULL UNIQUE,
        event_id TEXT REFERENCES events(id), card_id TEXT, kind TEXT NOT NULL,
        at TEXT NOT NULL, objective TEXT NOT NULL, excerpt TEXT NOT NULL, forms_json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS teaching_card ON teaching_events(card_id);
      CREATE INDEX IF NOT EXISTS teaching_event ON teaching_events(event_id);`);
    syncTeaching(db);
  });
}

type Teaching = {
  receipt: string;
  event?: string;
  card?: string;
  kind: 'reply' | 'lesson' | 'reveal' | 'feedback' | 'hook' | 'external';
  objective: string;
  excerpt: string;
  forms?: string[];
};

function record(db: DatabaseSync, teaching: Teaching, at: string) {
  const { receipt, event, card, kind, objective, excerpt, forms = [] } = teaching;
  if (!excerpt.trim()) return 0;
  const inserted = db.prepare(`INSERT INTO teaching_events(receipt,event_id,card_id,kind,at,objective,excerpt,forms_json)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(receipt) DO NOTHING`)
    .run(receipt, event ?? null, card ?? null, kind, at, objective, excerpt, JSON.stringify(forms));
  if (inserted.changes && card && db.prepare("SELECT 1 FROM sqlite_schema WHERE name='opportunity_teaching'").get()) {
    // A reply may be displayed after its session ends. Resolve the card's
    // assignment in the log rather than inferring today's revision by spelling.
    db.prepare(`INSERT INTO opportunity_teaching(revision,teaching_id,objective)
      SELECT r.id,?,CASE WHEN ?='lesson' THEN r.focus ELSE ? END
        FROM curation_servings s JOIN curation_preparations p ON s.decision=p.decision
        JOIN curation_revisions r ON r.id=p.revision WHERE s.card=? ORDER BY s.at LIMIT 1`)
      .run(inserted.lastInsertRowid, kind, objective, card);
  }
  return Number(inserted.changes);
}

// Only finished lessons and explicit help choices are provable from the
// activity log alone. Historical tutorSaid text has no display receipt.
const cursor = 'teaching.through';
export function syncTeaching(db: DatabaseSync) {
  const after = Number(meta(db, cursor) ?? 0);
  const through = Number(db.prepare('SELECT max(seq) AS n FROM events').get()!.n);
  if (through <= after) return;
  for (const row of db.prepare(`SELECT id FROM events WHERE seq>? AND at IS NOT NULL AND
      (kind IN ('lesson','refresh') OR (kind='answer' AND context_json->>'outcome'='revealed'))
      ORDER BY seq`).all(after)) {
    const { id, ref, at, targets, kind, context } = eventById(db, String(row.id))!;
    const base = { receipt: 'event:' + id, event: id, card: ref ?? undefined, forms: targets };
    if (kind === 'lesson') {
      const beats = context.teaching as Beat[] | undefined;
      const sentences = context.sentences as string[] | undefined;
      const excerpt = beats?.flatMap(b => b.parts.map(p => p.text)).join('\n') || sentences?.join('\n');
      const forms = Array.isArray(context.contrastPair) ? context.contrastPair : targets;
      if (excerpt) record(db, { ...base, forms, kind: 'lesson', objective: 'Lesson · ' + forms.join('、'), excerpt }, at!);
    } else if (kind === 'refresh') {
      if (context.choice !== 'remembered' && typeof context.note === 'string')
        record(db, { ...base, kind: 'reveal', objective: 'Meaning · ' + targets.join('、'), excerpt: context.note }, at!);
    } else if (typeof context.reference === 'string') {
      record(db, { ...base, kind: 'reveal', objective: 'Expected answer only', excerpt: context.reference }, at!);
    }
  }
  setMeta(db, cursor, String(through));
}

// Read checks reveal the note before the learner makes a self-assessment.
// Leaving at that point must preserve the teaching without inventing a grade.
export function recordReadReveal(db: DatabaseSync, practice: State['practice']) {
  const card = currentCard(practice);
  if (card?.kind !== 'read' || !card.readRevealed) return;
  const { form, meaning } = card.readCheck;
  record(db, { receipt: 'read:' + card.id, kind: 'reveal', card: card.id, forms: [form],
    objective: 'Meaning · ' + form, excerpt: meaning }, new Date().toISOString());
}

function displayedReply(db: DatabaseSync, context: ReturnType<typeof practiceContext>, display: Exclude<Display, { kind: 'card' }>): Teaching | undefined {
  const { kind, id } = display;
  const receipt = kind + ':' + id;
  if (kind === 'external') {
    const event = eventById(db, id);
    if (event?.kind !== 'externalLearningMoment' || typeof event.context.tutorSaid !== 'string') return;
    return { receipt, event: id, kind, objective: 'External tutor · ChatGPT feedback', excerpt: event.context.tutorSaid };
  }
  if (kind === 'feedback' || kind === 'hook') {
    const row = db.prepare('SELECT body FROM practice_attempts WHERE id=?').get(id);
    if (!row) return;
    const attempt: State['attempts'][number] = JSON.parse(String(row.body));
    if (attempt.pendingFeedback || attempt.flagged) return;
    const { card, result } = attempt;
    const base = { receipt, event: id, card: card.id, forms: card.targets };
    if (kind === 'hook') {
      if (result.hook?.status === 'ready')
        return { ...base, kind, objective: 'Memory hook', excerpt: result.hook.text };
      return;
    }
    // A correct rule match displays the answer only.
    if (result.outcome !== 'revealed' && (!result.correct || attempt.gradeSource === 'tutor'))
      return { ...base, kind, objective: 'Practice feedback', excerpt: result.feedback };
    return;
  }
  if (kind === 'annotation') {
    const thread = context.annotationThreads.find(t => t.id === id);
    const message = thread?.messages[display.index];
    if (!thread || message?.role !== 'assistant') return;
    const question = thread.messages[display.index - 1];
    const event = question?.role === 'user' ? question.id
      : context.reflections.find(r => r.takeaways.some(t => t.annotationId === id))?.id;
    if (event && eventById(db, event)) return { receipt: receipt + ':' + display.index, kind: 'reply', event,
      objective: 'Margin reply', excerpt: message.text };
    return;
  }
  if (kind === 'reflection') {
    const reflection = context.reflections.find(r => r.id === id);
    if (reflection && eventById(db, id)) return { receipt, event: id, kind: 'reply',
      objective: 'Reflection overview', excerpt: reflection.overview };
    return;
  }
  const i = context.tutor.findIndex(m => m.id === id);
  const reply = context.tutor[i];
  if (reply?.role !== 'assistant' || reply.lookingInto || reply.captureQuestionId) return;
  if (reply.kind === 'observation' && reply.reference?.kind === 'reflection')
    return displayedReply(db, context, { kind: 'reflection', id: reply.reference.id });
  const previous = context.tutor[i - 1];
  const question = reply.wordIntakeId ?? (reply.kind === 'observation' ? reply.reference?.id
    : previous?.role === 'user' && previous.id);
  if (!question) return;
  const event = eventById(db, question);
  if (!event) return;
  if (reply.wordIntakeId) {
    const intake = context.wordIntakes.find(w => w.id === question);
    if (intake?.status !== 'ready' || reply.wordRequestId !== intake.requestId) return;
    const forms = context.saved.filter(item => intake.savedIds?.includes(item.id) && reply.text.includes(item.title)).map(item => item.title);
    return { receipt, event: question, kind: 'reply', forms, objective: 'Word explanation', excerpt: reply.text };
  }
  if (reply.kind === 'observation' && event.kind === 'answer')
    return { receipt, event: question, card: event.ref ?? undefined, kind: 'reply', objective: 'Feedback note', excerpt: reply.text };
  if (event.kind === 'ask' && event.context.tutorSaid === reply.text)
    return { receipt, event: question, kind: 'reply', objective: 'Tutor reply', excerpt: reply.text };
}

export function confirmDisplay(db: DatabaseSync, displays: z.infer<typeof displayInput>) {
  return transaction(db, 'BEGIN IMMEDIATE', () => {
    const context = practiceContext(db);
    const at = new Date().toISOString();
    let added = 0;
    for (const display of displays) {
      if (display.kind === 'card') {
        const { id, session } = display;
        const practice: State['practice'] = JSON.parse(String(db.prepare('SELECT practice FROM practice_state WHERE id=1').get()!.practice));
        if (practice.session?.id === session && (currentCard(practice)?.id === id || practice.cards.slice(0, practice.index).some(c => c.id === id)))
          db.prepare('INSERT OR IGNORE INTO practice_presentations(session_id,card_id,at) VALUES (?,?,?)').run(session, id, at);
      } else {
        const reply = displayedReply(db, context, display);
        if (reply) added += record(db, reply, at);
      }
    }
    return added;
  });
}

// Offer excerpts, not blanket permission to remind: the comparison must
// establish that the specific sense or refinement appears in the delivered text.
export function evidenceOfTeaching(db: DatabaseSync, forms: string[], eventIds: string[]) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='teaching_events'").get()) return [];
  const evidence = db.prepare(`SELECT id,kind,event_id,forms_json,objective,excerpt FROM teaching_events t
    WHERE (event_id IN (SELECT value FROM json_each(?)) OR EXISTS (
      SELECT 1 FROM json_each(t.forms_json) WHERE value IN (SELECT value FROM json_each(?))))
      AND NOT EXISTS (SELECT 1 FROM events f JOIN events a ON f.ref=a.id WHERE f.kind='flag'
        AND (a.id=t.event_id OR (t.event_id IS NULL AND a.ref=t.card_id)))
    ORDER BY id`).all(JSON.stringify(eventIds), JSON.stringify(forms));
  return evidence.flatMap(row => {
    const excerpt = String(row.excerpt);
    const taught: string[] = JSON.parse(String(row.forms_json));
    if (forms.length && !forms.some(form => taught.includes(form) || excerpt.includes(form))) return [];
    return [{ id: Number(row.id), objective: String(row.objective), excerpt }];
  });
}

/** The question or attempt behind this particular explanation, even when
 * other encounters with the same spelling belong to the group. */
export function teachingEncounter(db: DatabaseSync, teachingId: number): string | undefined {
  const row = db.prepare('SELECT event_id FROM teaching_events WHERE id=?').get(teachingId);
  if (typeof row?.event_id !== 'string') return;
  const event = eventById(db, row.event_id);
  if (!event) return;
  const prompt = event.context.respondingTo ?? event.context.prompt;
  return [typeof prompt === 'string' && prompt, event.text].filter(Boolean).join('\n') || undefined;
}
