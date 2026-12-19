import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createActivity } from './activity.ts';
import { addPrior, traceReport } from './curation-history.ts';
import { curationWorker, initializeCuration } from './curation-worker.ts';
import { collectCuration, curationPool, type CurationInput } from './curation-pool.ts';
import { curationReport, decisions } from './curation-report.ts';
import { curationView, type CurationView } from './curation-view.ts';
import { buildFixture } from './fixture.ts';
import { openJournal } from './journal.ts';
import { readerLedger } from './reader-ledger.ts';
import { initializeTeaching } from './teaching-events.ts';
import { addJudgment, appendEvent, createRecordTables, upsertTarget } from './record.ts';
import { setDecisionKey } from './test/decision-client.ts';
import { TUTOR_MODEL } from './tutor.ts';

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'curation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, path: join(root, 'snapshot #1.sqlite') };
}

function seed(path: string, write: (db: DatabaseSync, at: string) => void) {
  const db = new DatabaseSync(path);
  try {
    createRecordTables(db);
    db.exec(`CREATE TABLE journal (id INTEGER PRIMARY KEY, body TEXT);
      INSERT INTO journal VALUES (1, '{"settings":{"timeZone":"UTC"},"saved":[],"annotationThreads":[]}');`);
    write(db, new Date().toISOString());
  } finally { db.close(); }
}

test('offline CLI compares the actual fixture without changing the database, ledger or practice', async t => {
  const { root, path } = sandbox(t);
  await buildFixture(path);
  const inputs = () => readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(file => !file.endsWith('.curation.json') && statSync(join(root, file)).isFile())
    .map(file => [file, readFileSync(join(root, file))]);
  const before = inputs();
  const output = execFileSync(process.execPath,
    [fileURLToPath(new URL('./journal-cli.ts', import.meta.url)), 'curate', '--dry-run'],
    { env: { ...process.env, JOURNAL_DB: path, OPENAI_API_KEY: '' }, encoding: 'utf8' });
  assert.match(output, /offline stub.*candidates/);
  assert.match(output, /Card feasibility was not checked/);
  assert.match(output, /production · lesson/);
  assert.deepEqual(inputs(), before);
  const file = path + '.curation.json';
  const report = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(report.version, 'curate-v10');
  assert.equal(report.feasibilityChecked, false);
  assert.equal(report.counts.selected, 1);
  const trace = traceReport(path, ['--report', file]);
  assert.match(trace, /selected #1 · value high · Say that something distracts you/);
  assert.match(trace, /deferred · value medium · Picture the stage props/);
  assert.equal(report.counts.deferred, 1);
  assert.ok(report.counts.declined > 0);
  assert.equal(report.counts.groups, report.counts.candidates - 1);
  const input: CurationView = report.input;
  assert.deepEqual(decisions(input, report.raw), report.groups);
  const members = decisions(input, report.raw).flatMap(group => group.members);
  assert.deepEqual(members.map(m => m.id).sort(), input.candidates.map(c => c.id).sort());
  assert.ok(members.every(m => m.rationale.trim()));
  assert.ok(input.candidates.find(c => c.label === '散场')?.sources.includes('lookup'));
  assert.ok(input.candidates.find(c => c.label === '一群')?.readCheck);
  assert.ok(input.evidence.some(e => e.kind === 'annotation' && e.tutorSaid));
  assert.ok(!output.includes('Queue practice for this passage'));
  const first = statSync(file);
  const details = await curationReport(path, ['--dry-run', '--details']);
  assert.match(details, /value high · Say that something distracts you/);
  assert.notEqual(statSync(file).ino, first.ino);
  assert.deepEqual(inputs(), before);
});

test('the pool recovers blocked admissions, links a common ask, and distinguishes observation from teaching', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    const forms = Array.from({ length: 12 }, (_, i) => '词' + i);
    for (const form of forms) upsertTarget(db, { form, origin: 'noticed', at });
    appendEvent(db, { id: 'q', kind: 'ask', at, text: 'What does this passage mean?', surface: 'home',
      context: { tutorSaid: 'A point about the first line.' } });
    addJudgment(db, { id: 'notice', eventId: 'q', source: 'demo/notice-v3', at, body: {
      uses: [], intended: [], needs: forms.map(form => ({ form, note: 'Private observation', evidence: 'passage' })),
    } });
    upsertTarget(db, { form: '小瞧', origin: 'saved', at });
    appendEvent(db, { id: 'save', at, kind: 'addWord', surface: 'home', text: '小瞧', context: { intent: 'save' } });
    addJudgment(db, { id: 'yes', eventId: 'save', source: 'demo/admit-v3', at, body: {
      decisions: [{ form: '小瞧', admit: true, reason: 'Useful verb' }], explicit: true,
    } });
    appendEvent(db, { id: 'read', at, kind: 'capture', surface: 'read', text: '定型' });
    appendEvent(db, { id: 'external', at, kind: 'externalLearningMoment', surface: 'externalTutor', text: '昨天再下雨了',
      context: { forms: ['又'], explicitSave: true, difficulty: 'Repetition', tutorSaid: 'Use 又 here.' } });
    appendEvent(db, { id: 'other', at, kind: 'ask', text: 'How do conditionals work?', surface: 'home' });
    appendEvent(db, { id: 'stale', at: '2010-06-20T00:00:00Z', kind: 'ask', text: 'Old question', surface: 'home' });
    appendEvent(db, { id: 'flagged', at, kind: 'answer', surface: 'practice', text: 'invalid', targets: ['小瞧'],
      context: { kind: 'recall', correct: false } });
    appendEvent(db, { id: 'flag', kind: 'flag', at, text: '', surface: 'practice', ref: 'flagged' });
    appendEvent(db, { id: 'lesson', at, kind: 'lesson', text: '', targets: [forms[0]], surface: 'practice',
      context: { sentences: ['A lesson sentence.'] } });
    appendEvent(db, { id: 'withdraw', at, kind: 'admissionWithdrawn', text: '', targets: ['何妨'], surface: 'practice' });
    appendEvent(db, { id: 'removed', at, kind: 'capture', surface: 'read', text: '何妨' });
  });
  const { input, eventIds } = curationPool(path, new Date());
  const item = (form: string) => input.candidates.find(c => c.label === form);
  assert.ok(item('小瞧')?.practice?.newLesson);
  assert.ok(item('小瞧')?.sources.includes('admitted-unpractised'));
  assert.equal(item('小瞧')?.admission, 'Useful verb');
  assert.deepEqual(item('定型')?.sources, ['reading-save']);
  assert.equal(item('何妨'), undefined);
  assert.equal(input.excluded['何妨'], 'withdrawn');
  assert.deepEqual(curationView(input).excluded, ['何妨']);
  assert.ok(item('词0')?.sources.includes('target'));
  assert.ok(item('词1')?.sources.includes('noticed'));
  assert.deepEqual(item('词0')?.events.map(seq => eventIds[seq]), ['q', 'lesson']);
  assert.deepEqual(item('词1')?.events.map(seq => eventIds[seq]), ['q']);
  assert.equal(input.evidence.find(e => e.kind === 'ask')?.signals?.[0].note, 'Private observation');
  assert.equal(input.evidence.find(e => e.kind === 'ask')?.tutorSaid, 'A point about the first line.');
  assert.ok(input.candidates.some(c => c.sources.includes('external')));
  assert.ok(input.evidence.some(e => e.tutorSaid === 'Use 又 here.'));
  assert.ok(Object.values(eventIds).includes('other'));
  assert.ok(Object.values(eventIds).includes('stale'));
  assert.ok(!Object.values(eventIds).includes('flagged'));
  assert.deepEqual(input.evidence.find(e => e.kind === 'ask')?.judgmentIds, ['notice']);
  assert.equal(input.lookupLedger, false);
});

