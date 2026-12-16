import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { curationPool, type CurationInput } from './curation-pool.ts';
import { curationReport, decisions } from './curation-report.ts';
import { buildFixture } from './fixture.ts';
import { PRESSING_LIMIT } from './priority.ts';
import { readerLedger } from './reader-ledger.ts';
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
  assert.match(output, /production · lesson/);
  assert.deepEqual(inputs(), before);
  const file = path + '.curation.json';
  const report = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(report.counts.selected, 1);
  assert.equal(report.counts.deferred, 1);
  assert.ok(report.counts.declined > 0);
  assert.equal(report.counts.groups, report.counts.candidates - 1);
  const input: CurationInput = report.input;
  assert.deepEqual(decisions(input, report.raw), report.groups);
  const members = decisions(input, report.raw).flatMap(group => group.members);
  assert.deepEqual(members.map(m => m.id).sort(), input.candidates.map(c => c.id).sort());
  assert.ok(members.every(m => m.rationale.trim()));
  assert.ok(input.candidates.find(c => c.label === '散场')?.sources.includes('lookup'));
  assert.ok(input.candidates.find(c => c.label === '一群')?.readCheck);
  assert.ok(input.evidence.some(e => e.kind === 'annotation' && e.tutorSaid));
  assert.ok(!output.includes('Queue practice for this passage'));
  const first = statSync(file);
  await curationReport(path, ['--dry-run']);
  assert.notEqual(statSync(file).ino, first.ino);
  assert.deepEqual(inputs(), before);
});

test('the pool recovers blocked admissions, links a common ask, and distinguishes observation from teaching', t => {
  const { path } = sandbox(t);
  seed(path, (db, at) => {
    const forms = Array.from({ length: PRESSING_LIMIT }, (_, i) => '词' + i);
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
  const { input, baseline, eventIds } = curationPool(path, new Date());
  const item = (form: string) => input.candidates.find(c => c.label === form);
  assert.equal(baseline.length, PRESSING_LIMIT);
  assert.ok(!baseline.some(b => b.form === '小瞧'));
  assert.ok(item('小瞧')?.sources.includes('admitted-unpractised'));
  assert.equal(item('小瞧')?.admission, 'Useful verb');
  assert.deepEqual(item('定型')?.sources, ['reading-save']);
  assert.equal(item('何妨'), undefined);
  assert.equal(input.excluded['何妨'], 'withdrawn');
  assert.ok(item('词0')?.sources.includes('priority'));
  assert.ok(item('词1')?.sources.includes('noticed'));
  assert.deepEqual(item('词0')?.events.map(seq => eventIds[seq]), ['q', 'lesson']);
  assert.deepEqual(item('词1')?.events.map(seq => eventIds[seq]), ['q']);
  assert.equal(input.evidence.find(e => e.kind === 'ask')?.signals?.[0].note, 'Private observation');
  assert.equal(input.evidence.find(e => e.kind === 'ask')?.tutorSaid, 'A point about the first line.');
  assert.ok(input.candidates.some(c => c.sources.includes('external')));
  assert.ok(input.evidence.some(e => e.tutorSaid === 'Use 又 here.'));
  assert.ok(Object.values(eventIds).includes('other'));
  assert.ok(!Object.values(eventIds).some(id => id === 'flagged' || id === 'stale'));
  assert.equal(input.lookupLedger, false);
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
  const head = { priority: 1, taughtAt: 2, value: 'high', focus: 'Distinguish color words', introduction: 'reminder',
    objectives: ['contrast', 'refinement'], rationale: 'The save and question converge.' };
  const member = { join: 'C1', rationale: 'The question explains the selection.' };
  let raw: unknown = { C1: head, C2: member };
  const http = t.mock.method(globalThis, 'fetch', async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, TUTOR_MODEL);
    assert.equal(request.store, false);
    assert.equal(request.text.format.strict, true);
    assert.deepEqual(request.text.format.schema.required, ['C1', 'C2']);
    const input: CurationInput = JSON.parse(request.input);
    assert.deepEqual(input.candidates.map(c => c.sources), [['reading-save', 'lookup'], ['ask']]);
    assert.equal(input.candidates[0].lookups?.[0].count, 1);
    return Response.json({ object: 'response', status: 'completed', usage: { input_tokens: 100, output_tokens: 10 },
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(raw) }] }] });
  });
  const summary = await curationReport(path, args);
  assert.equal(http.mock.callCount(), 1);
  assert.match(summary, /C1 \+ C2 · contrast \+ refinement · reminder/);
  assert.ok(!summary.includes('A private comparison'));
  const previous = readFileSync(out, 'utf8');
  const { input, usage } = JSON.parse(previous);
  assert.equal(usage.input, 100);
  assert.throws(() => decisions(input, { C1: head, C2: head }), /Duplicate/);
  assert.throws(() => decisions(input, { C1: { ...head, taughtAt: 99 }, C2: member }), /Teaching event/);
  assert.throws(() => decisions(input, { C1: { ...head, taughtAt: null }, C2: member }), /Missing teaching event/);
  assert.throws(() => decisions(input, { C1: head, C2: { ...member, join: 'C2' } }), /group/);
  assert.throws(() => decisions(input, { C1: { ...head, objectives: [] }, C2: member }), /Inconsistent/);
  assert.throws(() => decisions(input, { C1: head, C2: { ...member, rationale: ' ' } }), /assessment/);
  raw = { C1: head, C3: member };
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
  const [group] = decisions(input, { C1: { priority: 'deferred', taughtAt: 1, value: 'medium',
    focus: 'Recall 办法 in context', objectives: ['recognition'], introduction: 'reminder',
    rationale: 'The earlier feedback discussed the sense.' } });
  assert.equal(group.taughtAt, 1);
});
