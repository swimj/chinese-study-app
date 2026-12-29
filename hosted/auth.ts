import { createHash } from 'node:crypto';
import { jwtVerify } from 'jose';
import type { Pool } from 'pg';
import { connectionTokenPattern, tokenHash } from '../src/server/connection-token.ts';
import { resolveConnection, type Operation } from './storage/connections.ts';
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

  const { rows } = await pool.query<Identity>(
    'select learner_id as "learnerId", generation from journal.resolve_identity($1, $2)',
    [config.issuer, sub]);
  const binding = rows[0];
  if (!binding) throw new AccessDenied();
  const view = createHash('sha256')
    .update(JSON.stringify([config.issuer, sub, sid, binding.learnerId, binding.generation])).digest('base64url');
  return { view, sid, scope: verifiedRequest(binding) };
}

export function connectionBearer(authorization?: string[]) {
  const token = authorization?.length === 1 && authorization[0].startsWith('Bearer ') && authorization[0].slice(7);
  return token && connectionTokenPattern.test(token) ? token : undefined;
}

// Limit failed connection lookups independently of browser traffic.
// Don't trust client-supplied forwarding addresses or keep
// attacker-controlled keys. Reserve before awaiting SQL, refund on success.
const burst = 30;
let remaining = burst, last = performance.now();
export async function authenticateConnection(pool: Pool, operation: Operation, authorization?: string[]) {
  const token = connectionBearer(authorization);
  if (!token) throw new InvalidToken();
  const now = performance.now();
  remaining = Math.min(burst, remaining + (now - last) / 1000);
  last = now;
  if (remaining < 1) throw new InvalidToken();
  remaining--;
  const access = await resolveConnection(pool, tokenHash(token), operation);
  remaining = Math.min(burst, remaining + 1);
  return access;
}
