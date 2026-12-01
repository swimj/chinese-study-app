// Build an occurrence-level review queue only after the lists and scores are frozen.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=name=>readFileSync(join(root,name),'utf8');
const sha=data=>createHash('sha256').update(data).digest('hex');
const tsv=text=>text.trimEnd().split('\n').slice(1).map(line=>line.split('\t'));
const jsonl=text=>text.length ? text.trimEnd().split('\n').map(line=>JSON.parse(line)) : [];
const area='lex/evaluation/';
const report=JSON.parse(read(area+'boundaries.json'));
const raw=read(area+'new-wrong-taps.jsonl');
assert.equal(sha(raw),report.newlyWrongTapsSha256);
const evidence=jsonl(raw);
const byCut=new Map(report.arms.map(arm=>[arm.cut,0]));
const classes=new Map();
for(const s of JSON.parse(read('shards/lex/manifest.json')).shards) {
  for(const r of jsonl(read('shards/lex/accepted/'+s.id+'/rows.jsonl'))) classes.set(r.form,r.band);
}
const exclusions=new Map(tsv(read('sources/exclusions.tsv')));
const cutLists=new Map(report.arms.map(arm=>{
  const data=read('lex/candidates/'+arm.cut+'.tsv');
  assert.equal(sha(data),arm.sha256);
  return [arm.cut,new Set(tsv(data).map(row=>row[1]))];
}));
const originals=read('../design/segmentation-pilot/raw.tsv');
assert.equal(sha(originals),report.hashes.raw);
const passages=new Map(tsv(originals).map(([source,record,text])=>[source+'\t'+record,text]));
const collate=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
const groups=new Map();
for(const r of evidence) {
  assert(byCut.has(r.cut));
  byCut.set(r.cut,byCut.get(r.cut)+1);
  const {source,record,goldStart,goldEnd,gold,candidate}=r;
  const key=[source,record,goldStart,goldEnd,candidate.start,candidate.end].join('\t');
  const group=groups.get(key) ?? {source,record,goldStart,goldEnd,gold,candidate,atCuts:{}};
  const membership=cutLists.get(r.cut).has(gold) ? 'in-cut' : classes.get(gold)==='X' ? 'band-X' :
    classes.has(gold) ? 'below-cut' : exclusions.has(gold) ? 'filter-'+exclusions.get(gold) : 'absent-from-source';
  const seen=group.atCuts[r.cut] ?? {taps:[],goldMembership:membership};
  assert.equal(seen.goldMembership,membership);
  assert(!seen.taps.includes(r.tap));
  seen.taps.push(r.tap);
  group.atCuts[r.cut]=seen;
  groups.set(key,group);
}
for(const a of report.arms) assert.equal(byCut.get(a.cut),a.changed-a.changedExact);
const rows=[...groups.values()].sort((a,b)=>collate(a.source,b.source)||collate(a.record,b.record)||
  a.goldStart-b.goldStart||a.goldEnd-b.goldEnd||a.candidate.start-b.candidate.start||a.candidate.end-b.candidate.end);
const result=rows.map((r,i)=>{
  const text=passages.get(r.source+'\t'+r.record);
  assert.equal(text.slice(r.goldStart,r.goldEnd),r.gold);
  assert.equal(text.slice(r.candidate.start,r.candidate.end),r.candidate.form);
  const left=Math.min(r.goldStart,r.candidate.start), right=Math.max(r.goldEnd,r.candidate.end);
  const context=[...text.slice(0,left)].slice(-10).join('')+'【'+text.slice(left,right)+'】'+[...text.slice(right)].slice(0,10).join('');
  return {id:'E'+String(i+1).padStart(4,'0'),...r,context};
});
const body=result.map(r=>JSON.stringify(r)+'\n').join('');
writeFileSync(join(root,area,'new-wrong-occurrences.jsonl'),body);
console.log(result.length,'distinct new wrong span/gold occurrence pairs; all',evidence.length,'cut/tap errors accounted for.');
