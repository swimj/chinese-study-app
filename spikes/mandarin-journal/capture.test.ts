import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { readAttachment, saveAttachment } from './attachments.ts';
import { actionSchema, openJournal } from './journal.ts';
import { demoFriend, demoTutor } from './practice.ts';
import { eventById, judgments } from './record.ts';
import type { TurnContext } from './tutor.ts';

const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
const capture = (text: string, context?: string) => ({ type: 'capture' as const, id: randomUUID(), text, context });

function imageFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'journal-capture-'));
  const path = join(directory, 'test.sqlite');
  const jpeg = readFileSync(new URL('./test/river-postcard.jpg', import.meta.url));
  const attachmentId = saveAttachment(path, jpeg);
  const calls: TurnContext[] = [];
  const backend = { ...demo, tutor: async (ctx: TurnContext) => {
    calls.push(ctx);
    return demoTutor(ctx);
  } };
  let journal = openJournal(path, backend);
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => {
    journal.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { path, jpeg, attachmentId, calls, journal, db, reopen() {
    journal.close();
    journal = openJournal(path, backend);
    return journal;
  } };
}

test('keeping a phrase or a selected photo saves the original without starting a conversation or word intake', async t => {
  const box = imageFixture(t);
  const phrase = actionSchema.parse({ ...capture('你可真行', 'From a friend'), captureKind: 'phrase', captureIntent: 'keep' });
  const result = await box.journal.act(phrase);
  assert.deepEqual(result.captureResult, { id: phrase.id, kind: 'kept' });
  assert.equal(result.saved.at(-1)?.title, '你可真行');
  assert.equal(result.saved.at(-1)?.source, 'From a friend');
  const focus = { x: 0.2, y: 0, width: 0.4, height: 0.55 };
  const photo = { ...capture(''), captureKind: 'photo', captureIntent: 'keep', attachmentId: box.attachmentId, focus };
  await box.journal.act(actionSchema.parse(photo));
  const replay = await box.reopen().act(actionSchema.parse(photo));
  assert.equal(replay.saved.length, 2);
  assert.equal(replay.saved.at(-1)?.attachmentId, photo.attachmentId);
  assert.deepEqual(replay.saved.at(-1)?.focus, focus);
  assert.equal(replay.wordIntakes.length, 0);
  assert.equal(replay.tutor.length, 0);
  assert.equal(box.calls.length, 0);
  assert.equal(eventById(box.db, photo.id)?.kind, 'capture');
  assert.throws(() => actionSchema.parse({ ...photo, focus: { ...focus, width: 1 } }));
  assert.throws(() => actionSchema.parse({ ...photo, attachmentId: undefined, text: 'missing' }));
  assert.throws(() => actionSchema.parse({ ...phrase, captureIntent: 'custom' }));
});

test('chosen questions preserve the original as context and guide the tutor, including a photo region', async t => {
  const box = imageFixture(t);
  const action = actionSchema.parse({ ...capture('你可真行'), captureKind: 'phrase', captureIntent: 'custom', question: 'What does 可 add here?' });
  const result = await box.journal.act(action);
  assert.equal(box.calls[0]?.trigger, 'ask');
  assert.equal(box.calls[0]?.captureTask?.question, 'What does 可 add here?');
  assert.equal(result.tutor.at(-2)?.text, '你可真行');
  assert.match(result.tutor.at(-1)!.text, /emphasis/);
  assert.equal(eventById(box.db, action.id)?.text, '');
  const focus = { x: 0, y: 0.3, width: 0.8, height: 0.4 };
  const photo = actionSchema.parse({ ...capture('save 预算'), attachmentId: box.attachmentId, focus,
    captureKind: 'photo', captureIntent: 'sense' });
  const reply = await box.journal.act(photo);
  assert.equal(reply.captureResult?.kind, 'tutor');
  assert.deepEqual(box.calls.find(call => call.image && call.trigger === 'ask')?.focus, focus);
  assert.equal(reply.wordIntakes.length, 0);
  assert.match(reply.tutor.at(-1)!.text, /label alone/);
});

test('word and question paths route the same text to different destinations', async t => {
  const box = imageFixture(t);
  const question = await box.journal.act(actionSchema.parse({ ...capture('预算'), captureKind: 'question' }));
  assert.equal(question.captureResult?.kind, 'tutor');
  const word = await box.journal.act(actionSchema.parse({ ...capture('预算'), captureKind: 'word' }));
  assert.equal(word.captureResult?.kind, 'word');
  assert.equal(word.wordIntakes.at(-1)?.intent, 'save');
});

