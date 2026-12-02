import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { assetRoot, cacheRoot } from './paths.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const compare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const pinned = '3532048c5c434b1be952b327082d71e1957099db8e6d6e531722643f75fd308b';
const [source, ...extra] = process.argv.slice(2);
assert(source && !extra.length, 'Usage: node project-lex.mjs /path/to/cedict_ts.u8');
const bytes = readFileSync(source);
assert.equal(sha(bytes), pinned, 'Expected the 2026-11-14 CC-CEDICT v1 snapshot');
const numbers = /^[〇零一二两兩三四五六七八九十百千万萬亿億兆廿卅卌壹贰貳叁叄參肆伍陆陸柒捌玖拾佰仟半]+$/u;
const rows = ['line\ttraditional\tsimplified'];
const forms = new Set();
for (const [i, line] of bytes.toString('utf8').split(/\r?\n/).entries()) {
  if (!line || line.startsWith('#')) continue;
  const pair = /^(\S+)\s+(\S+)\s/u.exec(line);
  assert(pair, 'Malformed headword pair at line ' + (i + 1));
  rows.push([i + 1, pair[1], pair[2]].join('\t'));
  forms.add(pair[1]); forms.add(pair[2]);
}
const excluded = ['form\treason'];
const eligible = [];
for (const form of [...forms].sort(compare)) {
  const reason = !/^\p{Script=Han}+$/u.test(form) ? 'non-han' :
    [...form].length > 8 ? 'over-eight' :
    numbers.test(form) && !['万一','萬一'].includes(form) ? 'numeral' : null;
  if (reason) excluded.push(form + '\t' + reason);
  else eligible.push({ form, key: sha('lex/all/' + form) });
}
eligible.sort((a, b) => compare(a.key, b.key) || compare(a.form, b.form));
assert.equal(rows.length - 1, 125413);
assert.equal(eligible.length, 196725);
const write = (path, data) => { writeFileSync(join(cacheRoot, path), data); return sha(data); };
mkdirSync(join(cacheRoot, 'sources'), { recursive: true });
const projection = write('sources/headwords.tsv', rows.join('\n') + '\n');
const exclusions = write('sources/exclusions.tsv', excluded.join('\n') + '\n');
mkdirSync(join(cacheRoot, 'shards/lex/inputs'), { recursive: true });
const shards = [];
for (let i = 0; i < eligible.length; i += 256) {
  const forms = eligible.slice(i, i + 256).map(e => e.form);
  const blocks = [];
  for (let j = 0; j < forms.length; j += 16) blocks.push([j + 1, ...forms.slice(j, j + 16)].join('\t'));
  const id = String(shards.length + 1).padStart(4, '0');
  const digest = write('shards/lex/inputs/' + id + '.tsv', blocks.join('\n') + '\n');
  shards.push({ id, forms: forms.length, sha256: digest });
}
const prompt = sha(readFileSync(join(assetRoot, 'briefs/lex-band-v1.md')));
const manifest = { schema: 1, guidelines: 'lex-band-v1', promptSha256: prompt,
  source: { publication: '2026-11-14T02:25:17Z', sha256: pinned,
    publisher: 'MDBG', credit: 'CC-CEDICT contributors',
    url: 'https://www.mdbg.net/chinese/dictionary?page=cc-cedict',
    license: 'https://creativecommons.org/licenses/by-sa/4.0/',
    changes: 'Traditional and simplified headword fields only, exact-form deduplication, Han/length/numeral filters, deterministic shard ordering.',
    records: rows.length - 1, uniqueForms: forms.size, eligibleForms: eligible.length,
    headwordsSha256: projection, exclusionsSha256: exclusions }, shards };
write('shards/lex/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(manifest.source.records, 'records;', eligible.length, 'eligible forms;', shards.length, 'shards');
