import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { admitted, type AdmissionBody } from './admission.ts';
import { openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { appendEvent, events, judgments, type JudgmentRecord } from './record.ts';
import type { TurnContext } from './tutor.ts';

const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
type Journal = ReturnType<typeof openJournal>;
async function settle(j: Journal) {
  for (let i = 0; i < 100 && j.busy(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(j.busy(), false, 'background work should finish');
}
function sandbox() {
  const folder = mkdtempSync(join(tmpdir(), 'journal-admission-'));
  return { path: join(folder, 'journal.db'), done: () => rmSync(folder, { recursive: true, force: true }) };
}
function judgmentsIn(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return judgments(db);
  } finally {
    db.close();
  }
}
const capture = (text: string, context?: string) => ({ type: 'capture' as const, id: randomUUID(), text, ...(context ? { context } : {}) });
const lastReply = (j: Journal) => j.reconcileAndGet().tutor.at(-1)!.text;
const teachable = (j: Journal) => j.priority().filter((r) => r.purpose === 'teach').map((r) => r.target.form);

test('a word asked about is explained first and goes through the admission judgment', async () => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  try {
    const ask = capture('值得', '听朋友说的');
    const pending = await j.act(ask);
    assert.equal(pending.wordIntakes[0].intent, 'ask');
    assert.doesNotMatch(pending.tutor.at(-1)!.text, /practice/i, 'nothing promises practice before the judgment');
    await settle(j);
    const reply = lastReply(j);
    assert.match(reply, /^值得 \(zhíde\): Be worth doing/, 'the explanation comes first');
    assert.match(reply, /\n\nI’ll also bring 值得 into practice\.$/, 'one line on practice, last, because it was admitted');
    const [judgment] = judgmentsIn(box.path);
    assert.equal(judgment.source, 'demo/admit-v3');
    assert.equal(judgment.eventId, ask.id);
    const body = judgment.body as AdmissionBody;
    assert.deepEqual(body.decisions.map((d) => [d.form, d.admit]), [['值得', true]]);
    assert.ok(body.decisions[0].reason, 'the judgment records its reason');
    assert.equal(body.request?.sent, '值得', 'the judgment keeps what it read, so it can be rerun');
    assert.match(j.priority().find((r) => r.target.form === '值得')!.reasons.join(), /admitted: An everyday word/);
  } finally {
    j.close();
    box.done();
  }
});

test('a word the judgment does not admit stays a piece and is never taught for recall', async () => {
  const box = sandbox();
  const asked: TurnContext[] = [];
  const j = openJournal(box.path, {
    ...demo,
    tutor: async (ctx: TurnContext) => {
      if (ctx.trigger === 'practice' || ctx.trigger === 'teach') asked.push(ctx);
      return demoTutor(ctx);
    },
  });
  try {
    await settle(j); // Let the restart comparison finish before the intake.
    await j.act({ id: randomUUID(), type: 'addWord', text: '报备' });
    await j.act(capture('图书馆'));
    await settle(j);
    assert.equal(lastReply(j), '图书馆 (túshūguǎn): A library.\n我想去图书馆借本书。 I want to go to the library to borrow a book.');
    const judgment = judgmentsIn(box.path).find((x) => (x.body as AdmissionBody).request?.sent === '图书馆')!;
    assert.deepEqual((judgment.body as AdmissionBody).decisions.map((d) => [d.form, d.admit]), [['图书馆', false]]);
    assert.ok(j.reconcileAndGet().saved.some((item) => item.title === '图书馆'), 'it is a piece on the board');
    assert.deepEqual(teachable(j), ['报备']);
    assert.equal(j.confirmDisplay([{ kind: 'tutor', id: j.reconcileAndGet().tutor.at(-1)!.id! }]), 1);
    await j.curate();
    await j.act({ id: randomUUID(), type: 'practice', mode: 'Daily mix' });
    await settle(j);
    const lesson = j.reconcileAndGet().practice.card;
    assert.equal(lesson?.kind, 'lesson');
    await j.act({ id: randomUUID(), type: 'next', cardId: lesson!.id });
    assert.equal(j.reconcileAndGet().practice.card?.reminder?.form, '图书馆', 'the declined ask can fill the next slot');
    assert.ok(asked.some(ctx => ctx.trigger === 'teach'), 'the admitted word was taught');
    assert.ok(asked.every((ctx) => !JSON.stringify([ctx.source, ctx.teach ?? null]).includes('图书馆')), 'not material for exercises either');
  } finally {
    j.close();
    box.done();
  }
});

test('Home, clarification and tutor saves weigh deliberate interest on the encounter that asked', async () => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  try {
    const save = capture('save 屠龙之技', 'A literary footnote I found amusing.');
    assert.equal((await j.act(save)).wordIntakes[0].intent, 'save');
    await settle(j);
    assert.match(lastReply(j), /^屠龙之技/);
    assert.doesNotMatch(lastReply(j), /into practice/);
    const useful = capture('save 值得');
    await j.act(useful);
    await settle(j);
    assert.match(lastReply(j), /I’ll also bring 值得 into practice/);
    assert.ok(j.reconcileAndGet().saved.some(item => item.title === '屠龙之技'));
    // A clarification reply that asks to save it.
    const part = capture('蜘');
    await j.act(part);
    await settle(j);
    const intake = j.reconcileAndGet().wordIntakes.find((w) => w.id === part.id)!;
    assert.equal(intake.status, 'clarify');
    await j.act({ id: randomUUID(), type: 'tutor', message: '蜘蛛, and save it', surface: 'home', source: '蜘', wordReplyTo: { intakeId: part.id, requestId: intake.requestId } });
    await settle(j);
    // The tutor keeping a word on request.
    const stash = { id: randomUUID(), type: 'tutor' as const, message: 'save 透透气', surface: 'home', source: '' };
    await j.act(stash);
    await settle(j);
    const explicit = judgmentsIn(box.path).filter(x => x.source === 'demo/admit-v3');
    const bodies = explicit.map(x => x.body as AdmissionBody);
    assert.ok(bodies.every(b => b.explicit && b.request?.explicit));
    assert.deepEqual(explicit.map((x, i) => [x.eventId, bodies[i].decisions.map(d => [d.form, d.admit])]), [
      [save.id, [['屠龙之技', false]]], [useful.id, [['值得', true]]],
      [part.id, [['蜘蛛', true]]], [stash.id, [['透透气', true]]],
    ]);
    assert.deepEqual(bodies[2].request?.replies, ['蜘蛛, and save it']);
    assert.deepEqual(bodies[2].request?.forms[0].encounters, { otherIntake: false, selectedInReading: false });
    assert.deepEqual(teachable(j).sort(), ['值得', '蜘蛛', '透透气'].sort());
    assert.ok(!judgmentsIn(box.path).some(x => x.source === 'rule:admit-v1'));
  } finally {
    j.close();
    box.done();
  }
});

