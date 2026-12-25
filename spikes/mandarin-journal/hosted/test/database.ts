import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { bootstrap, migrate } from '../storage/admin.ts';

function connect(user: string, database: string) {
  const host = process.env.JOURNAL_TEST_SOCKET;
  if (!host?.match(/^\/tmp\/journal\.[a-zA-Z0-9]{8}$/)) throw new Error('Run bash hosted/test/postgres.sh');
  return new Pool({ user, database, host, port: 5432, max: 4, connectionTimeoutMillis: 5000 });
}

if (import.meta.main) {
  const admin = connect('postgres', 'postgres');
  const { rows: [server] } = await admin.query(`select current_setting('listen_addresses') as listeners,
    current_setting('unix_socket_directories') as sockets, inet_server_addr() as address`);
  if (server.listeners !== '' || server.sockets !== process.env.JOURNAL_TEST_SOCKET || server.address !== null)
    throw new Error('Expected a private socket-only cluster');
  await admin.query('create database journal');
  await admin.end();
  const template = connect('postgres', 'journal');
  await bootstrap(template);
  await template.end();
  const migrator = connect('journal_migrator', 'journal');
  await migrate(migrator);
  // Seed-only scenarios can run without the offline v1 binaries.
  if (process.argv[2] === 'v1') {
    const { installLanguage } = await import('../language-import.ts');
    await installLanguage(migrator);
  }
  await migrator.end();
}

export async function database(t: { after: (f: () => Promise<void>) => void }) {
  const name = 'scenario_' + randomUUID().replaceAll('-', '');
  const root = connect('postgres', 'postgres');
  await root.query('create database ' + name + ' template journal');
  const admin = connect('postgres', name), migrator = connect('journal_migrator', name);
  const importer = connect('journal_importer', name), web = connect('journal_web', name), worker = connect('journal_worker', name);
  t.after(async () => {
    await Promise.all([admin, migrator, importer, web, worker].map(pool => pool.end()));
    // pg-pool may resolve end() before the backend has received Terminate.
    // Let DROP wait for those connections. FORCE races closing sockets and
    // can conceal a server left running by the test.
    try { await root.query('drop database ' + name); }
    finally { await root.end(); }
  });
  return { name, admin, migrator, importer, web, worker };
}
