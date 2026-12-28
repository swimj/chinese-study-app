import { atomic } from '../storage/journal-repository.ts';
// Delivery is separate from the tutor's inferences and from exercise assignment.
// A browser receipt identifies a stored reply. The browser never supplies its
// contents, learner, objective, timestamp or apparent teaching history.
import type { Store } from '../storage/unit.ts';
import {
  attemptForDisplay, createTeachingTables, deckForDisplay, deliveryEventId, eventsAfter, insertPresentation, insertTeaching,
  latestEventSequence, linkTeaching, matchingTeaching, revisionForCard,
} from '../storage/evidence-storage.ts';
export { flaggedTeaching } from '../storage/evidence-storage.ts';
import { z } from 'zod';
import type { State } from '../../journal.ts';
import { practiceContext } from '../storage/practice-storage.ts';
import { eventById, meta, setMeta } from '../storage/record.ts';
import { currentCard } from './session.ts';
import type { Beat } from './teaching.ts';

const id = z.string().min(1).max(512);
export const displayInput = z.array(z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('card'), session: id, id }),
  z.strictObject({ kind: z.literal('annotation'), id, index: z.number().int().nonnegative() }),
  z.strictObject({ kind: z.enum(['tutor', 'reflection', 'feedback', 'hook', 'external']), id }),
])).min(1).max(100);
type Display = z.infer<typeof displayInput>[number];

export function initializeTeaching(db: Store) {
  atomic(db, () => {
    createTeachingTables(db);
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

function record(db: Store, teaching: Teaching, at: string) {
  const { card, kind, objective, excerpt } = teaching;
  if (!excerpt.trim()) return 0;
  const teachingId = insertTeaching(db, teaching, at);
  if (teachingId === undefined) return 0;
  // A reply may be displayed after its session ends. Resolve the card's
  // assignment in the log rather than inferring today's revision by spelling.
  const revision = card && revisionForCard(db, card);
  if (revision) linkTeaching(db, revision.id, teachingId, kind === 'lesson' ? revision.focus : objective);
  return 1;
}

// Only finished lessons and explicit help choices are provable from the
// activity log alone. Historical tutorSaid text has no display receipt.
const cursor = 'teaching.through';
export function syncTeaching(db: Store) {
  const after = Number(meta(db, cursor) ?? 0);
  const through = latestEventSequence(db);
  if (through <= after) return;
  for (const { id, ref, at, targets, kind, context } of eventsAfter(db, after, ['lesson', 'refresh', 'answer'])) {
    if (!at || (kind === 'answer' && context.outcome !== 'revealed')) continue;
    const base = { receipt: 'event:' + id, event: id, card: ref ?? undefined, forms: targets };
    if (kind === 'lesson') {
      const beats = context.teaching as Beat[] | undefined;
      const sentences = context.sentences as string[] | undefined;
      const excerpt = beats?.flatMap(b => b.parts.map(p => p.text)).join('\n') || sentences?.join('\n');
      const forms = Array.isArray(context.contrastPair) ? context.contrastPair : targets;
      if (excerpt) record(db, { ...base, forms, kind: 'lesson', objective: 'Lesson · ' + forms.join('、'), excerpt }, at);
    } else if (kind === 'refresh') {
      if (context.choice !== 'remembered' && typeof context.note === 'string')
        record(db, { ...base, kind: 'reveal', objective: 'Meaning · ' + targets.join('、'), excerpt: context.note }, at);
    } else if (typeof context.reference === 'string') {
      record(db, { ...base, kind: 'reveal', objective: 'Expected answer only', excerpt: context.reference }, at);
    }
  }
  setMeta(db, cursor, String(through));
}

// Read checks reveal the note before the learner makes a self-assessment.
// Leaving at that point must preserve the teaching without inventing a grade.
export function recordReadReveal(db: Store, practice: State['practice']) {
  const card = currentCard(practice);
  if (card?.kind !== 'read' || !card.readRevealed) return;
  const { form, meaning } = card.readCheck;
  record(db, { receipt: 'read:' + card.id, kind: 'reveal', card: card.id, forms: [form],
    objective: 'Meaning · ' + form, excerpt: meaning }, new Date().toISOString());
}

function displayedReply(db: Store, context: ReturnType<typeof practiceContext>, display: Exclude<Display, { kind: 'card' }>): Teaching | undefined {
  const { kind, id } = display;
  const receipt = kind + ':' + id;
  if (kind === 'external') {
    const event = eventById(db, id);
    if (event?.kind !== 'externalLearningMoment' || typeof event.context.tutorSaid !== 'string') return;
    return { receipt, event: id, kind, objective: 'External tutor · ChatGPT feedback', excerpt: event.context.tutorSaid };
  }
  if (kind === 'feedback' || kind === 'hook') {
    const attempt = attemptForDisplay(db, id);
    if (!attempt || attempt.pendingFeedback || attempt.flagged) return;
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

export function confirmDisplay(db: Store, displays: z.infer<typeof displayInput>) {
  return atomic(db, () => {
    const context = practiceContext(db);
    const at = new Date().toISOString();
    let added = 0;
    let practice: State['practice'] | undefined;
    for (const display of displays) {
      if (display.kind === 'card') {
        const { id, session } = display;
        practice ??= deckForDisplay(db);
        if (practice.session?.id === session && (currentCard(practice)?.id === id ||
            practice.cards.slice(0, practice.index).some(c => c.id === id))) {
          insertPresentation(db, session, id, at);
        }
      } else {
        const reply = displayedReply(db, context, display);
        if (reply) added += record(db, reply, at);
      }
    }
    return added;
  });
}

// Offer excerpts for the exact point taught: the comparison must
// establish that the specific sense or refinement appears in the delivered text.
export function evidenceOfTeaching(db: Store, forms: string[], eventIds: string[]) {
  return matchingTeaching(db, forms, eventIds).flatMap(({ id, objective, excerpt, taught }) => {
    if (forms.length && !forms.some(form => taught.includes(form) || excerpt.includes(form))) return [];
    return [{ id, objective, excerpt }];
  });
}

/** The question or attempt behind this particular explanation, even when
 * other encounters with the same spelling belong to the group. */
export function teachingEncounter(db: Store, teachingId: number): string | undefined {
  const eventId = deliveryEventId(db, teachingId);
  if (!eventId) return;
  const event = eventById(db, eventId);
  if (!event) return;
  const prompt = event.context.respondingTo ?? event.context.prompt;
  return [typeof prompt === 'string' && prompt, event.text].filter(Boolean).join('\n') || undefined;
}