const usage = { input_tokens: 100, input_tokens_details: { cached_tokens: 20 },
  output_tokens: 10, output_tokens_details: { reasoning_tokens: 3 } };

function streamed(raw: unknown, status = 'completed') {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const response = { id: 'stub', object: 'response', status, usage, model: 'gpt-6.2-sol',
    output: text ? [{ id: 'assessment', type: 'message', content: [{ type: 'output_text', text }] }] : [] };
  const events = [
    { type: 'response.created', response: { ...response, status: 'in_progress', usage: null, output: [] } },
    { type: 'response.' + status, response },
  ];
  const stream = events.map((event, sequence_number) => 'data: ' + JSON.stringify({ ...event, sequence_number }) + '\n\n').join('');
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

const declined = { assessments: { C1: { focus: 'Context', rationale: 'Private rationale', taughtAt: null,
  value: 'low', objectives: [], introduction: 'none' } }, order: [] };

async function comparison(t: TestContext, respond: () => Response, trigger = '') {
  setDecisionKey(t, 'OPENAI_API_KEY', 'stub-key');
  const http = t.mock.method(globalThis, 'fetch', async () => respond());
  const db = new DatabaseSync(':memory:');
  const activity = createActivity(db);
  const journal = openJournal(':memory:', {
    mode: 'live', tutor: async () => assert.fail('Unexpected writer'), friend: async () => assert.fail('Unexpected chat'),
  }, activity);
  t.after(() => { journal.close(); db.close(); });
  upsertTarget(db, { form: '私密', origin: 'noticed', at: new Date().toISOString() });
  if (trigger) db.exec(trigger);
  await journal.curate();
  assert.equal(http.mock.callCount(), 1);
  const passes = db.prepare('SELECT failure, usage_json, raw_json FROM curation_passes').all();
  assert.equal(passes.length, 1);
  const [pass] = passes;
  const report = activity.report(1);
  const trace = activity.trace(report.actions[0].id)!;
  assert.doesNotMatch(JSON.stringify([trace, report, pass.failure]), /私密|Private|stub-key/);
  return { pass, report, trace };
}

test('live curation counts the streamed comparison once under the worker job and in Model activity', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { pass, report, trace } = await comparison(t, () => {
    t.mock.timers.tick(240_000);
    return streamed(declined);
  });
  assert.equal(pass.failure, null);
  const cost = 0.000262; // 80 uncached + 20 cached input tokens and 10 output tokens
  assert.equal(JSON.parse(String(pass.usage_json)).input, 100);
  assert.equal(report.calls.length, 1);
  const [call] = report.calls;
  const job = trace.spans.find(row => row.id === call.parentId)!;
  assert.equal(job.kind, 'job');
  assert.equal(job.label, 'Curate practice');
  assert.equal(call.actionId, trace.action.id);
  assert.equal(call.phase, 'background');
  assert.equal(call.label, 'Compare practice');
  assert.equal(call.provider, 'openai');
  assert.equal(call.model, 'gpt-6.2-sol');
  assert.equal(call.outcome, 'ok');
  assert.ok(call.finishedAt);
  assert.equal(Date.parse(call.finishedAt) - Date.parse(call.startedAt), 240_000);
  assert.deepEqual([call.inputTokens, call.cachedTokens, call.outputTokens, call.reasoningTokens], [100, 20, 10, 3]);
  assert.equal(call.costUsd, cost);
  assert.equal(call.costSource, 'estimated');
  assert.deepEqual([trace.action.callCount, trace.action.knownUsd], [1, cost]);
  assert.deepEqual([report.summary.calls, report.summary.backgroundCalls, report.summary.knownUsd], [1, 1, cost]);
});

