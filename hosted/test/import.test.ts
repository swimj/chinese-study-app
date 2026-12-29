import { names } from '../storage/relations.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { createActivity } from '../../src/activity/activity.ts';
import { collectCuration } from '../../src/practice/curation-pool.ts';
import { readAttachment, readJpeg } from '../../src/storage/attachments.ts';
import { devNotes } from '../../src/server/dev-notes.ts';
import { openJournal, practiceAdmission, practicePriorities } from '../../src/journal.ts';
import { lookupOutcomes } from '../../src/intake/lookup-admission.ts';
import { collectLookups, readingEvidence } from '../../src/reading/lookup-encounters.ts';
import { openReaderCatalog } from '../../src/reading/reader-catalog.ts';
import { readerLedger } from '../../src/reading/reader-ledger.ts';
import { runImport } from '../import/run.ts';
import { rehearse } from '../import/rehearsal.ts';
import { seal, verifiedFiles } from '../source/manifest.ts';
import { inventory, readSource } from '../source/reader.ts';
import { readDatabase } from '../source/sqlite.ts';
import { tables } from '../source/tables.ts';
import { provision, setEnabled } from '../storage/admin.ts';
import { hydrate } from '../storage/records.ts';
import { bind, transaction } from '../storage/transaction.ts';
import { database } from './database.ts';
import { sealedJournal } from './sealed.ts';

const zone = 'America/New_York';

async function invite(migrator: Pool, operator = true, timeZone = zone) {
  const learner = randomUUID();
  await provision(migrator, learner, timeZone, { operator, enabled: false });
  return { learner, confirm: learner, mode: 'load' as const };
}

// Catch replay writes even when a replacement row would look identical.
async function versions(admin: Pool, id: string) {
  const revision = [];
  for (const name of [...names,'settings','images','lookup_receipts']) {
    const result = await admin.query(`select xmin::text, ctid from journal."${name}" where learner_id=$1 order by ctid`, [id]);
    revision.push([name, result.rows]);
  }
  return revision;
}

