import { recordOldDeletion } from '../../test/legacy-board.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { actionSchema, JournalConflict, openJournal } from '../journal.ts';
import { demo, fixture, idle } from '../../test/curation.ts';
import { sandbox } from '../../test/session.ts';
import { withEncounterEvidence } from '../intake/admission.ts';
import { contrastEncounter } from '../practice/contrast-lessons.ts';
import { collectCuration } from '../practice/curation-pool.ts';
import { curationView } from '../practice/curation-view.ts';
import type { MessageSource } from '../reading/reader-lookup-input.ts';
import { events, judgments, targets } from '../storage/record.ts';
import { situations } from './situations/index.ts';

function select(source: MessageSource, text: string, quote: string) {
  const start = text.indexOf(quote);
  assert.ok(start >= 0);
  return { source, quote, start, end: start + quote.length };
}
const capture = (selection: ReturnType<typeof select>, note?: string) =>
  ({ type: 'captureMessage' as const, id: randomUUID(), selection, note });

test('a saved partner phrase is one expression of interest, independent of the selected thread, notes and grades', async t => {
  const reply = '出发了。𠮷在车站等车，车站外有雨。你呢？';
  const { j, db, path } = fixture(t, { ...demo, friend: async () => reply });
  const threadId = randomUUID();
  await j.act({ id: threadId, type: 'newThread', title: 'Trip', quick: true });
  await j.act({ id: randomUUID(), type: 'chat', target: 'thread', threadId, message: '在哪儿？', source: 'Trip',
    expectedLastTurnId: null });
  await idle(j);
  const before = j.get();
  assert.notEqual(before.activeThreadId, threadId);
  const turns = j.getThread(threadId)!.turns;
  const source = { kind: 'chat' as const, threadId, messageId: turns[1].id };
  const place = select(source, reply, '车站');
  const save = actionSchema.parse(capture(place, '  Train or bus? '));
  const previous = { targets: targets(db), judgments: judgments(db), events: events(db) };
  const state = await j.act(save);
  assert.deepEqual((await j.act(save)).saved, state.saved);
  assert.deepEqual((await j.act(capture(place))).saved, state.saved);
  const updated = await j.act(capture(place, 'By the river'));
  const sentence = '𠮷在车站等车，车站外有雨。';
  const note = 'Train or bus?\nBy the river';
  assert.equal(updated.saved.length, 1);
  const item = updated.saved[0];
  assert.deepEqual([item.title, item.source, item.detail], ['车站', sentence, note]);
  assert.deepEqual(item.message, { source, start: place.start, end: place.end, sentence, author: 'partner' });
  for (const key of ['tutor', 'chat', 'activeThreadId', 'practice', 'attempts', 'practiceRevision', 'wordIntakes', 'annotationThreads'] as const)
    assert.deepEqual(updated[key], before[key], key);
  assert.deepEqual(targets(db), previous.targets);
  assert.deepEqual(judgments(db), previous.judgments);
  const ledger = events(db);
  assert.deepEqual(ledger.slice(previous.events.length).map(e => [e.kind, e.surface, e.text, e.context]),
    [['capture', 'chat', '车站', { sentence, author: 'partner' }]]);
  const { input } = collectCuration(db, path, new Date());
  const view = curationView(input);
  const candidate = view.candidates.find(c => c.label === '车站')!;
  assert.deepEqual(candidate.sources, ['message-save']);
  assert.deepEqual(candidate.messageSaves, [{ at: item.savedAt, sentence, author: 'partner', note }]);
  assert.equal(candidate.observation, undefined);
  assert.equal(candidate.learnerRequest, undefined);
  assert.equal(candidate.target, undefined);
  assert.ok(!JSON.stringify(view).includes(source.messageId));
  assert.equal(contrastEncounter(['车站', '站台'], input.candidates, ledger)?.encounter, sentence);
  const encounter = withEncounterEvidence({ forms: [{ form: '车站', pinyin: '', gloss: '', example: '' }],
    sent: '车站', replies: [], explanation: '', explicit: true }, ledger, [], []).forms[0].encounters;
  assert.deepEqual(encounter.selectedInMessage, { quote: '车站', sentence, author: 'partner' });
  assert.equal(encounter.learnerChat, undefined);

  const start = reply.lastIndexOf('车站');
  const other = await j.act(capture({ ...place, start, end: start + 2 }));
  assert.equal(other.saved.length, 2);
  recordOldDeletion(path, 'saved', item.id);
  assert.equal((await j.act(save)).board.deletedPieces[0].pieceId, item.id);
  assert.deepEqual(j.getThread(threadId)!.turns, turns);
  assert.equal((await j.act(capture(place))).saved.length, 3);
  const own = await j.act(capture(select({ ...source, messageId: turns[0].id }, turns[0].text, '哪儿')));
  assert.equal(own.saved.at(-1)?.message?.author, 'learner');
  for (const invalid of [
    { ...place, source: { ...source, threadId: before.activeThreadId } },
    { ...place, source: { ...source, messageId: turns[0].id } },
    { ...place, quote: '车票' }, { ...place, end: 200 }, { ...place, start: 5, quote: reply.slice(5, place.end) },
  ]) await assert.rejects(j.act(capture(invalid)), JournalConflict);
});

