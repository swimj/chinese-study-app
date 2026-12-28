import assert from 'node:assert/strict';
import { z } from 'zod';
import { diagnostics } from '../src/server/diagnostics.ts';

/** Check the operator result by either the exercise ID or the answer ID. */
export function checkWriting(path: string, id: string, version: string, at?: string) {
  const result = diagnostics(path, '/api/diagnostics/card?id=' + id);
  assert.equal(result.status, 200);
  assert.ok('card' in result.body);
  const { writtenAt, writerVersion } = z.object({ writtenAt: z.string(), writerVersion: z.string() }).parse(result.body.card);
  assert.equal(writerVersion, version);
  if (at) assert.equal(writtenAt, at);
  else assert.equal(new Date(writtenAt).toISOString(), writtenAt);
  return writtenAt;
}
