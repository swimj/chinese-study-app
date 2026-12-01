// Recount the checked-in annotations. Run from any directory and compare stdout with forms.tsv.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
function rows(file, header) {
  const lines = read(file).split('\n');
  assert.equal(lines.pop(), '', file + ' must end with LF');
  assert.equal(lines.shift(), header, file);
  return lines.map(line => line.split('\t'));
}

const raw = rows('raw.tsv', 'batch\trecord\ttext');
const segmented = rows('segmented.txt', 'batch\trecord\tunits...');
const { batches } = JSON.parse(read('batches.json'));
const totals = new Map(batches.map(({ id }) => [id, { records: 0, han: 0, tokens: 0 }]));
const records = new Set();
const counts = new Map();
const han = /^\p{Script=Han}+$/u;
const lexicalExceptions = new Set(['万一', '萬一']);
const number = /^[〇零一二两兩三四五六七八九十百千万萬亿億兆廿卅卌壹贰貳叁叄參肆伍陆陸柒捌玖拾佰仟半]+$/u;

assert.equal(segmented.length, raw.length);
for (const [index, [batch, record, ...units]] of segmented.entries()) {
  const key = batch + '\t' + record;
  assert.ok(!records.has(key) && units.length && units.every(unit => unit.length), key);
  records.add(key);
  const text = units.join('');
  assert.deepEqual([batch, record, text], raw[index], key);
  const total = totals.get(batch);
  assert.ok(total, 'Unknown batch ' + batch);
  total.records++;
  total.han += (text.match(/\p{Script=Han}/gu) ?? []).length;

  for (const unit of units) {
    if (!han.test(unit)) {
      assert.doesNotMatch(unit, /\p{Script=Han}/u, key + ' has a Han/non-Han boundary inside a unit');
      continue;
    }
    if ([...unit].length > 8) continue;
    if (number.test(unit) && !lexicalExceptions.has(unit)) continue;
    total.tokens++;
    const contributions = counts.get(unit) ?? new Map();
    contributions.set(batch, (contributions.get(batch) ?? 0) + 1);
    counts.set(unit, contributions);
  }
}

console.log('form\tcount\tbatch_counts');
const binaryOrder = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
for (const form of [...counts.keys()].sort(binaryOrder)) {
  const byBatch = counts.get(form);
  const sum = [...byBatch.values()].reduce((a, b) => a + b, 0);
  const detail = [...byBatch.keys()].sort().map(batch => batch + '=' + byBatch.get(batch));
  console.log([form, sum, detail.join(',')].join('\t'));
}
for (const [id, { records, han, tokens }] of totals) {
  assert.ok(records > 0, 'Empty batch ' + id);
  console.error(id, records, 'records,', han, 'Han characters,', tokens, 'counted tokens');
}
console.error(counts.size, 'distinct forms');
