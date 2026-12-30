import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { savedRows, savedDetails } from './setup/history.mjs';
import { journal, eventually } from './setup/journal.mjs';
import { interrupted, unavailable } from './setup/models.mjs';
import { read, send, texts } from './conversation.mjs';

const postcard = await readFile(new URL('../test/river-postcard.jpg', import.meta.url));
const focus = { x: 0.1, y: 0.2, width: 0.5, height: 0.25 };
const tutor = { type: 'tutor', surface: 'home', source: '' };

async function upload(app, body = postcard, status = 200) {
  const response = await app.request('/api/attachments', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body });
  assert.equal(response.status, status);
  return (await response.json()).attachmentId;
}

async function reopen(app, piece) {
  assert.deepEqual(piece.focus, focus);
  const image = await app.request('/api/attachments/' + piece.attachmentId);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), postcard);
}

test('Just keep it preserves a line and a focused screenshot once, without asking Tutor', async t => {
  const app = await journal(t);
  const line = { type: 'capture', id: crypto.randomUUID(), captureIntent: 'keep', captureKind: 'phrase',
    text: '总算赶上了。', context: 'A friend at the platform' };
  const saved = await app.act(line);
  assert.equal(saved.captureResult.kind, 'kept');
  const [kept] = await savedDetails(app, saved);
  assert.equal(kept.title, line.text);
  assert.equal(kept.context, line.context);
  await upload(app, postcard.subarray(0, 32), 400);
  const attachmentId = await upload(app);
  const photo = { type: 'capture', id: crypto.randomUUID(), captureKind: 'photo',
    attachmentId, focus, text: 'Window by the river', captureIntent: 'keep' };
  for (const receipt of await Promise.all([app.act(photo), app.act(photo)])) {
    assert.equal(receipt.captureResult.kind, 'kept');
    assert.equal(savedRows(receipt).length, 2);
  }
  await app.restart();
  assert.deepEqual(await app.json('/api/history?committed=' + photo.id), { committed: true });
  assert.deepEqual(await app.json('/api/history?committed=' + crypto.randomUUID()), { committed: false });
  const reopened = await app.state();
  const restored = await savedDetails(app, reopened);
  assert.equal(restored.length, 2);
  assert.equal(restored.find(p => p.id === kept.id).context, line.context);
  const original = restored.find(p => p.title === photo.text);
  assert.equal(original.attachmentId, attachmentId);
  await reopen(app, original);
  assert.equal((await app.act(photo)).captureResult.kind, 'kept');
  await app.act({ ...photo, text: 'Replace it' }, 409);
  const state = await app.state();
  const { tutor, wordIntakes } = state;
  const pieces = await savedDetails(app, state);
  assert.deepEqual(tutor, []);
  assert.deepEqual(wordIntakes, []);
  assert.equal(pieces.length, 2);
  assert.equal(pieces.find(p => p.id === kept.id).title, line.text);
  assert.equal(pieces.find(p => p.id === original.id).title, photo.text);
});

test('a question about a photo can wait in Tutor and still refer to the selected region', async t => {
  const question = 'Which part should I explain?';
  const reply = '河边 means by the river.';
  const imageEvidence = { description: 'A postcard by a river', transcription: '河边' };
  const app = await journal(t, {
    capture: ({ clarification }) => ({ capture: clarification
      ? { kind: 'tutor', imageEvidence } : { kind: 'clarify', question, imageEvidence } }),
    tutor: { reply, action: null },
  });
  const original = { type: 'capture', captureKind: 'anything', id: crypto.randomUUID(), text: 'From a riverside walk',
    context: 'Suzhou', attachmentId: await upload(app), focus };
  const initial = await app.act(original);
  assert.equal(initial.captureResult.kind, 'tutor');
  assert.equal(initial.tutor.at(-1).text, question);
  assert.equal(initial.tutor.at(-1).captureQuestionId, original.id);
  await app.restart();
  const { tutor: history } = await app.state();
  await reopen(app, history.find(turn => turn.id === original.id));
  const clarify = { ...tutor, id: crypto.randomUUID(), message: 'What is the phrase inside my selection?',
    captureQuestionId: history.at(-1).captureQuestionId, expectedLastTurnId: history.at(-1).id };
  const resolved = await app.act(clarify);
  assert.equal(resolved.tutor.find(turn => turn.id === history.at(-1).id).captureResolved, true);
  assert.deepEqual(texts(resolved.tutor), [original.text, question, clarify.message, reply]);
  assert.equal(savedRows(resolved).length, 0);
  assert.equal(app.calls('capture').length, 2);
  const classified = app.calls('capture')[1].input;
  assert.equal(classified.clarification.text, original.text);
  assert.equal(classified.clarification.question, question);
  const [answer] = app.calls('tutor');
  for (const call of [...app.calls('capture'), answer]) {
    assert.deepEqual(call.images, ['data:image/jpeg;base64,' + postcard.toString('base64')]);
    assert.deepEqual(call.input.focus, focus);
    assert.equal(call.input.source, original.context);
  }
  assert.equal(answer.input.message, clarify.message);
  assert.equal(answer.input.captureClarification.text, original.text);
  await app.act({ ...clarify, id: crypto.randomUUID(), expectedLastTurnId: resolved.tutor.at(-1).id }, 409);
  assert.deepEqual(texts((await app.state()).tutor), texts(resolved.tutor));
});

