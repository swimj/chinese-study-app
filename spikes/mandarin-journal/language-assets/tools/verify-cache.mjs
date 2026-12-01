import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const jobs=join(root,'shards/catalog/early');
const lex=join(root,'shards/lex');
const read=path=>readFileSync(path,'utf8');
const sha=data=>createHash('sha256').update(data).digest('hex');
const rows=data=>data.trimEnd().split('\n').map(line=>JSON.parse(line));
const prompts=sha(read(join(root,'briefs/catalog-v1.md')));
const claims=new Set(), attempts=new Map();
let batches=0, drafts=0, cachedForms=0;
function originalAttempt({shard,attempt,sha256}) {
  const key=shard+'/'+attempt+'/'+sha256;
  if(!attempts.has(key)) {
    const archived=join(lex,'rejected',shard,attempt+'-previously-accepted');
    const dir=existsSync(archived)?archived:join(lex,'accepted',shard);
    const receipt=JSON.parse(read(join(dir,'receipt.json')));
    const raw=read(join(dir,'rows.jsonl'));
    assert.equal(receipt.attempt,attempt);
    assert.equal(receipt.outputSha256,sha256);
    assert.equal(sha(raw),sha256);
    attempts.set(key,new Set(rows(raw).filter(r=>r.band==='A').map(r=>r.form)));
  }
  return attempts.get(key);
}
for (const id of readdirSync(jobs).filter(n=>/^batch-\d{4}$/.test(n)).sort()) {
  const dir=join(jobs,id);
  const job=JSON.parse(read(join(dir,'manifest.json')));
  const raw=read(join(dir,'requests.jsonl'));
  assert.equal(job.id,id);
  assert.equal(job.promptSha256,prompts);
  assert.equal(job.inputSha256,sha(raw));
  const requests=rows(raw);
  assert(requests.length>0 && requests.length<=32);
  assert.equal(requests.length,job.sources.length);
  const policy={schema:job.schema,model:job.model,reasoning:job.reasoning,promptSha256:job.promptSha256};
  for (const [i,{key,form}] of requests.entries()) {
    assert.equal(key,'G'+sha(JSON.stringify([form,policy])).slice(0,24));
    assert(!claims.has(key),'Duplicate draft claim '+key);claims.add(key);
    assert.equal(job.sources[i].key,key);
    assert(originalAttempt(job.sources[i]).has(form),'Claimed form was not A in its source attempt: '+form);
  }
  batches++;
  if(existsSync(join(dir,'draft'))) {
    execFileSync(process.execPath,[join(root,'tools/check-catalog.mjs'),'verify',id],{stdio:'inherit'});
    drafts++;
    cachedForms+=requests.length;
  }
}
console.log(batches,'claims,',claims.size,'unique keys;',drafts,'cached batches and',cachedForms,'forms verified');
