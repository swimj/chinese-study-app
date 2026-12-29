// Run in a separate process to build a journal from before the pause.
import './enable-open-writing.ts';
import assert from 'node:assert/strict';
import { openJournal } from '../src/journal.ts';
import { demo, idle, start } from './curation.ts';
import { scriptedQueued, seedQueued } from './queued.ts';

const path = process.argv[2];
const j = openJournal(path, demo);
try {
  await j.act({ id: 'read', type: 'readingPosition', documentId: 'riverside-kiosk', paragraphId: 'umbrellas' });
  await j.curate();
  const tasks = ['窗台上搁着半杯茶', '没带伞就拿一把', 'asking permission'];
  seedQueued(path, tasks.map(topic => scriptedQueued(topic)));
  let state = await start(j);
  const replies = ['那半杯茶让我觉得刚有人回来过。', '下雨了就拿一把伞吧，哪天路过再还就行。', '我可不可以先用英文说吗？'];
  for (const [i, answer] of replies.entries()) {
    const cardId = state.practice.card!.id;
    assert.equal(state.practice.card!.kind, 'open');
    state = await j.act({ id: 'answer-' + i, type: 'answer', cardId, answer });
    assert.equal(state.practice.result?.landed, true);
    if (!i) await j.act({ id: 'topic', type: 'lessOfThisTopic', attemptId: 'answer-0' });
    if (i < 2) state = await j.act({ id: 'next-' + i, type: 'next', cardId });
  }
  await idle(j);
} finally { j.close(); }
