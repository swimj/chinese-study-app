import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync, createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { SignJWT } from 'jose';
import type { Pool } from 'pg';
import { domain } from '../../.railway/target.ts';
import { hostedRelease } from '../config.ts';
import { activate, prepare, revision } from '../recovery/archive.ts';
import { confirmations } from '../recovery/restore.ts';
import { bootstrap, migrate, provision, setEnabled } from '../storage/admin.ts';
import { save } from '../storage/captures.ts';
import { sendQuick, startQuick } from '../storage/replies.ts';
import { claim } from '../storage/jobs.ts';
import { signOut } from '../storage/sessions.ts';
import { bind, queue, transaction, verifiedRequest } from '../storage/transaction.ts';
import { workOnce } from '../worker.ts';
import { connect, example } from './fixture.ts';
import { copy, load } from './offsite.ts';
import { fixture } from './releases.ts';
import { archive, backup, final, recover, sibling, snapshot, source, stop, until, writer } from './restore-cluster.ts';

const dir = process.env.JOURNAL_TEST_SOCKET!;
const offsite = process.argv[2] === 'offsite';
const root = dir + '/releases', images = dir + '/images';
const issuer = 'https://clerk.fixture.test', origin = 'https://' + domain;
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ format: 'der', type: 'spki' });
const environment = { JOURNAL_SOCKET: dir, JOURNAL_DB_PASSWORD: randomUUID() };
const children = new Set<ReturnType<typeof spawn>>();
async function launch(name: 'web' | 'run-worker') {
  const env = name === 'web' ? { ...environment, JOURNAL_ORIGIN: origin, CLERK_ISSUER: issuer,
    CLERK_PUBLISHABLE_KEY: 'pk_live_' + Buffer.from('clerk.fixture.test$').toString('base64url'),
    CLERK_PUBLIC_DER: der.toString('base64'), CLERK_KEY_SHA256: createHash('sha256').update(der).digest('hex'),
  } : { ...environment, JOURNAL_REPLIES: 'synthetic' };
  const child = spawn(process.execPath, ['hosted/' + name + '.ts'], { env });
  children.add(child);
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('startup'); })]);
}
async function shutdown() {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child,'exit');
      child.kill('SIGTERM');
      await exited;
    }
    children.delete(child);
  }
}

async function token(user: string, sid: string, created?: number) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ iss: issuer, azp: origin, sub: 'user_' + user, sid, session_created_at: created,
    nbf: now - 1, iat: now, exp: now + 60, v: 2 }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).sign(privateKey);
}
function api(jwt: string, path = '/api/view', view = '', post?: object) {
  return new Promise<{ status: number; bytes: Buffer }>((resolve, reject) => {
    request({ method: post ? 'POST' : 'GET', host: '127.0.0.1', port: 8787, path, headers: {
      Host: domain, Origin: origin, 'Content-Type':'application/json', Authorization: 'Bearer ' + jwt, 'X-Journal-View': view,
    } }, res => {
      const parts: Buffer[] = [];
      res.on('data', chunk => parts.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode!, bytes: Buffer.concat(parts) }));
    }).on('error', reject).end(post && JSON.stringify(post));
  });
}

