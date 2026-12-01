import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';

const root = fileURLToPath(new URL('../', import.meta.url));
const submissions = fileURLToPath(new URL('../../.local/asset-build/submitted/', import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');
const [operation, filename, ...notes] = process.argv.slice(2);
assert(['sample','accept','reject','revoke'].includes(operation) && filename, 'Usage: node review-lex.mjs sample|accept|reject|revoke 0001.worker[.r2].txt [disposition]');
assert.equal(basename(filename), filename);
const match = /^(\d{4})\.([a-z_0-9]+)(?:\.r([2-9]|[1-9]\d+))?\.txt$/.exec(filename);
assert(match, 'Expected NNNN.agent[.r2].txt');
const [, id, agent, revision = '1'] = match;
const lex = join(root, 'shards/lex');
const manifest = JSON.parse(readFileSync(join(lex, 'manifest.json')));
const run = JSON.parse(readFileSync(join(lex, 'run.json')));
const owners = run.lexWorkers.filter(w=>w.ranges.some(([lo,hi])=>lo<=Number(id) && Number(id)<=hi));
assert.equal(owners.length,1);
assert.equal(owners[0].name,agent,'Submission from an unassigned author');
const shard = manifest.shards.find(row => row.id === id);
assert(shard);
const prompt = readFileSync(join(root,'briefs/lex-band-v1.md'));
assert.equal(sha(prompt), manifest.promptSha256);
const input = readFileSync(join(lex, 'inputs', id + '.tsv'), 'utf8');
assert.equal(sha(input), shard.sha256);
const path = join(submissions, filename);
const compact = readFileSync(path, 'utf8');
const lines = data => data.trimEnd().split('\n');
const blocks = lines(compact);
assert.equal(blocks.length, lines(input).length);
const reason = {A:'everyday', B:'general', C:'domain-or-region', D:'specialist', n:'opaque-name', v:'doubtful-variant', p:'open-phrase', f:'fragment', u:'uncertain'};
const priority = {h:'high', n:'normal', l:'low'};
const rows = [];
for (const [i, line] of lines(input).entries()) {
  const [start,...forms] = line.split('\t');
  const [given,...codes] = blocks[i].trim().split(/\s+/);
  assert.equal(given, start); assert.equal(Number(start), rows.length+1);
  assert.equal(codes.length, forms.length);
  for (const [j,code] of codes.entries()) {
    assert(/^(?:[ABCD][hnl]|X[nvpfu])$/.test(code), code);
    const band=code[0], form=forms[j];
    rows.push({form,band,priority:band==='X'?null:priority[code[1]],reasonCode:reason[band==='X'?code[1]:band]});
  }
}
assert.equal(rows.length,shard.forms);
const target = join(lex,'accepted',id);
const rejectedDir = join(lex,'rejected',id);
const prior = [];
for (let i=1;i<Number(revision);i++) {
  const record = JSON.parse(readFileSync(join(rejectedDir,i+'.json')));
  assert.equal(record.attempt,i);
  prior.push(...record.sample.map(row=>row.form));
}
const seed = 'journal-lex-review-v1/'+id+'/'+revision+'/';
const shuffled = [...rows].map(row=>({row,key:sha(seed+row.form)})).sort((a,b)=>Buffer.compare(Buffer.from(a.key),Buffer.from(b.key))).map(e=>e.row);
const sample=shuffled.slice(0,6);
const longest = shuffled.filter(r=>!sample.includes(r)).sort((a,b)=>[...b.form].length-[...a.form].length)[0];
if(longest) sample.push(longest);
const risk=shuffled.find(r=>!sample.includes(r) && r.band==='X') ?? shuffled.find(r=>!sample.includes(r));
if(risk) sample.push(risk);
for(const form of new Set(prior)) {
  const row=rows.find(r=>r.form===form);
  if(row && !sample.includes(row)) sample.push(row);
}
if(operation==='revoke'){
  const [form,...why] = notes;
  assert(form && why.length);
  const previous=JSON.parse(readFileSync(join(target,'receipt.json')));
  assert.equal(previous.attempt,Number(revision));
  assert.equal(previous.compactSha256,sha(compact));
  const failure=rows.find(r=>r.form===form);assert(failure);
  const rejection={...previous,previousDisposition:previous.disposition,status:'revoked',revokedBy:'Codex coordinator (GPT-6)',disposition:why.join(' '),
    reviewedAt:new Date().toISOString(),sample:[...new Map([...sample,failure].map(r=>[r.form,r])).values()]};
  mkdirSync(rejectedDir,{recursive:true});
  const record=join(rejectedDir,revision+'.json');
  if(!existsSync(record)) writeFileSync(record,JSON.stringify(rejection,null,2)+'\n',{flag:'wx'});
  else assert.equal(JSON.parse(readFileSync(record)).compactSha256,previous.compactSha256);
  renameSync(target,join(rejectedDir,revision+'-previously-accepted'));
}else if(operation==='sample'){
  console.log(id,agent,sample.map(r=>r.form+'='+r.band+(r.priority?.[0]??'/'+r.reasonCode)).join(' '));
} else {
  assert(notes.length, 'Record an explicit editorial disposition');
  assert(!existsSync(target), 'Shard already accepted');
  assert(!existsSync(join(rejectedDir,revision+'.json')), 'Attempt already rejected');
  const output=rows.map(r=>JSON.stringify(r)).join('\n')+'\n';
  const peer = process.env.JOURNAL_LEX_PEER ? JSON.parse(process.env.JOURNAL_LEX_PEER) : null;
  if (peer) {
    assert.notEqual(peer.reviewer, agent);
    assert.equal(peer.file, filename);
    assert.equal(peer.compactSha256, sha(compact));
    assert.equal(peer.op, operation);
  }
  const authoredAt=statSync(path).mtime.toISOString();
  const session=run.workerSessionChanges.filter(change=>change.role===agent && change.fromUTC<=authoredAt).at(-1)?.session ?? agent;
  const receipt={schema:1,id,attempt:Number(revision),agent,authorSession:session,model:owners[0].model,reasoning:owners[0].reasoning,snapshot:null,
    inputSha256:shard.sha256,compactSha256:sha(compact),outputSha256:sha(output),forms:rows.length,
    authoredAt,guidelines:manifest.guidelines,promptSha256:manifest.promptSha256,
    ...(Number(id)>=run.priorityFromFirstPassShard ? {priorityBrief:'a-priority-v1',priorityPromptSha256:sha(readFileSync(join(root,'briefs/a-priority-v1.md')))} : {}),
    reviewer:peer?.reviewer ?? 'Codex coordinator (GPT-6)',reviewedAt:peer?.reviewedAt ?? new Date().toISOString(),
    ...(peer ? {reviewerModel:peer.model,reviewerReasoning:peer.reasoning,reviewerSession:peer.session ?? peer.reviewer} : {}),sample,disposition:notes.join(' '),status:operation};
  if(operation==='reject'){
    mkdirSync(rejectedDir,{recursive:true});
    writeFileSync(join(rejectedDir,revision+'.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  }else{
    mkdirSync(join(lex,'accepted'),{recursive:true});
    const temp=mkdtempSync(join(lex,'accepted','.pending-'));
    writeFileSync(join(temp,'compact.txt'),compact);
    writeFileSync(join(temp,'rows.jsonl'),output);writeFileSync(join(temp,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
    renameSync(temp,target);
  }
}