for (const [name, respond, failure, priced] of [
  ['HTTP failure', () => new Response('Private error', { status: 503 }), /HTTP 503/, false],
  ['HTTP failure with usage', () => Response.json({ error: { message: 'Private error' }, model: 'gpt-6.2-sol', usage },
    { status: 429 }), /HTTP 429/, true],
  ['transport failure', () => { throw new Error('Private connection error'); }, /request failed/, false],
  ['failed response', () => streamed('Private output', 'failed'), /Incomplete/, true],
  ['incomplete response', () => streamed('Private output', 'incomplete'), /Incomplete/, true],
  ['empty output', () => streamed(''), /Incomplete/, true],
  ['invalid JSON', () => streamed('Private output'), /request failed|Invalid curation JSON/, true],
  ['invalid decisions', () => streamed({ order: ['Private output'] }), /valid assessment/, true],
] as const) {
  test('live comparison records an error and available usage for ' + name, async t => {
    const { pass, report } = await comparison(t, respond);
    assert.match(String(pass.failure), failure);
    assert.equal(report.calls.length, 1);
    const [call] = report.calls;
    assert.equal(call.outcome, 'error');
    assert.ok(call.finishedAt);
    assert.equal(call.inputTokens, priced ? 100 : null);
    assert.equal(call.costUsd, priced ? 0.000262 : null);
    assert.equal(report.summary.unpriced, priced ? 0 : 1);
    assert.equal(report.summary.knownUsd, priced ? 0.000262 : 0);
    if (name === 'invalid decisions') assert.deepEqual(JSON.parse(String(pass.raw_json)), { order: ['Private output'] });
  });
}

test('failed activity writes cannot discard or repeat a paid comparison', async t => {
  const { pass, report } = await comparison(t, () => streamed(declined), `CREATE TRIGGER reject_usage
    BEFORE UPDATE OF inputTokens ON activity_spans BEGIN SELECT RAISE(ABORT, 'Private failure'); END`);
  assert.equal(pass.failure, null);
  assert.equal(report.calls[0].inputTokens, null);
  assert.equal(report.calls[0].outcome, 'ok');
  assert.deepEqual(JSON.parse(String(pass.raw_json)), declined);
  assert.equal(JSON.parse(String(pass.usage_json)).input, 100);
});

