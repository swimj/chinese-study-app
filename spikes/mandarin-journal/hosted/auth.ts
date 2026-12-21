import { createHash } from 'node:crypto';
import { jwtVerify } from 'jose';
import type { Pool } from 'pg';
import type { browserConfig } from './config.ts';
import { AccessDenied, verifiedRequest, type Identity } from './storage/transaction.ts';

export class InvalidToken extends Error {}

export async function authenticate(pool: Pool, config: ReturnType<typeof browserConfig>, authorization?: string) {
  const token = authorization?.match(/^Bearer ([^ ]+)$/)?.[1];
  if (!token) throw new InvalidToken();
  const { payload } = await jwtVerify(token, config.key, {
    algorithms: ['RS256'], typ: 'JWT', issuer: config.issuer, maxTokenAge: 90,
    requiredClaims: ['exp', 'nbf', 'iat', 'sub', 'sid', 'azp'],
  }).catch(() => { throw new InvalidToken(); });
  const { sub, sid, azp, v, sts, act } = payload;
  if (azp !== config.origin || v !== 2 || act !== undefined || (sts !== undefined && sts !== 'active') ||
      typeof sub !== 'string' || !/^user_[a-zA-Z0-9]+$/.test(sub) ||
      typeof sid !== 'string' || !/^sess_[a-zA-Z0-9]+$/.test(sid)) throw new InvalidToken();

  const created = payload.session_created_at;
  const { rows } = await pool.query<Identity>(
    'select learner_id as "learnerId", generation from journal.resolve_identity($1, $2, $3)',
    [config.issuer, sub, Number.isSafeInteger(created) ? created : null]);
  const binding = rows[0];
  if (!binding) throw new AccessDenied();
  const view = createHash('sha256')
    .update(JSON.stringify([config.issuer, sub, sid, binding.learnerId, binding.generation])).digest('base64url');
  return { view, sid, scope: verifiedRequest(binding) };
}
