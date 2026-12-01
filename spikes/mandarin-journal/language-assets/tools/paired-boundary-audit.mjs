// Surface direct written counterparts of confirmed productive-boundary corrections.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const ledger=join(root,'shards/lex');
const read=p=>readFileSync(p,'utf8');
const rows=new Map();
for(const id of readdirSync(join(ledger,'accepted')).filter(n=>/^\d{4}$/.test(n))) {
  const dir=join(ledger,'accepted',id);
  const receipt=JSON.parse(read(join(dir,'receipt.json')));
  for(const line of read(join(dir,'rows.jsonl')).trimEnd().split('\n')) {
    const r=JSON.parse(line);rows.set(r.form,{...r,shard:id,attempt:receipt.attempt,worker:receipt.agent});
  }
}
const corrections=new Map();
const rejected=join(ledger,'rejected');
for(const id of readdirSync(rejected)) {
  for(const name of readdirSync(join(rejected,id)).filter(n=>/^\d+\.json$/.test(n))) {
    const before=JSON.parse(read(join(rejected,id,name)));
    for(const sample of before.sample) {
      const now=rows.get(sample.form);
      if(sample.band!=='X' && now?.reasonCode==='open-phrase') corrections.set(sample.form,now);
    }
  }
}
const candidates=new Map();
const byPair=read(join(root,'sources/headwords.tsv')).trimEnd().split('\n').slice(1);
for(const source of byPair) {
  const [line,a,b]=source.split('\t');
  if(a===b) continue;
  for(const [form,other] of [[a,b],[b,a]]) {
    const correction=corrections.get(form), pair=rows.get(other);
    if(!correction || !pair || pair.band==='X') continue;
    const key=form+'\t'+other;
    if(!candidates.has(key)) candidates.set(key,{line:Number(line),form,correctedIn:correction.shard,
      counterpart:other,band:pair.band,priority:pair.priority,shard:pair.shard,attempt:pair.attempt,worker:pair.worker});
  }
}
const records=[...candidates.values()].sort((a,b)=>a.line-b.line);
if(process.argv.includes('--verify')) {
  const path=join(root,'shards/lex/paired-boundary-review.jsonl');
  const judgments=new Map();
  if(existsSync(path)) for(const line of read(path).trimEnd().split('\n').filter(Boolean)){
    const j=JSON.parse(line);assert(j.reason && j.reviewer);judgments.set(j.form+'\t'+j.counterpart,j);
  }
  for(const r of records) {
    const decision=judgments.get(r.form+'\t'+r.counterpart);
    assert(decision && decision.shard===r.shard && decision.attempt===r.attempt,'Peer decision needed for '+r.counterpart);
  }
}
for(const r of records) console.log(JSON.stringify(r));