test('one strong tutor request across sources, with membership and objective checks before replacement', async t => {
  const { path, root } = sandbox(t);
  const out = join(root, 'private.json');
  const args = ['--dry-run', '--api', '--out', out];
  seed(path, (db, at) => {
    appendEvent(db, { id: 'read', at, kind: 'capture', surface: 'read', text: '青' });
    appendEvent(db, { id: 'ask', at, kind: 'ask', surface: 'home', text: 'A private comparison', context: { tutorSaid: 'Blue or green depending on context.' } });
  });
  const ledger = readerLedger(path);
  const lookup = (span: string) => ledger.record({ documentId: 'one', blockId: 'p', endBlockId: 'p', sourceEnd: 1,
    input: { kind: 'tap', text: span, start: 0, end: 1 }, startedAt: new Date().toISOString(),
    result: { route: 'context', start: 0, end: 1, answer: { span, pinyin: 'qīng', gloss: 'blue-green' }, evidence: {} } });
  lookup('青');
  ledger.flag(lookup('清'));
  setDecisionKey(t, 'OPENAI_API_KEY', 'stub-key');
  const head = { taughtAt: null, value: 'high', focus: 'Distinguish color words', introduction: 'reminder',
    objectives: ['contrast', 'refinement'], rationale: 'The save and question converge.' };
  const member = { join: 'C1', rationale: 'The question explains the selection.' };
  const response = (rows: Record<string, unknown> = { C1: head, C2: member }, order = ['C1']) => ({
    assessments: { ...rows, C3: { ...head, introduction: 'none', objectives: [], rationale: 'No fresh topic needed.' } }, order,
  });
  let raw: unknown = response();
  const http = t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, TUTOR_MODEL);
    assert.equal(request.store, false);
    assert.equal(request.text.format.strict, true);
    assert.doesNotMatch(JSON.stringify(request.text.format.schema), /"revision"/);
    assert.doesNotMatch(request.instructions, /standalone sentence revision/i);
    assert.deepEqual(request.text.format.schema.required, ['assessments', 'order']);
    assert.deepEqual(request.text.format.schema.properties.assessments.required, ['C1', 'C2', 'C3']);
    const input: CurationView = JSON.parse(request.input);
    assert.deepEqual(input.candidates.map(c => c.sources), [['reading-save', 'lookup'], ['ask'], ['material']]);
    assert.equal(input.candidates[0].lookups?.[0].count, 1);
    assert.equal(request.stream, true);
    return streamed(raw);
  });
  const summary = await curationReport(path, args);
  assert.equal(http.mock.callCount(), 1);
  assert.match(summary, /C1 \+ C2 · contrast \+ refinement · lesson/);
  assert.ok(!summary.includes('A private comparison'));
  const previous = readFileSync(out, 'utf8');
  const { input, usage } = JSON.parse(previous);
  assert.equal(usage.input, 100);
  assert.ok(decisions(input, raw)[0].adjustment);
  assert.throws(() => decisions(input, response({ C1: { ...head, introduction: 'revision' }, C2: member })), /assessment/);
  const unsupported = { ...head, introduction: 'lesson', rationale: 'No learner line for this comparison yet.' };
  const [deferred] = decisions(input, response({ C1: unsupported, C2: member }, []));
  assert.equal(deferred.decision, 'deferred');
  assert.equal(deferred.value, 'high');
  assert.equal(deferred.rationale, unsupported.rationale);
  assert.deepEqual(deferred.objectives, unsupported.objectives);
  assert.throws(() => decisions(input, response(undefined, ['C1', 'C1'])), /Duplicate/);
  assert.throws(() => decisions(input, response(undefined, ['C2'])), /group head/);
  assert.throws(() => decisions(input, response({ C1: { ...head, taughtAt: 2 }, C2: member })), /Teaching event/);
  assert.throws(() => decisions(input, response({ C1: head, C2: { ...member, join: 'C2' } })), /group/);
  assert.throws(() => decisions(input, response({ C1: { ...head, objectives: [] }, C2: member })), /Inconsistent/);
  assert.throws(() => decisions(input, response({ C1: head, C2: { ...member, rationale: ' ' } })), /assessment/);
  raw = response({ C1: head, C4: member });
  await assert.rejects(curationReport(path, args), /every candidate ID/);
  assert.equal(readFileSync(out, 'utf8'), previous);
});

test('live names, aliases, journal sidecars and unsafe destinations fail before a read or paid call', async t => {
  const { path, root } = sandbox(t);
  const home = process.env.JOURNAL_HOME;
  process.env.JOURNAL_HOME = root;
  t.after(() => {
    if (home === undefined) delete process.env.JOURNAL_HOME;
    else process.env.JOURNAL_HOME = home;
  });
  const live = join(root, 'live.sqlite');
  writeFileSync(live, 'private');
  writeFileSync(path, 'not SQLite');
  const alias = join(root, 'alias.json');
  linkSync(live, alias);
  const symlink = join(root, 'linked.json');
  symlinkSync(live, symlink);
  const run = (db: string, ...args: string[]) => curationReport(db, ['--dry-run', '--api', ...args]);
  const http = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
  for (const db of [live, alias, symlink]) {
    await assert.rejects(run(db), /copy of the live journal/);
    assert.throws(() => curationPool(db, new Date()), /copy of the live journal/);
  }
  const link = join(root, 'indirect');
  mkdirSync(path + '.lookups');
  symlinkSync(path + '.lookups', link);
  mkdirSync(path + '.attachments');
  mkdirSync(path + '.dev-notes');
  for (const out of [path, live, alias, symlink, path + '-wal', path + '-shm', path + '-journal',
    path + '.catalog.json', path + '.catalog.json.bak', path + '.glosses.json',
    join(link, 'decision.json'), join(path + '.attachments', 'file.json'), join(path + '.dev-notes', 'note.json')]) {
    await assert.rejects(run(path, '--out', out), /report file/);
  }
  const unrelated = join(root, 'unrelated.json');
  writeFileSync(unrelated, 'unrelated');
  await assert.rejects(run(path, '--out', unrelated), /report file/);
  await assert.rejects(curationReport(path, []), /--dry-run/);
  await assert.rejects(run(path, '--apply'), /apply/);
  writeFileSync(path + '-wal', 'active');
  await assert.rejects(run(path), /standalone/);
  assert.equal(http.mock.callCount(), 0);
  assert.equal(readFileSync(path, 'utf8'), 'not SQLite');
  assert.equal(readFileSync(live, 'utf8'), 'private');
  assert.equal(readFileSync(unrelated, 'utf8'), 'unrelated');
});

