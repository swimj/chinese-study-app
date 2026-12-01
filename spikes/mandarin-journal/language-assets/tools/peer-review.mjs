import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = join(root, '../.local/asset-build');
const reviews = join(scratch, 'peer');
const queue = join(scratch, 'submitted');
const ledger = join(root, 'shards/lex');
const [command, worker, ...args] = process.argv.slice(2);
const reviewers = {lex_east: 'lex_west', lex_west: 'lex_east'};
assert(Object.hasOwn(reviewers, worker));
const sha = value => createHash('sha256').update(value).digest('hex');
const review = (op, file, ...notes) => execFileSync(process.execPath,
  [join(root, 'tools/review-lex.mjs'), op, file, ...notes], {encoding:'utf8', env:process.env}).trim();
mkdirSync(reviews, {recursive:true});
function state(file) {
  assert.equal(file, basename(file));
  const match = /^(\d{4})\.(lex_east|lex_west)(?:\.r(\d+))?\.txt$/.exec(file);
  assert(match && match[2] === reviewers[worker], 'Must review a different worker');
  const [, id, , rev='1'] = match;
  const issued = join(reviews, file + '.sample');
  const decision = join(reviews, file + '.json');
  const already = existsSync(join(ledger,'accepted',id)) || existsSync(join(ledger,'rejected',id,rev+'.json'));
  return {issued,decision,already};
}
if (command === 'list') {
  const [minimum='0001', maximum='9999', count='16'] = args;
  let found = 0;
  for (const file of readdirSync(queue).sort()) {
    if (found >= Number(count)) break;
    if (!file.includes('.'+reviewers[worker]+'.') || file.slice(0,4)<minimum || file.slice(0,4)>maximum) continue;
    const {issued,decision,already} = state(file);
    if (already || existsSync(decision)) continue;
    const sample = review('sample',file);
    writeFileSync(issued, sample+'\n');
    console.log(file,sample);
    found++;
  }
} else if (command === 'revisions') {
  for (const id of readdirSync(join(ledger,'rejected')).filter(n=>/^\d{4}$/.test(n)).sort()) {
    if(existsSync(join(ledger,'accepted',id))) continue;
    const records=readdirSync(join(ledger,'rejected',id)).filter(n=>/^\d+\.json$/.test(n))
      .map(n=>Number(n.split('.')[0])).sort((a,b)=>a-b);
    if(!records.length) continue;
    const attempt=records.at(-1);
    const decision=JSON.parse(readFileSync(join(ledger,'rejected',id,attempt+'.json')));
    const target=id+'.'+worker+'.r'+(attempt+1)+'.txt';
    if(decision.agent===worker && !existsSync(join(queue,target))) console.log(target,decision.disposition);
  }
} else if (command === 'record') {
  const [op, names, ...rationale] = args;
  assert(['accept','reject'].includes(op) && rationale.length && names);
  for (const file of names.split(',')) {
    const {issued,decision,already} = state(file);
    if (already) continue;
    const sample = readFileSync(issued,'utf8').trimEnd();
    assert.equal(review('sample',file),sample);
    const reviewedAt=new Date().toISOString();
    const run=JSON.parse(readFileSync(join(ledger,'run.json')));
    const session=run.workerSessionChanges.filter(c=>c.role===worker && c.fromUTC<=reviewedAt).at(-1)?.session ?? worker;
    const record={file,reviewer:worker,session,model:'gpt-6.2-sol',reasoning:'low',reviewedAt,
      compactSha256:sha(readFileSync(join(queue,file))),sampleSha256:sha(sample),op,disposition:rationale.join(' ')};
    writeFileSync(decision,JSON.stringify(record)+'\n',{flag:'wx'});
  }
} else if (command === 'merge') {
  for (const name of readdirSync(reviews).filter(n=>n.endsWith('.json')).sort()) {
    const record=JSON.parse(readFileSync(join(reviews,name)));
    if(record.reviewer!==worker) continue;
    const {file,op,disposition}=record;
    assert.equal(file+'.json',name);
    if(state(file).already) continue;
    assert.equal(record.compactSha256,sha(readFileSync(join(queue,file))));
    assert.equal(record.sampleSha256,sha(review('sample',file)));
    process.env.JOURNAL_LEX_PEER = JSON.stringify(record);
    review(op,file,disposition);
    delete process.env.JOURNAL_LEX_PEER;
    console.log(op,file,disposition);
  }
} else throw new Error('Expected list, revisions, record, or merge');
