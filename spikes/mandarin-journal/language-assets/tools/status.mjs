import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const list = dir => existsSync(dir) ? readdirSync(dir) : [];
const lex = join(root, 'shards/lex');
const catalog = join(root, 'shards/catalog/early');
const manifest = read(join(lex, 'manifest.json'));
const accepted = list(join(lex, 'accepted')).filter(name => /^\d{4}$/.test(name));
const rows = accepted.map(id => read(join(lex, 'accepted', id, 'receipt.json')));
const bands = { A: 0, B: 0, C: 0, D: 0, X: 0 };
for (const id of accepted) {
  const text = readFileSync(join(lex,'accepted',id,'rows.jsonl'),'utf8');
  for (const line of text.trimEnd().split('\n')) bands[JSON.parse(line).band]++;
}
const jobs = list(catalog).filter(id => /^batch-\d+$/.test(id));
const draftReceipts = jobs.flatMap(id => {
  const path = join(catalog,id,'draft','receipt.json');
  return existsSync(path) ? [read(path)] : [];
});
const total = (receipts, key) => receipts.reduce((sum,r) => sum+r[key],0);
const submitted = list(fileURLToPath(new URL('../../.local/asset-build/submitted/', import.meta.url)));
const groups=list(join(lex,'priority')).filter(n=>/^p\d{4}$/.test(n));
const readyGroups=groups.filter(n=>read(join(lex,'priority',n,'manifest.json')).inputs.every(id=>accepted.includes(id)));
const priorities=readyGroups.filter(n=>existsSync(join(lex,'priority',n,'accepted/receipt.json')));
const clock = new Date().toISOString();
console.log(JSON.stringify({at:clock,lex:{totalShards:manifest.shards.length,totalForms:manifest.source.eligibleForms,
  submittedShards:new Set([...accepted,...submitted.filter(n=>/^\d{4}\./.test(n)).map(n=>n.slice(0,4))]).size,
  acceptedShards:accepted.length,acceptedForms:total(rows,'forms'),bands,priorityRepair:{ready:readyGroups.length,accepted:priorities.length,total:56}},catalog:{claimedBatches:jobs.length,
  cachedBatches:draftReceipts.length,cachedForms:total(draftReceipts,'forms'),readings:total(draftReceipts,'readings'),
  senses:total(draftReceipts,'senses'),heldForms:total(draftReceipts,'holds')}},null,2));
