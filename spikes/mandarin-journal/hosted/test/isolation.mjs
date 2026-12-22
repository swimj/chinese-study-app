import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { image, readerExample } from './fixture.ts';
import { dispatches, hold, until } from './signals.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pair = (people, run) => Promise.all(people.map(run));

async function openLookups(page, person) {
  const requests = new Map();
  function track(request) {
    const path = new URL(request.url()).pathname;
    const match = /^\/api\/saves\/[^/]+(?:\/(lookups|image))?$/.exec(path);
    if (match) requests.set(match[1] ?? 'note', request);
  }
  function report(kind) {
    const request = requests.get(kind);
    if (!request) return 'not requested';
    return {
      path: new URL(request.url()).pathname,
      status: request.failure()?.errorText ?? request.existingResponse()?.status() ?? 'pending',
    };
  }
  page.on('request', track);
  try {
    await page.locator('#list button').filter({ hasText: person.text }).last().click();
    await page.locator('#lookups li').first().waitFor();
  } catch (error) {
    const messages = await page.locator('#gate, #original, #list:not(:has(button))').allInnerTexts()
      .catch(() => ['Page unavailable']);
    console.error('Opening past lookups', JSON.stringify({
      learner: person.who, expected: person.path,
      note: report('note'), lookups: report('lookups'), image: report('image'), messages,
    }));
    throw error;
  } finally {
    page.off('request', track);
  }
}

async function ok(request) {
  const response = await request;
  assert.equal(response.status(), 200, new URL(response.url()).pathname);
  assert.match(response.headers()['cache-control'], /no-store/);
  return response.json();
}

async function indistinguishable(send, foreign) {
  async function inspect(id) {
    const response = await send(id);
    assert.equal(response.status(), 404);
    assert.equal(response.headers()['content-length'], '0');
    assert.match(response.headers()['cache-control'], /no-store/);
    return [await response.text(), response.headers()['content-type'], response.headers()['content-length']];
  }
  assert.deepEqual(await inspect(foreign), await inspect(randomUUID()));
}