test('Tutor can lose the reply to a follow-up without losing the promised note or saving it twice', async t => {
  const question = 'What does 总算 mean in 总算到家了？';
  const explanation = 'It conveys relief after a wait.';
  const followUp = 'Keep that nuance in a note.';
  const note = { kind: 'note', title: '总算', detail: 'Relief after waiting to get home.' };
  const saving = Promise.withResolvers();
  const app = await journal(t, { tutor: ({ message }) => message === question
    ? { reply: explanation, action: null } : saving.promise });
  const first = await app.act({ type: 'capture', captureKind: 'question', text: question });
  assert.deepEqual(texts(first.tutor), [question, explanation]);
  assert.equal(savedRows(first).length, 0);
  assert.equal(app.calls('tutor')[0].input.message, question);
  await app.restart();
  const action = { ...tutor, message: followUp, id: crypto.randomUUID(), expectedLastTurnId: first.tutor.at(-1).id };
  const response = await send(app, action);
  await eventually('Tutor to start answering', () => app.calls('tutor')[1]);
  await response.body.cancel();
  const confirmation = 'I saved that note.';
  saving.resolve({ reply: confirmation, action: note });
  const after = await eventually('saved note after disconnect', async () => {
    const state = await app.state();
    return savedRows(state).some(row => row.text === note.title) && state;
  });
  assert.deepEqual(texts(after.tutor), [question, explanation, followUp, confirmation]);
  await app.restart();
  const reopened = await app.state();
  assert.equal(savedRows(reopened).length, 1);
  assert.equal(savedRows(reopened)[0].key, savedRows(after)[0].key);
  assert.deepEqual(texts(reopened.tutor), texts(after.tutor));
  const retry = await read(await send(app, action));
  assert.equal(retry.draft, '');
  assert.deepEqual(texts(retry.state.tutor), texts(after.tutor));
  assert.equal(savedRows(retry.state).length, 1);
  assert.equal((await savedDetails(app, retry.state))[0].detail, note.detail);
  assert.equal(savedRows(retry.state)[0].key, savedRows(after)[0].key);
  await read(await send(app, { ...action, id: crypto.randomUUID(), message: 'Old draft' }), 409);
  assert.deepEqual(texts((await app.state()).tutor), texts(after.tutor));
  assert.equal(app.calls('tutor').length, 2);
  const { input } = app.calls('tutor')[1];
  assert.equal(input.message, followUp);
  assert.deepEqual(texts(input.recentTutorTurns), [question, explanation]);
});

test('an unfinished Tutor stream leaves no half-turn or note and can be retried', async t => {
  const action = { ...tutor, id: crypto.randomUUID(), message: 'Save my note about 江南.', expectedLastTurnId: null };
  const note = { kind: 'note', title: '江南', detail: 'Read more about the region.' };
  let failed = false;
  const app = await journal(t, { tutor() {
    if (failed) return { reply: 'Saved.', action: note };
    failed = true;
    return interrupted({ reply: 'Saving…', action: note });
  } });
  const partial = await read(await send(app, action), 502);
  assert.equal(partial.draft, 'Saving…');
  const before = await app.state();
  assert.equal(before.tutor.length, 0);
  assert.equal(savedRows(before).length, 0);
  const retry = await read(await send(app, action));
  assert.equal(retry.draft, 'Saved.');
  assert.deepEqual(texts(retry.state.tutor), [action.message, 'Saved.']);
  assert.equal(savedRows(retry.state).length, 1);
  assert.equal(savedRows(retry.state)[0].text, note.title);
});

test('retry a failed word explanation and keep it even when the tutor declines practice', async t => {
  const title = '氍毹';
  const context = '剧院里铺着一块氍毹。';
  const explanation = 'A carpet on a traditional stage.';
  const request = { type: 'capture', id: crypto.randomUUID(), captureKind: 'word', text: title, context };
  let failed = false;
  const app = await journal(t, {
    wordDecision() {
      if (!failed) {
        failed = true;
        return unavailable;
      }
      return { wordDecision: { kind: 'ready', explanation, saveRequested: true, words: [
        { title, pinyin: 'qú shū', meaning: 'stage carpet', example: context,
          translation: 'There is a carpet in the theatre.', reuseId: null, sense: 'occurrence', alternative: null },
      ] } };
    },
    admission: { admission: { decisions: [{ form: title, admit: false, reason: 'Specialist vocabulary.' }] } },
  });
  await app.act(request);
  await eventually('retry offered', async () => (await app.state()).wordIntakes[0].status === 'failed');
  await app.restart();
  const pending = await app.act(request);
  assert.equal(savedRows(pending).length, 0);
  assert.equal(pending.wordIntakes[0].text, title);
  assert.ok(pending.wordIntakes[0].error);
  const retry = { type: 'retryWord', id: crypto.randomUUID(), intakeId: request.id };
  await app.act(retry);
  const query = new URLSearchParams({ progress: pending.history.revision, turns: pending.tutor.length, words: 1, watch: '0' });
  await eventually('word ready', async () => (await app.state()).wordIntakes[0].status === 'ready');
  const change = await app.json('/api/history?' + query);
  assert.equal(change.wordIntakes[0][0], 0);
  assert.equal(change.wordIntakes[0][1].status, 'ready');
  assert.equal(change.tutor.at(-1).text, explanation);
  assert.deepEqual(change.entries.map(row => row.text), [title]);
  for (const field of ['attempts', 'practice', 'saved', 'reading', 'annotationThreads']) assert.ok(!(field in change));
  await app.restart();
  const state = await app.act(retry);
  assert.equal(state.wordIntakes.length, 1);
  const pieces = await savedDetails(app, state);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].meaning, 'stage carpet');
  assert.equal(pieces[0].context, context);
  assert.equal(state.tutor.at(-1).text, explanation);
  assert.equal(app.calls('wordDecision').length, 2);
  assert.equal(app.calls('admission').length, 1);
  assert.equal((await app.act({ type: 'practice', mode: 'Daily mix' })).practice.card, null);
  await eventually('nothing to practise', async () => (await app.practice()).practice.session.availability === 'empty');
});
