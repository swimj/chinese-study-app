// Once scored, review every distinct wrong boundary in context. The archived official scores are immutable.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir=fileURLToPath(new URL('../lex/evaluation/',import.meta.url));
const body=readFileSync(join(dir,'new-wrong-occurrences.jsonl'),'utf8');
const entries=body.trimEnd() ? body.trimEnd().split('\n') : [];
const sha=value=>createHash('sha256').update(value).digest('hex');
const groups=new Map();
const out=join(dir,'occurrence-reviews');
for(let i=0;i<entries.length;i+=24) {
  const id='R'+String(groups.size+1).padStart(3,'0');
  const lines=entries.slice(i,i+24);
  groups.set(id,{digest:sha(lines.join('\n')+'\n'),rows:lines.map(line=>JSON.parse(line))});
}
const [cmd,id,reviewer,possibleAlternates,...notes]=process.argv.slice(2);
if(cmd==='groups') {
  console.log(groups.size,'groups;',entries.length,'distinct affected occurrences');
  console.log([...groups.keys()].join(' '));
} else if(cmd==='verify') {
  const files=existsSync(out)?readdirSync(out).sort():[];
  assert.deepEqual(files,[...groups.keys()].map(group=>group+'.json'));
  let reviewed=0;
  for(const [key,{digest,rows}] of groups) {
    const saved=JSON.parse(readFileSync(join(out,key+'.json'),'utf8'));
    assert.equal(saved.group,key);assert.equal(saved.inputSha256,digest);
    assert.deepEqual(saved.ids,rows.map(r=>r.id));
    assert(saved.note && saved.reviewer && saved.reviewedAt);
    assert(saved.alternateIds.every(id=>saved.ids.includes(id)));
    reviewed+=rows.length;
  }
  console.log(reviewed,'of',entries.length,'distinct changed errors reviewed in context');
} else {
  const group=groups.get(id);assert(group,'unknown group');
  if(cmd==='show') {
    for(const r of group.rows) {
      const cuts=Object.entries(r.atCuts).map(([cut,s])=>cut+':'+s.goldMembership).join(',');
      console.log([r.id,r.source,r.context,r.gold+' → '+r.candidate.form,r.candidate.kind,cuts].join('\t'));
    }
  } else {
    assert.equal(cmd,'record');
    assert(reviewer && possibleAlternates && notes.length);
    const alternateIds=possibleAlternates==='-'?[]:possibleAlternates.split(',');
    const ids=group.rows.map(r=>r.id);
    assert(alternateIds.every(value=>ids.includes(value)));
    const rec={group:id,inputSha256:group.digest,reviewer,reviewedAt:new Date().toISOString(),ids,alternateIds,note:notes.join(' ')};
    mkdirSync(out,{recursive:true});
    writeFileSync(join(out,id+'.json'),JSON.stringify(rec,null,2)+'\n',{flag:'wx'});
  }
}
