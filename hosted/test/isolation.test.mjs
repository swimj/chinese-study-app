import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { hostedJournal } from '../../scenarios/setup/hosted.mjs';
import { unavailable } from '../../scenarios/setup/models.mjs';
import { savedRows, savedDetails } from '../../scenarios/setup/history.mjs';
import { eventually } from '../../scenarios/setup/journal.mjs';
import { send } from '../../scenarios/conversation.mjs';
import { image } from './fixture.ts';
import { clerkFixture, directory, email } from './clerk.mjs';
import { runImport } from '../import/run.ts';
import { sealedJournal } from './sealed.ts';
import { createConnection } from '../storage/connections.ts';
import { setEnabled } from '../storage/admin.ts';

async function savedRow(owner, id) {
  const { detail } = await owner.json('/api/history?save=' + encodeURIComponent('saved:' + id));
  return detail;
}

const keep = text => ({ type:'capture', id:randomUUID(), captureKind:'phrase', captureIntent:'keep', text });
const ask = message => ({ type:'tutor', id:randomUUID(), surface:'home', message, source:'', expectedLastTurnId:null });

async function upload(app, bytes, path = '/api/attachments') {
  const response = await app.request(path, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: bytes });
  assert.equal(response.status, 200);
  return (await response.json()).attachmentId;
}

test('hosted text assets negotiate compression while keeping their type and cache policy', async t => {
  const app = await hostedJournal(t);
  for (const [path, type, encoding] of [
    ['/app.js', 'text/javascript', 'br'], ['/home.css', 'text/css', 'gzip'],
    ['/api/screen', 'text/html', 'br'], ['/dev-notes.css', 'text/css', 'gzip'],
  ]) {
    const plain = await app.request(path, { headers: { 'accept-encoding': 'identity' } });
    const compressed = await app.request(path, { headers: { 'accept-encoding': encoding } });
    assert.equal(compressed.status, 200);
    assert.equal(compressed.headers.get('content-type').split(';')[0], type);
    assert.equal(compressed.headers.get('cache-control'), 'private, no-store');
    assert.equal(compressed.headers.get('vary'), 'Accept-Encoding');
    assert.equal(compressed.headers.get('content-encoding'), encoding);
    assert.equal(plain.headers.get('content-encoding'), null);
    const original = await plain.text();
    assert.equal(await compressed.text(), original);
    assert.ok(Number(compressed.headers.get('content-length')) < Buffer.byteLength(original));
  }
});

test('only an invited account and the pinned session can open a view, including private assets', async t => {
  const a = await hostedJournal(t);
  const b = await a.account('B');
  assert.ok(a.operator && !b.operator);
  const invite = await a.request('/?__clerk_ticket=fixture-ticket', { headers: { authorization: '' } });
  assert.equal(invite.status, 200);
  assert.equal(invite.headers.get('referrer-policy'), 'no-referrer');
  assert.match(await invite.text(), /src="\/sign-in.js"/);
  for (const [token, expected] of [
    ['', 401], ['broken', 401], [await a.token('Unknown'), 403],
    [await a.token('A', 1, { v: 1 }), 401], [await a.token('A', 1, { sts: 'pending' }), 401],
    [await a.token('A', 1, { act: {} }), 401], [await a.token('A', 1, { exp: 1 }), 401],
    [await a.token('A', 1, { azp:'https://other.invalid' }), 401],
  ]) {
    const response = await a.request('/api/view', { headers: { authorization:'Bearer ' + token } });
    assert.equal(response.status, expected);
  }
  for (const path of ['/api/screen','/api/state','/api/history','/api/practice','/operator/activity','/api/attachments/' + '0'.repeat(64)]) {
    const denied = await b.request(path, { headers: { 'x-journal-view': a.view } });
    assert.equal(denied.status, 403);
  }
  assert.match((await a.json('/api/operator/invitations')).unavailable, /aren’t set up/);
  assert.equal((await visit(a, 'Unknown')).status, 403);
  assert.equal((await visit(a, 'B')).status, 200);
  for (const path of ['/operator/invitations','/operator/invitations.css','/operator/invitations.js','/api/operator/invitations',
    '/operator/activity','/operator/dictionary','/api/operator/activity',
    '/dev-notes.js','/dev-notes-queue.js','/dev-notes.css','/html2canvas.js','/model-activity.js',
    '/model-activity.css','/preparation-story.js','/api/dev-notes']) {
    assert.equal((await a.request(path)).status, 200, path);
    assert.equal((await b.request(path)).status, 404, path);
  }
  for (const path of ['/api/dev-notes/screenshots','/api/dev-notes','/api/extension/import','/api/tutor-mcp/moments'])
    assert.equal((await b.request(path, { method:'POST' })).status, 404);
  for (const path of ['/api/diagnostics/practice','/api/operator/activity/session/unknown','/api/operator/activity/unknown'])
    assert.equal((await b.request(path)).status, 404);
  const post = { method:'POST', body: JSON.stringify(keep('transfer')) };
  for (const headers of [{ origin:'https://other.invalid' }, { 'x-journal-view':a.view }])
    assert.equal((await b.request('/api/action', { ...post, headers })).status, 403);
  await b.act({ ...keep('transfer'), learnerId:a.ids.A }, 400);
  await b.act({ type:'settings', pictures:'normal' }, 400);
  assert.ok(!('pictures' in (await b.state()).settings));
  await setEnabled(a.pools.migrator, a.ids.B, false);
  assert.equal((await b.request('/api/state')).status, 403);
  await setEnabled(a.pools.migrator, a.ids.B, true);
  assert.equal((await b.request('/api/state')).status, 403);
  assert.deepEqual(savedRows(await (await a.account('B',2)).state()), []);
});