test('margin evidence pairs each question with one reply, including events predating tutorSaid', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    const messages = [
      { id: 'old', role: 'user', text: 'What does 徐行 mean?' }, { role: 'assistant', text: 'Walk slowly.' },
      { id: 'new', role: 'user', text: 'Is it formal?' }, { role: 'assistant', text: 'Yes, try 慢慢走 in conversation.' },
    ];
    db.prepare("UPDATE journal SET body = json_set(body, '$.annotationThreads', json(?))")
      .run(JSON.stringify([{ id: 'thread', anchor: { surface: 'read', quote: '徐行' }, messages }]));
    const event = { at, kind: 'annotation' as const, surface: 'read', ref: 'thread' };
    appendEvent(db, { ...event, id: 'old', text: messages[0].text });
    appendEvent(db, { ...event, id: 'new', text: messages[2].text, context: { tutorSaid: messages[3].text } });
  });
  const { input } = curationPool(path, new Date());
  assert.deepEqual(input.evidence.map(e => [e.text, e.tutorSaid]), [
    ['What does 徐行 mean?', 'Walk slowly.'], ['Is it formal?', 'Yes, try 慢慢走 in conversation.'],
  ]);
});

test('a saved margin discussion can lack a capture event and a new save can precede admission', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    db.prepare("UPDATE journal SET body = json_set(body, '$.annotationThreads', json(?))")
      .run(JSON.stringify([{ id: 'thread', capturedAt: at, anchor: { surface: 'read', quote: '徐行' },
        messages: [{ id: 'margin', role: 'user', text: 'A literary register' }] }]));
    appendEvent(db, { id: 'margin', at, kind: 'annotation', surface: 'read', ref: 'thread', text: 'A literary register' });
    appendEvent(db, { id: 'save', at, kind: 'addWord', surface: 'home', text: '定型', context: { intent: 'save' } });
  });
  const { input } = curationPool(path, new Date());
  const reading = input.candidates.find(c => c.label === '徐行');
  assert.deepEqual(reading?.sources, ['reading-save']);
  assert.deepEqual(reading?.events, [1]);
  assert.equal(reading?.readingSaves?.[0].threadId, 'thread');
  assert.equal(input.evidence[0].tutorSaid, undefined);
  assert.deepEqual(input.candidates.find(c => c.label === '定型')?.sources, ['explicit-save']);
});

test('a linked snapshot or lookup ledger cannot silently supply a different database or evidence', async t => {
  const { root, path } = sandbox(t);
  seed(path, () => {});
  const run = (db: string) => curationReport(db, ['--dry-run']);
  const alias = join(root, 'alias');
  symlinkSync(path, alias);
  await assert.rejects(run(alias), /standalone/);
  const ledger = path + '.lookups';
  symlinkSync(root, ledger);
  await assert.rejects(run(path), /lookup directory/);
  rmSync(ledger);
  mkdirSync(ledger);
  const file = join(root, 'private.json');
  writeFileSync(file, 'private');
  linkSync(file, join(ledger, '00112233-4455-4677-a899-001122334455.json'));
  await assert.rejects(run(path), /lookup files/);
  assert.equal(readFileSync(file, 'utf8'), 'private');
});

test('an empty pool publishes a private empty record without contacting the tutor', async t => {
  const { path } = sandbox(t);
  seed(path, () => {});
  const http = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected request'));
  const output = await curationReport(path, ['--dry-run', '--api']);
  assert.match(output, /0 candidates in 0 groups/);
  assert.match(output, /No lookup ledger/);
  assert.equal(http.mock.callCount(), 0);
  assert.deepEqual(JSON.parse(readFileSync(path + '.curation.json', 'utf8')).groups, []);
});

test('a practice lookup can cite the source card’s feedback without inheriting its grade', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    appendEvent(db, { id: 'a', at, kind: 'answer', ref: 'card', surface: 'practice',
      text: '办法', targets: ['方法'], context: { kind: 'recall', correct: false, tutorSaid: '办法 is a way to solve a problem.' } });
  });
  readerLedger(path).record({ source: { kind: 'practice', cardId: 'card', part: 'feedback' },
    input: { kind: 'selection', text: '办法', start: 0, end: 2 }, startedAt: new Date().toISOString(),
    result: { route: 'context', start: 0, end: 2, answer: { span: '办法', pinyin: 'bànfǎ', gloss: 'way' }, evidence: {} } });
  const { input } = curationPool(path, new Date());
  assert.deepEqual(input.candidates[0].events, []);
  assert.deepEqual(input.candidates[0].lookupCardEvents, [1]);
  assert.deepEqual(input.evidence[0].targets, ['方法']);
  const raw = { assessments: { C1: { taughtAt: 33, value: 'medium',
    focus: 'Recall 办法 in context', objectives: ['recognition'], introduction: 'reminder',
    rationale: 'The earlier feedback discussed the sense.' } }, order: [] };
  assert.throws(() => decisions(curationView(input), raw), /Teaching event/);
  input.candidates[0].teaching = [{ id: 33, objective: 'Understand 办法', excerpt: '办法 is a way to solve a problem.' }];
  const [group] = decisions(curationView(input), raw);
  assert.equal(group.taughtAt, 33);
  assert.equal(group.introduction, 'reminder');
  assert.ok(!('reminder' in group));
  assert.throws(() => decisions(curationView(input), { ...raw, assessments: { C1: { ...raw.assessments.C1, reminder: 'old text' } } }),
    /valid assessment/);
  input.candidates[0].teaching = [{ id: 33, objective: 'Expected answer only', excerpt: '办法' }];
  const [bare] = decisions(curationView(input), raw);
  assert.equal(bare.introduction, 'lesson', 'the answer alone did not teach this distinction');
});

