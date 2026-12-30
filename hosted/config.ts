import { createHash, createPublicKey } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type { LanguageRelease } from '../src/reading/reader-language.ts';
import { hostedRelease, openHostedRelease } from './language.ts';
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
  const instance = process.env.CLERK_INSTANCE ?? 'production';
  if (instance !== 'production' && instance !== 'development') throw new Error('Invalid CLERK_INSTANCE');
  const issuer = origin('CLERK_ISSUER');
  const publishable = required('CLERK_PUBLISHABLE_KEY');
  const parts = /^pk_(live|test)_([A-Za-z0-9_-]+={0,2})$/.exec(publishable);
  if (!parts || parts[1] !== (instance === 'development' ? 'test' : 'live') ||
      Buffer.from(parts[2], 'base64url').toString() !== new URL(issuer).host + '$') {
    throw new Error('CLERK_PUBLISHABLE_KEY must match CLERK_INSTANCE and CLERK_ISSUER');
  }
  const bytes = Buffer.from(required('CLERK_PUBLIC_DER'), 'base64');
  if (createHash('sha256').update(bytes).digest('hex') !== required('CLERK_KEY_SHA256')) {
    throw new Error('CLERK_PUBLIC_DER fingerprint mismatch');
  }
  const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('Expected Clerk RSA public key');
  }
  const local = instance === 'development' && process.env.JOURNAL_SOCKET &&
    process.env.JOURNAL_ORIGIN === 'http://127.0.0.1:' + webAddress().port;
  return { issuer, publishable, key, instance, origin: local ? required('JOURNAL_ORIGIN') : origin('JOURNAL_ORIGIN') };
}

function portNumber(value: string) {
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535) throw new Error('Invalid port');
  return Number(value);
}

export function webAddress() {
  return process.env.JOURNAL_DB_HOST === undefined
    ? { host: '127.0.0.1', port: portNumber(process.env.PORT ?? '8787') }
    : { host: '::', port: portNumber(required('PORT')) };
}

export async function database(role: 'web' | 'worker' | 'migrator' | 'importer') {
  const { JOURNAL_SOCKET: socket, JOURNAL_DB_HOST: tcp, JOURNAL_TUNNEL_PORT: tunnel } = process.env;
  if ([socket, tcp, tunnel].filter(value => value !== undefined).length !== 1) {
    throw new Error('Choose one database transport');
  }
  if (socket !== undefined && !socket.startsWith('/')) throw new Error('Expected a PostgreSQL socket directory');
  if (tcp !== undefined && !/^[a-z0-9][a-z0-9-]*\.railway\.internal$/.test(tcp)) {
    throw new Error('Expected a private Railway hostname');
  }
  if (tunnel !== undefined && (role === 'web' || role === 'worker')) throw new Error('Operator tunnel only');
  const host = socket ?? tcp ?? '127.0.0.1';
  const port = tunnel === undefined ? 5432 : portNumber(tunnel);
  const user = 'journal_' + role;
  const name = socket && process.env.JOURNAL_DATABASE || 'journal';
  const pool = new Pool({ user, host, port, database: name, max: role === 'worker' ? 32 : 10,
    password: required('JOURNAL_DB_PASSWORD'), connectionTimeoutMillis: 5000,
    // Offline comparisons can stream the full image library over a private tunnel.
    statement_timeout: role === 'importer' ? 300_000 : 10_000 });
  // pg removes broken idle clients and reports them on the pool. Without
  // a listener the error event alone would terminate a healthy process.
  pool.on('error', () => console.warn('Journal lost an idle database connection.'));
  const { rows: [login] } = await pool.query<{ session_user: string; current_user: string; version: number }>(
    "select session_user, current_user, current_setting('server_version_num')::int as version",
  ).catch(async () => {
    await pool.end();
    throw new Error('Check PostgreSQL connection and credentials for ' + user);
  });
  if (login.session_user !== user || login.current_user !== user || Math.floor(login.version / 10000) !== 17) {
    await pool.end();
    throw new Error('Expected PostgreSQL 17 and the designated login');
  }
  return pool;
}

export { hostedRelease };

export function checkLanguageRelease() {
  if (process.env.JOURNAL_SOCKET && process.env.JOURNAL_LANGUAGE_RELEASE === 'seed') return;
  if (process.env.JOURNAL_LANGUAGE_RELEASE && process.env.JOURNAL_LANGUAGE_RELEASE !== hostedRelease.id) {
    throw new Error('Expected language release v1');
  }
}

export async function schemaStatus(db: Pool | PoolClient) {
  const { rows } = await db.query<{ versions: string[] | null }>('select journal.schema_versions() as versions');
  const applied = rows[0].versions;
  return { schema: applied?.at(-1) ?? null, compatible: JSON.stringify(applied) === JSON.stringify(versions) };
}

export function start(role: 'web'): Promise<{ pool: Pool }>;
export function start(role: 'worker'): Promise<{ pool: Pool; release: LanguageRelease }>;
export async function start(role: 'web' | 'worker') {
  checkLanguageRelease();
  const pool = await database(role);
  try {
    if (!(await schemaStatus(pool)).compatible) throw new Error();
  } catch {
    await pool.end();
    throw new Error('Missing or incompatible Journal migrations. Run the offline migrator.');
  }
  if (role === 'web') return { pool };
  try { return { pool, release: await openHostedRelease(pool) }; }
  catch (error) {
    await pool.end();
    throw error;
  }
}