test('identical request and thread IDs stay independent across images, conversations, jobs, reads and models', async t => {
  const gate = Promise.withResolvers();
  const app = await hostedJournal(t, {
    chat: ({ message }) => message.includes('AMBER') ? gate.promise : 'BLUE answer',
  }, undefined, { release:'v1' });
  const b = await app.account('B');
  const shared = randomUUID(), threadId = randomUUID();
  async function seed(who, name, bytes) {
    const attachmentId = await upload(who, bytes);
    await who.act({ id:shared, type:'capture', captureKind:'photo', captureIntent:'keep', attachmentId, text:name });
    await who.act({ type:'newThread', quick:true, title:'New chat', id:threadId });
    return attachmentId;
  }
  const [amber, blue] = await Promise.all([seed(app, 'AMBER', image(1)), seed(b, 'BLUE', image(2))]);
  const attempt = randomUUID();
  const post = (message, attachmentId) => ({ id:attempt, type:'chat', target:'thread', threadId,
    message, attachmentId, source:'New chat', expectedLastTurnId:null });
  const slow = app.act(post('AMBER first', amber));
  await eventually('first private picture', () => app.calls('chat').length);
  // Scans and lease renewals can be between statements. They must finish
  // while the model is still blocked, without needing the reply to commit.
  await eventually('no idle worker transactions during the held chat reply', async () => {
    const { rowCount } = await app.pools.admin.query(`select from pg_stat_activity where
      usename='journal_worker' and datname=current_database() and state='idle in transaction'`);
    return rowCount === 0;
  }, 1_000);
  await b.act(post('BLUE first', blue));
  const bThread = await b.json('/api/threads/' + threadId);
  assert.deepEqual(bThread.turns.map(turn => turn.text), ['BLUE first', 'BLUE answer']);
  gate.resolve('AMBER answer');
  await slow;
  for (const [n, owner, name, other, foreign, own] of [[1,app,'AMBER','BLUE',blue,amber],[2,b,'BLUE','AMBER',amber,blue]]) {
    const state = await owner.state();
    assert.deepEqual(savedRows(state).map(row => row.text), [name]);
    const detail = await savedRow(owner, shared);
    assert.equal(detail.save.title, name);
    assert.equal(detail.save.attachmentId, own);
    assert.ok(!JSON.stringify(detail).includes(other));
    const exchanges = state.history.entries.filter(row => row.label === 'Chatted');
    assert.equal(exchanges.length, 1);
    const [exchange] = exchanges;
    assert.equal(exchange.text, name + ' first');
    assert.equal(exchange.href, '#chat/line/' + attempt);
    assert.equal(exchange.photo.path, '/api/attachments/' + own);
    assert.equal(exchange.more, 0);
    assert.ok(Number.isFinite(exchange.time));
    assert.ok(!JSON.stringify(state).includes(other));
    const call = app.calls('chat').find(c => c.input.message.startsWith(name));
    assert.ok(!JSON.stringify(call.input).includes(other));
    assert.deepEqual(call.images, ['data:image/jpeg;base64,' + image(n).toString('base64')]);
    const imagePath = '/api/attachments/';
    const missing = await owner.request(imagePath + '0'.repeat(64));
    const denied = await owner.request(imagePath + foreign);
    assert.equal(denied.status, 404);
    assert.equal(await denied.text(), await missing.text());
    assert.deepEqual(Buffer.from(await (await owner.request(imagePath + own)).arrayBuffer()), image(n));
    const thumb = id => owner.request(imagePath + id + '?thumbnail');
    const visible = await thumb(own);
    assert.equal(visible.status, 200);
    assert.equal(visible.headers.get('cache-control'), 'private, no-store');
    assert.equal(visible.headers.get('content-type'), 'image/jpeg');
    assert.notDeepEqual(Buffer.from(await visible.arrayBuffer()), image(n));
    const hidden = await thumb(foreign);
    const absent = await thumb('0'.repeat(64));
    assert.equal(hidden.status, 404);
    assert.equal(absent.status, 404);
    assert.equal(await hidden.text(), await absent.text());
    await owner.act({ type:'capture', captureIntent:'keep', captureKind:'photo', attachmentId:foreign }, 404);
  }
  const privateChat = randomUUID();
  await app.act({type:'newThread', quick:true, title:'Private', id:privateChat});
  assert.equal((await b.request('/api/threads/' + privateChat)).status, 404);
  const {documentId} = await app.act({ type:'importReading', url:'https://example.org/passage', pastedText:'读书\n今天在图书馆读书。' });
  assert.equal((await b.request('/api/reading/' + documentId)).status, 404);
  const photo = await upload(app, image(3), '/api/dev-notes/screenshots');
  const note = { clientId:randomUUID(), text:'Operator only', context:{}, attachmentId:photo };
  await app.json('/api/dev-notes', note, 201);
  await app.json('/api/dev-notes', note, 201);
  await app.restart();
  assert.equal((await app.json('/api/dev-notes')).notes.length, 1);
  assert.equal((await b.request('/api/dev-notes/screenshots/' + photo)).status, 404);
  assert.equal((await app.request('/api/attachments/' + photo)).status, 404);
  assert.equal(savedRows(await b.state()).length, 1);
});

test('two workers, lost HTTP delivery and sign-out leave one accepted save with its sender', async t => {
  const gate = Promise.withResolvers();
  const a = await hostedJournal(t, { tutor: () => gate.promise });
  const b = await a.account('B');
  const turn = ask('Hold my note');
  await a.secondWorker();
  const response = await send(a, turn);
  await eventually('provider to receive the turn', () => a.calls('tutor').length);
  await response.body.cancel();
  assert.equal((await a.signOut()).status, 204);
  assert.equal((await a.request('/api/view')).status, 403);
  await a.restart('web');
  assert.equal((await a.request('/api/state')).status, 403);
  await b.act(keep('BLUE'));
  gate.resolve({ reply:'Saved once.', action:{ kind:'note', title:'AMBER', detail:'First journal.' } });
  const next = await a.account('A',2);
  await eventually('accepted work to survive sign-out', async () => savedRows(await next.state()).length);
  const replay = await next.act(turn);
  assert.deepEqual(savedRows(replay).map(p => p.text), ['AMBER']);
  assert.equal(replay.tutor.length, 2);
  assert.deepEqual(savedRows(await b.state()).map(p => p.text), ['BLUE']);
  assert.equal(a.calls('tutor').length, 1);
});

