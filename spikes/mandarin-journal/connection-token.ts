import { createHash, randomBytes } from 'node:crypto';

export const connectionTokenPattern = /^mjc_[0-9a-f]{64}$/;

export function newConnectionToken() {
  return 'mjc_' + randomBytes(32).toString('hex');
}

export function tokenHash(token: string) {
  return createHash('sha256').update(token).digest();
}
