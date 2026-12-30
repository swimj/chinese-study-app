import assert from 'node:assert/strict';
import test from 'node:test';
import { savedRows, savedDetails } from './setup/history.mjs';
import { journal, eventually } from './setup/journal.mjs';
import { send, texts } from './conversation.mjs';

const title = '骑车回家';
const passage = '听说要绕路，我有点发愁。没想到绕路还能看见荷花。';
const ending = '下次去公园，我还想绕路去看花。';
const paragraphs = [title, passage, ending];
const form = '绕路';
const start = passage.lastIndexOf(form);
const url = 'https://example.org/cycling';
const reading = id => '/api/reading/' + encodeURIComponent(id);

async function importText(app) {
  const request = { type: 'importReading', id: crypto.randomUUID(), url, pastedText: paragraphs.join('\n\n') };
  const { documentId } = await app.act(request);
  const doc = await app.json(reading(documentId));
  assert.deepEqual(texts(doc.paragraphs), paragraphs);
  return { request, documentId, blocks: doc.paragraphs };
}

test('an article keeps its bookmark, saved occurrence and margin discussion through another import', async t => {
  const reply = 'The detour turned out to have a benefit.';
  const app = await journal(t, { tutor: { reply, action: null } });
  const { request, documentId, blocks } = await importText(app);
  const [first, middle, last] = blocks;
  const position = paragraphId => ({ type: 'readingPosition', documentId, paragraphId });
  await app.act(position(first.id));
  await app.act(position(middle.id));
  const anchor = { surface: 'read', ownerId: documentId, startId: middle.id, endId: middle.id,
    startOffset: start, endOffset: start + form.length, quote: form };
  const save = { type: 'captureReading', id: crypto.randomUUID(), anchor, note: 'A silver lining?' };
  const captured = await app.act(save);
  const thread = captured.annotationThreads.find(item => item.anchor.ownerId === documentId);
  assert.ok(thread.capturedAt);
  assert.equal(thread.messages[0].text, save.note);
  const ask = { type: 'annotationPost', id: crypto.randomUUID(), message: 'Does 还 sound positive here?',
    askTutor: true, annotationId: thread.id };
  const [discussion] = await Promise.all([app.act(ask), app.act(position(first.id))]);
  assert.equal(discussion.annotationThreads.find(item => item.id === thread.id).messages.at(-1).text, reply);
  const { input } = app.calls('tutor')[0];
  assert.equal(input.message, ask.message);
  assert.ok(input.source.includes(passage));
  assert.ok(input.source.includes(save.note));
  assert.ok(input.source.replace(passage, '').includes(form), 'the selection should accompany the paragraph');
  const readingState = (await app.state()).reading;
  assert.equal(readingState.positions[documentId], middle.id, 'a late scroll report must not move the bookmark back');
  const finished = await app.act(position(last.id));
  assert.ok(finished.reading.finished[documentId]);
  await app.act({ ...position(middle.id), setBookmark: true });

  const replacement = '改道通知\n这条路已经恢复通车了。';
  const later = await app.act({ ...request, id: crypto.randomUUID(), pastedText: replacement });
  assert.notEqual(later.documentId, documentId);
  await app.restart();
  const reopened = await app.state();
  assert.equal(reopened.reading.positions[documentId], middle.id);
  assert.deepEqual(texts(reopened.annotationThreads.find(item => item.id === thread.id).messages), [save.note, ask.message, reply]);
  assert.equal((await app.act(request)).documentId, documentId);
  await app.act(save);
  await app.act(ask);
  const restored = await app.state();
  assert.equal(restored.reading.documents.filter(doc => doc.sourceUrl === url).length, 2);
  assert.equal(restored.reading.positions[documentId], middle.id);
  assert.equal(restored.reading.recentIds[0], documentId);
  assert.deepEqual(texts((await app.json(reading(documentId))).paragraphs), paragraphs);
  assert.equal((await app.json(reading(documentId) + '?preview=' + middle.id)).excerpt, passage);
  assert.deepEqual(texts((await app.json(reading(later.documentId))).paragraphs), replacement.split('\n'));
  const notes = restored.annotationThreads.filter(item => item.anchor.surface === 'read');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].id, thread.id);
  assert.deepEqual(notes[0].anchor, anchor);
  assert.deepEqual(texts(notes[0].messages), [save.note, ask.message, reply]);
  assert.equal(app.calls('tutor').length, 1);
});

