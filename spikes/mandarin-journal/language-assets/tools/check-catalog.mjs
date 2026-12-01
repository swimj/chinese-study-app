import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';

const [command, argument, ...notes] = process.argv.slice(2);
assert(['sample','cache','reject','verify'].includes(command) && argument === basename(argument));
const root = fileURLToPath(new URL('../', import.meta.url));
const read = filename => readFileSync(filename, 'utf8');
const verification = command === 'verify';
if (verification) assert(/^batch-\d{4}$/.test(argument), 'Expected a frozen batch ID');
const saved = verification ? JSON.parse(read(join(root,'shards/catalog/early',argument,'draft/receipt.json'))) : null;
const submission = saved ? argument+'.'+saved.worker+(saved.attempt===1?'':'.r'+saved.attempt)+'.jsonl' : argument;
const match = /^(batch-\d{4})\.([a-z0-9_]+)(?:\.r([2-9]|[1-9]\d+))?\.jsonl$/.exec(submission);
assert(match, 'Use batch-NNNN.worker[.r2].jsonl');
const [, id, worker, version = '1'] = match;
const attempt = Number(version);
const job = join(root, 'shards/catalog/early', id);
const path = verification ? join(job,'draft/generation.jsonl') :
  fileURLToPath(new URL('../../.local/asset-build/catalog/' + submission, import.meta.url));
const sha = data => createHash('sha256').update(data).digest('hex');
const parse = raw => raw.trimEnd().split('\n').map(line => JSON.parse(line));
const metadata = JSON.parse(read(join(job, 'manifest.json')));
assert.equal(metadata.promptSha256, sha(read(join(root,'briefs/catalog-v1.md'))));
const requestsText = read(join(job, 'requests.jsonl'));
assert.equal(metadata.inputSha256, sha(requestsText));
const requests = parse(requestsText);
const raw = read(path);
const rows = parse(raw);
assert.equal(rows.length, requests.length);
const nonempty = str => typeof str === 'string' && str.trim() === str && str.length > 0;
let readings = 0, senses = 0;
for (const [index, row] of rows.entries()) {
  const { key, form } = requests[index];
  assert.equal(row.key,key);
  assert(Array.isArray(row.held) && row.held.every(nonempty));
  assert(Array.isArray(row.entries) && (row.entries.length || row.held.length), key);
  for (const [w, word] of row.entries.entries()) {
    assert.equal(word.wordId,key + '.w' + (w+1)); readings++;
    assert(Array.isArray(word.forms) && word.forms[0] === form && new Set(word.forms).size === word.forms.length, key);
    assert(word.forms.every(f=>nonempty(f) && /^\p{Script=Han}+$/u.test(f)));
    assert(nonempty(word.pinyin) && word.pinyin === word.pinyin.normalize('NFC').toLowerCase(), key);
    assert(/^[\p{Script=Latin}\p{M} '’\-]+$/u.test(word.pinyin), word.pinyin);
    assert(Array.isArray(word.senses) && word.senses.length);
    for (const [s, sense] of word.senses.entries()) {
      assert.equal(sense.senseId,word.wordId + '.s' + (s+1)); senses++;
      assert(nonempty(sense.label));
      const eligible = sense.forms ?? word.forms;
      assert(Array.isArray(eligible) && eligible.length && eligible.every(f=>word.forms.includes(f)) && new Set(eligible).size===eligible.length);
      if (sense.notes) assert(Array.isArray(sense.notes) && sense.notes.length <= 1 && sense.notes.every(nonempty));
      const example = /^([^【】]*)【([^【】]+)】([^【】]*)$/su.exec(sense.example);
      assert(example && eligible.includes(example[2]), sense.senseId);
    }
  }
}
const rank = rows.map((row,index)=>({index,digest:Buffer.from(sha(id+'/'+version+'/'+row.key),'hex')}))
  .sort((a,b)=>Buffer.compare(a.digest,b.digest)).map(item=>item.index);
const risk = i => rows[i].entries.length * 2 + rows[i].entries.reduce((n,w)=>n+w.senses.length+(w.forms.length-1),0);
const riskIndex = rank.slice(1).sort((a,b)=>risk(b)-risk(a))[0];
const indices = [rank[0],...(riskIndex === undefined ? [] : [riskIndex])];
if (attempt>1) {
  for(let i=1;i<attempt;i++){
    const rejected = JSON.parse(read(join(job,'rejected-'+i+'.json')));
    for (const k of rejected.sampleKeys) {
      const j=rows.findIndex(r=>r.key===k); assert(j>=0); if(!indices.includes(j)) indices.push(j);
    }
  }
}
if(verification) {
  assert.equal(saved.id,id);
  assert.equal(saved.inputSha256,metadata.inputSha256);
  assert.equal(saved.promptSha256,metadata.promptSha256);
  assert.equal(saved.outputSha256,sha(raw));
  assert.equal(saved.model,metadata.model);
  assert.equal(saved.reasoning,metadata.reasoning);
  assert.deepEqual(saved.sampleKeys,indices.map(i=>rows[i].key));
  assert.equal(saved.forms,requests.length);
  assert.equal(saved.readings,readings);
  assert.equal(saved.senses,senses);
  assert.equal(saved.holds,rows.filter(r=>!r.entries.length).length);
  assert(saved.reviewer && saved.reviewedAt && saved.disposition && saved.status==='cache');
} else if(command==='sample'){
  console.log(id,rows.length,'forms',readings,'readings',senses,'senses');
  for (const i of indices) console.log(requests[i].form,JSON.stringify(rows[i]));
} else {
  assert(notes.length && !existsSync(join(job,'draft')), 'Expected disposition and a new draft');
  assert(!existsSync(join(job,'rejected-'+attempt+'.json')), 'Attempt already rejected');
  const receipt={id,attempt,worker,model:metadata.model,reasoning:metadata.reasoning,snapshot:null,
    createdAt:statSync(path).mtime.toISOString(),inputSha256:metadata.inputSha256,outputSha256:sha(raw),
    promptSha256:metadata.promptSha256,forms:rows.length,readings,senses,holds:rows.filter(r=>!r.entries.length).length,
    reviewer:'Codex coordinator (GPT-6)',reviewedAt:new Date().toISOString(),sampleKeys:indices.map(i=>rows[i].key),
    disposition:notes.join(' '),status:command};
  if(command==='reject'){
    writeFileSync(join(job,'rejected-'+attempt+'.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  }else{
    const temp=mkdtempSync(join(job,'.draft-'));
    writeFileSync(join(temp,'generation.jsonl'),raw);
    writeFileSync(join(temp,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
    renameSync(temp,join(job,'draft'));
  }
}