export async function isolation({ api, db, cwd, headers, bearer, launch, restartWeb, stop, operator, visit, closeBrowser, screenshots, note }) {
  const release = () => ['lex', 'catalog'].map(file =>
    sha(readFileSync(cwd + '/language-assets/.cache/v1/releases/v1/' + file + '.sqlite')));
  const pins = release();
  const query = async (sql, ...params) => (await db.query(sql, params)).rows;
  const people = await pair(['A', 'B'], async (who, i) => {
    const { decision, catalog } = readerExample(who);
    const [{ learner_id: owner }] = await query('select learner_id from control.learners where subject=$1', 'user_' + who);
    const { text, ...focus } = decision.input;
    const h = await headers(who);
    // A container restart can outlast a token. Keep the original view across refreshes.
    const refreshed = async () => ({ ...h, ...await bearer(who) });
    const get = async path => api.get(path, { headers: await refreshed() });
    const post = async (path, data) => api.post(path, { headers: await refreshed(), data });
    return { who, owner, get, post, text, focus, decision, catalog, jpeg: image(i + 1) };
  });
  const [a, b] = people;
  const startWorker = () => launch('run-worker');
  const jobs = async () => query("select * from journal.jobs where status in ('queued','running')");
  const drained = () => until('all jobs settled', async () => !(await jobs()).length);
  const lookup = (p, requestId = randomUUID()) => ok(p.post(p.path, { ...p.focus, requestId }));
  const history = p => ok(p.get(p.path));
  const flag = (p, row, requestId = randomUUID()) =>
    ok(p.post(p.path + '/' + row.lookupId + '/wrong', { requestId }));

  // No worker yet. Collide both request IDs and actual JPEG content.
  for (const same of [false, true]) {
    const requestId = randomUUID();
    const saved = await pair(people, async p => {
      const bytes = same ? image(3) : p.jpeg;
      const data = { requestId, note: p.text, jpeg: bytes.toString('base64') };
      const receipt = await ok(p.post('/api/saves', data));
      assert.deepEqual(await ok(p.post('/api/saves', data)), receipt);
      assert.equal((await p.post('/api/saves', { ...data, note: 'changed' })).status(), 422);
      const path = '/api/saves/' + receipt.pieceId;
      assert.equal((await ok(p.get(path))).note, p.text);
      assert.deepEqual(await (await p.get(path + '/image')).body(), bytes);
      if (!same) p.path = path + '/lookups';
      return receipt;
    });
    assert.notEqual(saved[0].jobId, saved[1].jobId);
    assert.notEqual(saved[0].pieceId, saved[1].pieceId);
    assert.equal((await query('select * from journal.receipts where request_id=$1', requestId)).length, 2);
  }
  assert.equal((await jobs()).length, 4);

  await restartWeb();
  for (const p of people) {
    const path = p.path.slice(0, -'/lookups'.length);
    assert.equal((await ok(p.get(path))).note, p.text);
    assert.deepEqual(await (await p.get(path + '/image')).body(), p.jpeg);
  }

  const requestId = randomUUID();
  const both = pair(people, p => hold('lookup.dispatch', p.owner));
  const answers = pair(people, p => lookup(p, requestId));
  for (const signal of await both) signal.release();
  const rows = await answers;
  await pair(people, async (p, i) => {
    const row = p.first = rows[i];
    const { span, gloss, pinyin } = p.decision.result.answer;
    assert.deepEqual([row.word, row.pinyin, row.meaning, row.learned, row.flagId], [span, pinyin, gloss, false, null]);
    assert.deepEqual(await lookup(p, requestId), row);
    assert.deepEqual(await history(p), [row]);
    assert.deepEqual(await ok(p.get(p.path + '/' + row.lookupId)), row);
    assert.equal((await p.post(p.path, { ...p.focus, requestId, kind: 'tap' })).status(), 422);
    const foreign = people[1-i];
    for (const invalid of [{ end: 20001 }, { start: -1 }, { text: foreign.text }, { learnerId: foreign.owner }]) {
      assert.equal((await p.post(p.path, { ...p.focus, requestId: randomUUID(), ...invalid })).status(), 400);
    }
    await indistinguishable(id => p.post('/api/saves/' + id + '/lookups', { ...p.focus, requestId }),
      foreign.path.split('/')[3]);
    await indistinguishable(id => p.get(p.path + '/' + id), rows[1-i].lookupId);
    await indistinguishable(id => p.post(p.path + '/' + id + '/wrong', { requestId }), rows[1-i].lookupId);
  });
  assert.equal((await query('select * from journal.wrong_flags')).length, 0);
  assert.equal((await query('select * from journal.lookups')).length, 2);
  const firstPlan = hold('grow.reply', a.owner);
  let worker = await startWorker();
  const paused = await firstPlan;
  const marked = await flag(a, a.first, requestId);
  assert.deepEqual(await flag(a, a.first), marked);
  const url = (p, id) => p.path + '/' + p.first.lookupId + '/wrong/' + id;
  assert.deepEqual(await ok(a.get(url(a, marked.flagId))), marked);
  await indistinguishable(id => b.get(url(b, id)), marked.flagId);
  assert.deepEqual(await history(b), [b.first]);
  const discarded = hold('grow.discarded', a.owner);
  paused.release();
  (await discarded).release();
  await drained();
  assert.deepEqual(await query('select learner_id,lookup_id from journal.growth'),
    [{ learner_id: b.owner, lookup_id: b.first.lookupId }]);
  const fresh = await lookup(a);
  assert.equal(fresh.learned, false);
  await drained();
  for (const p of people) {
    const row = await lookup(p);
    assert.equal(row.learned, true);
    assert.equal(row.meaning, p.catalog.entries[0].senses[0].label);
    assert.equal(row.pinyin, p.first.pinyin);
  }
  await drained();
  assert.deepEqual((await history(b)).slice(1), [b.first]);
  await stop(worker);

  async function expire(id) {
    assert.equal((await query(`update journal.jobs j set lease_until=clock_timestamp()-interval '1 second'
      from journal.lookups l where l.learner_id=j.learner_id and l.job_id=j.job_id
      and l.lookup_id=$1 and j.status='running' returning j.job_id`, id)).length, 1);
  }
  const recoveries = new Map();
  for (const phase of ['claimed', 'reply', 'committed']) {
    const row = await lookup(a);
    recoveries.set(row.lookupId, phase === 'committed' ? 1 : 2);
    const hit = hold('grow.' + phase, a.owner);
    worker = await startWorker();
    assert.equal((await hit).child, worker);
    await stop(worker, 'SIGKILL');
    if (phase !== 'committed') await expire(row.lookupId);
    worker = await startWorker();
    await drained();
    await stop(worker);
  }

  // A second worker must leave a later decision queued even when due.
  const first = await lookup(a), second = await lookup(a);
  recoveries.set(first.lookupId, 2);
  recoveries.set(second.lookupId, 1);
  const reply = hold('grow.reply', a.owner);
  worker = await startWorker();
  const late = await reply;
  const witness = hold('grow.committed', b.owner);
  await lookup(b);
  const replacement = await startWorker();
  (await witness).release();
  assert.deepEqual((await jobs()).map(j => j.status).sort(), ['queued', 'running']);
  await expire(first.lookupId);
  await drained();
  const lost = hold('grow.discarded', a.owner);
  late.release();
  (await lost).release();
  await Promise.all([stop(worker), stop(replacement)]);
  const order = await query(`select lookup_id from journal.growth where lookup_id in ($1,$2)
    order by published_at`, first.lookupId, second.lookupId);
  assert.deepEqual(order.map(r => r.lookup_id), [first.lookupId, second.lookupId]);

  const doomed = await lookup(a);
  const held = hold('grow.reply', a.owner), foreground = hold('lookup.reply', a.owner);
  worker = await startWorker();
  const pending = a.post(a.path, { ...a.focus, requestId: randomUUID() });
  const [job, request] = await Promise.all([held, foreground]);
  const before = await history(a);
  operator('disable', a.owner);
  operator('enable', a.owner);
  const stale = hold('grow.discarded', a.owner);
  job.release();
  request.release();
  (await stale).release();
  assert.equal((await pending).status(), 403);
  const next = await headers('A');
  assert.deepEqual(await ok(api.get(a.path, { headers: next })), before);
  await drained();
  assert.deepEqual(await query('select * from journal.growth where lookup_id=$1', doomed.lookupId), []);

  // Unlike disablement, sign-out closes delivery only. Complete the
  // accepted decision and its growth before A signs back in.
  const { sid } = await ok(api.get('/api/view', { headers: next }));
  const accepted = randomUUID();
  const replied = hold('lookup.reply', a.owner);
  const lateLookup = api.post(a.path, { headers: next, data: { ...a.focus, requestId: accepted } });
  const result = await replied;
  assert.equal((await api.post('/api/sign-out', {
    headers: { ...next, 'X-Journal-Session': sid },
  })).status(), 204);
  result.release();
  const denied = await lateLookup;
  assert.equal(denied.status(), 403);
  assert.equal(await denied.text(), '');
  await drained();
  assert.deepEqual(await query(`select l.learner_id from journal.lookups l
    join journal.growth g using (learner_id,lookup_id) where l.request_id=$1`, accepted), [{ learner_id: a.owner }]);

  for (const p of people) {
    const page = await visit(360, p.who);
    await openLookups(page, p);
    const earlier = page.locator('#lookups summary');
    await earlier.press('Enter');
    await page.locator('#lookups li').last().waitFor();
    assert.doesNotMatch(await page.locator('#lookups').innerText(), p === a ? /háng/ : /xíng/);
    await earlier.press('Enter');
    await page.locator('#lookups li').last().waitFor({ state: 'hidden' });
    const count = await page.locator('#lookups li').count();
    const word = page.locator('#original [role=button]').first();
    if (p === a) {
      await word.press('Enter');
    } else {
      await page.locator('#original p').first().evaluate(node => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const i = walker.currentNode.data.indexOf('行');
          if (i >= 0) return getSelection().setBaseAndExtent(walker.currentNode, i, walker.currentNode, i + 1);
        }
      });
      await page.getByText('Look up selection').click();
    }
    await page.locator('#lookups li').nth(count).waitFor({ state: 'attached' });
    const latest = page.locator('#lookups li').first();
    await latest.getByText('From your dictionary').waitFor();
    assert.match(await latest.innerText(), new RegExp(p.first.pinyin));
    if (p === a) {
      await latest.getByText('Mark as wrong').click();
      await latest.getByText('Marked wrong').waitFor();
    }
    await page.addStyleTag({ content: ':root {font-size:150%}' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: '.local/hosted/lookup-' + p.who + '.png', fullPage: true });
    await closeBrowser();
  }
  await drained();
  await stop(worker);

  const ledger = await query(`select l.*, j.status, j.attempts, g.sense_id,
    (select count(*)::int from journal.trace t where t.learner_id=j.learner_id and t.job_id=j.job_id and event='published') as effects
    from journal.lookups l join journal.jobs j using (learner_id,job_id)
    left join journal.growth g using (learner_id,lookup_id) order by l.decision_order`);
  for (const [id, attempts] of recoveries) {
    const row = ledger.find(l => l.lookup_id === id);
    assert.deepEqual([row.status, row.effects, row.attempts], ['done', 1, attempts]);
  }
  assert.equal(ledger.length, (await query("select * from journal.jobs where kind='grow'")).length);
  for (const p of people) {
    const own = ledger.filter(l => l.learner_id === p.owner);
    assert.deepEqual(own.map(l => l.decision_order), own.map((_, i) => i+1));
    for (const row of own) {
      assert.equal(row.pinyin, p.first.pinyin);
      if (row.evidence.learned) {
        assert.equal(row.evidence.selectedSenseId, (p === a ? fresh : p.first).lookupId);
      }
      assert.ok(['done', 'cancelled'].includes(row.status));
      assert.equal(row.effects, row.status === 'done' ? 1 : 0);
      assert.equal(row.sense_id, row.effects ? (p === a ? fresh : p.first).lookupId : null);
    }
    const calls = dispatches.filter(d => d.learnerId === p.owner);
    for (const kind of ['lookup', 'grow', 'interpret']) assert.ok(calls.some(c => c.name === kind + '.dispatch'));
    for (const { input, name } of calls) {
      if (name === 'interpret.dispatch') {
        const expected = input.note === note(p.who) ? [sha(screenshots.get(p.who))] :
          input.note === p.text ? [sha(p.jpeg), sha(image(3))] :
          p === a && ['finished for A','accepted for A'].includes(input.note) ? [undefined] : [];
        assert.ok(expected.includes(input.digest), 'wrong original or image input');
      } else {
        assert.equal(input.text, p.text);
        assert.equal(input.text.slice(input.start, input.end), '行');
        if (name === 'grow.dispatch') assert.equal(input.pinyin, p.first.pinyin);
        assert.doesNotMatch(JSON.stringify(input), p === a ? /BLUE/ : /AMBER/);
        for (const card of input.learned ?? []) assert.ok(own.some(l => l.lookup_id === card.senseId));
      }
    }
  }
  assert.equal(dispatches.filter(d => !people.some(p => p.owner === d.learnerId)).length, 0);
  assert.deepEqual(release(), pins);
  console.log('Collisions, swapped IDs, growth order, stale plans, crash recovery, model inputs and UI passed');
  return b.owner;
}
