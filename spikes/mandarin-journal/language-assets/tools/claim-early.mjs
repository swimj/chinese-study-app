import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const root=fileURLToPath(new URL('../',import.meta.url));
const lex=join(root,'shards/lex/accepted');
const jobs=join(root,'shards/catalog/early');
const sha=s=>createHash('sha256').update(s).digest('hex');
const promptSha256=sha(readFileSync(join(root,'briefs/catalog-v1.md')));
const policy={schema:1,model:'gpt-6.2-sol',reasoning:'medium',promptSha256};
const [count='1']=process.argv.slice(2);
assert(Number.isSafeInteger(+count) && +count>0);
mkdirSync(jobs,{recursive:true});
const claimed=new Set();
for(const name of readdirSync(jobs).filter(n=>/^batch-\d+$/.test(n)).sort()){
  for(const line of readFileSync(join(jobs,name,'requests.jsonl'),'utf8').trimEnd().split('\n')){
    const {key}=JSON.parse(line);
    assert(!claimed.has(key));claimed.add(key);
  }
}
const pending=[];
for(const id of readdirSync(lex).filter(n=>/^\d{4}$/.test(n)).sort()){
  const receipt=JSON.parse(readFileSync(join(lex,id,'receipt.json')));
  const data=readFileSync(join(lex,id,'rows.jsonl'),'utf8');
  assert.equal(receipt.outputSha256,sha(data));
  for(const line of data.trimEnd().split('\n')){
    const {form,band}=JSON.parse(line); if(band!=='A') continue;
    const key='G'+sha(JSON.stringify([form,policy])).slice(0,24);
    if(!claimed.has(key)) pending.push({key,form,source:{shard:id,attempt:receipt.attempt,sha256:receipt.outputSha256}});
  }
}
pending.sort((a,b)=>Buffer.compare(Buffer.from(a.key),Buffer.from(b.key)));
for(let i=0;i<+count && pending.length;i++){
  const batch=pending.splice(0,32);
  const names=readdirSync(jobs).filter(n=>/^batch-\d+$/.test(n));
  const id='batch-'+String(names.length+1).padStart(4,'0');
  const dest=join(jobs,id); assert(!existsSync(dest));
  const temp=mkdtempSync(join(jobs,'.claim-'));
  const requests=batch.map(({key,form})=>JSON.stringify({key,form})).join('\n')+'\n';
  writeFileSync(join(temp,'requests.jsonl'),requests);
  writeFileSync(join(temp,'manifest.json'),JSON.stringify({id,...policy,claimedAt:new Date().toISOString(),
    inputSha256:sha(requests),sources:batch.map(({key,source})=>({key,...source}))},null,2)+'\n');
  renameSync(temp,dest);
  console.log(id,batch.length);
}
