import { recordOldDeletion } from '../../test/legacy-board.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { sandbox } from '../../test/session.ts';
import { openJournal } from '../journal.ts';
import { ask } from '../tutor/situations/ask.ts';

test('a reading shares its recent questions in both directions, excluding notes and other readings', async t => {
  // Both sources can record turns in the same millisecond. Event order breaks ties.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T04:00:00Z') });
  const calls: ReturnType<typeof ask.buildInput>[] = [];
  const box = sandbox();
  t.after(box.done);
  const journal = openJournal(box.path, {
    mode: 'demo', friend: async () => assert.fail(),
    tutor: async input => {
      calls.push(ask.buildInput(input));
      return { reply: 'Reply to ' + input.message, action: null };
    },
  });
  t.after(() => journal.close());
  const ownerId = 'riverside-kiosk';
  const text = journal.readingParagraphs(ownerId)![0].text;
  const startOffset = text.indexOf('搁');
  const anchor = { surface: 'read' as const, ownerId, startId: 'opening', endId: 'opening',
    startOffset, endOffset: startOffset + 1, quote: '搁' };
  const annotationId = randomUUID();
  const bar = (message: string, referenceId = ownerId + '/key') => journal.act({
    type: 'tutor', id: randomUUID(), message, source: '', surface: 'read', referenceId,
  });
  await journal.act({ type: 'annotationPost', id: annotationId, anchor, message: 'Private note', askTutor: false });
  await bar('Where is the audience?', 'after-the-show/opening');
  await journal.act({ type: 'annotationPost', id: randomUUID(), annotationId, message: 'What does 搁 mean?', askTutor: true });
  assert.deepEqual(calls.at(-1)!.recentTutorTurns, []);
  await bar('Why mention tea?');
  const previous = calls.at(-1)!.recentTutorTurns;
  assert.ok(Array.isArray(previous));
  assert.equal(previous.length, 2);
  assert.equal(previous[0].sourceLabel, '搁');
  assert.equal(previous[0].source, '窗子开着，窗台上搁着半杯茶。');
  assert.equal(previous[1].text, 'Reply to What does 搁 mean?');
  await journal.act({ type: 'annotationPost', id: randomUUID(), annotationId, message: 'Could I use 放?', askTutor: true });
  const recent = calls.at(-1)!.recentTutorTurns;
  assert.ok(Array.isArray(recent));
  assert.deepEqual(recent.map(turn => turn.text),
    ['What does 搁 mean?', 'Reply to What does 搁 mean?', 'Why mention tea?', 'Reply to Why mention tea?']);
  assert.deepEqual(journal.get().readingQuestions[ownerId], [
    { annotationId, index: 1 }, { tutorIndex: 2 }, { annotationId, index: 3 },
  ]);
  recordOldDeletion(box.path, 'annotation', annotationId);
  await bar('What about the umbrellas?');
  const remaining = calls.at(-1)!.recentTutorTurns;
  assert.ok(Array.isArray(remaining));
  assert.deepEqual(remaining.map(turn => turn.text), ['Why mention tea?', 'Reply to Why mention tea?']);
});
