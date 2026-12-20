import { createHash } from 'node:crypto';
import { z } from 'zod';
import { validateJpeg } from '../attachments.ts';

const text = z.string().refine(value => !/[\0\p{Surrogate}]/u.test(value));
const capture = z.strictObject({
  requestId: text.min(1).refine(value => Buffer.byteLength(value) <= 256),
  note: text.min(1),
  jpeg: z.instanceof(Buffer),
});

export type Capture = z.infer<typeof capture>;
export type Original = Pick<Capture, 'note' | 'jpeg'>;
export type Interpretation = { author: string; result: string };
export class RequestConflict extends Error {}

export function fingerprint({ note, jpeg }: Original) {
  const digest = createHash('sha256').update(jpeg).digest('hex');
  return createHash('sha256').update(JSON.stringify(['capture', 1, note, digest])).digest();
}

export function prepare(input: Capture) {
  const { requestId, note, jpeg } = capture.parse(input);
  validateJpeg(jpeg, 8192);
  const original = { note, jpeg: Buffer.from(jpeg) };
  return { requestId, ...original, fingerprint: fingerprint(original) };
}