function command(action: string, input: object, flags: readonly string[] = [], failure?: RegExp, language = 'v1') {
  const file = dir + '/input.json';
  writeFileSync(file, JSON.stringify(input), { mode: 0o600 });
  const result = spawnSync(process.execPath, ['hosted/recovery/cli.ts',action,file,...flags], {
    encoding: 'utf8', timeout: 30000, env: { ...environment, PATH: process.env.PATH,
      JOURNAL_RELEASE_ARCHIVE: root, JOURNAL_LANGUAGE_RELEASE: language },
  });
  if (failure) {
    assert.equal(result.status, 1);
    if (!failure.test(result.stderr)) {
      console.error('Unexpected refusal for', failure.source);
      throw new Error(result.stderr.trim());
    }
    return;
  }
  if (result.status !== 0) {
    // Only predefined, content-free recovery diagnostics may reach CI.
    const reason = result.stderr.trim();
    throw new Error(/^([A-Za-z .,]+)$/.test(reason) ? reason : 'Operator command failed');
  }
  return JSON.parse(result.stdout);
}
const pool = (role = 'postgres') => connect(role, 4, 'journal');
async function now(db: Pool) {
  return (await db.query('select clock_timestamp() as t')).rows[0].t as Date;
}
// Pool.end() can resolve before its idle sockets finish closing. Wait for
// removal before pg_ctl stops the cluster and terminates remaining clients.
async function drain(db: Pool) {
  let remaining = db.totalCount;
  db.on('remove', () => { remaining--; });
  await db.end();
  await until(async () => remaining === 0);
}
let phase = 'source';
async function rehearse() {
  mkdirSync(root); mkdirSync(dir + '/logs');
  writer(source);
  const system = connect('postgres');
  await system.query('create database journal');
  await system.end();
  const admin = pool(), migrator = pool('journal_migrator'), web = pool('journal_web'), worker = pool('journal_worker');
  await bootstrap(admin);
  const build = { ...fixture(images,1,revision()), language: hostedRelease, domain };
  await prepare(root,migrator,images,build);
  await migrate(migrator);
  const { deployment } = await activate(root,migrator,build);
  const [a,b] = await Promise.all(['A','B'].map(async who =>
    verifiedRequest(await provision(migrator,randomUUID(),'UTC',{ issuer, subject: 'user_' + who }))));
  const before = (await now(admin)).getTime();
  const old = await token('A','sess_old',before), other = await token('A','sess_other',before);
  const base = backup(source);
  const from = await now(admin);
  const one = await save(web,a,example(1).capture), two = await save(web,b,example(2).capture);
  const scopes = await queue(worker);
  assert.ok(await claim(worker,scopes.find(s => s.learnerId === b.learnerId)!));
  const { threadId } = await startQuick(web,a,randomUUID());
  const sent = await sendQuick(web,a,threadId,{ requestId:randomUUID(),revision:0,text:'Question' });
  assert.ok(sent);
  const required = await archive(admin,source);
  await delay(10);
  const target = await now(admin);
  phase = 'copy';
  const counts = async (db: Pool) => {
    const { rows: [tables] } = await db.query(`
      select string_agg(format('select %L as name,count(*) from %I.%I',
        schemaname || '.' || tablename,schemaname,tablename),' union all ') as counts
      from pg_tables where schemaname in ('journal','control')`);
    return (await db.query(tables.counts + ' order by name')).rows;
  };
  const expected = await counts(admin);
  const input = offsite ? await copy(admin,deployment) : undefined;
  await delay(10);
  assert.ok(await workOnce(worker,scopes.find(s => s.learnerId === a.learnerId)!));
  const later = await save(web,a,{ ...example(3).capture, requestId: randomUUID() });
  await signOut(web,a,'sess_old');
  const through = await now(admin);
  await setEnabled(migrator,b.learnerId,false);
  await provision(migrator,randomUUID(),'UTC',{ issuer, subject:'user_new' });
  const physical = { target: target.toISOString(), from: from.toISOString(), through: through.toISOString(),
    web: build.appImage, worker: build.appImage, postgres: build.postgresImage };
  const logical = { copy: deployment, web: build.appImage, worker: build.appImage, postgres: build.postgresImage };
  const plan = offsite ? logical : physical;
  await archive(admin,source);
  const size = Number((await admin.query('select pg_database_size(current_database()) as bytes')).rows[0].bytes);
  const outage = await now(admin);
  const started = performance.now();
  await Promise.all([admin,web,worker,migrator].map(drain));
  stop(source);
  const original = snapshot(source);
  phase = input ? 'load' : 'time recovery';
  if (input) load(input);
  else assert.ok(await recover(source,sibling,base,physical.target));
  let db = pool();
  assert.deepEqual(await counts(db),expected);
  const sql = async (query: string, args: string[] = []) => (await db.query(query,args)).rows;
  assert.equal((await sql('show archive_mode'))[0].archive_mode,'off');
  assert.equal((await sql('show archive_command'))[0].archive_command,'(disabled)');
  phase = 'closed services';
  await launch('web'); await launch('run-worker');
  assert.equal((await api(old)).status,403);
  await delay(550);
  await shutdown();
  const rows = await sql(`select learner_id,action_id,job_id,encounter_id,piece_id,note,bytes,attempts
    from journal.jobs join journal.encounters using (learner_id,encounter_id)
    join journal.pieces using (learner_id,piece_id) join journal.originals using (learner_id,original_id)
    join journal.attachments using (learner_id,attachment_id)`);
  assert.equal(rows.length,2);
  for (const [i,receipt] of [one,two].entries()) {
    const row = rows.find(r => r.job_id === receipt.jobId);
    assert.ok(row && row.learner_id === [a,b][i].learnerId && row.action_id === receipt.actionId &&
      row.piece_id === receipt.pieceId && row.encounter_id === receipt.encounterId &&
      row.note === example(i+1).source.text && row.bytes.equals(example(i+1).source.screenshot) && row.attempts === i);
  }
  assert.equal((await sql('select from control.learners where enabled')).length,2);
  assert.equal((await sql('select from control.signed_out')).length,0);
  assert.equal((await sql('select from journal.interpretations')).length,0);

  phase = 'negative checks';
  command('open',plan,confirmations,/Run check/);
  command('check',{ ...plan, web:'wrong', worker:'wrong' },[],/Application build/);
  command('check',plan,[],/language data/,'seed');
  if (!offsite) {
    command('check',{ ...physical, target:through.toISOString() },[],/Replay position/);
    command('check',logical,[],/closed offsite/);
  }
  const damage = async (change: string, repair: string, reason: RegExp) => {
    await sql(change);
    try { command('check',plan,[],reason); }
    finally { await sql(repair); }
  };
  await damage("update control.migrations set version='unexpected' where version='009_restore'",
    "update control.migrations set version='009_restore' where version='unexpected'", /Migration history/);
  await damage('create table journal.unclassified(x int)','drop table journal.unclassified',/Unexpected Journal/);
  await damage('alter role journal_worker bypassrls','alter role journal_worker nobypassrls',/Unsafe Journal/);
  await damage('alter table journal.jobs no force row level security','alter table journal.jobs force row level security',
    /Unexpected Journal/);
  const link = (await sql('select original_id from journal.pieces where piece_id=$1',[one.pieceId]))[0].original_id;
  const rewire = async (id: string) => {
    await transaction(db, async client => {
      await client.query('set local session_replication_role=replica');
      await client.query('update journal.pieces set original_id=$1 where piece_id=$2',[id,one.pieceId]);
    });
  };
  await rewire(randomUUID());
  command('check',plan,[],/Broken link/);
  await rewire(link);
  command('open',plan,confirmations,/Run check/);
  phase = 'check';
  const checked = command('check',plan);
  assert.deepEqual(checked.pending,[{ kind:'interpret',count:2 },{ kind:'reply',count:1 }]);
  command('open',plan,confirmations,/WAL handoff/);
  await drain(db); stop(sibling);
  phase = 'independent archive';
  writer(sibling);
  backup(sibling);
  db = pool();
  await archive(db,sibling);
  command('open',plan,[],/requires/);
  phase = 'open';
  command('open',{ ...plan, worker:'wrong' },confirmations,/Application build/);
  command('open',plan,confirmations, /language data/,'seed');
  assert.equal((await sql('select journal.is_open() as open'))[0].open,false);
  command('open',plan,confirmations);
  const confirm = (learner: string, who: string) => command('review',{ action:'confirm',learner,issuer,subject:'user_'+who });
  confirm(a.learnerId,'A');
  assert.equal((await sql("select from journal.jobs where held and lease_token is null and status='queued'")).length,3);
  await launch('web'); await launch('run-worker');
  phase = 'sessions';
  for (const jwt of [old,other,await token('A','sess_old',before),await token('A','sess_other')]) {
    assert.equal((await api(jwt)).status,403);
  }
  const fresh = await token('A','sess_fresh',Date.now()), second = await token('B','sess_second',Date.now());
  assert.equal((await api(second)).status,403);
  const view = async (jwt: string) => {
    const response = await api(jwt);
    assert.equal(response.status,200);
    return JSON.parse(response.bytes.toString()).view as string;
  };
  const firstView = await view(fresh);
  const read = async (id: string) => api(fresh,'/api/saves/' + id,firstView);
  assert.equal((await read(two.pieceId)).status,404);
  assert.equal((await read(later.pieceId)).status,404);
  assert.ok((await read(one.pieceId + '/image')).bytes.equals(example(1).source.screenshot));
  assert.equal((await sql('select from journal.interpretations')).length,0);
  const elapsedMs = Math.ceil(performance.now()-started);
  phase = 'review';
  const decision = { action:'release',learner:a.learnerId,job:one.jobId };
  command('review',{...decision,job:two.jobId},[],/matching held job/);
  command('review',decision);
  await until(async () => (await sql('select from journal.interpretations')).length === 1);
  command('review',decision,[],/matching held job/);
  const [reply] = await sql('select job_id, held, attempts from journal.jobs where quick_turn=$1',[sent.messageId]);
  assert.ok(reply.held && reply.attempts === 0);
  command('review',{...decision,job:reply.job_id});
  await until(async () => (await sql('select from journal.turns where reply_to=$1',[sent.messageId])).length === 1);
  command('review',{action:'cancel',learner:b.learnerId,job:two.jobId});
  confirm(b.learnerId,'B');
  // A query without an application filter must still see only the bound
  // learner's bytes after restoring policies and grants.
  const runtime = pool('journal_web');
  try {
    for (const [index, learner] of [a,b].entries()) {
      await transaction(runtime,async client => {
        await bind(client,learner.learnerId);
        const images = await client.query("select learner_id, encode(sha256(bytes),'hex') as digest from journal.attachments");
        assert.deepEqual(images.rows,[{ learner_id: learner.learnerId, digest: example(index+1).expected.digest }]);
      });
    }
  } finally { await drain(runtime); }
  const secondView = await view(second);
  assert.equal((await api(second,'/api/saves/' + one.pieceId,secondView)).status,404);
  assert.ok((await api(second,'/api/saves/' + two.pieceId + '/image',secondView)).bytes.equals(example(2).source.screenshot));
  const gesture = { kind:'tap', start:0, end:1, requestId:randomUUID() };
  for (const [jwt, ownView, foreign] of [[fresh,firstView,two],[second,secondView,one]] as const) {
    assert.equal((await api(jwt,'/api/saves/' + foreign.pieceId + '/lookups',ownView,gesture)).status,404);
  }
  assert.equal((await sql('select from journal.lookups')).length,0);
  assert.equal((await sql("select from journal.trace where event='published'")).length,2);
  await shutdown();
  if (offsite) {
    await drain(db); stop(sibling);
    console.log('Offsite copy, closed load, verification, opening and isolated access passed');
    return;
  }
  phase = 'fresh backup';
  const next = backup(sibling);
  const newFrom = await now(db);
  await sql('update control.worker_health set polled_at=now()');
  await delay(10);
  const again = await now(db);
  await delay(10);
  const newThrough = await now(db);
  await sql('delete from journal.interpretations');
  await archive(db,sibling);
  await drain(db); stop(sibling);
  assert.ok(await recover(sibling,final,next,again.toISOString()));
  db = pool();
  assert.equal((await sql('select journal.is_open() as open'))[0].open,false);
  assert.equal((await sql('select from journal.interpretations where job_id=$1',[one.jobId])).length,1);
  const verified = command('check',{ ...plan, from:newFrom.toISOString(), target:again.toISOString(),
    through:newThrough.toISOString() });
  assert.deepEqual(verified.pending,[]);
  await drain(db); stop(final);
  phase = 'missing WAL';
  assert.equal(await recover(source,dir+'/gap',base,physical.target,required),false);
  phase = 'unreachable target';
  assert.equal(await recover(source,dir+'/unreachable',base,new Date(through.getTime()+86400000).toISOString()),false);
  assert.equal(snapshot(source),original);
  console.log(JSON.stringify({ rehearsal: 'local Linux PostgreSQL 17, synthetic, not Railway', databaseBytes:size,
    excludedCaptures:1, lossMs:outage.getTime()-new Date(checked.lastReplayed).getTime(), lossTargetMs:300000,
    elapsedMs, restoreTargetMs:14400000, totalDrillMs:Math.ceil(performance.now()-started), secondRestore:true, rejected:['missing WAL','unreachable target'] }));
}
try { await rehearse(); }
catch (error) {
  const message = error instanceof Error && /^[A-Za-z .,\/]+$/.test(error.message) ? error.message : '';
  console.error('Restore rehearsal failed during ' + phase, message, (error as Error).stack?.match(/(?:restore|offsite)\.ts:\d+:\d+/)?.[0]);
  await shutdown();
  process.exit(1);
}