test('lookup senses and private observations have stable identity independent of response order and no learning side effects', t => {
  const { path } = sandbox(t);
  const before = '2010-06-20T00:00:00Z';
  seed(path, db => {
    upsertTarget(db, { form: '词', origin: 'noticed', at: before });
    appendEvent(db, { id: 'talk', kind: 'chat', at: before, surface: 'chat', text: '我老是 get distracted。' });
    appendEvent(db, { id: 'writing', kind: 'answer', at: before, surface: 'practice',
      text: '我太有怀旧感了。', context: { kind: 'open', tutorSaid: 'I understand your meaning.' } });
  });
  const ledger = readerLedger(path);
  for (const [i, [pinyin, gloss]] of [['háng', 'a line of work'], ['xíng', 'acceptable']].entries()) {
    ledger.record({ documentId: 'doc' + i, blockId: 'p', endBlockId: 'p', sourceEnd: 1,
      input: { kind: 'tap', text: '行', start: 0, end: 1 }, startedAt: before,
      result: { route: 'context', start: 0, end: 1, answer: { span: '行', pinyin, gloss }, evidence: {} } });
  }
  const db = new DatabaseSync(path);
  try {
    const read = () => collectCuration(db, path, new Date()).input.candidates;
    const first = read();
    const senses = first.filter(c => c.forms.includes('行'));
    assert.equal(senses.length, 2);
    assert.notEqual(senses[0].key, senses[1].key);
    assert.ok(first.some(c => c.material?.source.includes('get distracted')));
    assert.ok(first.some(c => c.observation?.line === '我太有怀旧感了。'));
    appendEvent(db, { id: 'withdraw', kind: 'admissionWithdrawn', at: before, surface: 'practice', targets: ['词'], text: '' });
    const second = read();
    assert.deepEqual(second.map(c => c.key), first.slice(1).map(c => c.key));
    assert.notEqual(second[0].id, senses[0].id);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM targets').get()!.n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM events').get()!.n, 3);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM judgments').get()!.n, 0);
  } finally { db.close(); }
});

test('a full ordered pool competes with one grouped decision per receptive question and one reason per member', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    const forms = ['莫听', '何妨', '徐行', '喝西北风', '喝喝', ...Array.from({ length: 36 }, (_, i) => '词' + i)];
    for (const form of forms) upsertTarget(db, { form, origin: 'noticed', at });
  });
  const { input } = curationPool(path, new Date());
  const assessments = Object.fromEntries(input.candidates.map(({ id }, i) => [id,
    i === 1 || i === 2 ? { join: 'C1', rationale: 'Another part of the same poem.' } :
    i === 4 ? { join: 'C4', rationale: 'The joking answer depends on both forms.' } :
    i < 3 ? { focus: 'Recognize an invitation to slow down.', objectives: ['recognition'], introduction: 'direct',
      taughtAt: null, value: 'medium', rationale: 'Wait for another reading.' } :
    i === 3 ? { focus: 'Understand the joke.', objectives: [], introduction: 'none',
      taughtAt: null, value: 'low', rationale: 'Understanding this joke was enough.' } :
    { focus: 'Reach for a useful expression.', objectives: ['production'], introduction: 'direct',
      taughtAt: null, value: 'high', rationale: 'Useful across conversations.' }]));
  const order = input.candidates.slice(5).map(c => c.id).reverse();
  const groups = decisions(curationView(input), { assessments, order });
  assert.deepEqual(groups.filter(g => g.decision === 'selected').map(g => g.id), order);
  assert.equal(groups[35].rank, 36);
  assert.deepEqual(groups.slice(36).map(g => [g.decision, g.members.length]), [['deferred', 3], ['declined', 2]]);
  assert.throws(() => decisions(curationView(input), { assessments, order: [...order, 'C1'] }), /valid assessment/);
});

