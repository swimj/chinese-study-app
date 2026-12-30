import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { parse } from 'smol-toml';
import { z } from 'zod';
import { activityStep, createActivity } from '../activity/activity.ts';
import { diagnostics, endpoints } from './diagnostics.ts';
import { openJournal } from '../journal.ts';
import { catalogue, demoFriend, demoTutor } from '../practice/practice.ts';
// @ts-expect-error The browser's plain JavaScript module has no TypeScript declarations.
import { traceLayout } from '../../public/model-activity.js';
import { addJudgment, appendEvent, upsertTarget } from '../storage/record.ts';
import { newSession } from '../practice/session.ts';
import { promptVersions } from '../tutor/situations/index.ts';
import { seedQueued } from '../../test/queued.ts';

const prefix = '/api/diagnostics/';
const secret = 'PRIVATE-SYNTHETIC-MARKER';
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'diagnostics-test-'));
  const path = join(dir, 'fixture.sqlite');
  const db = new DatabaseSync(path);
  const activity = createActivity(db);
  let calls = 0;
  const journal = openJournal(path, { mode: 'demo',
    tutor: async ctx => { calls++; return demoTutor(ctx); },
    friend: async ctx => { calls++; return demoFriend(ctx); },
  }, activity);
  t.after(() => { journal.close(); db.close(); rmSync(dir, { recursive: true }); });
  function read(route: string) {
    const result = diagnostics(path, prefix + route);
    assert.equal(result.status, 200);
    return decode(Buffer.from(JSON.stringify(result.body)));
  }
  async function idle() {
    for (let i = 0; i < 500 && journal.busy(); i++) await turn();
    assert.equal(journal.busy(), false);
  }
  return { db, journal, activity, read, idle, calls: () => calls };
}

function decode(bytes: Buffer) {
  assert.ok(bytes.length < 65536);
  const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.ok(!value.includes(secret));
  const data = JSON.parse(value);
  assert.ok(Number.isFinite(Date.parse(data.observedAt)));
  assert.equal(typeof data.truncated, 'boolean');
  return data;
}

test('diagnostics see committed changes without saving, dealing cards or starting work on rollover or retirement', async t => {
  const { db, journal, read, idle, calls } = fixture(t);
  await idle();
  seedQueued(db, [catalogue[1]]);
  // Cover writes on the journal connection and commits by any other connection,
  // including activity and serving records. SQLite may update its WAL read marks.
  const changes = () => ({
    local: db.prepare('SELECT total_changes() AS n').get()!.n,
    other: db.prepare('PRAGMA data_version').get()!.data_version,
  });
  for (const retired of [false, true]) {
    const session = newSession(new Date(Date.now() - (retired ? 0 : 86400000 * 3)));
    if (retired) appendEvent(db, { id: randomUUID(), kind: 'admissionWithdrawn', at: new Date().toISOString(),
      surface: 'practice', text: '', targets: ['修复'] });
    db.prepare('UPDATE practice_state SET practice=?').run(JSON.stringify({
      session, mode: 'Daily mix', cards: [catalogue[0]], index: 0, result: null,
    }));
    const before = changes();
    const count = calls();
    const supply = read('supply');
    assert.equal(supply.deck.rolledOver, !retired);
    assert.equal(supply.deck.retired, retired);
    assert.equal(supply.deck.remaining, retired ? 0 : 1);
    assert.equal(supply.deck.queued, 1);
    const starter = read('card?id=restore-data').card;
    assert.equal(starter.prompt, catalogue[0].prompt);
    assert.equal(starter.writerVersion, 'not recorded');
    assert.equal(starter.writtenAt, 'not recorded');
    const summary = read('activity');
    assert.ok(read('trace?id=' + summary.actions[0].id).action);
    await turn();
    assert.equal(calls(), count);
    assert.equal(journal.busy(), false);
    assert.deepEqual(changes(), before);
  }
});

