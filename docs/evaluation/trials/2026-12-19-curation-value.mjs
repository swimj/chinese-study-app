// Read private dry runs in A then B order. Print only aggregate measurements.
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2);
const n = files.length / 2;
if (!Number.isInteger(n) || n < 3) throw new Error('Supply equal batches of at least three reports, rated first.');

let baseline;
const runs = files.map((file, i) => {
  let report;
  try { report = JSON.parse(readFileSync(file, 'utf8')); }
  catch { throw new Error('Cannot read report ' + (i + 1)); }
  const { input, instructions, model, effort, groups, usage, id } = report;
  if (!Number.isFinite(usage?.cost)) throw new Error('Expected a metered run.');
  const frozen = JSON.stringify({ input, instructions, model, effort });
  baseline ??= frozen;
  if (frozen !== baseline) throw new Error('Mismatched tutor inputs or settings.');
  if (groups.some(g => ('value' in g) !== (i < n) || g.introduction === 'revision'))
    throw new Error('Unexpected response shape.');
  const selected = groups.filter(g => g.decision === 'selected').sort((a, b) => a.rank - b.rank);
  return {
    id, cost: usage.cost, heads: selected.map(g => g.id),
    members: new Set(selected.flatMap(g => g.members.map(m => m.id))),
  };
});
if (new Set(runs.map(r => r.id)).size !== files.length) throw new Error('Repeated report.');

const mean = values => values.reduce((sum, x) => sum + x, 0) / values.length;
function compare(a, b) {
  const selection = a.members.intersection(b.members).size / a.members.union(b.members).size;
  const depth = Math.min(10, a.heads.length, b.heads.length);
  if (!depth) throw new Error('Empty order.');
  const prefixes = Array.from({ length: depth }, (_, i) => {
    const k = i + 1;
    const left = new Set(a.heads.slice(0, k));
    return left.intersection(new Set(b.heads.slice(0, k))).size / k;
  });
  return { selection, order: mean(prefixes) };
}

function summarize(a, b) {
  const pairs = a.flatMap((run, i) => (a === b ? b.slice(i + 1) : b).map(other => compare(run, other)));
  return { pairs: pairs.length, selection: mean(pairs.map(p => p.selection)), order: mean(pairs.map(p => p.order)) };
}

const rated = runs.slice(0, n);
const unrated = runs.slice(n);
console.table({ rated: summarize(rated, rated), unrated: summarize(unrated, unrated), across: summarize(rated, unrated) });
console.log('Estimated USD', runs.reduce((sum, r) => sum + r.cost, 0));
