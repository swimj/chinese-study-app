import { spawn } from 'node:child_process';
import { Client } from 'pg';
import { cleanEnv, interrupted, requireThat, run, Stop } from './release.ts';

type Contract = { app: string; versions: string[]; dictionary: { id: string; digest: string } };
const tunnelError = 'Cannot open the private PostgreSQL tunnel. Check Railway login and the registered SSH key.';

// Railway chooses a free loopback port. Its connection details go to stderr
// and may include credentials. Never pipe them to the terminal or a log.
export async function withDatabase(env: NodeJS.ProcessEnv, cwd: string, password: string, contract: Contract,
                                   action: (database: ReturnType<typeof operations>) => Promise<void>) {
  interrupted.signal.throwIfAborted();
  const tunnel = spawn('railway', ['connect', 'postgres', '--tunnel-only'], {
    cwd, env, detached: true, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const closed = new Promise<void>(resolve => tunnel.on('close', () => resolve()));
  let db: Client | undefined;
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const failed = () => reject(new Stop(tunnelError));
      const timer = setTimeout(failed, 45_000);
      timer.unref();
      tunnel.once('error', failed).once('exit', failed);
      let text = '';
      tunnel.stderr.on('data', chunk => {
        text += chunk;
        if (!text.includes('Press Ctrl+C')) return;
        clearTimeout(timer);
        const match = /Host:\s+127\.0\.0\.1\s+Port:\s+(\d+)\s/.exec(text);
        if (match) resolve(Number(match[1]));
        else failed();
      });
    });
    interrupted.signal.throwIfAborted();
    db = new Client({ host: '127.0.0.1', port, user: 'journal_migrator', database: 'journal', password,
      ssl: false, connectionTimeoutMillis: 10_000, query_timeout: 20_000,
      options: '-c default_transaction_read_only=on' });
    db.on('error', () => { /* further queries will fail closed */ });
    const connected = 'Check the migrator password, PostgreSQL 17 and the private tunnel.';
    await db.connect().catch(() => { throw new Stop(connected); });
    const { rows: [login] } = await db.query(`select session_user, current_setting('server_version_num')::int as version,
      pg_try_advisory_lock(78239, 1) as acquired`);
    requireThat(login.session_user === 'journal_migrator' && Math.floor(login.version / 10000) === 17, connected);
    requireThat(login.acquired, 'Another Journal update is in progress. Wait for it to finish.');
    await db.query('set role journal_owner');
    await action(operations(db, contract, password, port));
  } finally {
    await db?.end().catch(() => {});
    // SIGINT runs Railway's forward guard, which also reaps its SSH child.
    // Signal the whole group in case railway is the npm launcher.
    if (tunnel.pid && tunnel.exitCode === null && tunnel.signalCode === null) {
      try { process.kill(-tunnel.pid, 'SIGINT'); } catch { /* already exited */ }
    }
    await closed;
  }
}

function operations(db: Client, { app, versions, dictionary }: Contract, password: string, port: number) {
  const env = { ...cleanEnv, JOURNAL_DB_PASSWORD: password, JOURNAL_TUNNEL_PORT: String(port) };
  async function inspect() {
    const { rows: [state] } = await db.query<{
      applied: string[]; forms: boolean; senses: boolean; idle: boolean;
    }>(`select array(select version from control.migrations order by version) as applied,
        exists(select from dictionary.forms where release_digest=$1) as forms,
        exists(select from dictionary.senses where release_digest=$1) as senses,
        not exists(select from pg_stat_activity where datname=current_database()
          and usename in ('journal_worker','journal_web','journal_importer')) as idle`, [dictionary.digest]);
    requireThat(state.applied.length <= versions.length,
      'The database is newer than this commit. Going back would leave the Journal unable to start.');
    requireThat(state.applied.length && state.applied.every((v, i) => versions[i] === v),
      'Unrecognized migration history. Check the database and release before proceeding.');
    requireThat(state.forms === state.senses, 'Incomplete shared dictionary. Check the installation before proceeding.');
    return { pending: versions.length - state.applied.length, install: !state.forms, idle: state.idle };
  }
  async function prepare() {
    await run(app, 'python3', ['language-assets/tools/fetch_release.py', dictionary.id],
      'Could not verify the dictionary download. Retry before stopping the services.', cleanEnv, 300_000);
  }
  async function migrate() {
    const state = await inspect();
    requireThat(state.idle, 'Database clients are still connected. Leave both services stopped and retry when idle.');
    if (!state.pending && !state.install) return;
    await run(app, process.execPath, ['hosted/operator.ts', 'migrate'],
      'Migration or dictionary installation failed. Check the release and database privately, then rerun the same command.',
      env, 600_000);
    const after = await inspect();
    requireThat(!after.pending && !after.install, 'Migration or dictionary installation is incomplete. Investigate and retry.');
  }
  // migrate() commits the schema before installLanguage() verifies the two
  // indexes. Existing rows alone do not prove an interrupted verifier passed.
  async function verifyDictionary() {
    await run(app, process.execPath, ['--input-type=module', '-e', `
      import { database } from './hosted/config.ts';
      import { loadEntries } from './hosted/language.ts';
      const pool = await database('migrator');
      const client = await pool.connect();
      try {
        await client.query('begin read only');
        await client.query('set local role journal_owner');
        await loadEntries(client);
      } finally { client.release(true); await pool.end(); }
    `], 'Unable to verify the installed dictionary. Keep services stopped and check the database.', env);
  }
  return { inspect, prepare, migrate, verifyDictionary };
}