test('worker death before a reply replays a committed request without a browser resend', async t => {
  const gate = Promise.withResolvers();
  let first = true;
  const a = await hostedJournal(t, { tutor: () => {
    if (first) { first = false; return gate.promise; }
    return { reply:'Kept', action:{ kind:'note', title:'Checkpoint', detail:'Once.' } };
  } });
  const turn = ask('Remember');
  const sent = await send(a, turn);
  await eventually('provider to receive the turn', () => a.calls('tutor').length);
  await sent.body.cancel();
  await a.restart('worker');
  gate.resolve({ reply:'Old result', action:null });
  await eventually('request recovered by the new owner', async () => savedRows(await a.state()).length === 1);
  const state = await a.act(turn);
  assert.deepEqual(state.tutor.map(t => t.text), ['Remember','Kept']);
  assert.equal(savedRows(state).length, 1);
  assert.equal(a.calls('tutor').length, 2);
});

test('lost lookup replies are one encounter, and lookup evidence belongs only to its reader', async t => {
  const a = await hostedJournal(t, {
    reading_lookup: { span:'绕路', pinyin:'rào lù', gloss:'detour', chunks:[] },
    reader_catalog_growth: { decision:{ kind:'add', pinyin:'rào lù', label:'take a detour', notes:[], reason:'Reusable.' } },
  });
  const b = await a.account('B');
  const {documentId} = await a.act({type:'importReading', url:'https://example.org/route', pastedText:'今天绕路回家。'});
  const request = { documentId, blockId:'p1', kind:'selection', start:2, end:4 };
  const headers = { 'x-journal-request':randomUUID() };
  const lookup = () => a.json('/api/reader-lookup', request, 200, headers);
  const [first, second] = await Promise.all([lookup(), lookup()]);
  assert.deepEqual(first, second);
  await eventually('learner dictionary', async () => (await a.json('/api/operator/activity')).catalog.learnedSenses === 1);
  await a.restart();
  assert.deepEqual(await lookup(), first);
  await a.json('/api/reader-lookup', {...request, end:5}, 409, headers);
  await b.json('/api/reader-lookup/feedback', {id:first.id}, 404);
  await b.json('/api/reader-lookup', {previousDecisionId:first.id}, 404);
  assert.equal(a.calls('reading_lookup').length, 1);
  assert.equal(a.calls('reader_catalog_growth').length, 1);

  const capture = ownerId => ({ type: 'captureReading', anchor: { surface: 'read', ownerId,
    startId: 'p1', endId: 'p1', startOffset: 2, endOffset: 4, quote: '绕路' } });
  const saved = await a.act(capture(documentId));
  const learned = [{ pinyin: 'rào lù', meaning: 'take a detour' }];
  const wordPreviews = async (owner, state) => (await savedDetails(owner, state)).map(word =>
    word.sentence ? { sentence: word.sentence } : { pinyin: word.pinyin, meaning: word.meaning });
  assert.deepEqual(await wordPreviews(a, saved), learned);
  assert.deepEqual(await wordPreviews(a, await a.state()), learned);
  assert.equal(a.calls('reading_lookup').length, 1);
  assert.equal(a.calls('reader_catalog_growth').length, 1);
  const other = await b.act({ type:'importReading', url:'https://example.org/route', pastedText:'今天绕路回家。' });
  const fallback = [{ sentence: '今天绕路回家。' }];
  assert.deepEqual(await wordPreviews(b, await b.act(capture(other.documentId))), fallback);
  await a.json('/api/reader-lookup/feedback', { id: first.id });
  assert.deepEqual(await wordPreviews(a, await a.state()), fallback);
});

