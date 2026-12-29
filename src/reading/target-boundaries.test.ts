// Investigation only. Probe an unambiguous literal occurrence at each edge.
// The reader only returns an occurrence when both tap directions agree.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Dictionary } from './src/reading/reader-dictionary.ts';
import { openLanguageRelease } from './src/reading/reader-language-release.ts';
import { lookupLocal, withCatalogForms } from './src/reading/reader-match.ts';
import { skipWithoutV1 } from './test/reader-release-fixture.ts';

function cuts(dictionary: Dictionary, text: string, form: string) {
  const start = text.indexOf(form);
  if (start < 0 || start !== text.lastIndexOf(form)) return;
  const end = start + form.length;
  const tap = (i: number) => lookupLocal(dictionary, { kind: 'tap', text, start: i, end: i + 1 }).occurrence;
  const left = tap(start);
  const right = tap(end - 1);
  return {
    left: left && left.start < start ? text.slice(left.start, left.end) : null,
    right: right && right.end > end ? text.slice(right.start, right.end) : null,
  };
}

const clear = { left: null, right: null };
const text = '从外看不出来';

test('a longer known unit can expose either cut, without requiring a single dictionary word', () => {
  const lex = withCatalogForms({ byForm: new Map(), maxLength: 1, hasForm: () => false },
    ['看不出来', '全面', '升级', '认为', '王小明', '顺手', '关灯']);
  assert.deepEqual(cuts(lex, text, '从外看'), { left: null, right: '看不出来' });
  assert.deepEqual(cuts(lex, text, '不出来'), { left: '看不出来', right: null });
  assert.deepEqual(cuts(lex, text, '看不出来'), clear);
  assert.deepEqual(cuts(lex, '系统全面升级了', '全面升级'), clear);
  assert.deepEqual(cuts(lex, '它被认为是珍品', '被认为是'), clear);
  assert.deepEqual(cuts(lex, '王小明到了', '王小明'), clear);
  assert.equal(lex.hasForm('顺手关灯'), false);
  assert.deepEqual(cuts(lex, '出门请顺手关灯', '顺手关灯'), clear);
  assert.equal(cuts(lex, '别把这件事看得太绝对', '把…看得太绝对'), undefined);
});

test('reader v1 misses the motivating cut and flags valid components of a name', { skip: skipWithoutV1 }, t => {
  const release = openLanguageRelease('v1');
  t.after(() => release.close());
  const lex = release.generated!.dictionary;
  assert.equal(lex.hasForm('看不出来'), false);
  assert.deepEqual(cuts(lex, text, '从外看'), clear);
  assert.deepEqual(cuts(lex, text, '看不出来'), clear);
  assert.deepEqual(cuts(lex, '北京大学开学了', '北京'), { left: null, right: '北京大学' });
  assert.deepEqual(cuts(lex, '北京大学开学了', '大学'), { left: '北京大学', right: null });
});
