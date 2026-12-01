import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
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
    const makeGroup=()=>{
      const temp=mkdtempSync(join(area,'.new-'));
      writeFileSync(join(temp,'manifest.json'),JSON.stringify(metadata)+'\n');
      writeFileSync(join(temp,'inputs.tsv'),data);
      return temp;
    };
    if(existsSync(destination)) {
      const previous=JSON.parse(read(join(destination,'manifest.json')));
      if(previous.inputSha256===metadata.inputSha256) {
        assert.deepEqual(previous,metadata);
        assert.equal(read(join(destination,'inputs.tsv')),data);
      } else {
        const retained=join(area,'superseded',group,previous.inputSha256);
        mkdirSync(join(area,'superseded',group),{recursive:true});
        const temp=makeGroup();
        for(const name of readdirSync(destination).filter(n=>/^rejected-\d+\.json$/.test(n)))
          copyFileSync(join(destination,name),join(temp,name));
        const accepted=join(destination,'accepted/receipt.json');
        if(existsSync(accepted)) {
          const before=JSON.parse(read(accepted));
          writeFileSync(join(temp,'rejected-'+before.attempt+'.json'),JSON.stringify({...before,status:'superseded',
            disposition:'The source A keys changed after a lex reread.'},null,2)+'\n',{flag:'wx'});
        }
        renameSync(destination,retained);
        renameSync(temp,destination);
        console.log('Updated priority input', group, previous.inputSha256, 'to',metadata.inputSha256);
      }
    } else renameSync(makeGroup(),destination);
    ready++;
  }
  console.log(ready,'of 56 A-priority groups ready');
} else if(command==='pending') {
  for(const group of readdirSync(area).filter(n=>/^p\d{4}$/.test(n)).sort()) {
    const dir=join(area,group);
    if(existsSync(join(dir,'accepted'))) continue;
    const meta=JSON.parse(read(join(dir,'manifest.json')));
    const forms=[];
    let available=true;
    for(const id of meta.inputs) {
      const rows=join(parent,'accepted',id,'rows.jsonl');
      if(!existsSync(rows)) {available=false;break;}
      for(const row of read(rows).trimEnd().split('\n').map(line=>JSON.parse(line)))
        if(row.band==='A') forms.push(row.form);
    }
    if(!available) continue;
    const keys=read(join(dir,'inputs.tsv')).trimEnd().split('\n').flatMap(line=>line.split('\t').slice(1));
    if(keys.length!==forms.length || !forms.every((form,i)=>form===keys[i])) continue;
    const prior=readdirSync(dir).flatMap(name=>/^rejected-(\d+)\.json$/.exec(name)?.[1] ?? []).map(Number);
    const next=1+Math.max(0,...prior);
    const name=group+'.catalog_early'+(next===1 ? '' : '.r'+next)+'.txt';
    if(!existsSync(join(scratch,name))) console.log(name);
  }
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
  const byHash=rows.map(row=>({row,digest:Buffer.from(sha(group+'/'+version+'/'+row.form),'hex')}))
    .sort((a,b)=>Buffer.compare(a.digest,b.digest)).map(item=>item.row);
  const sample=byHash.slice(0,6);
  for(const p of ['high','low']) {
    const r=byHash.find(r=>r.priority===p && !sample.includes(r));if(r) sample.push(r);
  }
  for(let i=1;i<Number(version);i++) {
    const prior=JSON.parse(read(join(dest,'rejected-'+i+'.json')));
    for(const old of prior.sample) {const r=rows.find(r=>r.form===old.form);if(r && !sample.includes(r)) sample.push(r);}
  }
  if(command==='sample') console.log(filename,sample.map(r=>r.form+'='+r.priority).join(' '));
  else {
    assert(notes.length && !existsSync(join(dest,'accepted')));
    assert(!existsSync(join(dest,'rejected-'+version+'.json')), 'Attempt already rejected');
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
