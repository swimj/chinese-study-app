// Synthetic exchanges only. No journal, storage or partner call. A live run
// makes up to six paid notice calls. Inspect the judgments beside each case.
import { chatTurns } from '../../../../src/tutor/chat-notices.ts';
import { demoTutor } from '../../../../src/practice/practice.ts';
import { CHAT_NOTICE_PROMPT, chatNotice } from '../../../../src/tutor/situations/chat-notice.ts';
import { validateTurn } from '../../../../src/tutor/situations/index.ts';
import { TUTOR_MODEL, tutorTurn } from '../../../../src/tutor/tutor.ts';

const live = process.argv.includes('--live');
if (live && !process.env.OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY to run live.');
const line = (text, respondingTo, pasted) => ({ text, context: { respondingTo, pasted } });
const passage = '昨天再下雨了。';
const cases = [
  ['repetition', 'One slip, 再 → 又', [line('上周天天下雨。'), line(passage, '那昨天呢？')]],
  ['word order', 'Teach 把…看得太绝对 or a natural equivalent', [
    line('下乡这个事情并不能看待得那么绝对。', '你觉得每个人都该去吗？')]],
  ['reach', 'Teach 分心 or 走神 without attributing an error', [
    line('我在图书馆老是 get distracted。', '在哪儿看书效率高？')]],
  ['casual', 'No points', [line('就在家呗。', '那你打算去哪儿？'), line('懒得出门了。', '怎么啦？')]],
  ['typing', 'No points for an apparent IME typo and its repair', [
    line('我跟两个同是一起去的。', '跟谁去的？'), line('同事，打错了。', '同事吗？')]],
  ['attribution', 'No points from the partner or the pasted passage', [
    line(passage + '我没看懂。', passage, [[0, passage.length]])]],
  ['English', 'Skip without a call', [line('Did it rain?', passage)]],
];

console.log(live ? TUTOR_MODEL : 'demoTutor', CHAT_NOTICE_PROMPT);
for (const [name, expected, events] of cases) {
  const ctx = { trigger: 'chatNotice', surface: 'chat', message: '', source: '', tutorHistory: [],
    saved: [], chatHistory: [], chatNotice: chatTurns(events) };
  const eligible = ctx.chatNotice.some(t => t.learner.some(l => /\p{Script=Han}/u.test(l)));
  const points = eligible ? validateTurn('chatNotice', await (live ? tutorTurn : demoTutor)(ctx), ctx) : 'skipped';
  console.log(JSON.stringify({ name, expected, input: chatNotice.buildInput(ctx), points }));
}