test('an image-only ask survives restart and its background notice reads the stored image as quoted context', async t => {
  const box = imageFixture(t);
  const action = actionSchema.parse({ type: 'capture', id: randomUUID(), attachmentId: box.attachmentId });
  const before = await box.journal.act(action);
  assert.equal(before.captureResult?.kind, 'tutor');
  assert.equal(before.tutor.at(-2)?.text, '');
  assert.equal(before.tutor.at(-2)?.attachmentId, box.attachmentId);
  assert.match(before.tutor.at(-1)?.text ?? '', /本月预算/);
  assert.deepEqual(box.calls.map(call => call.trigger), ['capture', 'ask']);
  assert.ok(box.calls.every(call => call.image?.equals(box.jpeg)));
  const event = eventById(box.db, action.id)!;
  assert.equal(event.kind, 'ask');
  assert.equal(event.text, '');
  assert.equal(event.context.attachmentId, box.attachmentId);
  const evidence = event.context.imageEvidence as { transcription: string; description: string };
  assert.match(evidence.transcription, /本月预算/);
  assert.ok(evidence.description);
  assert.ok(!JSON.stringify([event, before]).includes(box.jpeg.toString('base64').slice(0, 64)));

  const reopened = box.reopen();
  assert.deepEqual(readAttachment(box.path, box.attachmentId), box.jpeg);
  assert.equal(reopened.get().tutor.at(-2)?.attachmentId, box.attachmentId);
  assert.deepEqual((await reopened.act(action)).captureResult, before.captureResult);
  await t.waitFor(() => assert.equal(reopened.busy(), false), { timeout: 5000 });
  const notice = box.calls.find(call => call.trigger === 'notice')!;
  assert.equal(notice.notice?.text, '');
  assert.ok(notice.notice?.respondingTo?.includes(evidence.transcription));
  assert.ok(notice.notice?.respondingTo?.includes(evidence.description));
  assert.equal(notice.image, undefined);
  assert.ok(judgments(box.db).some(j => j.eventId === action.id && j.source === 'demo:notice-v2'));
  assert.equal(box.calls.filter(call => call.trigger === 'ask').length, 1);
});

test('a screenshot save supplies textual source evidence to word intake and admission', async t => {
  const box = imageFixture(t);
  const action = { ...capture('save 预算'), attachmentId: box.attachmentId };
  const result = await box.journal.act(action);
  assert.deepEqual(result.captureResult, { id: action.id, kind: 'word' });
  assert.equal(result.wordIntakes[0]?.intent, 'save');
  assert.equal(result.wordIntakes[0]?.text, '预算');
  assert.equal(result.tutor.find(turn => turn.id === action.id)?.attachmentId, box.attachmentId);
  const event = eventById(box.db, action.id)!;
  assert.equal(event.kind, 'addWord');
  assert.equal(event.context.attachmentId, box.attachmentId);
  await t.waitFor(() => assert.equal(box.journal.busy(), false), { timeout: 5000 });
  assert.match(box.calls.find(call => call.trigger === 'wordIntake')?.wordIntake?.context ?? '', /本月预算/);
  assert.match(box.calls.find(call => call.trigger === 'admit')?.admission?.context ?? '', /本月预算/);
  assert.deepEqual(box.calls.filter(call => call.image).map(call => call.trigger), ['capture']);
});

test('a screenshot accompanying a URL goes to capture, and a missing attachment cannot start a turn', async t => {
  const box = imageFixture(t);
  const action = { ...capture('https://example.org'), attachmentId: '0'.repeat(64) };
  await assert.rejects(box.journal.act(action));
  assert.equal(box.calls.length, 0);
  assert.equal(eventById(box.db, action.id), undefined);
  const result = await box.journal.act({ ...action, attachmentId: box.attachmentId });
  assert.equal(result.captureResult?.kind, 'tutor');
});

test('the screenshot demo leaves standalone text on the existing offline classifier', async t => {
  const journal = openJournal(':memory:', demo);
  t.after(() => journal.close());
  const action = capture('预算');
  const result = await journal.act(action);
  assert.equal(result.tutor.at(-1)?.captureQuestionId, action.id);
  assert.equal(result.wordIntakes.length, 0);
});