test('a word promised by Tutor while reading survives a crash before the save finishes', async t => {
  const message = 'Save 绕路 as it is used here.';
  const reply = 'I saved 绕路 with its meaning here.';
  const detail = 'Take a detour around an obstacle.';
  const gate = Promise.withResolvers();
  const decision = { admission: { decisions: [{ form, admit: false, reason: 'Recognize it in context.' }] } };
  let interrupted = false;
  const app = await journal(t, {
    tutor: { reply, action: { kind: 'stash', title: form, detail } },
    admission() {
      if (interrupted) return decision;
      interrupted = true;
      return gate.promise;
    },
  });
  const { documentId, blocks } = await importText(app);
  const referenceId = documentId + '/' + blocks[1].id;
  const request = { type: 'tutor', id: crypto.randomUUID(), message, surface: 'read',
    referenceId, source: passage, expectedLastTurnId: null };
  const response = await send(app, request);
  await eventually('admission of the promised word to start', () => app.calls('admission').length);
  const before = await app.state();
  assert.deepEqual(texts(before.tutor), [message, reply]);
  assert.ok(app.calls('tutor')[0].input.source.includes(passage));
  await response.body.cancel();
  await app.restart();
  gate.resolve(decision);
  const saved = await eventually('word saved without resending', async () =>
    (await savedDetails(app, await app.state())).find(p => p.title === form));
  assert.equal(saved.detail, detail);
  assert.equal(saved.href, '#read/source/' + encodeURIComponent(referenceId));
  assert.ok(saved.context.includes(passage));
  const replay = await app.act(request);
  assert.deepEqual(texts(replay.tutor), [message, reply]);
  const pieces = await savedDetails(app, replay);
  assert.deepEqual(pieces.map(item => item.id), [saved.id]);
  assert.equal(app.calls('tutor').length, 1);
});

test('a contextual lookup teaches a later tap, which can be rechecked and flagged after restarts', async t => {
  const meaning = 'take a detour';
  const pinyin = 'rào lù';
  const gloss = 'go the long way around here';
  const revised = 'go out of the way to see the flowers';
  const app = await journal(t, {
    reading_lookup: input => ({ span: form, pinyin, gloss: input.kind === 'selection' ? gloss : revised, chunks: [] }),
    reader_catalog_growth: ({ candidates }) => ({ decision: candidates.length
      ? { kind: 'link', senseId: candidates[0].senseId, reason: 'Another detour.' }
      : { kind: 'add', pinyin, label: meaning, notes: [], reason: 'A reusable verb.' } }),
    decision: { type: 'noul', noul: 0.98 },
    admission: { admission: { decisions: [{ form, admit: false, reason: 'Enough to recognize it.' }] } },
  });
  const { documentId, blocks } = await importText(app);
  const lookup = body => app.json('/api/reader-lookup', body);
  const first = await lookup({ documentId, blockId: blocks[1].id, kind: 'selection', start, end: start + form.length });
  assert.equal(first.start, start);
  assert.equal(first.end, start + form.length);
  assert.equal(first.answer.span, form);
  assert.equal(first.answer.pinyin, pinyin);
  assert.equal(first.answer.gloss, gloss);
  await app.json('/api/reader-lookup/shown', { id: first.id, clientMs: 82 }, 204);
  const selected = app.calls('reading_lookup')[0].input;
  assert.equal(selected.kind, 'selection');
  assert.equal(selected.before, passage.slice(0, start));
  assert.equal(selected.focus, form);
  assert.equal(selected.after, passage.slice(start + form.length));
  await eventually('word added to the dictionary', async () =>
    (await app.json('/api/operator/activity')).catalog.learnedSenses === 1);
  const growth = app.calls('reader_catalog_growth')[0].input;
  assert.equal(growth.displayedAnswer.gloss, gloss);
  assert.equal(growth.before + growth.focus + growth.after, passage);
  assert.equal(growth.focus, form);
  await app.restart();

  const tap = ending.indexOf(form);
  const quick = await lookup({ documentId, blockId: blocks[2].id, kind: 'tap', start: tap, end: tap + 1 });
  assert.equal(quick.start, tap);
  assert.equal(quick.end, tap + form.length);
  assert.equal(quick.answer.gloss, meaning);
  assert.equal(quick.answer.pinyin, pinyin);
  assert.ok(quick.canCheckContext);
  assert.equal(app.calls('reading_lookup').length, 1);
  const { input } = app.calls('decision')[0];
  assert.ok(input.candidate.includes(meaning));
  assert.equal(input.passage.replaceAll('**', ''), ending);
  assert.ok(input.passage.includes('**' + form + '**'));
  await app.restart();
  const checked = await lookup({ previousDecisionId: quick.id });
  assert.equal(checked.answer.gloss, revised);
  assert.equal(checked.answer.span, form);
  const context = app.calls('reading_lookup')[1].input;
  assert.equal(context.kind, 'tap');
  assert.equal(context.focus, '绕');
  assert.equal(context.before + context.focus + context.after, ending);
  assert.equal(context.suggestedSpan, form);

  const flag = () => app.json('/api/reader-lookup/feedback', { id: checked.id });
  assert.ok((await flag()).flagged);
  await app.restart();
  const changes = async id => (await app.request('/operator/dictionary?view=changes&q=' + id)).text();
  const record = await changes(checked.id);
  assert.ok(record.includes(revised));
  assert.ok(record.includes(meaning));
  assert.ok(record.includes('marked wrong'));
  const original = await changes(first.id);
  assert.ok(original.includes(gloss));
  assert.ok(!original.includes('marked wrong'));
  assert.ok((await flag()).flagged);
  assert.equal((await app.json('/api/operator/activity')).catalog.learnedSenses, 1);
  assert.deepEqual(savedRows(await app.state()), [], 'a lookup alone is not an explicit save');
});