test('card follows a served opening to its rationale and the submitted answer after the deck is gone', async t => {
  const { journal, db, read, idle } = fixture(t);
  await idle();
  await journal.act({ id: randomUUID(), type: 'chat', message: '在家容易 get distracted。', source: secret });
  await idle();
  upsertTarget(db, { form: '车票', gloss: 'Train ticket', origin: 'noticed', at: new Date().toISOString() });
  await journal.curate();
  await idle();
  const supply = read('supply');
  assert.ok(supply.pool.ready > 0);
  assert.equal(supply.comparisons[0].trigger, 'manual');
  assert.ok(supply.comparisons[0].written > 0);
  const start = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  const shown = start.practice.card!;
  const before = read('card?id=' + shown.id);
  assert.equal(before.card.prompt, shown.prompt);
  assert.equal(before.card.writerVersion, promptVersions.practiceGen);
  assert.ok(Date.parse(before.card.writtenAt) <= Date.parse(before.card.assignedAt));
  assert.equal(before.card.selection, 'Prepared opening');
  assert.ok(before.card.rationale);
  assert.ok(before.card.sourceKinds.includes('target'));
  assert.equal(before.answer, null);
  const id = randomUUID();
  const answer = '车票';
  const end = await journal.act({ type: 'answer', id, cardId: shown.id, answer });
  await idle();
  db.exec("UPDATE practice_state SET practice=json_set(practice,'$.cards',json('[]'))");
  const byCard = read('card?id=' + shown.id);
  assert.equal(byCard.card.writtenAt, before.card.writtenAt);
  assert.equal(byCard.card.writerVersion, before.card.writerVersion);
  assert.equal(byCard.answer.text, answer);
  assert.equal(byCard.answer.feedback, end.practice.result!.feedback);
  assert.equal(byCard.card.expectedAnswer, end.attempts.at(-1)!.card.answer);
  assert.deepEqual(read('card?id=' + id).card, byCard.card);
  db.exec('DELETE FROM practice_attempts');
  assert.equal(read('card?id=' + shown.id).card.prompt, shown.prompt);
});

test('historical callback evidence belongs only to the recorded follow-up cue', async t => {
  const { activity, db, idle, read } = fixture(t);
  await idle();
  const at = '2026-10-12T12:00:00.000Z';
  const cue = { id: 'follow-up', kind: 'recall' as const, prompt: 'Restore the files.', sourceAnswerId: 'miss',
    answer: '修复', choices: [], explanation: 'Restore.' };
  seedQueued(db, [cue]);
  appendEvent(db, { id: 'miss', kind: 'answer', surface: 'practice', at, text: '修理' });
  appendEvent(db, { id: 'callback', kind: 'callback', surface: 'practice', ref: 'miss', at, text: '',
    context: { cardId: cue.id, prompt: cue.prompt } });
  const card = () => read('card?id=' + cue.id).card;
  assert.equal(card().writtenAt, 'not recorded');
  addJudgment(db, { id: 'decision', eventId: 'miss', source: 'tutor', at,
    body: { kind: 'retry', prompt: 'feedback-v2' } });
  assert.equal(card().writerVersion, 'feedback-v2');
  assert.equal(card().writtenAt, at);
  await activity.action('Answer practice card', 'miss', () => activityStep('run', 'feedback-v2', async () => {}));
  const run = db.prepare("SELECT finishedAt FROM activity_spans WHERE label='feedback-v2'").get()!;
  assert.equal(card().writtenAt, run.finishedAt);
  seedQueued(db, [{ ...cue, prompt: 'Another cue.' }]);
  assert.equal(card().writerVersion, 'not recorded');
  assert.equal(card().writtenAt, 'not recorded');
});

test('activity shows failed steps, elapsed time and partial costs without model inputs or private labels', async t => {
  const { activity, idle, db, read } = fixture(t);
  await idle();
  await activity.action('Check practice', secret, async () => {
    await activityStep('model', 'Compare practice', async span => span.outcome('HTTP 503'));
    await activityStep('job', 'Prepare curated practice · direct ' + secret, async () => {});
  });
  db.prepare("UPDATE activity_spans SET lookupInput=?,providerMetadata=?,costUsd=0.25 WHERE kind='model'")
    .run(JSON.stringify({ prompt: secret }), JSON.stringify({ key: secret }));
  const summary = read('activity?limit=1');
  assert.equal(summary.totals.calls, 1);
  assert.equal(summary.totals.knownUsd, 0.25);
  const action = summary.actions[0];
  assert.equal(action.label, 'Check practice');
  assert.equal(action.knownUsd, 0.25);
  assert.equal(action.failedSteps, 1);
  assert.ok(action.ownMs >= 0);
  assert.equal(action.unfinishedSpans, 0);
  assert.equal(summary.nextBefore, action.id);
  const trace = read('trace?id=' + action.id);
  assert.deepEqual(trace.action, action);
  assert.equal(trace.steps[0].parentId, action.id);
  assert.equal(trace.steps[0].outcome, 'HTTP 503');
  assert.equal(trace.steps[1].label, 'Prepare curated practice · direct');
  assert.notEqual(read('activity?before=' + action.id).actions[0].id, action.id);
  db.exec('DELETE FROM activity_spans');
  assert.match(read('activity').message, /No recorded/);
});