test('the sealed private journal reopens through HTTP after import and restart', async t => {
  const fixture = await sealedJournal('seed', { pending:false });
  t.after(fixture.cleanup);
  const a = await hostedJournal(t, {}, undefined, {
    models:'off', zone:'America/New_York',
    async load(pool, learner) {
      const input = { mode:'load', copy:fixture.copy, manifest:fixture.manifest, learner, confirm:learner };
      await runImport(pool, input);
      await runImport(pool, input);
    },
  });
  await a.restart();
  const state = await a.state();
  assert.equal(state.settings.timeZone, 'America/New_York');
  // Even a deleted item survives import, but its link cannot open it.
  const stored = await a.pools.admin.query('select id from journal.saved_items where learner_id=$1 order by sequence', [a.ids.A]);
  assert.deepEqual(stored.rows.map(p => p.id), fixture.view.saved.map(p => p.id));
  assert.equal(await savedRow(a, fixture.hidden), null);
  assert.equal((await savedRow(a, fixture.visible)).save.attachmentId, fixture.attachmentId);
  assert.deepEqual(state.tutor.map(t => t.text), fixture.view.tutor.map(t => t.text));
  const attempts = await a.storedAttempts();
  assert.deepEqual(attempts.map(t => t.id), fixture.view.attempts.map(t => t.id));
  assert.deepEqual(state.attempts.map(t => t.id), [attempts.at(-1).id]);
  assert.equal(state.reading.positions.web, 'body2');
  assert.equal((await a.json('/api/reading/doc')).paragraphs[0].id, 'p1');
  assert.equal((await savedRow(a, fixture.external)).save.id, fixture.external);
  assert.equal((await a.json('/api/operator/activity')).catalog.learnedSenses, 1);
  assert.match(await (await a.request('/operator/dictionary?view=changes&q=' + fixture.flaggedId)).text(), /marked wrong/);
  for (const [path, bytes] of [['attachments/' + fixture.attachmentId, fixture.jpeg],
    ['attachments/' + fixture.tutorShot, fixture.tutorJpeg], ['dev-notes/screenshots/' + fixture.devShot, fixture.devJpeg]]) {
    const response = await a.request('/api/' + path);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  const b = await a.account('B');
  assert.equal((await b.request('/api/practice/attempt?attemptId=' + attempts[0].id)).status, 404);
  assert.equal((await b.request('/api/reading/doc')).status, 404);

  assert.equal(await savedRow(b, fixture.external), null);
  assert.equal((await b.json('/api/history?open=' + encodeURIComponent('saved:' + fixture.visible))).detail, null);

  const piece = fixture.view.saved.find(item => item.practice);
  const word = (await savedRow(a, piece.id)).words.find(item => item.id === piece.id);
  assert.equal(word.note, 'kitchen words');
  assert.equal(word.sentence, '水壶坏了，跟停电____。');
  const earlier = attempts.find(a => a.card.id === piece.practice.cardId);
  const { attempt } = await a.json('/api/practice/attempt?attemptId=' + earlier.id);
  assert.equal(attempt.id, earlier.id);
  assert.equal(word.href, '#practice/attempt/' + attempt.id);
  const save = { id: randomUUID(), type: 'capturePractice', selection: {
    cardId: attempt.card.id, visit: { attemptId: attempt.id }, part: 'prompt', text: attempt.card.prompt,
    quote: '停电', start: 6, end: 8,
  } };
  await b.act(save, 409);
  assert.deepEqual(savedRows(await b.state()), []);
  await a.act(save);
  await a.restart('worker');
  const replay = await a.act(save);
  assert.deepEqual(await a.json('/api/practice?committed=' + save.id), { committed: true });
  assert.deepEqual(await b.json('/api/practice?committed=' + save.id), { committed: false });
  const practiceWords = await a.pools.admin.query(
    "select title from journal.saved_items where learner_id=$1 and kind='Practice' order by sequence", [a.ids.A]);
  assert.deepEqual(practiceWords.rows.map(p => p.title), ['水壶', '停电']);
  assert.equal((await savedRow(a, save.id)).words.find(item => item.id === save.id).title, '停电');
  assert.deepEqual(replay.attempts, state.attempts);
  assert.deepEqual(await a.storedAttempts(), attempts);
});

test('live service refuses an incomplete provider configuration without printing credentials', () => {
  const result = spawnSync(process.execPath, ['hosted/run-worker.ts'], { encoding:'utf8',
    env:{ JOURNAL_MODELS:'live', OPENAI_API_KEY:'private-test-key' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /both provider keys/);
  assert.doesNotMatch(result.stderr, /private-test-key/);
});

test('an idle handoff keeps the photo behind a chat follow-up and does not repeat selection', async t => {
  const app = await hostedJournal(t, { chat: 'A photo.' });
  const attachmentId = await upload(app,image(9));
  const threadId = randomUUID();
  await app.act({type:'newThread',quick:true,title:'Picture',id:threadId});
  const chat = {type:'chat',target:'thread',threadId,source:'Picture'};
  await app.act({...chat,attachmentId,message:'First',expectedLastTurnId:null});
  const last = (await app.json('/api/threads/'+threadId)).lastTurnId;
  const count = async () => (await app.pools.admin.query('select count(*) from journal.curation_passes')).rows[0].count;
  await eventually('release of idle worker',async () => (await app.pools.admin.query(
    'select initialized and claim is null and wake_at is not null as idle from journal.settings where learner_id=$1',
    [app.ids.A])).rows[0].idle);
  const before = await count();
  await app.state();
  await app.act({...chat,message:'Again',expectedLastTurnId:last});
  assert.deepEqual(app.calls('chat').at(-1).images,['data:image/jpeg;base64,'+image(9).toString('base64')]);
  assert.equal(await count(),before);
});

test('a sleeping journal keeps its comparison across a bookmark and wakes for rollover and retry', async t => {
  let comparisons = 0;
  const app = await hostedJournal(t, { chat: 'Nice trip.',
    practice_curation: () => ++comparisons === 1 ? { additions: [] } : unavailable });
  const query = async sql => (await app.pools.admin.query(sql, [app.ids.A])).rows;
  const parked = () => eventually('worker released the journal', async () => (await query(`
    select continuation, wake_at <= clock_timestamp() + interval '5 minutes' as soon
    from journal.settings where learner_id=$1 and not resume and claim is null`))[0]);
  // The harness controls the worker clock. Make the corresponding PostgreSQL
  // deadline due so discovery can wake the journal without an HTTP request.
  async function wake(at, expected) {
    await app.at(at);
    await query('update journal.settings set wake_at=clock_timestamp() where learner_id=$1');
    await eventually('automatic comparison ' + expected, () => comparisons === expected);
  }
  const threadId = randomUUID();
  await app.act({ type: 'newThread', quick: true, title: 'A trip', id: threadId });
  await app.act({ type: 'chat', target: 'thread', threadId, source: 'A trip', message: '明天我坐火车。', expectedLastTurnId: null });
  assert.ok((await parked()).continuation.quietAt);
  await wake('2026-02-10T15:11:00Z', 1);
  await app.act({ type: 'readingPosition', documentId: 'after-the-show', paragraphId: 'street' });
  assert.ok((await parked()).continuation.quietAt);
  await app.at('2026-02-10T15:22:00Z');
  await app.state();
  assert.equal((await parked()).continuation.quietAt, undefined);
  assert.equal(comparisons, 1);

  await wake('2026-02-11T04:00:00Z', 2);
  const failure = await parked();
  assert.equal(failure.soon, true);
  assert.equal(failure.continuation.day, '2026-02-11');
  await wake('2026-02-11T04:05:00Z', 3);
  const rows = await eventually('retry persisted', async () => {
    const passes = await query(`select trigger, failure from journal.curation_passes
      where learner_id=$1 and trigger != 'schedule' order by seq`);
    return passes.at(-1)?.trigger === 'retry' && passes;
  });
  assert.deepEqual(rows.slice(-3).map(r => [r.trigger, !!r.failure]), [
    ['quiet', false], ['rollover', true], ['retry', true],
  ]);
  const activity = await app.json('/api/operator/activity');
  assert.equal(activity.actions.find(a => a.label.includes('retry after failed comparison')).outcome, 'error');
});

test('a parked chat wakes for one notice and keeps the source across reflection and restart', async t => {
  const line = '昨天再下雨了。';
  const app = await hostedJournal(t, {
    chat: '然后呢？',
    points: { points: [{ turn: 1, evidence: '昨天再下雨了', flawedForm: '再', form: '又', kind: 'word',
      gloss: 'again', note: 'The rain had already returned.' }] },
    reflection: ({ reflectionTurns }) => ({ reflection: { overview: 'Rain again.', takeaways: [
      { messageId: reflectionTurns[0].id, quote: line, text: 'Use 又 for a completed repetition.' },
    ] } }),
  });
  const query = async sql => (await app.pools.admin.query(sql, [app.ids.A])).rows;
  const threadId = randomUUID(), id = randomUUID();
  await app.act({ type: 'newThread', quick: true, title: 'New chat', id: threadId });
  const post = { type: 'chat', target: 'thread', threadId, source: 'New chat' };
  await app.act({ ...post, id, message: line, expectedLastTurnId: null });
  const detail = await app.json('/api/threads/' + threadId);
  await app.act({ ...post, message: '我没带伞。', expectedLastTurnId: detail.lastTurnId });
  const sleep = await eventually('journal parked', async () => (await query(`
    select wake_at <= clock_timestamp() + interval '5 minutes' as soon
    from journal.settings where learner_id=$1 and not resume and claim is null`))[0]);
  assert.equal(sleep.soon, true);
  assert.equal(app.calls('points').length, 0);
  await app.at('2026-02-10T15:05:01Z');
  await query('update journal.settings set wake_at=clock_timestamp() where learner_id=$1');
  const target = await eventually('quiet notice persisted without a request', async () =>
    (await query("select correction_json from journal.targets where learner_id=$1 and form='又'"))[0]);
  assert.equal(target.correction_json.eventId, id);
  assert.equal(target.correction_json.line, line);
  assert.deepEqual(app.calls('points')[0].input, { turns: [
    { turn: 1, learner: [line] }, { turn: 2, learner: ['我没带伞。'], partner: '然后呢？' },
  ] });
  await app.restart('worker');
  await app.act({ type: 'selectThread', threadId });
  const review = await app.act({ type: 'reflect', source: '', threadId });
  assert.equal(review.reflections[0].takeaways[0].quote, line);
  await eventually('covered reflection recorded', async () =>
    (await query("select from journal.judgments where learner_id=$1 and source='rule:covered-chat'")).length);
  assert.equal(app.calls('points').length, 1);
  assert.equal(app.calls('notice').length, 0);
});

test('message selections belong to one journal and survive a worker restart and receipt replay', async t => {
  const a = await hostedJournal(t, { chat: '你好。约在车站。', tutor: { reply: '我在车站。', action: null } });
  const b = await a.account('B');
  const threadId = randomUUID();
  await a.act({ type: 'newThread', id: threadId, quick: true, title: 'Trip' });
  await a.act({ type: 'chat', threadId, message: '哪里？', source: 'Trip', target: 'thread', expectedLastTurnId: null });
  const { turns } = await a.json('/api/threads/' + threadId);
  const { tutor } = await a.act(ask('Where is this?'));
  const saves = [turns[1], tutor.at(-1)].map(({ id, text }, index) => {
    const source = index ? { kind: 'tutor', messageId: id } : { kind: 'chat', threadId, messageId: id };
    const start = text.indexOf('车站');
    return { type: 'captureMessage', id: randomUUID(), selection: { source, start, end: start + 2, quote: '车站' }, note: 'Station' };
  });
  for (const save of saves) {
    const { source, start, end, quote } = save.selection;
    await b.act(save, 409);
    await b.json('/api/reader-lookup', { source, kind: 'selection', start, end, text: quote.padStart(end) }, 409);
    await a.json('/api/reader-lookup', { source, kind: 'selection', start, end, text: quote.padStart(end) }, 409);
    await a.act({ ...save, id: randomUUID(), selection: { ...save.selection, quote: '车票' } }, 409);
    await a.act(save);
  }
  await a.restart('worker');
  for (const save of saves) await a.act(save);
  const state = await a.state();
  const pieces = await savedDetails(a, state);
  assert.deepEqual(pieces.map(p => [p.title, p.note, p.sentence, p.from]),
    [['车站', 'Station', '约在车站。', 'Partner in chat'], ['车站', 'Station', '我在车站。', 'Tutor reply']]);
  assert.notEqual(state.activeThreadId, threadId);
  assert.deepEqual(state.attempts, []);
  assert.deepEqual(savedRows(await b.state()), []);
  const { source, start, end, quote } = saves[0].selection;
  const anchor = { surface: 'chat', ownerId: threadId, startId: source.messageId, endId: source.messageId,
    startOffset: start, endOffset: end, quote };
  const question = { type: 'annotationPost', anchor, message: 'Where?', askTutor: true };
  await b.act(question, 409);
  const result = await a.act(question);
  assert.match(a.calls('tutor').at(-1).input.source, /Conversation partner: 你好。约在车站。\nSelected text: 车站/);
  assert.equal(result.annotationThreads.at(-1).messages.at(-1).text, '我在车站。');
  assert.deepEqual((await a.json('/api/threads/' + threadId)).turns, turns);
});

test('old controls cannot archive or delete a conversation or remove a save', async t => {
  const a = await hostedJournal(t);
  const capture = keep('旧照片');
  const before = await a.act(capture);
  const pieces = await savedDetails(a, before);
  const key = 'chat:' + before.activeThreadId;
  await a.act({ type: 'boardGroup', key, disposition: 'archived' }, 400);
  await a.act({ type: 'boardGroup', key, disposition: 'deleted' }, 400);
  await a.act({ type: 'deletePiece', kind: 'saved', pieceId: capture.id }, 400);
  const after = await a.state();
  assert.deepEqual(after.board, before.board);
  assert.deepEqual(await savedDetails(a, after), pieces);
});

test('Library changes persist for one learner and reimport restores only the matched reading', async t => {
  const a = await hostedJournal(t, {});
  const b = await a.account('B');
  const request = { type: 'importReading', url: 'https://example.org/story', pastedText: '我回家了。' };
  const { documentId } = await a.act(request);
  const other = await b.act(request);
  const ids = [documentId, 'after-the-show'];
  const organize = disposition => a.act({ type: 'organizeReadings', documentIds: ids, disposition });
  const archived = await organize('archived');
  assert.deepEqual(archived.board.archivedGroups, ids.map(id => 'read:' + id));
  await a.restart();
  assert.deepEqual((await a.state()).board, archived.board);
  assert.deepEqual((await organize('visible')).board.archivedGroups, []);
  const removed = await organize('deleted');
  assert.deepEqual(removed.board.deletedGroups, ids.map(id => 'read:' + id));
  assert.deepEqual((await b.state()).board, other.board);
  assert.deepEqual((await a.act(request)).board.deletedGroups, ['read:after-the-show']);
});

test('opening a past message restores the chat across sessions without replaying a reply', async t => {
  const app = await hostedJournal(t, { chat: '然后呢？' });
  const phone = await app.account('A', 2);
  const threadId = randomUUID();
  await app.act({ type: 'newThread', title: 'Trains', id: threadId });
  const before = await app.act({ type: 'chat', threadId, message: '我在车站。', source: 'Trains' });
  assert.deepEqual(before.quickChats, []);
  const open = { type: 'selectThread', quick: true, messageId: before.chat[1].id, id: randomUUID() };
  const resumed = await phone.act(open);
  assert.equal(resumed.selectedThreadId, threadId);
  assert.deepEqual((await app.state()).quickChats.map(t => t.id), [threadId]);
  assert.deepEqual(resumed.history.entries, before.history.entries);
  await app.act({ type: 'closeQuickChat', threadId });
  assert.deepEqual((await phone.state()).quickChats, []);
  assert.deepEqual((await phone.act(open)).quickChats, []); // An old receipt cannot undo a later close.
  await phone.act({ ...open, id: randomUUID() });
  assert.deepEqual((await app.state()).quickChats.map(t => t.id), [threadId]);
  assert.deepEqual((await app.json('/api/threads/' + threadId)).turns, before.chat);
  assert.equal(app.calls('chat').length, 1);
});

test('invitations require the operator browser and never queue mail or wait on Clerk inside a transaction', async t => {
  const path = '/api/operator/invitations';
  const gate = Promise.withResolvers();
  const posts = [];
  let reads = 0;
  const app = await hostedJournal(t, {}, undefined, {
    models: 'off',
    async invitations({ method, url, body }) {
      assert.ok(!url.includes('example.test'));
      if (method === 'GET') {
        reads++;
        return { data: { data: [], total_count: 0 } };
      }
      posts.push(body);
      await gate.promise;
      return { data: { id: 'inv_fixture', url: 'sensitive' } };
    },
  });
  const learner = await app.account('B');
  const send = { action: 'send', email: 'learner@example.test' };
  const denied = [{ authorization: '' }];
  for (const op of ['save_learning_moment', 'import_article', 'sm_operator']) {
    const { token } = await createConnection(app.pools.migrator, app.ids.A, op);
    denied.push({ authorization: 'Bearer ' + token });
  }
  for (const data of [undefined, send, { action: 'resend', id: 'inv_A', status: 'pending' }, { action: 'cancel', id: 'inv_A' },
    ...['open','enable','disable'].map(action => ({ action, person: 'fixture' }))]) {
    const init = data ? { method: 'POST', body: JSON.stringify(data) } : {};
    assert.equal((await learner.request(path, init)).status, 404);
    for (const headers of denied) assert.equal((await app.request(path, { ...init, headers })).status, 401);
    for (const headers of [{ origin: 'https://other.invalid' }, { 'x-journal-view': learner.view }])
      assert.equal((await app.request(path, { ...init, headers })).status, 403);
  }
  await app.json(path, { ...send, redirectUrl: 'https://other.invalid' }, 400);
  assert.equal((await app.request(path, { method: 'POST', body: '{}' })).status, 415);
  assert.equal(reads, 0);
  const sending = app.json(path, send);
  await eventually('Clerk request', () => posts.length);
  assert.equal(posts.length, 1);
  const { public_metadata, ...mail } = posts[0];
  assert.deepEqual(mail, { email_address: send.email, redirect_url: app.origin, notify: true });
  assert.equal(public_metadata.journalInvitation.origin, app.origin);
  assert.ok(public_metadata.journalInvitation.id);
  await app.json(path, send, 409);
  assert.equal((await learner.json('/api/view')).operator, false);
  const { rows: [activity] } = await app.pools.admin.query(`select
    (select count(*) from journal.requests) as jobs,
    (select count(*) from pg_stat_activity where datname=current_database() and usename='journal_web'
      and state='idle in transaction') as held`);
  assert.deepEqual(activity, { jobs: '0', held: '0' });
  gate.resolve();
  assert.deepEqual(await sending, { sent: true });
  assert.equal(posts.length, 1);
  assert.ok(!JSON.stringify(await app.json('/api/operator/activity')).includes(send.email));
});

async function visit(app, who, zone = 'UTC', options = {}) {
  return app.request('/api/view', {
    method: 'POST', ...options, headers: {
      authorization: 'Bearer ' + await app.token(who), 'x-journal-time-zone': zone, ...options.headers,
    },
  });
}

test('concurrent invitation signups open isolated empty journals once, with no paid work and no Clerk dependency on return', async t => {
  const clerk = clerkFixture();
  const app = await hostedJournal(t, {}, undefined, { invitations: clerk.invitations });
  const { user } = await clerk.signup(app, 'Coral');
  user.email_addresses[0].email_address = email('Coral').toUpperCase();
  user.email_addresses.unshift({ id: 'other', email_address: email('Else'), verification: { status: 'verified' } });
  user.primary_email_address_id = 'other';
  await clerk.signup(app, 'Green');
  const [one, two, three] = await Promise.all([
    visit(app, 'Coral', 'Asia/Taipei'), visit(app, 'Coral', 'Asia/Taipei'), visit(app, 'Green', '+04:00'),
  ]);
  for (const result of [one, two, three]) assert.equal(result.status, 200);
  assert.deepEqual(await one.json(), await two.json());
  await three.body.cancel(); // The committed response is lost.
  const reads = clerk.requests.length;
  await app.restart('web');
  assert.equal((await visit(app, 'Green')).status, 200);
  const [a, b] = await Promise.all([app.account('Coral'), app.account('Green')]);
  assert.ok(!a.operator && !b.operator && a.view !== b.view);
  const accounts = await app.pools.admin.query(`select subject,enabled,generation,time_zone,operator,synthetic
    from control.learners join journal.settings using (learner_id) where subject not in ('user_A','user_B') order by subject`);
  assert.deepEqual(accounts.rows, ['Coral','Green'].map((name, i) => ({
    subject: 'user_' + name, enabled: true, generation: 1, time_zone: i ? 'UTC' : 'Asia/Taipei', operator: false, synthetic: false,
  })));
  const homes = await Promise.all([a.state(), b.state()]);
  for (const home of homes) assert.deepEqual(savedRows(home), []);
  await eventually('both unused journals parked by the live worker', async () =>
    (await app.pools.admin.query(`select from journal.settings where initialized and claim is null
      and learner_id not in ($1,$2)`, [app.ids.A, app.ids.B])).rowCount === 2);
  assert.deepEqual(app.calls(), []);
  const sameId = randomUUID();
  await Promise.all([a.act({ ...keep('CORAL'), id: sameId }), b.act({ ...keep('GREEN'), id: sameId })]);
  assert.deepEqual(savedRows(await a.state()).map(row => row.text), ['CORAL']);
  assert.deepEqual(savedRows(await b.state()).map(row => row.text), ['GREEN']);
  assert.equal(clerk.requests.length, reads);
  assert.doesNotMatch(JSON.stringify(await app.json('/api/operator/activity')), /user_Coral|user_Green|@example.test/);
});

test('only first-visit POST with the verified Clerk identity, accepted Journal tag and verified address can create a journal', async t => {
  const clerk = clerkFixture();
  const app = await hostedJournal(t, {}, undefined, { invitations: clerk.invitations });
  const { user, invite } = await clerk.signup(app, 'New');
  const count = async () => (await app.pools.admin.query('select from control.learners')).rowCount;
  const before = clerk.requests.length;
  const headers = { authorization: 'Bearer ' + await app.token('New') };
  for (const path of ['/api/view', '/api/state', directory])
    assert.equal((await app.request(path, { headers })).status, 403);
  assert.equal((await visit(app, 'New', 'UTC', { body: JSON.stringify({ operator: true, subject: 'user_Else' }) })).status, 400);
  assert.equal((await visit(app, 'New', 'UTC', { headers: { 'x-learner-id': app.ids.A } })).status, 400);
  assert.equal((await visit(app, 'New', 'UTC', { headers: { origin: 'https://wrong.invalid' } })).status, 403);
  assert.equal(clerk.requests.length, before);
  assert.equal((await visit(app, 'Unknown')).status, 403);
  const proof = structuredClone(user.public_metadata);
  const address = user.email_addresses[0];
  for (const [object, field, invalid] of [
    [invite, 'status', 'pending'], [invite, 'status', 'revoked'], [invite, 'status', 'expired'],
    [invite, 'revoked', true], [invite, 'expires_at', 1], [invite, 'email_address', email('Other')],
    [address.verification, 'status', 'unverified'], [address, 'verification', null],
    [user.public_metadata.journalInvitation, 'id', randomUUID()], [invite, 'public_metadata', null],
    [invite.public_metadata.journalInvitation, 'origin', 'https://wrong.invalid'],
  ]) {
    const value = object[field];
    object[field] = invalid;
    assert.equal((await visit(app, 'New')).status, 403, field);
    object[field] = value;
  }
  user.unsafe_metadata = proof;
  delete user.public_metadata;
  const forged = await app.token('New', 1, { public_metadata: proof, email: email('New'), operator: true });
  assert.equal((await visit(app, 'New', 'UTC', { headers: { authorization: 'Bearer ' + forged } })).status, 403);
  assert.equal(await count(), 2);
  const { people } = await app.json(directory);
  assert.equal(people[0].status, 'ready');
  await app.json(directory, { action: 'open', person: people[0].id });
  assert.equal((await app.account('New')).operator, false);
});

test('operator recovery and access changes use current verified people and never reactivate a disabled binding on sign-in', async t => {
  const clerk = clerkFixture();
  const app = await hostedJournal(t, {}, undefined, { invitations: clerk.invitations });
  await clerk.signup(app, 'A');
  const { invite, user } = await clerk.signup(app, 'Old');
  delete invite.public_metadata;
  delete user.public_metadata;
  assert.equal((await visit(app, 'Old')).status, 403);
  const list = async status => {
    const result = await app.json(directory);
    assert.doesNotMatch(JSON.stringify(result), /user_|private-ticket|journalInvitation|secret|PRIVATE/);
    const { people } = result;
    assert.equal(people.length, 1);
    assert.equal(people[0].status, status);
    assert.equal(people[0].email, email('Old'));
    assert.deepEqual(Object.keys(people[0]).sort(), ['email', 'id', 'status']);
    return people[0].id;
  };
  const open = { action: 'open', person: await list('ready') };
  await app.json(directory, { action: 'disable', person: 'user_A' }, 409);
  await app.json(directory, { ...open, subject: 'user_A' }, 400);
  user.email_addresses[0].verification.status = 'unverified';
  await app.json(directory, open, 409);
  user.email_addresses[0].verification.status = 'verified';
  await app.json(directory, open);
  await app.json(directory, open, 409);
  const learner = await app.account('Old');
  await learner.act(keep('PRIVATE'));
  const off = { action: 'disable', person: await list('joined') };
  const watching = learner.request('/api/access');
  await app.json(directory, off);
  assert.equal((await watching).status, 403);
  const on = { action: 'enable', person: await list('off') };
  await app.json(directory, open, 409);
  // Even valid evidence from another acceptance cannot lift a suspension.
  const public_metadata = { journalInvitation: { origin: app.origin, id: randomUUID() } };
  user.public_metadata = public_metadata;
  clerk.invites.push({ ...invite, id: 'inv_another', public_metadata });
  const calls = clerk.requests.length;
  assert.equal((await learner.request('/api/state')).status, 403);
  assert.equal((await visit(app, 'Old')).status, 403);
  assert.equal((await learner.request('/api/view', { method: 'POST', headers: {
    authorization: 'Bearer ' + await app.token('Old', 2),
  } })).status, 403);
  assert.equal(clerk.requests.length, calls);
  await app.json(directory, on);
  await app.json(directory, off, 409);
  assert.equal((await learner.request('/api/state')).status, 403);
  const reopened = await app.account('Old', 2);
  assert.deepEqual(savedRows(await reopened.state()).map(row => row.text), ['PRIVATE']);
});

test('an interrupted Clerk check leaves no binding or transaction and existing accounts can still open', async t => {
  const gate = Promise.withResolvers();
  const checking = Promise.withResolvers();
  const clerk = clerkFixture();
  let down = false;
  const app = await hostedJournal(t, {}, undefined, { invitations: async request => {
    if (!down) return clerk.invitations(request);
    checking.resolve();
    await gate.promise;
    return { status: 503, data: { errors: [{ code: 'down', message: 'private-ticket' }] } };
  } });
  await clerk.signup(app, 'Waiting');
  down = true;
  const opening = visit(app, 'Waiting');
  await checking.promise;
  assert.equal((await visit(app, 'A')).status, 200);
  assert.equal((await visit(app, 'B')).status, 200);
  const db = app.pools.admin;
  assert.equal((await db.query(`select from pg_stat_activity where datname=current_database()
    and usename='journal_web' and state='idle in transaction'`)).rowCount, 0);
  gate.resolve();
  const failed = await opening;
  assert.equal(failed.status, 503);
  assert.equal(await failed.text(), '');
  assert.equal((await db.query('select from control.learners')).rowCount, 2);
  down = false;
  assert.equal((await visit(app, 'Waiting')).status, 200);
});

test('an operator who signs out during the Clerk check cannot complete the access change', async t => {
  const clerk = clerkFixture();
  const gate = Promise.withResolvers(), checking = Promise.withResolvers();
  let paused = false;
  const app = await hostedJournal(t, {}, undefined, { invitations: async request => {
    if (paused) {
      checking.resolve();
      await gate.promise;
    }
    return clerk.invitations(request);
  } });
  await clerk.signup(app, 'B');
  const { people: [learner] } = await app.json(directory);
  paused = true;
  const pending = app.request(directory, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'disable', person: learner.id }) });
  await checking.promise;
  assert.equal((await app.signOut()).status, 204);
  gate.resolve();
  assert.equal((await pending).status, 403);
  assert.equal((await visit(app, 'B')).status, 200);
});

