import { recordOldDeletion } from '../../test/legacy-board.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { withEncounterEvidence } from '../intake/admission.ts';
import { contrastEncounter } from './contrast-lessons.ts';
import { collectCuration } from './curation-pool.ts';
import { curationView } from './curation-view.ts';
import { actionSchema, JournalConflict, openJournal } from '../journal.ts';
import { lookupRequest } from '../intake/lookup-admission.ts';
import { catalogue } from './practice.ts';
import { recordOldReminder } from '../../test/legacy-reminders.ts';
import { events, judgments, targets } from '../storage/record.ts';
import { situations } from '../tutor/situations/index.ts';
import { demo, fixture, start } from '../../test/curation.ts';
import { seedQueued } from '../../test/queued.ts';
import { body, sandbox, settle, type Journal } from '../../test/session.ts';
import type { PracticeSelection } from './practice-selection.ts';

const cue = '他刚到。𠮷在车站等车，车站外____。';
const recall = { kind: 'recall' as const, prompt: cue, answer: '下雨了', accepted: ['下雨啦'], explanation: 'It started raining.', choices: [] };

function selection(j: Journal, text: string, quote: string, part = 'prompt'): PracticeSelection {
  const { card, session } = j.get().practice;
  const start = text.indexOf(quote);
  assert.ok(start >= 0);
  return { cardId: card!.id, visit: { sessionId: session!.id }, part, text, quote, start, end: start + quote.length };
}
const capture = (selection: PracticeSelection, note?: string) => ({ type: 'capturePractice' as const, id: randomUUID(), selection, note });

test('one occurrence survives retry, answering and reopening, with practice context and no quota or grade', async t => {
  const box = sandbox();
  t.after(box.done);
  let j = openJournal(box.path, demo);
  t.after(() => j.close());
  seedQueued(box.path, [recall]);
  await start(j);
  await settle(j);
  const before = j.get();
  const place = selection(j, cue, '车站');
  const save = actionSchema.parse(capture(place, 'At the station'));
  const state = await j.act(save);
  assert.deepEqual(state.practice, before.practice);
  assert.equal(state.practiceRevision, before.practiceRevision);
  assert.deepEqual([state.attempts, state.wordIntakes, state.tutor, state.annotationThreads], [[], [], [], []]);
  assert.equal(state.saved[0].title, '车站');
  assert.equal(state.saved[0].source, cue);
  const sentence = '𠮷在车站等车，车站外____。';
  assert.equal(state.saved[0].practice?.sentence, sentence);
  assert.deepEqual((await j.act(save)).saved, state.saved);
  assert.deepEqual((await j.act(capture(place))).saved, state.saved);
  await j.act(capture(place, 'Second note'));
  using db = new DatabaseSync(box.path, { readOnly: true });
  assert.deepEqual(targets(db), []);
  assert.deepEqual(judgments(db), []);
  const ledger = events(db);
  assert.deepEqual(ledger.map(e => [e.kind, e.surface, e.text]), [['capture', 'practice', '车站']]);
  const { input } = collectCuration(db, box.path, new Date());
  const view = curationView(input);
  assert.equal(view.candidates.length, 1);
  const [candidate] = view.candidates;
  assert.deepEqual(candidate.sources, ['practice-save']);
  assert.deepEqual(candidate.practiceSaves, [{ at: state.saved[0].savedAt, sentence, note: 'At the station\nSecond note' }]);
  assert.equal(candidate.readingSaves, undefined);
  assert.equal(candidate.target, undefined);
  assert.equal(candidate.learnerRequest, undefined);
  assert.equal(contrastEncounter(['车站', '站台'], input.candidates, ledger)?.encounter, sentence);
  const admission = withEncounterEvidence({ forms: [{ form: '车站', pinyin: '', gloss: '', example: '' }],
    sent: '车站', replies: [], explanation: '', explicit: true }, ledger, [], []);
  assert.deepEqual(admission.forms[0].encounters, { selectedInReading: false, otherIntake: false,
    selectedInPractice: { quote: '车站', cardSentence: sentence } });
  const lookupEvidence = (line: string) => lookupRequest({
    form: '车站', sentence: line, documentId: 'story', count: 2, readingCount: 1, acceptedSenseId: null,
    pinyin: 'chēzhàn', gloss: 'station', firstAt: '2026-11-10', lastAt: '2026-11-11',
  }, ledger, []).forms[0].encounters.selectedInPractice;
  assert.deepEqual(lookupEvidence('车站就在医院旁边。'), { quote: '车站', cardSentence: sentence });
  assert.equal(lookupEvidence(sentence), undefined);
  const id = randomUUID();
  const result = await j.actPractice({ type: 'answer', cardId: place.cardId, id, answer: recall.answer });
  assert.equal(result.practice.result?.correct, true);
  assert.equal(result.attempts[0].practiceVisitId, state.saved[0].practice?.visitId);
  await j.act(capture(place));
  await j.actPractice({ type: 'next', id: randomUUID(), cardId: place.cardId });
  await settle(j);
  j.close();
  j = openJournal(box.path, demo);
  const historical = { ...place, visit: { attemptId: id } };
  const again = await j.act(capture(historical));
  assert.equal(again.saved.length, 1);
  assert.equal(again.saved[0].detail, 'At the station\nSecond note');
  const start2 = cue.lastIndexOf('车站');
  await j.act(capture({ ...historical, start: start2, end: start2 + 2 }));
  const feedback = { ...historical, part: 'feedback', text: recall.answer, quote: '下雨', start: 0, end: 2 };
  const more = await j.act(capture(feedback));
  assert.equal(more.saved.length, 3);
  assert.deepEqual(more.attempts, again.attempts);
  const asked = await j.act({ id: randomUUID(), type: 'tutor', message: 'Meaning?', surface: 'practice', source: '',
    practiceSelection: historical });
  assert.deepEqual(asked.tutor.at(-1)?.reference, { kind: 'attempt', id, label: 'Practice', quote: '车站' });
  recordOldDeletion(box.path, 'saved', save.id);
  assert.equal((await j.act(save)).board.deletedPieces[0].pieceId, save.id);
  await assert.rejects(j.act(capture({ ...historical, cardId: 'wrong' })), JournalConflict);
  await assert.rejects(j.act(capture({ ...historical, visit: { attemptId: 'unknown' } })), JournalConflict);
});

