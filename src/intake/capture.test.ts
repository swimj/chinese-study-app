import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { readAttachment, saveAttachment } from '../storage/attachments.ts';
import { actionSchema, openJournal } from '../journal.ts';
import { demoFriend, demoTutor } from '../practice/practice.ts';
import { eventById, judgments } from '../storage/record.ts';
import { situations } from '../tutor/situations/index.ts';
import type { TurnContext } from '../tutor/tutor.ts';

const demo = {
  mode: 'demo' as const,
  tutor: async (ctx: TurnContext) => demoTutor(ctx),
  friend: async (ctx: TurnContext) => demoFriend(ctx),
};
const capture = (text: string, context?: string) => ({ type: 'capture' as const, id: randomUUID(), text, context });

function imageFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'journal-capture-'));
  const path = join(directory, 'test.sqlite');
  const jpeg = readFileSync(new URL('../../test/river-postcard.jpg', import.meta.url));
  const attachmentId = saveAttachment(path, jpeg);
  const calls: TurnContext[] = [];
  const backend = { ...demo, tutor: async (ctx: TurnContext) => {
    calls.push({ ...ctx, tutorHistory: [...ctx.tutorHistory] });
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
  assert.deepEqual(Object.keys(replay.historyWords), ['saved:' + phrase.id]);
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
  assert.equal(box.calls[0]?.trigger, 'guidedAsk');
  assert.equal(box.calls[0]?.captureTask?.question, 'What does 可 add here?');
  assert.equal(result.tutor.at(-2)?.text, '你可真行');
  assert.match(result.tutor.at(-1)!.text, /emphasis/);
  assert.equal(eventById(box.db, action.id)?.text, '');
  const focus = { x: 0, y: 0.3, width: 0.8, height: 0.4 };
  const photo = actionSchema.parse({ ...capture('save 预算'), attachmentId: box.attachmentId, focus,
    captureKind: 'photo', captureIntent: 'sense' });
  const reply = await box.journal.act(photo);
  assert.equal(reply.captureResult?.kind, 'tutor');
  assert.deepEqual(box.calls.find(call => call.image && call.trigger === 'guidedAsk')?.focus, focus);
  assert.equal(reply.wordIntakes.length, 0);
  assert.match(reply.tutor.at(-1)!.text, /label alone/);
});

test('the demo answers each guided choice with just a reply in Tutor', async t => {
  const { journal, attachmentId, calls } = imageFixture(t);
  for (const [captureIntent, text, expected] of [
    ['wording', '我昨天有去超市', /simple report/],
    ['understanding', '我昨天有去超市', /Compare your reading/],
    ['explain', '你可真行', /You really are something/],
    ['tone', '你可真行', /praise or a dig/],
    ['read', '', /běn yuè/],
    ['sense', '', /label alone/],
    ['custom', '你可真行', /emphasis/],
  ] as const) {
    const action = actionSchema.parse({ ...capture(text), captureIntent,
      ...(text ? { captureKind: 'phrase' } : { captureKind: 'photo', attachmentId }),
      question: captureIntent === 'custom' ? 'What does 可 add?' : undefined,
      response: captureIntent === 'understanding' ? 'I did go' : undefined });
    const result = await journal.act(action);
    const reply = result.tutor.at(-1)!;
    assert.equal(reply.role, 'assistant');
    assert.match(reply.text, expected);
    const ctx = calls.findLast(call => call.trigger === 'guidedAsk')!;
    assert.equal(ctx.captureTask?.intent, captureIntent);
    assert.deepEqual(demoTutor(ctx), { reply: reply.text });
  }
});

test('word and question paths route the same text to different destinations', async t => {
  const box = imageFixture(t);
  const question = await box.journal.act(actionSchema.parse({ ...capture('预算'), captureKind: 'question' }));
  assert.equal(question.captureResult?.kind, 'tutor');
  const word = await box.journal.act(actionSchema.parse({ ...capture('预算'), captureKind: 'word' }));
  assert.equal(word.captureResult?.kind, 'word');
  assert.equal(word.wordIntakes.at(-1)?.intent, 'save');
});

