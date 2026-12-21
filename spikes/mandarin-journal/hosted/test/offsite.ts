// Real clients, an in-memory loopback S3 server and synthetic PostgreSQL only.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import type { Pool } from 'pg';
import { connect } from './fixture.ts';
import { sibling, start } from './restore-cluster.ts';

const dir = process.env.JOURNAL_TEST_SOCKET!;
const env = { PATH: process.env.PATH, TMPDIR: dir, JOURNAL_SOCKET: dir, JOURNAL_DB_PASSWORD: 'SECRET_TEST' };

function run(program: string, args: string[], extra = {}, failure = false) {
  const result = spawnSync(program,args,{ env: { ...env, ...extra }, encoding: 'utf8', timeout: 60000 });
  if (result.status === null || (result.status === 0) === failure) {
    const stage = /^Journal load failed during ([a-z]+)\n$/.exec(result.stderr)?.[1];
    throw new Error('Unexpected result running ' + program + (stage ? ' during ' + stage : ''));
  }
  return result.stdout.trim();
}

export async function copy(admin: Pool, deployment: string) {
  const server = spawn('python3',['-c',`
from moto.server import create_backend_app
from werkzeug.serving import make_server
server = make_server("127.0.0.1", 0, create_backend_app("s3"))
print(server.server_port, flush=True)
server.serve_forever()
`], { env, stdio: ['ignore','pipe','ignore'] });
  try {
    const port = await Promise.race([once(server.stdout,'data').then(([b]) => Number(b)),
      once(server,'exit').then(() => { throw new Error('Local S3 startup failed'); })]);
    const store = { COPY_REGION: 'us-east-1', COPY_BUCKET: 'journal-test', COPY_ENDPOINT: 'http://127.0.0.1:' + port,
      AWS_ACCESS_KEY_ID: 'synthetic', AWS_SECRET_ACCESS_KEY: 'SECRET_TEST', AWS_PAGER: '' };
    const s3 = (command: string, ...args: string[]) => run('aws',['--endpoint-url', store.COPY_ENDPOINT,
      '--region',store.COPY_REGION,'s3api',command,'--bucket',store.COPY_BUCKET,...args],store);
    s3('create-bucket');
    const identity = dir + '/identity';
    run('age-keygen',['-o',identity]);
    const recipient = run('age-keygen',['-y',identity]);
    const attempt = (stage?: string, override = {}) => {
      const result = spawnSync('bash',['hosted/recovery/copy.sh'],{ encoding:'utf8', timeout:60000,
        env: { ...env, ...store, COPY_DEPLOYMENT:deployment, COPY_RECIPIENT:recipient, ...override } });
      const actual = /^Journal copy failed during ([a-z/]+)\n$/.exec(result.stderr)?.[1];
      if (result.status === null || (result.status === 0) !== !stage || actual !== stage) {
        throw new Error('Expected ' + (stage ?? 'success') + ', observed ' + (actual ?? 'no stage'));
      }
      assert.equal(result.stdout,stage ? '' : 'Journal copy complete\n');
      assert.equal(result.stderr,stage ? 'Journal copy failed during ' + stage + '\n' : '');
    };
    const status = () => JSON.parse(run(process.execPath,['hosted/recovery/cli.ts','status'],store,true));
    const reader = connect('journal_dump',1,'journal');
    try {
      for (const sql of ['delete from journal.jobs','update control.restore set opened_timeline=null',
        'set role journal_owner', 'select journal.worker_polled()', 'create table public.unwanted(x int)']) {
        await assert.rejects(reader.query(sql),{ code: '42501' });
      }
    } finally { await reader.end(); }
    attempt('preflight',{ COPY_DEPLOYMENT:'pending' });
    await admin.query("insert into control.migrations(version) values ('pending')");
    attempt('preflight');
    await admin.query("delete from control.migrations where version='pending'");
    await admin.query('alter role journal_dump nobypassrls');
    attempt('preflight');
    await admin.query('alter role journal_dump bypassrls');
    await admin.query('revoke select on journal.attachments from journal_dump');
    attempt('dump/encryption');
    await admin.query('grant select on journal.attachments to journal_dump');
    attempt('dump/encryption',{ COPY_RECIPIENT:'age1' + 'a'.repeat(58) });
    attempt('upload',{ COPY_BUCKET:'missing' });
    assert.equal(status().checks.offsite,'unknown');
    attempt();
    const objects = JSON.parse(s3('list-objects-v2')).Contents as { Key: string }[];
    assert.equal(objects.length,2);
    const key = objects.find(o => o.Key.endsWith('.age'))!.Key;
    assert.match(key,new RegExp('^daily/[0-9]{10}-' + deployment + '-[0-9a-f]{32}\\.age$'));
    const path = dir + '/encrypted';
    s3('get-object','--key',key,path);
    const report = status();
    assert.equal(report.checks.offsite,'ok');
    assert.equal(report.offsiteBytes,statSync(path).size);
    assert.ok(report.offsiteAgeSeconds < 120);
    assert.match(readFileSync(path,'utf8'),/^age-encryption.org\/v1/);
    return { path, identity };
  } finally { server.kill(); }
}

export function load(input: { path: string; identity: string }) {
  run('initdb',['-U','postgres','-A','trust','--no-locale','-E','UTF8','-D',sibling]);
  assert.ok(start(sibling));
  run('createdb',['-h',dir,'-U','postgres','journal']);
  const wrong = dir + '/wrong';
  run('age-keygen',['-o',wrong]);
  const restore = (key: string, failure = false) => run('bash',['hosted/recovery/load.sh',input.path,key],{},failure);
  restore(wrong,true);
  run('createdb',['-h',dir,'-U','postgres','unrelated']);
  restore(input.identity,true);
  run('dropdb',['-h',dir,'-U','postgres','unrelated']);
  restore(input.identity);
  restore(input.identity,true);
}