test('a complete import reopens in the Journal with the same records, lookup evidence and due dates', async t => {
  const { admin, migrator, importer, worker } = await database(t);
  const source = await sealedJournal('seed', { legacyPictures: true });
  t.after(source.cleanup);
  const { copy, manifest } = source;
  const original = readSource(copy, manifest);
  const sealed = readFileSync(manifest);
  // Refuse to let a newly added table slip through an empty-fixture comparison.
  for (const name of tables) assert.ok(original.rows[name].length, name);
  const options = { ...await invite(migrator), copy, manifest };
  const owner = options.learner;
  const load = () => runImport(importer, options);
  const [report, again] = await Promise.all([load(), load()]);
  assert.deepEqual(report, inventory(original));
  assert.deepEqual(again, report);
  assert.ok(!JSON.stringify(report).includes('PRIVATE_SYNTHETIC'));
  assert.equal(report.outstanding.tutorDeliveries, 1);
  assert.equal(report.outstanding.pendingAnswers, 1);
  assert.equal(report.outstanding.wordPreparation, 1);
  assert.equal(report.outstanding.externalReviews, 1);
  assert.equal(report.journal.attempts, 8);
  assert.equal(report.journal.legacyLearning, 1);
  assert.equal(report.journal.withdrawnWords, 1);
  assert.deepEqual(report.exclusions.automaticPictures, {
    items: 2, decisions: 2, jobs: 1,
    hiddenPieces: 1, settings: 1,
  });
  assert.equal(report.exclusions.graderLeases, 1);
  assert.equal(report.exclusions.recoveryCatalog, 1);
  const before = await versions(admin, owner);
  assert.deepEqual(await load(), report);
  assert.deepEqual(await runImport(importer, { ...options, mode: 'compare' }), report);
  assert.deepEqual(await versions(admin, owner), before);

  // Previous imports stored the disabled preference. They still compare and open
  // on the original receipt, without rewriting the learner's journal.
  const updated = await admin.query(`update journal.journal_head
    set preferences = preferences || '{"pictures":"off"}'::jsonb where learner_id=$1`, [owner]);
  assert.equal(updated.rowCount, 1);
  const previous = await versions(admin, owner);
  assert.deepEqual(await runImport(importer, { ...options, mode: 'compare' }), report);
  assert.deepEqual(await versions(admin, owner), previous);

  // Re-run the scheduling rules on both sides of local midnight. Use the
  // detached ledger for the SQLite duplicate, which has no adjacent files.
  const { root, files } = verifiedFiles(copy, manifest);
  const { encounters } = collectLookups(original.sidecars.lookups.values(), false);
  const outcomes = lookupOutcomes(encounters, original.lookupReviews);
  const times = [new Date('2026-02-10T04:59Z'), new Date('2026-02-10T05:01Z')];
  const expected = readDatabase(root, files, db =>
    times.map(time => practicePriorities(db, time, zone, outcomes).states()));
  assert.equal(expected[0].find(row => row.target.form === '修复')?.stage, undefined);
  const review = expected[1].find(row => row.target.form === '修复');
  assert.equal(review?.stage, 'scheduled');
  assert.equal(review?.life?.due, '2026-02-10');

  // The operator rehearsal uses the importer while disabled, including
  // when a prior load committed but its response was lost.
  for (const [i, now] of times.entries()) {
    const result = await rehearse(importer, owner, dirname(copy), now);
    assert.ok(result.steps.every(step => step.result === 'verified only'));
    assert.equal(result.due, expected[i].filter(row => row.stage ||
      (row.comparisonRecall && row.comparisonRecall.due <= (i ? '2026-02-10' : '2026-02-09'))).length);
  }
  assert.deepEqual(await versions(admin, owner), previous);

  await setEnabled(migrator, owner, true);
  const workspace = await transaction(worker, async client => {
    await bind(client, owner);
    return hydrate(client, owner, zone, true);
  });
  const { db } = workspace;
  try {
    const list = (input: ReturnType<typeof collectCuration>['input']) =>
      input.candidates.map(c => [c.key, c.eligibility]).sort(([a], [b]) => String(a).localeCompare(String(b)));
    const sqlite = readDatabase(root, files, source => list(collectCuration(source, join(copy, 'journal.sqlite'), times[1]).input));
    assert.deepEqual(list(collectCuration(db, workspace, times[1]).input), sqlite);
    const {pid,owner,review_pid,review_owner} = db.rows.curation_worker[0];
    assert.deepEqual([pid,owner,review_pid,review_owner], [null, null, null, null]);
    assert.equal(db.rows.activity_recall_shadows[0].ownerPid, null);
    assert.equal(db.rows.activity_spans.find(span => span.kind === 'model')?.outcome, 'interrupted');
    const practice = db.practice;
    assert.ok(practice.pendingRecall);
    assert.equal(practice.pendingRecall.id, original.state.practice.pendingRecall!.id);
    assert.equal(practice.pendingRecall.answer, original.state.practice.pendingRecall!.answer);
    assert.equal(practice.pendingRecall.grader, undefined);
    const stored = db.journal;
    for (const key of ['media', 'mediaJobs', 'mediaDecisions']) assert.ok(!(key in stored));
    assert.deepEqual(stored.settings, { timeZone: zone });
    assert.deepEqual(stored.board, original.state.board);
    assert.deepEqual(stored.board.deletedPieces.map(p => p.kind), ['saved', 'line', 'observation']);
    const actual = practiceAdmission(db, readingEvidence(workspace));
    assert.deepEqual(actual.outcomes, outcomes);
    assert.deepEqual(actual.learnerWithdrawals, original.withdrawals);
    assert.ok(isDeepStrictEqual(times.map(time => practicePriorities(db, time, undefined, actual.outcomes).states()), expected));
    assert.ok(readAttachment(workspace, source.attachmentId).equals(source.jpeg));
    assert.ok(readAttachment(workspace, source.tutorShot).equals(source.tutorJpeg));
    assert.ok(readJpeg({ db, kind: 'developer' }, source.devShot!).equals(source.devJpeg));
    assert.throws(() => readAttachment(workspace, source.devShot!));
    assert.equal(devNotes(db).after(0).notes[0].attachmentId, source.devShot);
    const lookup = readerLedger(workspace);
    assert.deepEqual(new Map([...lookup.rows()].map(row => [row.id, row])), original.sidecars.lookups);
    assert.equal(lookup.get(source.flaggedId)?.feedback?.type, 'marked_wrong');
    assert.equal(lookup.get(source.lookupId)?.feedback, null);
    const catalog = openReaderCatalog(workspace);
    assert.deepEqual(catalog.receipts(), original.sidecars.catalog!.receipts);
    assert.ok(catalog.snapshot().sensesFor('伞').some(s => s.label === 'rain umbrella'));
    const unexpected = async (): Promise<never> => { throw new Error('Unexpected provider call'); };
    const journal = openJournal(workspace, { mode: 'demo', tutor: unexpected, friend: unexpected }, createActivity(db));
    try {
      const state = journal.getForAttempt();
      assert.ok(state.historyExchanges.some(e => e.threadId === state.activeThreadId));
      // Both views normalize pre-ID messages and surface unanswered word
      // questions from older journals. Compare with the local app's view.
      for (const field of ['saved', 'reading', 'tutor', 'reflections', 'annotationThreads', 'wordIntakes',
        'chat', 'threads', 'quickChats', 'activeThreadId', 'activity', 'historyExchanges', 'undatedQuestions', 'undatedChatIds'] as const) {
        assert.ok(isDeepStrictEqual(state[field], source.view[field]), field);
      }
      for (const thread of original.state.threads) assert.deepEqual(journal.getThread(thread.id)?.turns, thread.turns);
      for (const doc of original.state.reading.imports) assert.deepEqual(journal.readingParagraphs(doc.id), doc.paragraphs);
      const legacyResponse = original.state.attempts.find(a => a.card.kind === 'reminder')!;
      assert.equal(journal.getAttempt(legacyResponse.id)?.attempt.card.reminder?.form, '报刊亭');
      for (const row of original.state.attempts) {
        const attempt = journal.getAttempt(row.id)?.attempt;
        assert.equal(attempt?.answer, row.answer);
        assert.equal(attempt?.card.prompt, row.card.prompt);
        assert.equal(attempt?.result.correct, row.result.correct);
      }
    } finally { journal.close(); }
  } finally { db.close(); }
  // Re-hash the entire directory as well as the manifest. An unexpected
  // SQLite journal or lock file appearing beside the source also fails.
  assert.equal(verifiedFiles(copy, manifest).manifestDigest, original.manifestDigest);
  assert.ok(readFileSync(manifest).equals(sealed));
});

