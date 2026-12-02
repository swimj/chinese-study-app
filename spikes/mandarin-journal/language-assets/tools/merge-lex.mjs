import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetRoot, cacheRoot } from './paths.mjs';

const read = path => readFileSync(join(cacheRoot, path), 'utf8');
const sha = data => createHash('sha256').update(data).digest('hex');
const compare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const manifest = JSON.parse(read('shards/lex/manifest.json'));
const projection = read('sources/headwords.tsv');
assert.equal(sha(projection), manifest.source.headwordsSha256);
assert.equal(sha(read('sources/exclusions.tsv')), manifest.source.exclusionsSha256);
assert.equal(sha(readFileSync(join(assetRoot, 'briefs/lex-band-v1.md'))), manifest.promptSha256);
const priorityPrompt = sha(readFileSync(join(assetRoot, 'briefs/a-priority-v1.md')));
const cutSizes = [20000, 30000, 40000];
const priorities = ['high', 'normal', 'low'];
const decisions = new Map();
const expected = new Set(manifest.shards.map(s => s.id));
const acceptedDir = 'shards/lex/accepted';
const accepted = readdirSync(join(cacheRoot, acceptedDir)).filter(id => /^\d+$/.test(id));
assert(accepted.every(id => expected.has(id)), 'Unexpected accepted shard');
const present = new Set(accepted);
const missing = manifest.shards.filter(s => !present.has(s.id));
const verify = process.argv[2] === '--verify-partial';
assert(verify || !missing.length, missing.length + ' unaccepted shards prevent cut selection');
const reverse = process.argv.includes('--reverse');
const sources = projection.trimEnd().split('\n').slice(1).map(line => line.split('\t'));
const traditional = new Set(sources.map(s => s[1]));
const simplified = new Set(sources.map(s => s[2]));
const script = form => traditional.has(form) && simplified.has(form) ? 'shared' :
  traditional.has(form) ? 'traditional' : 'simplified';