test('Save and Ask verify the exact visible text, visit and safe part without exposing a solution', async t => {
  const subjects: string[] = [];
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'ask') return demo.tutor(ctx);
    subjects.push(ctx.source);
    assert.doesNotMatch(JSON.stringify([situations.ask.buildInput(ctx), ctx.lookupPractice!()]), /下雨了|下雨啦/);
    return { reply: '车站 means a station.', action: null };
  } });
  const hidden = '他说下雨啦！';
  seedQueued(db, [{ ...recall, title: recall.answer,
    teaching: [{ id: 'intro', parts: [{ kind: 'chinese', text: hidden }, { kind: 'chinese', text: '等车。' }] }] }]);
  await start(j);
  const place = selection(j, cue, '车站');
  const ask = (practiceSelection: PracticeSelection) => ({ id: randomUUID(), type: 'tutor' as const,
    surface: 'practice', message: 'What does this mean?', source: '', practiceSelection });
  for (const invalid of [
    { ...place, visit: { sessionId: 'wrong' } }, { ...place, cardId: 'other' }, { ...place, text: cue + 'extra' },
    { ...place, quote: '其他' }, { ...place, part: 'source' }, { ...place, end: 400 },
    { ...place, start: 5, quote: cue.slice(5, place.end) },
    selection(j, hidden, '说', 'teaching-0-0'), selection(j, recall.answer, '雨', 'feedback'),
  ]) {
    await assert.rejects(j.act(capture(invalid)), JournalConflict);
    await assert.rejects(j.act(ask(invalid)), JournalConflict);
  }
  assert.equal(j.get().saved.length, 0);
  const saved = await j.act(capture(selection(j, '等车。', '等车', 'teaching-0-1')));
  assert.doesNotMatch(JSON.stringify(saved.saved), /下雨了|下雨啦/);
  const asked = await j.act(ask(place));
  assert.deepEqual(subjects, ['Selected on a practice card: 车站\n𠮷在车站等车，车站外____。']);
  assert.equal(asked.tutor[0].source, subjects[0]);
  assert.equal(asked.attempts.length, 0);
  // Ask can also come from a conversation beside the unanswered card.
  await j.act({ id: randomUUID(), type: 'tutor', message: 'Which kind?', surface: 'tutor', source: '',
    messageSelection: { source: { kind: 'tutor', messageId: asked.tutor[1].id! }, start: 0, end: 2, quote: '车站' } });
  assert.equal(subjects[1], 'Selected text: 车站\nTutor: 车站 means a station.');
  await j.actPractice({ id: randomUUID(), type: 'skipExercise', cardId: place.cardId });
  await assert.rejects(j.act(capture(place)), JournalConflict);
  assert.deepEqual(j.get().saved, saved.saved);
});

