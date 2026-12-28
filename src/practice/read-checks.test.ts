import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { LookupEncounter } from '../reading/lookup-encounters.ts';
import { readCheckCandidates } from './read-checks.ts';
import { appendEvent, createRecordTables, upsertTarget } from '../storage/record.ts';

const at = '2026-11-11T15:00:00.000Z';
const zone = 'America/New_York';

function record(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  createRecordTables(db);
  t.after(() => db.close());
  return db;
}
function encounter(form: string, changes: Partial<LookupEncounter> = {}): LookupEncounter {
  return { form, gloss: 'a meaning', pinyin: '', sentence: '我还记得' + form + '。', count: 2, readingCount: 2,
    firstAt: at, lastAt: at, acceptedSenseId: null, documentId: 'story', ...changes };
}

test('independent lookup sources qualify per sense, with the latest eligible encounter supplying the whole card', t => {
  const db = record(t);
  const lookups = [
    encounter('行', { readingCount: 1, count: 9, acceptedSenseId: 'okay' }),
    encounter('行', { readingCount: 1, acceptedSenseId: 'walk' }),
    encounter('行', { lastAt: '2026-11-03T18:00:00.000Z', acceptedSenseId: 'okay', pinyin: 'xíng' }),
    encounter('行', { readingCount: 1, practiceCardCount: 1, acceptedSenseId: 'profession', pinyin: 'háng',
      sentence: '在这行，经验很重要。', gloss: 'line of work' }),
    encounter('搁', { readingCount: 0, practiceCardCount: 2, sentence: '搁 (gē): set something down.' }),
    encounter('师傅', { readingCount: 1, count: 5 }),
    encounter('摆', { gloss: '  ' }),
  ];
  assert.deepEqual(readCheckCandidates(db, lookups, new Date(at), zone, () => undefined), [
    { form: '行', pinyin: 'háng', meaning: 'line of work', context: '在这行，经验很重要。' },
    { form: '搁', meaning: 'a meaning' },
  ]);
});

test('a mixed-script encounter can supply the cue while inline answers stay hidden', t => {
  const db = record(t);
  const lookups = [
    encounter('报备', { pinyin: 'bàobèi', gloss: 'check in', sentence: '我们用 Zoom 向总部报备。' }),
    encounter('申请', { pinyin: 'shēnqǐng', sentence: '申请的读音是 shen1 qing3。' }),
    encounter('交代', { gloss: 'give an account.', sentence: '这里用交代来表示 give an account。' }),
    encounter('烘托', { sentence: '灯光烘托 (sets off) 了舞台气氛。' }),
  ];
  const cards = readCheckCandidates(db, lookups, new Date(at), zone, () => undefined);
  assert.deepEqual(cards.map(c => c.context), ['我们用 Zoom 向总部报备。', undefined, undefined, undefined]);
});

test('recent lessons retain their taught sense, prefer a saved encounter and use the word alone without a sentence', t => {
  const db = record(t);
  const saved = { meaning: 'check in', pinyin: 'bàobèi', context: '先打电话。该向谁报备？' };
  function teach(id: string, form: string, taught: string, context: Record<string, unknown> = {}) {
    appendEvent(db, { id, kind: 'lesson', at: taught, text: '', context, targets: [form], surface: 'practice' });
  }
  upsertTarget(db, { form: '行', gloss: 'okay', pinyin: 'xíng', at, origin: 'saved' });
  upsertTarget(db, { form: '值得', gloss: 'worth doing', at, origin: 'saved' });
  upsertTarget(db, { form: '箱子', gloss: 'box', at, origin: 'saved' });
  teach('old', '箱子', '2026-10-29T03:59:59.000Z'); // October 28 in New York
  teach('word', '值得', '2026-10-29T04:00:00.000Z', { sentences: ['先看看。', '值得'] });
  teach('saved', '报备', '2026-11-10T18:00:00.000Z', { savedWordId: 'save', sentences: ['他们每天报备一次。'] });
  teach('lookup', '行', at, { readingSense: { pinyin: 'háng', gloss: 'profession', sentence: '她在这行干了十年。' } });
  assert.deepEqual(readCheckCandidates(db, [], new Date(at), zone, (_form, id) => id === 'save' ? saved : undefined), [
    { form: '行', meaning: 'profession', pinyin: 'háng', context: '她在这行干了十年。' },
    { form: '报备', ...saved, context: '该向谁报备？' },
    { form: '值得', meaning: 'worth doing' },
  ]);
});

test('repeated spellings highlight the encountered sense on lookup and lesson cards', t => {
  const db = record(t);
  const sentence = '🙂这行能行吗？';
  const sense = { acceptedSenseId: 'okay', sentence, gloss: 'okay', pinyin: 'xíng', contextStart: sentence.lastIndexOf('行') };
  const expected = { form: '行', meaning: sense.gloss, pinyin: sense.pinyin, context: sentence, contextStart: sense.contextStart };
  const check = (lookups: LookupEncounter[] = []) => readCheckCandidates(db, lookups, new Date(at), zone, () => undefined);
  assert.deepEqual(check([encounter('行', sense)]), [expected]);
  function teach(id: string, readingSense: Omit<typeof sense, 'contextStart'> & { contextStart?: number }) {
    appendEvent(db, { id, kind: 'lesson', at, text: '', context: { readingSense }, targets: ['行'], surface: 'practice' });
  }
  const { contextStart: _missing, ...legacy } = sense;
  teach('legacy', legacy);
  assert.deepEqual(check(), [{ form: '行', meaning: sense.gloss, pinyin: sense.pinyin }]);
  teach('recent', sense);
  assert.deepEqual(check(), [expected]);
});

test('a newer lesson can use the earlier encounter of its sense without borrowing another sense', t => {
  const db = record(t);
  const sense = { acceptedSenseId: 'line-of-work', pinyin: 'háng', sentence: '行', gloss: 'profession' };
  appendEvent(db, { id: 'lesson', kind: 'lesson', at, text: '', context: { readingSense: sense },
    targets: ['行'], surface: 'practice' });
  const earlier = { lastAt: '2026-11-10T12:00:00.000Z', sentence: '她在这行干了十年。' };
  const checked = (id: string) => readCheckCandidates(db, [encounter('行', { ...sense, ...earlier, acceptedSenseId: id })],
    new Date(at), zone, () => undefined)[0];
  assert.equal(checked('line-of-work').context, earlier.sentence);
  assert.equal(checked('different-id').context, undefined);
});

test('a known judgment cools the spelling until the seventh local day unless flagged', t => {
  const db = record(t);
  const form = '一群';
  const checked = '2026-11-01T03:30:00.000Z'; // October 31 in New York before the DST change
  function available(iso: string) {
    return readCheckCandidates(db, [encounter(form, { lastAt: checked })], new Date(iso), zone, () => undefined).length;
  }
  appendEvent(db, { id: 'read', kind: 'answer', surface: 'practice', at: checked, targets: [form], text: 'Knew it',
    context: { kind: 'read', recognition: 'known' } });
  assert.equal(available('2026-11-07T04:59:59.000Z'), 0);
  assert.equal(available('2026-11-07T05:00:00.000Z'), 1);
  appendEvent(db, { id: 'flag', kind: 'flag', surface: 'practice', at: checked, text: '', ref: 'read' });
  appendEvent(db, { id: 'another', kind: 'answer', surface: 'practice', at: checked, targets: [form], text: "Didn't know",
    context: { kind: 'read', recognition: 'not_known' } });
  assert.equal(available('2026-11-02T15:00:00.000Z'), 1);
});