for (const shard of (reverse ? [...manifest.shards].reverse() : manifest.shards)) {
  const path = acceptedDir + '/' + shard.id;
  if (!present.has(shard.id)) continue;
  assert(existsSync(join(cacheRoot,path)), 'Accepted ledger changed during verification. Retry the snapshot.');
  const receipt = JSON.parse(read(path + '/receipt.json'));
  const input = read('shards/lex/inputs/' + shard.id + '.tsv');
  const compact = read(path + '/compact.txt');
  const data = read(path + '/rows.jsonl');
  assert.equal(sha(input), shard.sha256);
  assert.equal(receipt.inputSha256, shard.sha256);
  assert.equal(receipt.promptSha256, manifest.promptSha256);
  assert.equal(receipt.compactSha256, sha(compact));
  assert.equal(receipt.outputSha256, sha(data));
  assert.equal(receipt.id, shard.id);
  assert.equal(receipt.status, 'accept');
  if (Number(shard.id) >= 225) assert.equal(receipt.priorityPromptSha256, priorityPrompt);
  assert.notEqual(receipt.reviewer, receipt.agent);
  const rows = data.trimEnd().split('\n').map(line => JSON.parse(line));
  const keys = input.trimEnd().split('\n').flatMap(line => line.split('\t').slice(1));
  assert.equal(rows.length, shard.forms);
  assert.deepEqual(rows.map(r => r.form), keys);
  assert(new Set(receipt.sample.map(r => r.form)).size >= Math.min(8, rows.length));
  const byForm = new Map(rows.map(r => [r.form, r]));
  for (const sample of receipt.sample) assert.deepEqual(byForm.get(sample.form), sample);
  for (const row of rows) {
    assert(!decisions.has(row.form), 'Duplicate owner of ' + row.form);
    assert(['A','B','C','D','X'].includes(row.band));
    assert(row.band === 'X' ? row.priority === null : priorities.includes(row.priority));
    decisions.set(row.form, {...row, sourceKey:shard.id + '/' + receipt.attempt,
      script:script(row.form), tie:sha(row.form)});
  }
}
let priorityGroups = 0;
for (let start=1;start<=224;start+=4) {
  const group='p'+String(start).padStart(4,'0');
  const dir='shards/lex/priority/'+group;
  if (!existsSync(join(cacheRoot,dir,'accepted/receipt.json'))) {
    assert(verify, 'Missing within-A priority review '+group);
    continue;
  }
  const meta=JSON.parse(read(dir+'/manifest.json'));
  if (verify && meta.inputs.some(id=>!present.has(id))) continue;
  const receipt=JSON.parse(read(dir+'/accepted/receipt.json'));
  const input=read(dir+'/inputs.tsv');
  const raw=read(dir+'/accepted/rows.jsonl');
  assert.equal(sha(raw),receipt.outputSha256);
  assert.equal(sha(read(dir+'/accepted/compact.txt')),receipt.compactSha256);
  assert.equal(sha(input),receipt.inputSha256); assert.equal(sha(input),meta.inputSha256);
  assert.equal(receipt.promptSha256,priorityPrompt);
  assert.equal(receipt.status,'accept');
  const overrides=raw.trimEnd().split('\n').map(line=>JSON.parse(line));
  const expected=[...decisions.values()].filter(r=>r.band==='A' && meta.inputs.includes(r.sourceKey.slice(0,4)));
  assert.deepEqual(overrides.map(r=>r.form).sort(compare),expected.map(r=>r.form).sort(compare));
  for(const change of overrides) {
    const row=decisions.get(change.form);
    assert.equal(row.sourceKey.slice(0,4),change.shard);
    assert(priorities.includes(change.priority));
    row.priority=change.priority;
    row.sourceKey+='+'+group+'/'+receipt.attempt;
  }
  priorityGroups++;
}
if (verify) {
  console.log(accepted.length, 'accepted shards verified;', decisions.size, 'forms;', missing.length, 'remaining;', priorityGroups, 'of 56 retrospective priority groups');
} else {
  assert.equal(decisions.size, manifest.source.eligibleForms);
  const ordered = [...decisions.values()].filter(r => r.band !== 'X').sort((a,b) =>
    compare(a.band,b.band) || priorities.indexOf(a.priority)-priorities.indexOf(b.priority) ||
    compare(a.tie,b.tie) || compare(a.form,b.form));
  const dir = join(cacheRoot, 'lex/candidates');
  mkdirSync(dir, {recursive:true});
  const cutReports = [];
  const add = (counts, key) => counts[key] = (counts[key] ?? 0) + 1;
  const sampleCuts = new Map();
  const positions = new Map();
  for (const size of cutSizes) {
    const members = ordered.slice(0,size);
    const bands = {}, scripts = {};
    for (const row of members) { add(bands, row.band); add(scripts, row.script); }
    const content = ['rank\tform\tband\tpriority\tsourceKey\tscript', ...members.map((r,i) =>
      [i+1,r.form,r.band,r.priority,r.sourceKey,r.script].join('\t'))].join('\n')+'\n';
    const filename = size+'.tsv';
    writeFileSync(join(dir,filename), content);
    const last = members.at(-1);
    cutReports.push({size,actual:members.length,file:filename,sha256:sha(content),bands,scripts,
      maximumLength:members.reduce((n,r)=>Math.max(n,[...r.form].length),0),
      last:{band:last.band,priority:last.priority,form:last.form,tie:last.tie}});
    for (const r of ordered.slice(Math.max(0,size-3),size+3)) {
      sampleCuts.set(r.form, r); positions.set(r.form, size);
    }
  }
  const bandSample = [];
  for (const band of ['A','B','C','D','X']) {
    const pool = [...decisions.values()].filter(r=>r.band===band);
    pool.sort((a,b)=>compare(sha('journal-lex-band-review-v1/'+a.form),sha('journal-lex-band-review-v1/'+b.form)));
    const picked = new Map([...sampleCuts].filter(([,r])=>r.band===band));
    for (const category of ['traditional','simplified','shared']) {
      const example = pool.find(r=>r.script===category && !picked.has(r.form));
      if(example) picked.set(example.form, example);
    }
    for (const row of pool) { if(picked.size >= 24) break; picked.set(row.form,row); }
    assert.equal(picked.size,24);
    for (const r of picked.values()) bandSample.push({form:r.form,band,priority:r.priority,reasonCode:r.reasonCode,
      sourceKey:r.sourceKey,script:r.script,nearCut:positions.get(r.form) ?? null});
  }
  writeFileSync(join(dir,'band-sample.jsonl'),bandSample.map(r=>JSON.stringify(r)).join('\n')+'\n');
  const meta={schema:1,source:manifest.source.sha256,policy:manifest.promptSha256,priorityPolicy:priorityPrompt,retrospectivePriorityGroups:priorityGroups,
    reviewedShards:accepted.length,classifications:decisions.size,eligible:ordered.length,
    cuts:cutReports,sampleSha256:sha(read('lex/candidates/band-sample.jsonl'))};
  writeFileSync(join(dir,'manifest.json'),JSON.stringify(meta,null,2)+'\n');
  console.log(JSON.stringify(cutReports,null,2));
}