test('asking for practice in the margin produces one exercise about that passage', async t => {
  const message = 'Can I practise the difference between 绕路 and 迷路?';
  const detail = 'Distinguish taking a detour from getting lost.';
  const reply = 'I’ll bring that distinction back for practice.';
  const prompt = '我知道怎么走，但前面修路，只好____。';
  const choices = [form, '迷路'];
  const app = await journal(t, {
    tutor: { reply, action: { kind: 'practice', title: 'Two routes', detail, forms: choices } },
    exercise: { reply: '', action: { kind: 'practice', title: 'Roadworks', detail,
      exercise: { kind: 'choice', choices, prompt, answer: form, accepted: [], explanation: '绕路 is a deliberate detour. 迷路 means losing your way.' } } },
  });
  const { documentId, blocks } = await importText(app);
  const anchor = { surface: 'read', ownerId: documentId, startId: blocks[1].id, endId: blocks[1].id,
    startOffset: start, endOffset: start + form.length, quote: form };
  const request = { type: 'annotationPost', id: crypto.randomUUID(), askTutor: true, message, anchor };
  const promised = await app.act(request);
  assert.deepEqual(texts(promised.annotationThreads[0].messages), [message, reply]);
  assert.equal(promised.practice.card, null);
  await app.prepared();
  await app.restart();
  await app.act(request);
  const { input } = app.calls('exercise')[0];
  assert.equal(input.learnerRequests[0].message, message);
  assert.equal(input.learnerRequests[0].detail, detail);
  assert.ok(input.encounter.includes(passage));
  assert.deepEqual(new Set(input.compareForms), new Set(choices));
  const { practice } = await app.act({ type: 'practice', mode: 'Daily mix' });
  assert.equal(practice.card.kind, 'choice');
  assert.equal(practice.card.prompt, prompt);
  assert.deepEqual(new Set(practice.card.choices), new Set(choices));
  const answer = { type: 'answer', id: crypto.randomUUID(), cardId: practice.card.id, answer: form };
  assert.equal((await app.act(answer)).practice.result.correct, true);
  const next = await app.act({ type: 'next', cardId: practice.card.id });
  assert.equal(next.practice.card, null);
  assert.equal(next.practice.session.exercises, 1);
  await app.restart();
  const state = await app.state();
  assert.deepEqual((await app.storedAttempts()).map(a => a.id), [answer.id]);
  assert.equal(state.attempts[0].answer, form);
  assert.deepEqual(texts(state.annotationThreads[0].messages), [message, reply]);
  assert.equal(app.calls('tutor').length, 1);
  assert.equal(app.calls('exercise').length, 1);
});
