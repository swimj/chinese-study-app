import { judgmentSchema } from '../../media/judgment.ts';
import { z } from 'zod';
import { captureFocusSchema, captureIntentSchema, captureKindSchema } from '../../situations/capture.ts';

// The source reader also preserves opaque records for future areas. Only
// publish known fields here. New embedded links need an explicit mapping.
const text = z.string(), key = text.min(1);
const focus = captureFocusSchema.strict().optional();
const triage = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('pending'), requestId: key }),
  z.strictObject({ status: z.literal('failed') }),
  z.strictObject({ status: z.literal('done'), reason: text, material: z.boolean(), corrections: z.array(text),
    words: z.array(z.strictObject({ form: text, intakeId: key })) }),
]);
export const savedItem = z.strictObject({
  id: key, savedAt: text.nullish(), kind: text, title: text, detail: text, source: text,
  attachmentId: key.optional(), focus, triage: triage.optional(),
  word: z.strictObject({ pinyin: text, meaning: text, example: text, translation: text }).optional(),
  reference: z.strictObject({ kind: z.enum(['attempt','reflection','reading','annotation']),
    id: key, quote: text, label: text, threadId: key.optional() }).optional(),
});

export const originalContext = z.strictObject({
  attachmentId: key.optional(), focus, context: text.optional(), intent: text.optional(),
  source: text.optional(), forms: z.array(text).optional(), difficulty: text.optional(),
  explicitSave: z.boolean().optional(), tutorSaid: text.optional(),
});

export const boardState = z.strictObject({
  archivedGroups: z.array(key), deletedGroups: z.array(key),
  deletedPieces: z.array(z.strictObject({ kind: z.enum(['saved','annotation','line','observation','media']),
    pieceId: key, actionId: key.optional() })),
});
export const settings = z.strictObject({ timeZone: text.optional(), pictures: z.enum(['off','quiet','normal']).default('normal') });

export const wordIntake = z.strictObject({
  id: key, text, context: text.optional(), externalNoteId: key.optional(),
  status: z.enum(['pending','ready','clarify','failed']), intent: z.enum(['ask','save']).optional(),
  history: z.array(z.strictObject({ question: text, suggestions: z.array(text), reply: text })),
  firstClarificationId: key.optional(), question: text.optional(), suggestions: z.array(text).optional(),
  savedIds: z.array(key).optional(), error: text.optional(), requestId: key,
});

const anchor = z.strictObject({ kind: z.enum(['word','reading','annotation']), id: key });
const judgment = judgmentSchema.extend({ reasons: judgmentSchema.shape.reasons.strict() }).strict();
const timestamp = z.iso.datetime({ offset: true });
export const mediaItem = z.strictObject({
  id: key, kind: z.enum(['image','link']), origin: z.enum(['system','learner']), anchor, caption: text,
  source: z.strictObject({ provider: z.literal('wikidata-commons'), entityId: text.optional(),
    pageUrl: text, thumbUrl: text.optional(), width: z.number().optional(), height: z.number().optional(),
    title: text.optional(), year: text.optional() }),
  license: z.strictObject({ code: z.enum(['PD','CC0','CC-BY','CC-BY-SA']), url: text }).optional(),
  credit: z.strictObject({ author: text, text }).optional(), judgment: judgment.optional(),
  ceiling: z.enum(['latent','placed']), createdAt: timestamp,
  reactions: z.strictObject({ kept: timestamp.optional(), notForMe: timestamp.optional() }),
});
export const mediaDecision = z.strictObject({
  at: timestamp, anchor, judgment, ceiling: z.enum(['none','latent','placed']), mediaId: key.optional(),
});
export const mediaJob = z.strictObject({
  id: key, anchor, status: z.enum(['pending','done','failed','skipped']), queuedAt: timestamp,
  finishedAt: timestamp.optional(), outcome: text.optional(),
});

const message = z.strictObject({
  id: key.optional(), role: z.enum(['user','assistant']), text, source: text.optional(), sourceLabel: text.optional(),
  kind: z.literal('observation').optional(), reference: savedItem.shape.reference,
  wordIntakeId: key.optional(), wordRequestId: key.optional(), lookingInto: key.optional(),
  attachmentId: key.optional(), focus, captureKind: captureKindSchema.optional(), captureIntent: captureIntentSchema.optional(),
  captureOriginId: key.optional(), captureQuestionId: key.optional(), captureResolved: z.boolean().optional(),
});
export const conversationState = z.object({
  activeThreadId: key,
  threads: z.array(z.strictObject({
    id: key, title: text, source: text.optional(), quickChatAt: timestamp.optional(), hiddenFromBar: z.literal(true).optional(),
    turns: z.array(message.extend({ id: key })),
  })),
  reflections: z.array(z.strictObject({
    id: key, threadId: key, overview: text, end: z.int().nonnegative(),
    takeaways: z.array(z.strictObject({ annotationId: key, messageId: key, quote: text, text })),
  })),
  tutor: z.array(message),
});