test('older Tutor messages support Save and Ask with server-resolved authors, quotes and sentences after reopen', async t => {
  const box = sandbox();
  t.after(box.done);
  openJournal(box.path, demo).close();
  const turns = [{ role: 'user', text: '什么叫放学？' }, { role: 'assistant', text: '对。学生放学了。再见！' }];
  {
    using db = new DatabaseSync(box.path);
    db.prepare("UPDATE journal SET body=json_set(body,'$.tutor',json(?))").run(JSON.stringify(turns));
  }
  const subjects: string[] = [];
  const j = openJournal(box.path, { ...demo, async tutor(ctx) {
    if (ctx.trigger !== 'ask') return demo.tutor(ctx);
    const input = situations.ask.buildInput(ctx);
    subjects.push(ctx.source);
    assert.ok(JSON.stringify(input).includes('学生放学了。'));
    return { reply: 'School is out.', action: null };
  } });
  try {
    const [learner, tutor] = j.get().tutor;
    assert.equal(tutor.id, 'legacy-tutor-1');
    const source = { kind: 'tutor' as const, messageId: tutor.id! };
    const selected = select(source, tutor.text, '放学');
    const ask = (messageSelection: typeof selected) => ({ id: randomUUID(), type: 'tutor' as const, surface: 'tutor',
      message: 'What does this mean?', source: 'Untrusted context', messageSelection });
    for (const invalid of [{ ...selected, quote: '放假' }, { ...selected, source: { ...source, messageId: 'unknown' } }]) {
      await assert.rejects(j.act(ask(invalid)), JournalConflict);
      await assert.rejects(j.act(capture(invalid)), JournalConflict);
    }
    assert.equal(j.messageText(source), tutor.text);
    const selection = select({ ...source, messageId: learner.id! }, learner.text, '放学');
    await j.act(capture(selection));
    await j.act(capture(selected, 'After class'));
    await j.act(ask(selected));
    await j.act(ask(selection));
    await idle(j);
    assert.deepEqual(subjects, ['Selected text: 放学\nTutor: 学生放学了。', 'Selected text: 放学\nLearner: 什么叫放学？']);
  } finally { j.close(); }
  const again = openJournal(box.path, demo);
  try {
    const { saved, tutor } = again.get();
    assert.deepEqual(saved.map(item => item.message?.author), ['learner', 'tutor']);
    assert.equal(saved[1].message?.source.messageId, tutor[1].id);
    assert.equal(tutor.at(-1)?.text, 'School is out.');
    assert.equal(tutor.at(-2)?.source, subjects[1]);
  } finally { again.close(); }
});
