import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const parent=join(root,'shards/lex');
const area=join(parent,'priority');
const scratch=join(root,'../.local/asset-build/priority');
const read=p=>readFileSync(p,'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const promptSha256=sha(read(join(root,'briefs/a-priority-v1.md')));
const [command,filename,...notes]=process.argv.slice(2);
const fmt=n=>String(n).padStart(4,'0');
mkdirSync(area,{recursive:true}); mkdirSync(scratch,{recursive:true});
if(command==='prepare') {
  let ready=0;
  for(let start=1;start<=224;start+=4) {
    const group='p'+fmt(start);
    const destination=join(area,group);
    const inputs=Array.from({length:4},(_,i)=>fmt(start+i));
    if(inputs.some(id=>!existsSync(join(parent,'accepted',id,'receipt.json')))) continue;
    const forms=[], keys=[];
    for(const id of inputs) {
      const path=join(parent,'accepted',id);
      const rows=read(join(path,'rows.jsonl'));
      const receipt=JSON.parse(read(join(path,'receipt.json')));
      assert.equal(receipt.outputSha256,sha(rows));
      for(const line of rows.trimEnd().split('\n')) {
        const row=JSON.parse(line);
        if(row.band==='A') {forms.push(row.form);keys.push(id);}
      }
    }
    const blocks=[];
    for(let i=0;i<forms.length;i+=16) blocks.push([i+1,...forms.slice(i,i+16)].join('\t'));
    const data=blocks.join('\n')+'\n';
    const metadata={group,inputs,forms:forms.length,inputSha256:sha(data),promptSha256,keys};
    if(existsSync(destination)) {
      assert.deepEqual(JSON.parse(read(join(destination,'manifest.json'))),metadata,'Rebuild changed group '+group);
      assert.equal(read(join(destination,'inputs.tsv')),data);
    } else {
      const temp=mkdtempSync(join(area,'.new-'));
      writeFileSync(join(temp,'manifest.json'),JSON.stringify(metadata)+'\n');
      writeFileSync(join(temp,'inputs.tsv'),data);
      renameSync(temp,destination);
    }
    ready++;
  }
  console.log(ready,'of 56 A-priority groups ready');
} else {
  const match=/^(p\d{4})\.(catalog_early|lex_east|lex_west)(?:\.r(\d+))?\.txt$/.exec(filename);
  assert(match && ['sample','accept','reject'].includes(command));
  const [,group,worker,version='1']=match;
  const dest=join(area,group), path=join(scratch,filename);
  const metadata=JSON.parse(read(join(dest,'manifest.json')));
  assert.equal(metadata.promptSha256,promptSha256);
  const raw=read(join(dest,'inputs.tsv')), compact=read(path);
  assert.equal(sha(raw),metadata.inputSha256);
  const input=raw.trimEnd().split('\n'), blocks=compact.trimEnd().split('\n');
  assert.equal(input.length,blocks.length);
  const rows=[];
  input.forEach((line,i)=>{
    const [ordinal,...forms]=line.split('\t'),[n,...grades]=blocks[i].trim().split(/\s+/);
    assert.equal(n,ordinal);assert.equal(grades.length,forms.length);
    forms.forEach((form,j)=>{
      const grade=grades[j];assert(['h','n','l'].includes(grade));
      rows.push({form,priority:{h:'high',n:'normal',l:'low'}[grade],shard:metadata.keys[rows.length]});
    });
  });
  assert.equal(rows.length,metadata.forms);
  const byHash=[...rows].sort((a,b)=>sha(group+'/'+version+'/'+a.form).localeCompare(sha(group+'/'+version+'/'+b.form)));
  const sample=byHash.slice(0,6);
  for(const p of ['high','low']) {
    const r=byHash.find(r=>r.priority===p && !sample.includes(r));if(r) sample.push(r);
  }
  for(let i=1;i<Number(version);i++) {
    const prior=JSON.parse(read(join(dest,'rejected-'+i+'.json')));
    for(const old of prior.sample) {const r=rows.find(r=>r.form===old.form);if(!sample.includes(r)) sample.push(r);}
  }
  if(command==='sample') console.log(filename,sample.map(r=>r.form+'='+r.priority).join(' '));
  else {
    assert(notes.length && !existsSync(join(dest,'accepted')));
    const text=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
    const receipt={group,worker,model:'gpt-6.2-sol',reasoning:worker==='catalog_early'?'medium':'low',
      attempt:Number(version),authoredAt:statSync(path).mtime.toISOString(),inputSha256:metadata.inputSha256,
      promptSha256,compactSha256:sha(compact),outputSha256:sha(text),sample,reviewer:'Codex coordinator (GPT-6)',
      reviewedAt:new Date().toISOString(),disposition:notes.join(' '),status:command};
    if(command==='reject') writeFileSync(join(dest,'rejected-'+version+'.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
    else {
      const temp=mkdtempSync(join(dest,'.accepted-'));
      writeFileSync(join(temp,'rows.jsonl'),text);writeFileSync(join(temp,'compact.txt'),compact);
      writeFileSync(join(temp,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
      renameSync(temp,join(dest,'accepted'));
    }
  }
}