const judged = (eventId: string, at: string, decisions: [string, boolean][], over: Partial<AdmissionBody> = {}, source = 'model:x/admit-v1'): JudgmentRecord => ({
  id: randomUUID(), eventId, at, source, body: { decisions: decisions.map(([form, admit]) => ({ form, admit, reason: admit ? 'useful' : 'recognize only' })), ...over },
});

test('each encounter contributes its newest completed admission, including historical rules', () => {
  const day = (n: number) => `2026-11-${n}T00:00:00.000Z`;
  const list = [
    judged('ask1', day(21), [['我勒个去', true]]),
    judged('ask1', day(22), [['我勒个去', false]]),
    judged('ask1', day(23), [], { failed: 'timeout' }),
    judged('ask2', day(21), [['钻空子', false]]),
    judged('ask3', day(22), [['钻空子', true]]),
    judged('save', day(21), [['值得', true]], { explicit: true }, 'rule:admit-v1'),
    judged('ask4', day(23), [['值得', false]]),
  ];
  const forms = admitted(list, []);
  assert.equal(forms.has('我勒个去'), false, 'a rerun replaces the earlier reading; a failed one counts for nothing');
  assert.equal(forms.get('钻空子'), 'useful', 'admitted when any event’s current reading admits it');
  assert.equal(forms.get('值得'), 'useful', 'a later ask does not take back an explicit save');
  assert.ok(!admitted([...list, judged('save', day(24), [['值得', false]])], []).has('值得'),
    'a completed judgment on the original unconditional save can replace it');
});

test('saved words from before admission stay targets without a migration', async () => {
  const box = sandbox();
  let j = openJournal(box.path, demo);
  try {
    await j.act({ id: randomUUID(), type: 'addWord', text: '报备' });
    await settle(j);
    j.close();
    // A journal from before admission: its saves have no admission judgments.
    const db = new DatabaseSync(box.path);
    db.exec("DELETE FROM judgments; DELETE FROM record_meta WHERE key IN ('admit_from', 'legacy_admission_ids')");
    db.close();
    j = openJournal(box.path, demo);
    assert.match(j.priority().find((r) => r.target.form === '报备')!.reasons.join(), /admitted: saved before admission was judged/);
    await j.act(capture('图书馆'));
    await settle(j);
    assert.deepEqual(teachable(j), ['报备'], 'a word asked about afterwards still needs admitting');
  } finally {
    j.close();
    box.done();
  }
});