test('import checks the destination and rolls every table back on failure or corruption', async t => {
  const { admin, migrator, importer } = await database(t);
  const source = await sealedJournal();
  const other = await sealedJournal('seed', { marker: 88, operator: false, pending: false });
  t.after(source.cleanup);
  t.after(other.cleanup);
  const options = { ...await invite(migrator), copy: source.copy, manifest: source.manifest };
  const owner = options.learner;
  const load = () => runImport(importer, options);
  await assert.rejects(runImport(importer, { ...options, mode: 'compare' }), /No completed import/);
  await assert.rejects(runImport(importer, { ...options, confirm: randomUUID() }), /Unconfirmed/);
  await assert.rejects(runImport(importer, { ...options, ...await invite(migrator, true, 'UTC') }), /time zone/);
  const learner = await invite(migrator, false);
  await assert.rejects(runImport(importer, { ...options, ...learner }), /operator/);
  await setEnabled(migrator, owner, true);
  await assert.rejects(load(), /disabled learner/);
  await assert.rejects(transaction(importer, async db => {
    await bind(db, owner);
    await db.query('update journal.settings set initialized=true where learner_id=$1', [owner]);
  }), /disabled learner/);
  await setEnabled(migrator, owner, false);
  for (const sql of ['set role journal_owner', 'select * from control.learners',
    'delete from journal.events', 'update journal.settings set operator=true', 'update journal.journal_head set board=null']) {
    await assert.rejects(importer.query(sql), { code: '42501' });
  }
  await admin.query("insert into control.migrations(version) values ('999_unknown')");
  try { await assert.rejects(load(), /migrations/); }
  finally { await admin.query("delete from control.migrations where version='999_unknown'"); }

  await admin.query("insert into journal.requests(learner_id,id,method,path,headers) values ($1,$2,'GET','/api/state','{}')",
    [owner, randomUUID()]);
  try { await assert.rejects(load(), /Outstanding requests/); }
  finally { await admin.query('delete from journal.requests where learner_id=$1', [owner]); }
  const empty = await versions(admin, owner);
  await admin.query('revoke insert on journal.catalog from journal_importer');
  try { await assert.rejects(load(), { code: '42501' }); }
  finally { await admin.query('grant insert on journal.catalog to journal_importer'); }
  assert.deepEqual(await versions(admin, owner), empty);
  await admin.query(`
    create function journal.damage() returns trigger language plpgsql as $$
    begin new.answer := 'altered'; return new; end $$;
    create trigger damage before insert on journal.practice_attempts for each row execute function journal.damage()`);
  try { await assert.rejects(load(), /comparison failed/); }
  finally { await admin.query('drop function journal.damage() cascade'); }
  assert.deepEqual(await versions(admin, owner), empty);

  await load();
  const loaded = await versions(admin, owner);
  await assert.rejects(runImport(importer, { ...options, copy: other.copy, manifest: other.manifest }), /Different import/);
  await runImport(importer, { ...learner, copy: other.copy, manifest: other.manifest });
  await transaction(importer, async db => {
    await bind(db, learner.learner);
    for (const table of [...names,'images','lookup_receipts']) {
      const result = await db.query(`select distinct learner_id from journal."${table}"`);
      assert.ok(result.rows.every(row => row.learner_id === learner.learner));
    }
    assert.equal((await db.query('select * from journal.images where id=$1', [source.attachmentId])).rowCount, 0);
  });
  assert.deepEqual(await versions(admin, owner), loaded);
  await admin.query('delete from journal.lookups where learner_id=$1 and id=$2', [owner, source.flaggedId]);
  await assert.rejects(load(), /Lookup comparison failed/);
  const populated = await invite(migrator);
  await admin.query('insert into journal.images values ($1,$2,$3,$4)', [populated.learner, 'attachment', source.attachmentId, source.jpeg]);
  await assert.rejects(runImport(importer, { ...options, ...populated }), /Populated destination/);
});