test('a refresh keeps the focus protected until reveal, including selections crossing it', async t => {
  const { db, j } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'ask') return demo.tutor(ctx);
    assert.equal(ctx.source, 'Selected on a practice card: 演员\n演员____了。');
    return { reply: 'An actor.', action: null };
  } });
  const prompt = '演员分心了。';
  seedQueued(db, [{ ...recall, kind: 'refresh', prompt, answer: '分心', targets: ['分心'],
    refresher: { note: '分心 (fēnxīn) lose focus', callback: '在图书馆' },
    followUp: { ...recall, id: randomUUID(), source: '', targets: ['分心'] } }]);
  await start(j);
  const actor = selection(j, prompt, '演员');
  const saved = await j.act(capture(actor));
  assert.equal(saved.saved[0].practice?.sentence, prompt);
  await j.act({ id: randomUUID(), type: 'tutor', message: 'Meaning?', surface: 'practice', source: '', practiceSelection: actor });
  for (const quote of ['分心', '员分', '心了', prompt])
    await assert.rejects(j.act(capture(selection(j, prompt, quote))), JournalConflict);
  const callback = selection(j, '在图书馆', '图书馆', 'callback');
  await assert.rejects(j.act(capture(callback)), JournalConflict);
  await j.actPractice({ type: 'refreshChoice', id: randomUUID(), cardId: callback.cardId, choice: 'refreshed' });
  await j.act(capture(selection(j, prompt, '分心')));
  await j.act(capture(selection(j, '分心 lose focus', '分心', 'note')));
  assert.equal((await j.act(capture(callback))).saved.length, 4);
});

test('meaning choices and recognition open their Chinese text only on answer or reveal', async t => {
  const { j, db } = fixture(t, demo);
  const choice = catalogue.find(c => c.id === 'step-out')!;
  const readCheck = { form: '铺好', context: '师傅把地毯铺好。', meaning: 'Spread out neatly.' };
  seedQueued(db, [choice, { kind: 'read', purpose: 'read', prompt: readCheck.form, targets: [readCheck.form],
    answer: '', choices: ['Knew it', "Didn't know"], explanation: '', readCheck }]);
  await start(j);
  const place = selection(j, choice.prompt, '出去');
  await assert.rejects(j.act(capture(place)), JournalConflict);
  await j.actPractice({ type: 'answer', cardId: choice.id, id: randomUUID(), answer: choice.answer });
  await j.act(capture(place));
  await j.actPractice({ type: 'next', cardId: choice.id, id: randomUUID() });
  assert.equal(j.get().practice.card?.kind, 'read');
  const context = selection(j, readCheck.context, '地毯', 'context');
  await assert.rejects(j.act(capture(context)), JournalConflict);
  await j.actPractice({ type: 'reveal', cardId: context.cardId, id: randomUUID() });
  await assert.rejects(j.act(capture(selection(j, readCheck.form, readCheck.form, 'form'))), JournalConflict);
  assert.deepEqual((await j.act(capture(context))).saved.map(s => s.title), ['出去', '地毯']);
});

test('a lesson beat and an earlier reminder keep their own displayed passages', async t => {
  const { j, db, path } = fixture(t, demo);
  const text = '他们在报刊亭见面。';
  const old = recordOldReminder(db);
  db.prepare("UPDATE practice_attempts SET body=json_set(body, '$.card.reminder.context', ?) WHERE id=?").run(text, old.id);
  seedQueued(db, [recall]);
  await start(j);
  body(path, s => Object.assign(s.practice.cards[0], { kind: 'lesson', purpose: 'teach', prompt: '报刊亭', answer: '报刊亭',
    targets: ['报刊亭'], teaching: [{ id: 'scene', parts: [{ kind: 'chinese', text }] }] }));
  assert.equal(j.get().practice.card?.kind, 'lesson');
  const beat = selection(j, text, '见面', 'teaching-0-0');
  await j.act(capture(beat));
  const reminder = { ...beat, part: 'context', cardId: old.card.id, visit: { attemptId: old.id } };
  const state = await j.act(capture(reminder));
  assert.deepEqual(state.saved.map(s => s.practice?.visitId), [state.practice.session!.id, old.id]);
  assert.equal(state.attempts.length, 1);
});

test('saving an eligible prompt during grading leaves the pending answer in place', async t => {
  let started!: () => void;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const { j, db } = fixture(t, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'miss') return demo.tutor(ctx);
    started();
    await gate;
    return { reply: 'The clue calls for rain.' };
  } });
  seedQueued(db, [recall]);
  await start(j);
  const place = selection(j, cue, '车站');
  const id = randomUUID();
  const grading = j.actPractice({ type: 'answer', cardId: place.cardId, id, answer: '晴天' });
  try {
    await Promise.race([pending, grading.then(() => assert.fail('Expected feedback to be pending'))]);
    const saved = await j.act(capture(place));
    assert.equal(saved.practice.pendingRecall?.id, id);
    assert.equal(saved.attempts.length, 0);
  } finally { finish(); }
  assert.equal((await grading).attempts[0].id, id);
  assert.equal(j.get().saved[0].title, '车站');
});