test('a reused save reads other encounters and keeps one scrapbook piece', async t => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  const ask = capture('值得');
  await j.act(ask);
  await settle(j);
  const chat = '这个地方值得再去一次。';
  await j.act({ type: 'chat', id: randomUUID(), message: chat, source: '' });
  const again = { type: 'addWord' as const, id: randomUUID(), text: '值得' };
  const result = await j.act(again);
  assert.equal(result.wordIntakes.at(-1)?.status, 'ready');
  assert.equal(result.saved.filter(s => s.title === '值得').length, 1);
  const requests = judgmentsIn(box.path).filter(j => j.source === 'demo/admit-v3').map(j => (j.body as AdmissionBody).request!);
  assert.equal(requests[0].explicit, false);
  assert.deepEqual(requests[0].forms[0].encounters, { otherIntake: false, selectedInReading: false });
  assert.equal(requests[1].explicit, true);
  assert.deepEqual(requests[1].forms[0].encounters, { otherIntake: true, selectedInReading: false, learnerChat: chat });
});

test('provider failure or an incomplete decision keeps the saved piece without admitting it', async t => {
  const box = sandbox();
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger !== 'admit') return demoTutor(ctx);
    if (ctx.admission!.forms[0].form === '值得') throw new Error('timed out');
    return { admission: { decisions: [] } };
  } });
  t.after(() => { j.close(); box.done(); });
  for (const form of ['值得', '报备']) {
    await j.act(capture('save ' + form));
    await settle(j);
    assert.doesNotMatch(lastReply(j), /into practice/);
    assert.ok(j.reconcileAndGet().saved.some(item => item.title === form));
  }
  const failures = judgmentsIn(box.path).map(j => j.body as AdmissionBody);
  assert.equal(failures.length, 2);
  assert.ok(failures.every(b => b.failed && b.explicit && b.decisions.length === 0));
  assert.deepEqual(teachable(j), []);
});

test('a quiet save cannot become a recall through another meaning question or an incidental practice source', async t => {
  const form = '屠龙之技';
  const box = sandbox();
  let proposedRecalls = 0;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'notice') return { notice: {
      uses: [], intended: [],
      needs: [{ form, kind: 'expression', gloss: 'an impressive but useless skill', evidence: ctx.notice!.text, note: '' }],
    } };
    if (ctx.trigger === 'practice') {
      proposedRecalls++;
      return { action: { kind: 'practice', title: 'A literary expression', detail: 'From the discussion',
        exercise: { kind: 'recall', prompt: 'An impressive but useless skill.', answer: form, choices: [], accepted: [], explanation: 'A literary allusion.' },
      } };
    }
    return demoTutor(ctx);
  } });
  t.after(() => { j.close(); box.done(); });
  await j.act(capture('save ' + form));
  await settle(j);
  assert.equal(j.confirmDisplay([{ kind: 'tutor', id: j.reconcileAndGet().tutor.at(-1)!.id! }]), 1);
  await j.act({ type: 'chat', id: randomUUID(), message: '我在书上看过这个故事。', source: '' });
  await j.act({ type: 'tutor', id: randomUUID(), surface: 'home', source: form, message: 'What does that mean here?' });
  await settle(j);
  assert.ok(!j.priority().some(r => r.target.form === form));
  await j.curate();
  await j.act({ type: 'practice', id: randomUUID(), mode: 'Daily mix' });
  await settle(j);
  assert.ok(proposedRecalls > 0);
  assert.equal(j.reconcileAndGet().practice.card?.kind, 'reminder', 'the quiet form can resurface after the proposed recall is rejected');
  assert.equal(j.reconcileAndGet().practice.card?.reminder?.form, form);
});

test('a new judgment can read a selection and a separately noticed reach in the learner’s conversation', async t => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  t.after(() => { j.close(); box.done(); });
  const doc = j.reconcileAndGet().reading.documents.find(d => d.id === 'riverside-kiosk')!;
  const paragraph = j.readingParagraphs(doc.id)!.find(p => p.text.includes('报刊亭'))!;
  const start = paragraph.text.indexOf('报刊亭');
  await j.act({ type: 'captureReading', id: randomUUID(), anchor: { surface: 'read', ownerId: doc.id,
    startId: paragraph.id, endId: paragraph.id, startOffset: start, endOffset: start + 3, quote: '报刊亭' } });
  const stash = await j.act({ type: 'tutor', id: randomUUID(), message: 'Save 报刊亭', surface: 'home', source: '' });
  assert.ok(stash.saved.some(s => s.title === '报刊亭'));
  await j.act({ type: 'chat', id: randomUUID(), message: '我老是 get distracted。', source: '' });
  await j.act({ type: 'reflect', id: randomUUID(), source: '' });
  await settle(j);
  await j.act(capture('save 分心'));
  await settle(j);
  const forms = judgmentsIn(box.path).filter(j => j.source === 'demo/admit-v3')
    .flatMap(j => (j.body as AdmissionBody).request!.forms);
  assert.equal(forms.find(w => w.form === '报刊亭')?.encounters?.selectedInReading, true);
  assert.match(forms.find(w => w.form === '分心')?.encounters?.productionNeed ?? '', /get distracted/i);
});