test('Home dispatches words, asks and reading drafts, and preserves the result on replay', async () => {
  const j = openJournal(':memory:', demo);
  try {
    const url = capture('https://example.org/reading');
    assert.deepEqual((await j.act(url)).captureResult, { id: url.id, kind: 'reading', url: url.text });
    assert.equal(j.get().reading.documents.some(doc => doc.sourceUrl === url.text), false);
    const word = capture('值得', '听朋友说的');
    const result = await j.act(word);
    assert.equal(result.captureResult?.kind, 'word');
    assert.equal(result.tutor[0]?.source, word.context);
    assert.equal(result.wordIntakes[0]?.context, word.context);
    const ask = capture('这本书值得看吗里的“值得”是什么意思');
    const answered = await j.act(ask);
    assert.equal(answered.captureResult?.kind, 'tutor');
    assert.equal(answered.tutor.at(-2)?.text, ask.text);
    assert.ok(answered.tutor.at(-1)?.text.includes('值得'));
    assert.equal(answered.wordIntakes.length, 1);
    assert.equal((await j.act(word)).wordIntakes.length, 1);
    assert.deepEqual((await j.act(url)).captureResult, { id: url.id, kind: 'reading', url: url.text });
    await assert.rejects(j.act({ ...url, text: 'different' }), /different request/);
  } finally { j.close(); }
});

test('a pasted sentence is retained through clarification, repeat clarification, and a grounded selection', async () => {
  const j = openJournal(':memory:', demo);
  try {
    const sentence = capture('今天我在阳台上放了一些鸟食。', '朋友写的');
    const response = await j.act(sentence);
    assert.equal(response.tutor.at(-1)?.captureQuestionId, sentence.id);
    assert.equal(response.wordIntakes.length, 0);
    const reply = { id: randomUUID(), type: 'tutor' as const, message: 'hmm', surface: 'home', source: '', captureQuestionId: sentence.id };
    const stillUnclear = await j.act(reply);
    assert.equal(stillUnclear.tutor.at(-1)?.captureQuestionId, reply.id);
    const save = { ...reply, id: randomUUID(), message: 'save 鸟食', captureQuestionId: reply.id };
    const resolved = await j.act(save);
    assert.equal(resolved.wordIntakes[0]?.text, '鸟食');
    assert.ok(resolved.wordIntakes[0]?.context?.includes(sentence.text));
    assert.ok(resolved.wordIntakes[0]?.context?.includes('朋友写的'));
    assert.equal((await j.act(save)).wordIntakes.length, 1);
    await assert.rejects(j.act({ ...save, id: randomUUID() }), /no longer waiting/);
  } finally { j.close(); }
});

test('keeping a sentence as a note uses the original text after repeated clarification', async () => {
  const j = openJournal(':memory:', demo);
  try {
    const a = capture('今天我在阳台上放了一些鸟食。', '朋友写的');
    await j.act(a);
    const reply = { type: 'tutor' as const, surface: 'home', source: '',
      captureQuestionId: a.id, id: randomUUID(), message: 'hmm' };
    await j.act(reply);
    const result = await j.act({ ...reply, captureQuestionId: reply.id, id: randomUUID(), message: 'keep it as a note' });
    assert.deepEqual(result.saved.map(item => [item.kind, item.title, item.source]), [['Note', a.text, a.context]]);
    assert.deepEqual(result.wordIntakes, []);
  } finally { j.close(); }
});

test('a learner can clarify a grammar question conversationally in the demo tutor', async () => {
  const j = openJournal(':memory:', demo);
  try {
    const sentence = capture('我昨天看了一部电影。');
    await j.act(sentence);
    const result = await j.act({ type: 'tutor', id: randomUUID(), surface: 'home', source: '',
      captureQuestionId: sentence.id, message: 'I want to know whether 部 is the right measure word for a movie.' });
    assert.match(result.tutor.at(-1)?.text ?? '', /部 is a measure word for films/);
    assert.equal(result.wordIntakes.length, 0);
  } finally { j.close(); }
});

test('an inferred target absent from the evidence produces a tutor question', async () => {
  const j = openJournal(':memory:', {
    ...demo, tutor: async () => ({ capture: { kind: 'word', target: '别人', intent: 'ask' } }),
  });
  try {
    const a = capture('有意思', '别人告诉我的');
    const result = await j.act(a);
    assert.equal(result.captureResult?.kind, 'tutor');
    assert.equal(result.tutor.at(-1)?.captureQuestionId, a.id);
    assert.equal(result.wordIntakes.length, 0);
    const second = await j.act({ type: 'tutor', id: randomUUID(), message: 'that one', surface: 'home',
      source: '', captureQuestionId: a.id });
    assert.equal(second.wordIntakes.length, 0);
    assert.ok(second.tutor.at(-1)?.captureQuestionId);
    assert.equal(actionSchema.safeParse(capture('   ')).success, false);
  } finally { j.close(); }
});