test('a saved photo outlives the tutor call and its conversation and linked word stay with the owner', async t => {
  const gate = Promise.withResolvers();
  const a = await hostedJournal(t, { photoExplore: () => gate.promise,
    admission: { admission: { decisions: [{ form:'橱窗', admit:true, reason:'Chosen by learner.' }] } } });
  const b = await a.account('B');
  const attachmentId = await upload(a, image(7));
  const id = randomUUID();
  const save = { type:'capture', id, captureKind:'photo', photoPath:'later', attachmentId, text:'my window' };
  const first = await a.act(save);
  assert.equal(first.photoSession.photo.pending.id, id);
  assert.equal(first.history.pendingPhotos, true);
  const session = async owner => (await owner.json('/api/history?photo=' + id)).photoSession;
  const link = { type:'photoLink', photoId:id, turnId:id, linked:true };
  try {
    await b.act({ ...save, id:randomUUID() }, 404);
    await b.act(link, 409);
    await b.act({ type:'photoReply', photoId:id, after:id, text:'which one?' }, 409);
    assert.equal(await session(b), null);
    assert.equal((await session(a)).photo.revisit, true);
  } finally {
    gate.resolve({ reply:'That shop window is called a 橱窗.', suggestion:null,
      imageEvidence:{ description:'Shop window', transcription:'' },
      word:{ form:'橱窗', pinyin:'chúchuāng', meaning:'display window', example:'我在看橱窗。', translation:'I’m looking at the shop window.' } });
  }
  await eventually('photo ready', async () => (await session(a)).photo.turns.length === 1);
  const progress = await a.json('/api/history?' + new URLSearchParams({
    progress: first.history.revision, photo: id, turns: first.tutor.length, words: first.wordIntakes.length,
  }));
  assert.equal(progress.pendingPhotos, undefined);
  assert.equal(progress.photoSession.photo.turns[0].reply, 'That shop window is called a 橱窗.');
  assert.equal(progress.invitation.id, id);
  assert.equal((await a.state()).photoSession, undefined);
  await a.act({ type:'photoSeen', photoId:id });
  await a.act(link);
  await a.restart();
  const state = await a.state();
  const { photo } = await session(a);
  assert.equal(photo.revisit, false);
  assert.equal(state.history.invitation, undefined);
  const word = (await savedDetails(a, state)).find(item => item.title === '橱窗');
  assert.equal(photo.turns[0].wordId, word.id);
  assert.equal(word.photos[0].key, 'saved:' + id);
  assert.deepEqual(savedRows(await b.state()), []);
});