test('asking again preserves a withdrawal; a fresh explicit save reopens the exact form with a ledger event', async t => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path);
  t.after(() => { j.close(); db.close(); box.done(); });
  const form = '值得';
  await j.act(capture(form));
  await settle(j);
  const id = randomUUID(), at = new Date().toISOString();
  appendEvent(db, { id, at, kind: 'admissionWithdrawn', surface: 'practice', text: '', targets: [form] });
  db.prepare('INSERT INTO receipts VALUES (?,?)').run(id, 'fixture withdrawal');
  await j.act(capture(form));
  await settle(j);
  assert.deepEqual(teachable(j), []);
  assert.doesNotMatch(lastReply(j), /into practice/);
  const save = capture('save ' + form);
  await j.act(save);
  await settle(j);
  assert.deepEqual(teachable(j), [form]);
  assert.match(lastReply(j), /I’ll also bring 值得 into practice/);
  const restored = events(db).filter(e => e.kind === 'admissionWithdrawalUndone');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].ref, id);
  assert.equal(restored[0].context.requestId, save.id);
});

test('a withdrawn form stays out when a previous explicit save finishes preparation late', async t => {
  const box = sandbox();
  let release!: () => void, start!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { start = resolve; });
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (ctx.trigger === 'admit') { start(); await wait; }
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(box.path);
  t.after(() => { j.close(); db.close(); box.done(); });
  const form = '值得';
  await j.act({ id: randomUUID(), type: 'addWord', text: form });
  await started;
  try {
    const id = randomUUID(), at = new Date().toISOString();
    appendEvent(db, { id, at, kind: 'admissionWithdrawn', surface: 'practice', text: '', targets: [form] });
    db.prepare('INSERT INTO receipts VALUES (?,?)').run(id, 'fixture withdrawal');
  } finally { release(); }
  await settle(j);
  assert.deepEqual(teachable(j), []);
  assert.doesNotMatch(lastReply(j), /into practice/);
  assert.ok(!events(db).some(e => e.kind === 'admissionWithdrawalUndone'));
});

test('retrying an earlier failed save cannot reverse a later withdrawal', async t => {
  const box = sandbox();
  let failed = false;
  const j = openJournal(box.path, { ...demo, tutor: async ctx => {
    if (!failed && ctx.trigger === 'wordIntake') {
      failed = true;
      throw new Error('Fixture word preparation failure');
    }
    return demoTutor(ctx);
  } });
  const db = new DatabaseSync(box.path);
  t.after(() => { j.close(); db.close(); box.done(); });
  const form = '值得', intakeId = randomUUID();
  await j.act({ type: 'addWord', id: intakeId, text: form });
  await settle(j);
  assert.equal(j.reconcileAndGet().wordIntakes[0].status, 'failed');
  const id = randomUUID();
  appendEvent(db, { id, at: new Date().toISOString(), kind: 'admissionWithdrawn', surface: 'practice', text: '', targets: [form] });
  db.prepare('INSERT INTO receipts VALUES (?,?)').run(id, 'fixture withdrawal');

  await j.act({ type: 'retryWord', id: randomUUID(), intakeId });
  await settle(j);
  assert.equal(j.reconcileAndGet().wordIntakes[0].status, 'ready');
  assert.ok(judgments(db).some(j => (j.body as AdmissionBody).decisions?.some(d => d.form === form && d.admit)));
  assert.deepEqual(teachable(j), []);
  assert.ok(!events(db).some(e => e.kind === 'admissionWithdrawalUndone'));
});

test('a clarification explicitly saving a word after withdrawal reopens it', async t => {
  const box = sandbox();
  const j = openJournal(box.path, demo);
  const db = new DatabaseSync(box.path);
  t.after(() => { j.close(); db.close(); box.done(); });
  const ask = capture('蜘');
  await j.act(ask);
  await settle(j);
  const id = randomUUID(), form = '蜘蛛';
  appendEvent(db, { id, at: new Date().toISOString(), kind: 'admissionWithdrawn', surface: 'practice', text: '', targets: [form] });
  db.prepare('INSERT INTO receipts VALUES (?,?)').run(id, 'fixture withdrawal');
  const saveId = randomUUID();
  await j.act({ type: 'clarifyWord', id: saveId, intakeId: ask.id, reply: '蜘蛛, and save it' });
  await settle(j);
  assert.deepEqual(teachable(j), [form]);
  const undo = events(db).find(e => e.kind === 'admissionWithdrawalUndone');
  assert.equal(undo?.context.requestId, saveId);
});