test('operator import command verifies the selected account without logging private fields', async t => {
  const { name, web } = await database(t);
  const source = await sealedJournal('seed', { pending: false });
  t.after(source.cleanup);
  const issuer = 'https://journal.example.test', subject = 'user_Operator';
  const identity = () => web.query('select learner_id from journal.resolve_identity($1,$2)', [issuer, subject]);
  const command = (args: string[], release = 'seed') => spawnSync(process.execPath, args, {
    encoding: 'utf8', env: {
      ...process.env, JOURNAL_SOCKET: process.env.JOURNAL_TEST_SOCKET, JOURNAL_DATABASE: name,
      JOURNAL_TUNNEL_PORT: undefined, JOURNAL_DB_HOST: undefined, JOURNAL_LANGUAGE_RELEASE: release,
      JOURNAL_DB_PASSWORD: 'synthetic', CLERK_ISSUER: issuer,
    },
  });
  const limits = command(['--input-type=module', '-e', `
    import { database } from './hosted/config.ts';
    for (const role of ['importer', 'web', 'worker', 'migrator']) {
      const pool = await database(role);
      const { rows: [limit] } = await pool.query("select setting from pg_settings where name='statement_timeout'");
      console.log(limit.setting);
      await pool.end();
    }
  `]);
  assert.equal(limits.status, 0);
  assert.deepEqual(limits.stdout.trim().split('\n'), ['300000', '10000', '10000', '10000']);
  const created = command(['hosted/operator.ts', 'operator', subject, zone, '--disabled']);
  assert.equal(created.status, 0);
  const learner = created.stdout.trim();
  assert.equal((await identity()).rowCount, 0);
  const run = (mode: string, confirm = learner, release = 'seed') => command([
    'hosted/import/cli.ts', mode, source.copy, source.manifest, learner, '--confirm-learner', confirm,
  ], release);
  for (const result of [run('load', randomUUID()), run('load', learner, 'v1'), run('compare')]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.deepEqual(JSON.parse(result.stderr), { refused: 1 });
  }
  const expected = inventory(readSource(source.copy, source.manifest));
  assert.deepEqual(expected.exclusions.automaticPictures, { items: 0, decisions: 0, jobs: 0, hiddenPieces: 0, settings: 0 });
  for (const result of [run('load'), run('compare'), run('load')]) {
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), expected);
  }
  assert.equal((await identity()).rowCount, 0);
  assert.equal(command(['hosted/operator.ts', 'enable', learner]).status, 0);
  assert.deepEqual((await identity()).rows, [{ learner_id: learner }]);
});