test('both diagnostics time all grouped work using the Model activity timeline', async t => {
  const { activity, db, idle, read } = fixture(t);
  await idle();
  const origin = Date.now() - 600_000;
  const at = (ms: number) => new Date(origin + ms).toISOString();
  const insert = db.prepare(`INSERT INTO activity_spans
    (id,actionId,parentId,kind,phase,label,startedAt,finishedAt,outcome,dependencies)
    VALUES (?,?,?,?,?,?,?,?,?,'[]')`);
  insert.run('group', 'group', null, 'action', 'background', 'Curate practice', at(0), at(220_995), 'ok');
  insert.run('late', 'group', 'group', 'job', 'background', 'Prepare practice', at(221_000), at(357_123), 'ok');
  insert.run('running', 'group', 'late', 'model', 'background', 'Write exercise', at(340_000), null, null);
  insert.run('interrupted', 'group', 'late', 'model', 'background', 'Check exercise', at(355_000), null, 'interrupted');
  insert.run('solo', 'solo', null, 'action', 'foreground', 'Skip', at(100), at(124), 'ok');
  insert.run('open', 'open', null, 'action', 'foreground', 'Open reading', at(200), null, null);

  function check(id: string, ownMs: number | null, throughMs: number, unfinishedSpans: number) {
    const summary = read('activity?limit=100');
    const action = summary.actions.find((row: { id: string }) => row.id === id);
    const trace = read('trace?id=' + id);
    assert.deepEqual(trace.action, action);
    assert.deepEqual({ ownMs: action.ownMs, throughMs: action.throughMs, unfinishedSpans: action.unfinishedSpans },
      { ownMs, throughMs, unfinishedSpans });
    assert.ok(!Object.hasOwn(action, 'durationMs'));
    assert.match(summary.note, /ownMs.*server reply.*first segment.*throughMs.*unfinishedSpans.*incomplete.*outcome/);
    assert.equal(trace.note, summary.note);
    const layout = activity.trace(id)!;
    assert.equal(action.throughMs, traceLayout(layout.action, layout.spans).throughMs);
    return trace.steps;
  }

  const [late, running, interrupted] = check('group', 220_995, 357_123, 2);
  assert.equal(late.durationMs, 136_123);
  assert.equal(running.durationMs, null);
  assert.equal(running.outcome, 'unfinished');
  assert.equal(interrupted.outcome, 'interrupted');
  // A later unfinished start extends the recorded timeline even without a finish.
  db.prepare("UPDATE activity_spans SET startedAt=? WHERE id='interrupted'").run(at(360_001));
  check('group', 220_995, 360_001, 2);
  check('solo', 24, 24, 0);
  insert.run('follow-up', 'solo', 'solo', 'job', 'background', 'Prepare next card', at(125), at(1300), 'ok');
  check('solo', 24, 1200, 0);
  check('open', null, 0, 1);
});

test('large multilingual records stay within the byte budget, preserve page boundaries and omit private fields', async t => {
  const { db, idle, read } = fixture(t);
  await idle();
  const large = '学𠀀"\n'.repeat(15000);
  const at = new Date().toISOString();
  const insert = db.prepare(`INSERT INTO activity_spans (id,actionId,kind,phase,label,startedAt,dependencies)
    VALUES (?,?,?,'foreground',?,?,'[]')`);
  db.exec('BEGIN');
  for (let i = 0; i < 400; i++) {
    insert.run('a' + i, 'a' + i, 'action', large.slice(0, 210), at);
    insert.run('m' + i, 'a399', 'model', i ? large.slice(0, 200) : large, at);
    db.prepare(`INSERT INTO curation_passes (id,at,day,trigger,model,version,instructions,prompt_hash,effort,
      input_json,event_ids_json,lookup_hash,failure) VALUES (?,?,'2026-01-01','restart','','',?,'','',?,'{}','',?)`)
      .run('p' + i, at, secret, JSON.stringify({ candidates: [secret] }), secret);
  }
  db.exec('COMMIT');
  db.prepare("UPDATE activity_spans SET finishedAt=? WHERE id='m399'")
    .run(new Date(Date.parse(at) + 5001).toISOString());
  seedQueued(db, [{ ...catalogue[0], prompt: large, writing: { writerVersion: large, writtenAt: 'Bearer ' + secret }, hint: '/Users/' + secret + '/file',
    choices: Array(50).fill(large.slice(0, 500)), explanation: secret, source: secret, rationale: 'Bearer ' + secret }]);
  const summary = read('activity?limit=100');
  assert.equal(summary.truncated, true);
  assert.equal(summary.actions[0].id, 'a399');
  assert.equal(read('activity?before=' + summary.nextBefore).actions[0].id, 'a' + (399 - summary.actions.length));
  const trace = read('trace?id=a399');
  assert.equal(trace.truncated, true);
  assert.ok(trace.steps[0].label.endsWith('…'));
  assert.ok(trace.steps.length < 200);
  assert.deepEqual(trace.action, summary.actions[0]);
  assert.equal(trace.action.throughMs, 5001);
  assert.equal(trace.action.unfinishedSpans, 400);
  const card = read('card?id=restore-data');
  assert.equal(card.truncated, true);
  assert.ok(card.card.prompt.endsWith('…'));
  assert.ok(card.card.writerVersion.endsWith('…'));
  assert.equal(card.card.writtenAt, '[withheld]');
  assert.equal(card.card.expectedAnswer, '修复');
  const supply = read('supply');
  assert.equal(supply.truncated, true);
  assert.equal(supply.comparisons[0].result, 'failed');
  assert.equal(supply.comparisons[0].kept, null);
  assert.match(supply.note, /not recorded/);
});

