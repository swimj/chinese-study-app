import assert from 'node:assert/strict';
import test from 'node:test';
import { chatMessage, editPastes, restoreChatDraft } from '../../public/chat-drafts.js';

test('only pasted spans survive edits, trimming and recovery of an unsent chat', () => {
  const ui = { chatPastes: {}, chatDrafts: {} };
  const write = (id, value, ranges) => {
    ui.chatDrafts[id] = value;
    ui.chatPastes[id] = ranges;
  };
  function input(value, selectionEnd, inputType = 'insertText') {
    const event = { inputType, target: { selectionEnd } };
    write('a', value, editPastes(ui, 'a', value, event));
  }
  const draft = () => chatMessage(ui, 'a', ui.chatDrafts.a);
  input('  同事', 4);
  input('  同事同事', 4, 'insertFromPaste');
  assert.deepEqual(draft(), { message: '同事同事', pasted: [[0, 2]] });
  input('  📖同事同事', 4);
  input('  📖同一事同事', 6);
  input('  📖同一事同事。 ', 10);
  assert.deepEqual(draft(), { message: '📖同一事同事。', pasted: [[2, 3], [4, 5]] });
  const sent = draft();
  write('a', '', []);
  input('雨', 1, 'insertFromDrop');
  restoreChatDraft(ui, 'a', sent, write);
  assert.deepEqual(draft(), { message: '📖同一事同事。\n雨', pasted: [[2, 3], [4, 5], [9, 10]] });
  input('今天', 2, 'insertReplacementText');
  assert.deepEqual(draft(), { message: '今天' });
});
