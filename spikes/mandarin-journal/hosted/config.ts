import { createHash, createPublicKey } from 'node:crypto';
import { Pool } from 'pg';
import { openLanguageRelease } from '../reader-language-release.ts';
import { versions } from './storage/admin.ts';

function required(key: string) {
  const value = process.env[key];
  if (!value?.trim()) throw new Error('Missing ' + key);
  return value;
}

export function origin(key: string) {
  const value = required(key);
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.origin !== value) throw new Error('Invalid HTTPS origin in ' + key);
  return value;
}

export function browserConfig() {
  const issuer = origin('CLERK_ISSUER');
  const publishable = required('CLERK_PUBLISHABLE_KEY');
  if (!/^pk_live_[A-Za-z0-9_-]+={0,2}$/.test(publishable) ||
      Buffer.from(publishable.slice(8), 'base64url').toString() !== new URL(issuer).host + '$') {
    throw new Error('CLERK_PUBLISHABLE_KEY must match the production CLERK_ISSUER');
  }
  const bytes = Buffer.from(required('CLERK_PUBLIC_DER'), 'base64');
  if (createHash('sha256').update(bytes).digest('hex') !== required('CLERK_KEY_SHA256')) {
    throw new Error('CLERK_PUBLIC_DER fingerprint mismatch');
  }
  const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('Expected Clerk RSA public key');
  }
  return { issuer, publishable, key, origin: origin('JOURNAL_ORIGIN') };
}

export async function database(role: 'web' | 'worker' | 'migrator' | 'importer') {
  const host = required('JOURNAL_SOCKET');
  if (!host.startsWith('/')) throw new Error('Expected a PostgreSQL socket directory');
  const user = 'journal_' + role;
  const pool = new Pool({ user, host, port: 5432, database: 'journal',
    password: required('JOURNAL_DB_PASSWORD'), connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  // pg removes broken idle clients and reports them on the pool. Without
  // a listener the error event alone would terminate a healthy process.
  pool.on('error', () => console.warn('Journal lost an idle database connection.'));
  try {
    const { rows } = await pool.query("select current_user, current_setting('server_version_num')::int as version");
    if (rows[0].current_user !== user || Math.floor(rows[0].version / 10000) !== 17) {
      throw new Error('Expected PostgreSQL 17 and the designated login');
    }
  } catch {
    await pool.end();
    throw new Error('Check PostgreSQL 17, socket and credentials for ' + user);
  }
  return pool;
}

export const hostedRelease = {
  id: 'v1', digest: '0a562e35c65f1bb8bd265d5cff41d3b9d5d741b3fe07b19f4b6f970bb863ef31',
} as const;

export function checkLanguageRelease() {
  if (process.env.JOURNAL_LANGUAGE_RELEASE && process.env.JOURNAL_LANGUAGE_RELEASE !== hostedRelease.id) {
    throw new Error('Expected language release v1');
  }
}

export async function start(role: 'web' | 'worker') {
  if (process.versions.node !== '24.24.0') throw new Error('Use Node 24.24.0');
  checkLanguageRelease();
  const release = openLanguageRelease(hostedRelease.id);
  if (release.identity.digest !== hostedRelease.digest) {
    throw new Error('Unexpected v1 language manifest');
  }
  const pool = await database(role);
  try {
    const { rows } = await pool.query('select journal.schema_versions() as versions');
    if (JSON.stringify(rows[0].versions) !== JSON.stringify(versions)) throw new Error();
  } catch {
    await pool.end();
    throw new Error('Missing or incompatible Journal migrations. Run the offline migrator.');
  }
  return { pool, release };
}