async function server(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'diagnostics-http-'));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  socket.close();
  await once(socket, 'close');
  const child = fork(new URL('./server.ts', import.meta.url), {
    env: { PATH: process.env.PATH, JOURNAL_PORT: String(address.port), JOURNAL_DB: join(dir, 'test.sqlite'),
      JOURNAL_DEMO: '1', JOURNAL_LANGUAGE_RELEASE: 'seed' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exit = once(child, 'exit');
  t.after(async () => {
    child.kill();
    await exit;
    rmSync(dir, { recursive: true });
  });
  await Promise.race([once(child, 'message'), exit.then(() => assert.fail('Test journal exited before listening'))]);
  return async (path: string, expected = 200, headers: Record<string, string | undefined> = {}) => {
    if (headers.Host === 'localhost') headers.Host += ':' + address.port;
    const req = get('http://127.0.0.1:' + address.port + path,
      { headers: { 'Accept-Encoding': 'identity', ...headers }, signal: AbortSignal.timeout(10000) });
    const [response] = await once(req, 'response');
    assert.equal(response.statusCode, expected, path);
    assert.equal(response.headers['content-encoding'], undefined);
    assert.match(response.headers['content-type'], /application\/json; charset=utf-8/);
    const buffers: Buffer[] = [];
    for await (const bytes of response) buffers.push(bytes);
    if (expected === 200) return decode(Buffer.concat(buffers));
  };
}

test('sm declaration specifies both operator routes and each local diagnostic works on the synthetic server', async t => {
  const file = new URL('../../ops/diagnostics.toml', import.meta.url);
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && stat.size <= 65536);
  const toml = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
  const { 'dev-notes': collection, deployment, ...entries } = parse(toml);
  z.strictObject({
    kind: z.literal('collection'),
    read: z.literal('/sm/reports'),
    confirm: z.literal('/sm/reports/confirm'),
    credential: z.literal('journal_operator'),
  }).parse(collection);
  z.strictObject({
    purpose: z.literal('Show which version of the hosted app is running and whether it is healthy'),
    when: z.literal('Before suggesting an update, or when asking whether a merged change is live'),
    url: z.literal('/sm/status'),
    credential: z.literal('journal_operator'),
  }).parse(deployment);

  const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
  const description = z.string().trim().min(1);
  const declaration = z.record(name, z.strictObject({
    purpose: description, when: description, url: z.string(),
    params: z.record(name, description).optional(), credential: name.optional(),
  })).parse(entries);
  const request = await server(t);
  const examples: Record<string, string> = { hours: '1', limit: '2', before: 'unknown', id: 'unknown' };
  const routes = [];
  for (const entry of Object.values(declaration)) {
    assert.equal(entry.credential, undefined);
    const url = new URL(entry.url);
    const route = url.pathname.slice(prefix.length);
    assert.ok(Object.hasOwn(endpoints, route));
    assert.equal(entry.url, 'http://127.0.0.1:4317' + prefix + route);
    routes.push(route);
    const keys = Object.keys(entry.params ?? {});
    assert.deepEqual(keys.sort(), [...endpoints[route as keyof typeof endpoints]].sort());
    for (const key of keys) url.searchParams.set(key, examples[key]);
    const response = await request(url.pathname + url.search);
    if (keys.includes('id')) assert.match(response.message, /No recorded/);
    for (const key of keys) await request(url.pathname + url.search + '&' + key + '=again', 400);
    await request(url.pathname + '?extra=1', 400);
    for (const headers of [{ Host: 'localhost' }, { Origin: 'null' }, { Forwarded: 'for=127.0.0.1' },
      { 'X-Forwarded-Proto': 'http' }, { 'X-Forwarded-For': '127.0.0.1' }])
      await request(url.pathname + url.search, 403, headers);
  }
  assert.deepEqual(routes.sort(), Object.keys(endpoints).sort());
  for (const query of ['card', 'card?id=', 'trace?id=%20', 'trace?id=%FF', 'activity?hours=0', 'activity?hours=721',
    'activity?hours=1.5', 'activity?limit=1e2', 'activity?limit=101', 'activity?before=']) await request(prefix + query, 400);
});

test('unanswered Past mistakes replay and the original miss keep their own serving evidence', async t => {
  const { journal, db, read, idle } = fixture(t);
  await idle();
  seedQueued(db, [catalogue[0]]);
  const first = await journal.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
  const cardId = first.practice.card!.id;
  const miss = randomUUID();
  await journal.act({ id: miss, type: 'answer', cardId, answer: '修理' });
  await idle();
  // The retired mode reused the exercise ID under a different session.
  db.prepare(`INSERT INTO curation_servings
    SELECT ?,card,0,?,decision,'Past mistakes',detail FROM curation_servings WHERE card=?`)
    .run(randomUUID(), new Date().toISOString(), cardId);
  const current = read('card?id=' + cardId);
  assert.equal(current.answer, null);
  assert.equal(current.card.selection, 'Past mistakes');
  const original = read('card?id=' + miss);
  assert.equal(original.answer.text, '修理');
  assert.equal(original.card.selection, 'Explicit queue');
});

test('supply distinguishes kept cards, pending retries, rejected writers and comparison failures', async t => {
  const { journal, db, read, idle } = fixture(t);
  await idle();
  await journal.act({ id: randomUUID(), type: 'chat', message: '在家容易 get distracted。', source: 'fixture' });
  await idle();
  upsertTarget(db, { form: '车票', gloss: 'Train ticket', origin: 'noticed', at: new Date().toISOString() });
  await journal.curate();
  await idle();
  const first = read('supply').comparisons[0];
  assert.ok(first.written);
  await journal.curate();
  const latest = read('supply').comparisons[0];
  assert.equal(latest.kept, first.written);
  assert.equal(latest.written, 0);
  db.exec(`UPDATE curation_preparations SET plan=json_set(plan,'$.forms',json('["散步"]'))`);
  appendEvent(db, { id: randomUUID(), at: new Date().toISOString(), kind: 'skip', surface: 'practice', text: '', targets: ['散步'] });
  const held = read('supply').pool;
  assert.equal(held.waiting, first.written);
  assert.equal(held.holds['Skipped today'], first.written);
  const rejection = { outcome: 'rejected', step: 'exercise', reason: secret };
  db.prepare("UPDATE curation_preparations SET card=NULL,status='selected',attempts=?").run(JSON.stringify([rejection]));
  const pending = read('supply');
  assert.equal(pending.pool.ready, 0);
  assert.equal(pending.pool.preparing, first.written);
  assert.equal(pending.pool.retryPending, first.written);
  db.prepare("UPDATE curation_preparations SET status='deferred',attempts=?")
    .run(JSON.stringify([rejection, { ...rejection, outcome: 'deferred' }]));
  const rejected = read('supply').comparisons[1];
  assert.equal(rejected.rejected, first.written);
  assert.equal(rejected.retried, first.written);
  db.prepare(`INSERT INTO curation_passes (id,at,day,trigger,model,version,instructions,prompt_hash,effort,
    input_json,event_ids_json,lookup_hash,failure) VALUES ('broken',?,'2026-01-01','restart','','',?,'','',?,'{}','',?)`)
    .run(new Date().toISOString(), secret, JSON.stringify({ candidates: [secret] }), secret);
  db.prepare("UPDATE curation_preparations SET status='invalidated', retired_in=?").run(latest.id);
  assert.equal(read('supply').comparisons[1].retired, first.written);
  const failed = read('supply');
  assert.match(failed.reason, /comparison failed/);
  assert.equal(failed.comparisons[0].trigger, 'restart');
  assert.equal(failed.comparisons[0].result, 'failed');
});