test('the exact saved occurrence, open reading sources and teaching receipts survive a closed-copy preview', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    const reading = { positions: { paper: 'last' }, imports: [{ id: 'paper', title: 'Design notes',
      paragraphs: [{ id: 'first', text: '开始画图。' }, { id: 'last', text: '他们刚到。这个设计还没定型。' }] }] };
    const annotationThreads = [{ id: 'selection', capturedAt: at, messages: [], anchor: {
      surface: 'read', ownerId: 'paper', quote: '定型', startId: 'last', startOffset: 11, endId: 'last', endOffset: 13,
    } }];
    db.prepare("UPDATE journal SET body = json_set(body, '$.annotationThreads', json(?), '$.reading', json(?))")
      .run(JSON.stringify(annotationThreads), JSON.stringify(reading));
    appendEvent(db, { id: 'lesson', ref: 'card', kind: 'lesson', at, text: '', targets: ['定型'], surface: 'practice',
      context: { sentences: ['这个方案还没有定型。'] } });
    initializeTeaching(db);
  });
  const { input } = curationPool(path, new Date());
  const { candidates } = curationView(input);
  const selected = candidates.find(c => c.forms.includes('定型'));
  assert.ok(selected?.readingSaves?.[0].at);
  assert.ok(!('threadId' in selected.readingSaves[0]));
  assert.equal(selected?.teaching?.[0].excerpt, '这个方案还没有定型。');
  assert.deepEqual(selected?.readingSaves?.[0].source,
    { documentId: 'paper', title: 'Design notes', sentence: '这个设计还没定型。' });
  assert.deepEqual(candidates.filter(c => c.material?.reading).map(c => c.material?.source),
    ['Design notes · 开始画图。', 'Design notes · 他们刚到。这个设计还没定型。']);
  assert.equal(candidates.filter(c => c.material?.source === '').length, 1);
});

test('a lookup flag invalidates the evidence cache between snapshots on the same journal handle', t => {
  const { path } = sandbox(t);
  seed(path, () => {});
  const db = new DatabaseSync(path);
  try {
    const read = () => collectCuration(db, path, new Date()).input.candidates;
    const lookup = readerLedger(path);
    const id = lookup.record({ documentId: 'doc', blockId: 'p', endBlockId: 'p', sourceEnd: 1,
      input: { kind: 'tap', text: '行', start: 0, end: 1 }, startedAt: new Date().toISOString(),
      result: { route: 'context', start: 0, end: 1, answer: { span: '行', pinyin: 'xíng', gloss: 'ok' }, evidence: {} } });
    assert.equal(read()[0].label, '行');
    assert.equal(read()[0].lookups?.length, 1);
    lookup.flag(id);
    assert.deepEqual(read(), []);
  } finally { db.close(); }
});

test('preview and worker send and record identical evidence while history retains the full snapshot', async t => {
  const { path } = sandbox(t);
  await buildFixture(path);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const at = new Date().toISOString();
  const correction = { line: '昨天再下雨了', flawedForm: '再', form: '又', relatedForms: [], note: 'Already happened.' };
  {
    using db = new DatabaseSync(path);
    db.prepare("UPDATE practice_state SET practice=json_set(practice,'$.topicPreferences',json(?)) WHERE id=1")
      .run(JSON.stringify([{ description: 'Weekend plans', at }]));
    appendEvent(db, { id: 'slip', kind: 'reflect', surface: 'talk', at, text: correction.line });
    addJudgment(db, { id: 'notice', eventId: 'slip', source: 'demo/notice-v3', at, body: {
      uses: [], intended: [], needs: [{ form: '又', evidence: correction.line, note: correction.note }],
    } });
    upsertTarget(db, { form: '又', origin: 'noticed', at, gloss: 'again', correction: { ...correction, eventId: 'slip' } });
    db.prepare(`INSERT INTO teaching_events(receipt,event_id,kind,at,objective,excerpt,forms_json)
      VALUES ('shown','slip','reply',?,'Repetition','昨天又下雨了','["又"]')`).run(at);
  }
  const { input: snapshot } = curationPool(path, new Date());
  const requests: string[] = [];
  setDecisionKey(t, 'OPENAI_API_KEY', 'stub-key');
  t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)).input);
    return streamed({ assessments: Object.fromEntries(snapshot.candidates.map(({ id }) => [id, {
      focus: 'Context', rationale: 'No more practice', taughtAt: null, value: 'low', objectives: [], introduction: 'none',
    }])), order: [] });
  });
  await curationReport(path, ['--dry-run', '--api']);
  const preview = JSON.parse(traceReport(path, ['--report', path + '.curation.json', '--json']));
  using db = new DatabaseSync(path);
  const worker = curationWorker({
    path, db, zone: () => snapshot.zone, review: async () => {}, background: (_, __, work) => work(),
    feasibility: () => () => undefined, checks: () => () => undefined, prepare: async () => { throw new Error('Nothing selected'); },
  });
  try { await worker.wake('session end'); } finally { worker.close(); }
  const pass = JSON.parse(traceReport(path, ['--form', '又', '--json'])).passes.at(-1);
  assert.equal(pass.failure, null);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  assert.equal(requests[0], JSON.stringify(preview.input));
  assert.equal(requests[1], JSON.stringify(pass.input));
  assert.deepEqual(pass.snapshot, JSON.parse(JSON.stringify(snapshot)));
  assert.deepEqual(preview.snapshot, pass.snapshot);
  assert.ok(snapshot.evidence.some(e => e.judgmentIds.length));
  assert.ok(snapshot.candidates.some(c => c.prior?.revision));
  assert.doesNotMatch(requests[0], /"(key|revision|judgmentIds|lookupLedger|cutoff|eventId|graduation)":/);
  const input: CurationView = pass.input;
  const recorded: CurationInput = pass.snapshot;
  assert.deepEqual(input.candidates.map(c => c.id), snapshot.candidates.map(c => c.id));
  assert.deepEqual(input.evidence.map(e => e.seq), snapshot.evidence.map(e => e.seq));
  const item = input.candidates.find(c => c.label === '又')!;
  assert.deepEqual(item.target, { kind: 'word', gloss: 'again', pinyin: null, origin: 'noticed', createdAt: at, correction });
  assert.ok(item.practice?.correction);
  assert.equal(typeof item.practice.contrast, 'boolean');
  assert.deepEqual(input.candidates.map(c => c.practice), recorded.candidates.map(c => c.practice));
  assert.ok(item.events.some(seq => input.evidence.find(e => e.seq === seq)?.text === correction.line));
  assert.deepEqual(item.teaching, snapshot.candidates.find(c => c.id === item.id)?.teaching);
  assert.ok(item.teaching?.[0].id);
  assert.ok(input.candidates.some(c => c.prior?.decision && c.prior.rationale && c.prior.focus && c.prior.at));
  assert.ok(input.candidates.some(c => c.practice?.newLesson));
  assert.ok(input.candidates.some(c => c.practice?.refresh));
  assert.ok(input.candidates.some(c => c.readCheck?.meaning && c.lookups?.[0].sentence));
  assert.ok(input.candidates.some(c => c.observation?.line && c.material?.source));
  assert.deepEqual(input.candidates.flatMap(c => c.lessOfTheseTopics ?? []), [{ description: 'Weekend plans', at }]);
  assert.ok(input.evidence.some(e => e.tutorSaid));
});

