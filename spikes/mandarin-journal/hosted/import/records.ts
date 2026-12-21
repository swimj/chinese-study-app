import { z } from 'zod';
import { captureFocusSchema } from '../../situations/capture.ts';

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