test('unsupported events and media cannot disappear into an otherwise valid import', async t => {
  const source = await sealedJournal('seed', { legacyPictures: true });
  t.after(source.cleanup);
  const { revision, timeZone, release } = verifiedFiles(source.copy, source.manifest).manifest;
  for (const [name, sql, reason] of [
    ['events', "update events set kind='unknown' where kind='answer'", /Unsupported event kind/],
    ['media', "update journal set body=json_set(body,'$.media[0].origin','learner')", /Unsupported media origin/],
  ] as const) {
    const copy = join(dirname(source.copy), name), manifest = copy + '.json';
    cpSync(source.copy, copy, { recursive: true });
    const db = new DatabaseSync(join(copy, 'journal.sqlite'));
    try { db.exec(sql); } finally { db.close(); }
    seal(copy, manifest, { revision, timeZone, release });
    assert.throws(() => readSource(copy, manifest), reason);
  }
});

test('a worker without provider settings cannot issue demo grades on a pending import', async t => {
  const { name, migrator, importer, admin } = await database(t);
  const source = await sealedJournal('v1');
  t.after(source.cleanup);
  const options = await invite(migrator);
  const owner = options.learner;
  const previous = process.env.JOURNAL_LANGUAGE_RELEASE;
  try {
    process.env.JOURNAL_LANGUAGE_RELEASE = 'v1';
    await runImport(importer, { ...options, copy: source.copy, manifest: source.manifest });
  } finally {
    if (previous) process.env.JOURNAL_LANGUAGE_RELEASE = previous;
    else delete process.env.JOURNAL_LANGUAGE_RELEASE;
  }
  await setEnabled(migrator, owner, true);
  const before = await versions(admin, owner);
  const cwd = process.env.JOURNAL_PACKAGE ?? '.';
  const result = spawnSync(process.env.JOURNAL_PACKAGE ? join(cwd, 'node') : process.execPath,
    ['hosted/run-worker.ts'], { cwd, encoding: 'utf8', timeout: 15000, env: {
      PATH: process.env.PATH, JOURNAL_DB_PASSWORD: 'unused', JOURNAL_DATABASE: name,
      JOURNAL_SOCKET: process.env.JOURNAL_TEST_SOCKET,
    } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires a live worker/);
  assert.deepEqual(await versions(admin, owner), before);
});