test('Home capture answers omit recent tutor turns and ordinary Tutor replies include them', async t => {
  const { journal, calls, attachmentId } = imageFixture(t);
  const tutor = { type: 'tutor' as const, surface: 'home', source: '' };
  let before = await journal.act({ ...tutor, id: randomUUID(), message: 'What does 西北风 mean?' });
  for (const submission of [
    { ...capture('What does 赢点西北风喝喝 mean?'), captureKind: 'question' },
    { ...capture('你可真行'), captureKind: 'phrase', captureIntent: 'explain' },
    { ...capture('What does this say?'), captureKind: 'photo', captureIntent: 'read', attachmentId },
    { ...capture('这本书值得看吗里的“值得”是什么意思'), captureKind: 'anything' },
  ]) {
    const answered = await journal.act(actionSchema.parse(submission));
    assert.equal(answered.captureResult?.kind, 'tutor');
    const trigger = 'captureIntent' in submission ? 'guidedAsk' : 'ask';
    const ask = calls.findLast(call => call.trigger === trigger)!;
    assert.equal(ask.message, submission.text);
    if (trigger === 'guidedAsk') {
      assert.deepEqual(ask.tutorHistory, []);
      assert.equal(ask.lookupPractice, undefined);
      assert.equal(ask.topic, undefined);
    } else {
      assert.deepEqual(situations.ask.buildInput(ask).recentTutorTurns, [], submission.captureKind);
      assert.deepEqual(ask.tutorHistory, before.tutor); // Available to explicit recall.
    }
    assert.deepEqual(answered.tutor.slice(0, -2), before.tutor);
    assert.equal(answered.tutor.at(-2)?.id, submission.id);
    assert.equal(answered.tutor.at(-2)?.text, submission.text);
    assert.equal(answered.tutor.at(-1)?.role, 'assistant');
    before = answered;
  }

  await journal.act({ ...tutor, id: randomUUID(), message: 'Can you give another example?' });
  const ask = calls.findLast(call => call.trigger === 'ask')!;
  assert.equal(ask.message, 'Can you give another example?');
  const recent = situations.ask.buildInput(ask).recentTutorTurns;
  assert.ok(Array.isArray(recent));
  assert.deepEqual(recent.map(turn => turn.text), before.tutor.slice(-8).map(turn => turn.text));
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
  assert.ok(judgments(box.db).some(j => j.eventId === action.id && j.source === 'demo:notice-v6'));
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

test('reload checks receipts behind an outstanding question and two subsequent stashes', async t => {
  const journal = openJournal(':memory:', demo);
  t.after(() => journal.close());
  const actions = [capture('When can I say 透透气?'), capture('散场'), capture('蜘蛛')];
  const sends = actions.map(action => journal.act(action));
  const checks = actions.map(action => journal.hasReceipt(action.id));
  await Promise.all(sends);
  assert.deepEqual(await Promise.all(checks), [true, true, true]);
  assert.equal(await journal.hasReceipt(randomUUID()), false);
  await Promise.all(actions.map(action => journal.act(action)));
  assert.deepEqual(journal.get().tutor.filter(m => m.role === 'user').map(m => m.id), actions.map(a => a.id));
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

test('a pasted sentence is retained through clarification, repeat clarification, and a grounded selection', async t => {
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
    await t.waitFor(() => assert.equal(j.get().saved[0]?.title, '鸟食'));
    assert.deepEqual(j.get().historyExchanges, []);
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

test('a capture clarification carries the original capture and its question into the answer', async t => {
  const box = imageFixture(t);
  const { journal, calls } = box;
  const sentence = capture('我昨天看了一部电影。');
  const initial = await journal.act(sentence);
  const [opening] = initial.historyExchanges;
  assert.ok(Date.parse(opening.at));
  assert.equal(eventById(box.db, sentence.id), undefined);
  const message = 'I want to know whether 部 is the right measure word for a movie.';
  const result = await journal.act({ type: 'tutor', id: randomUUID(), surface: 'home', source: '',
    captureQuestionId: sentence.id, message });
  assert.match(result.tutor.at(-1)?.text ?? '', /部 is a measure word for films/);
  assert.equal(result.wordIntakes.length, 0);
  const clarification = { text: sentence.text, question: initial.tutor.at(-1)!.text, previousReply: undefined };
  const classify = calls.findLast(call => call.trigger === 'capture')!;
  assert.deepEqual(situations.capture.buildInput(classify), {
    message, source: '', clarification, focus: undefined, captureTask: undefined,
  });
  const ask = situations.ask.buildInput(calls.findLast(call => call.trigger === 'ask')!);
  assert.deepEqual(ask.captureClarification, clarification);
  assert.deepEqual(ask.recentTutorTurns, []);
  assert.deepEqual(box.reopen().get().historyExchanges, [
    { id: sentence.id, text: sentence.text, at: opening.at, more: 1 },
  ]);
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

test('Tutor answers the selected capture with a picture, keeps the exchange, and bounds image reuse', async t => {
  const { journal, calls, attachmentId, db, jpeg } = imageFixture(t);
  const sentence = capture('我昨天看了一部电影。', 'From a friend');
  const initial = await journal.act(sentence);
  const question = initial.tutor.at(-1)!;
  const tutor = { type: 'tutor' as const, surface: 'home', source: '' };
  const image = { ...tutor, id: randomUUID(), attachmentId, captureQuestionId: sentence.id };
  assert.equal(actionSchema.safeParse({ ...image, attachmentId: undefined, message: ' ' }).success, false);
  assert.equal(actionSchema.safeParse({ ...image, attachmentId: 'bad' }).success, false);
  const sent = actionSchema.parse(image);
  const result = await journal.act(sent);
  const answer = calls.findLast(call => call.trigger === 'ask')!;
  assert.ok(answer.image?.equals(jpeg));
  assert.equal(answer.message, '');
  assert.equal(answer.source, sentence.context);
  assert.deepEqual(answer.captureFollowUp, { text: sentence.text, question: question.text, previousReply: undefined });
  const recent = situations.ask.buildInput(answer).recentTutorTurns;
  assert.ok(Array.isArray(recent));
  assert.equal(recent.at(-1)?.text, question.text);
  assert.equal(result.tutor.at(-3)?.captureResolved, true);
  assert.equal(result.tutor.at(-2)?.attachmentId, attachmentId);
  assert.equal(result.tutor.at(-2)?.text, '');
  assert.equal(eventById(db, sent.id)?.text, '');
  assert.deepEqual(result.saved, initial.saved);
  assert.deepEqual(result.wordIntakes, initial.wordIntakes);
  assert.deepEqual((await journal.act(sent)).tutor, result.tutor);
  await assert.rejects(journal.act({ ...sent, id: randomUUID() }), /no longer waiting/);
  await assert.rejects(journal.act({ ...tutor, message: 'a', id: randomUUID(), expectedLastTurnId: question.id }), /new turn/);
  await t.waitFor(() => assert.equal(journal.busy(), false));
  assert.deepEqual(calls.filter(call => call.image).map(call => call.trigger), ['ask']);
  assert.equal(judgments(db).some(item => item.eventId === sent.id), false);

  for (let i = 0; i < 5; i++) {
    await journal.act({ ...tutor, id: randomUUID(), message: 'What about the second line?' });
    const follow = calls.findLast(call => call.trigger === 'ask')!;
    assert.equal(follow.image, undefined);
    assert.equal(!!follow.earlierImage?.bytes.equals(jpeg), i < 4);
  }
  assert.ok(calls.filter(call => call.trigger !== 'ask').every(call => !call.earlierImage && !call.image));
});

test('an image can discuss a pending word without choosing it or authorizing a save', async t => {
  const { journal, calls, attachmentId } = imageFixture(t);
  const id = randomUUID();
  await journal.act({ type: 'addWord', id, text: '蜘' });
  await t.waitFor(() => assert.equal(journal.get().wordIntakes[0].status, 'clarify'));
  const result = await journal.act({
    type: 'tutor', id: randomUUID(), message: '', surface: 'home', source: '蜘', attachmentId,
    wordReplyTo: { intakeId: id, requestId: id },
  });
  assert.equal(result.wordIntakes[0].status, 'clarify');
  assert.deepEqual(result.saved, []);
  assert.equal(result.tutor.at(-2)?.attachmentId, attachmentId);
  assert.equal(result.historyExchanges[0].id, result.tutor.at(-2)?.id);
  assert.equal(result.historyExchanges[0].text, 'Photo');
  const answer = calls.findLast(call => call.trigger === 'ask')!;
  assert.ok(answer.image);
  assert.equal(answer.captureFollowUp?.question, result.wordIntakes[0].question);
});

test('a pointed Tutor picture uses its reading reference, and a missing earlier image cannot block text', async t => {
  const { journal, path, attachmentId, calls } = imageFixture(t);
  const ask = { type: 'tutor' as const, surface: 'read', referenceId: 'after-the-show', source: 'Reading' };
  const result = await journal.act({ ...ask, id: randomUUID(), message: 'What is this?', attachmentId });
  assert.equal(result.tutor.at(-2)?.reference?.id, ask.referenceId);
  assert.equal(result.tutor.at(-2)?.attachmentId, attachmentId);
  await journal.act({ ...ask, id: randomUUID(), message: 'Second line?' });
  assert.ok(calls.findLast(call => call.trigger === 'ask')?.earlierImage);
  rmSync(join(path + '.attachments', attachmentId + '.jpg'));
  await journal.act({ ...ask, id: randomUUID(), message: 'What does 散场 mean?' });
  assert.equal(calls.findLast(call => call.trigger === 'ask')?.earlierImage, undefined);
});

test('a deferred photo keeps one conversation, its evidence and the exact marked word across restarts', async t => {
  const box = imageFixture(t);
  const action = actionSchema.parse({ ...capture('a sign'), captureKind: 'photo', photoPath: 'later', attachmentId: box.attachmentId });
  const first = await box.journal.act(action);
  assert.equal(first.saved[0].photo?.pending?.id, action.id);
  assert.equal(first.saved[0].photo?.revisit, true);
  assert.equal(first.wordIntakes.length, 0);
  const j = box.reopen();
  await t.waitFor(() => assert.equal(j.busy(), false));
  const result = await j.act(action);
  assert.equal(result.saved.length, 1);
  assert.equal(result.tutor.length, 0);
  assert.equal(result.saved[0].photo?.turns[0].imageEvidence.transcription, '本月预算');
  assert.equal(eventById(box.db, action.id)?.text, 'a sign');
  const focus = { x: .2, y: .1, width: .2, height: .6 };
  const reply = actionSchema.parse({ id: randomUUID(), type: 'photoReply', photoId: action.id, after: action.id, focus });
  await j.act(reply);
  await t.waitFor(() => assert.equal(j.busy(), false));
  await assert.rejects(j.act({ ...reply, id: randomUUID() }), /conversation has changed/);
  assert.equal(j.get().saved[0].photo?.revisit, false);
  const questions = box.calls.filter(c => c.trigger === 'photoExplore');
  assert.equal(questions.length, 2);
  assert.deepEqual(questions[1].image, box.jpeg);
  assert.deepEqual(questions[1].focus, focus);
  assert.equal(questions[1].message, '');
  assert.equal(questions[1].tutorHistory[0].text, 'a sign');
  assert.equal(eventById(box.db, reply.id)?.kind, 'capture');
  assert.equal(j.get().wordIntakes.length, 0);
  const link = { id: randomUUID(), type: 'photoLink' as const, photoId: action.id, turnId: reply.id, linked: true };
  const saved = await j.act(link);
  const turn = saved.saved[0].photo!.turns[1];
  assert.equal(turn.linked, true);
  assert.deepEqual(turn.focus, focus);
  assert.equal(saved.saved.find(s => s.id === turn.wordId)?.title, '预算');
  assert.equal(saved.wordIntakes[0].intent, 'save');
  assert.equal(saved.tutor.length, 0);
  const reopened = box.reopen();
  assert.deepEqual((await reopened.act(link)).saved[0].photo!.turns[1], turn);
  const removed = await reopened.act({ ...link, id: randomUUID(), linked: false });
  assert.equal(removed.saved[0].photo!.turns[1].linked, false);
  assert.equal(removed.saved.length, 2);
  assert.equal((await reopened.act({ ...link, id: randomUUID() })).wordIntakes.length, 1);
});

test('a missing image during background exploration leaves the original saved and retryable', async t => {
  const box = imageFixture(t);
  const action = actionSchema.parse({ ...capture(''), captureKind: 'photo', photoPath: 'explore', attachmentId: box.attachmentId });
  assert.equal(actionSchema.safeParse({ ...action, captureIntent: 'keep' }).success, false);
  assert.equal(actionSchema.safeParse({ ...action, attachmentId: undefined }).success, false);
  const saved = await box.journal.act(action);
  assert.equal(saved.captureResult?.kind, 'kept');
  rmSync(join(box.path + '.attachments', box.attachmentId + '.jpg'));
  await t.waitFor(() => assert.equal(box.journal.busy(), false));
  assert.equal(box.journal.get().saved[0].photo?.failed?.id, action.id);
  saveAttachment(box.path, box.jpeg);
  const retry = { id: randomUUID(), type: 'retryPhoto' as const, photoId: action.id, requestId: action.id };
  await box.journal.act(retry);
  await t.waitFor(() => assert.equal(box.journal.busy(), false));
  assert.equal(box.journal.get().saved[0].photo?.turns[0].id, retry.id);
  await assert.rejects(box.journal.act({ ...retry, id: randomUUID() }), /already been retried/);
});