test('trace reads original inputs from older previews and passes before and after journal upgrade', t => {
  const { path, root } = sandbox(t);
  seed(path, (db, at) => {
    appendEvent(db, { id: 'save', kind: 'capture', surface: 'read', text: '定型', at });
    initializeTeaching(db);
    initializeCuration(db);
    db.exec('ALTER TABLE curation_passes DROP COLUMN snapshot_json');
  });
  const { input } = curationPool(path, new Date());
  const original = JSON.parse(JSON.stringify(input));
  const file = join(root, 'old.json');
  const group = {
    id: 'C1', members: [{ id: 'C1', rationale: 'Try again.' }], rationale: 'Try again.',
    focus: 'Revise a sentence', introduction: 'revision', value: 'high', objectives: ['refinement'],
    decision: 'selected', rank: 1, taughtAt: null, exerciseIds: [],
  };
  for (const format of ['journal-curation-v1', 'journal-curation-v2', 'journal-curation-v3']) {
    writeFileSync(file, JSON.stringify({ format, input, groups: [group] }));
    const preview = JSON.parse(traceReport(path, ['--report', file, '--json']));
    assert.deepEqual(preview.input, original);
    assert.deepEqual(preview.groups, [group]);
    assert.match(traceReport(path, ['--report', file]), /Revise a sentence/);
  }
  using db = new DatabaseSync(path);
  db.prepare(`INSERT INTO curation_passes(id,at,day,trigger,model,version,instructions,prompt_hash,effort,
    input_json,event_ids_json,lookup_hash) VALUES ('old',?,?,'restart','stub','curate-v5','','','none',?,'{}','')`)
    .run(input.asOf, input.today, JSON.stringify(input));
  db.exec(`INSERT INTO curation_opportunities VALUES ('o','["event:1"]');
    INSERT INTO curation_revisions VALUES ('r','o','old','[]','Try again.','["定型"]','[]',
      'Revise a sentence','["refinement"]','revision')`);
  db.prepare("INSERT INTO curation_decisions VALUES ('d','old','r','selected',1,?)").run(JSON.stringify(group));
  db.exec(`INSERT INTO curation_members VALUES ('old','C1','event:1','["定型"]','d','Try again.')`);
  const trace = () => JSON.parse(traceReport(path, ['--form', '定型', '--json'])).passes[0];
  assert.deepEqual(trace().input, original);
  assert.deepEqual(trace().decisions[0].group, group);
  initializeCuration(db);
  assert.deepEqual(trace().input, original);
  assert.deepEqual(trace().decisions[0].group, group);
  addPrior(db, input);
  assert.equal(input.candidates[0].prior?.decision, 'selected');
  assert.equal(input.candidates[0].prior?.infeasibilityReason, undefined);
  assert.match(traceReport(path, ['--form', '定型']), /selected #1 · value high · 定型 · Revise a sentence · revision/);
});
