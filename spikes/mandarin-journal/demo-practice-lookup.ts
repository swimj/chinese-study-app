import type { LookupInput } from './reader-dictionary.ts';

// Authored answers for the fixture's opening cloze and its revealed answer.
// Match only these occurrences. A generated card can use the same word differently.
const examples = [
  { text: '我＿＿在这儿等人。', span: '这儿', pinyin: 'zhèr', gloss: 'Here, in this place.',
    context: '这儿 is where the speaker is waiting. 在这儿 means “here”.' },
  { text: '只是', span: '只是', pinyin: 'zhǐshì', gloss: 'Just or merely. It can also mean “but”.',
    context: 'On its own, 只是 can express a limit (“only”) or introduce a qualification (“but”).' },
];

export function demoPracticeLookup(input: LookupInput, recheck: boolean) {
  for (const example of examples) {
    const occurrence = input.text.lastIndexOf(example.text, input.start);
    if (occurrence < 0 || (example.text === example.span && input.text !== example.text)) continue;
    const start = occurrence + example.text.indexOf(example.span);
    const end = start + example.span.length;
    if (input.start < start || input.end > end) continue;
    if (input.kind === 'selection' && (start !== input.start || end !== input.end)) continue;
    return { start, end, answer: { span: example.span, pinyin: example.pinyin, gloss: recheck ? example.context : example.gloss } };
  }
}
