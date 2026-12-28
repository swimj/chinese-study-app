import { readerDecisionPolicy } from '../src/reading/reader-decision.ts';
import { decisionCategories, type DecisionCase, type DecisionCategory } from './decision-cases.ts';
import { decisionPanelArgs } from './decision-panels.ts';
import { exportDecisions, thresholds, type ReplayDecision } from './export-decisions.ts';

function quantile(values: number[], p: number) {
  return values.toSorted((a, b) => a - b)[Math.ceil(p * values.length) - 1];
}

function positive(row: ReplayDecision, threshold: number | null) {
  return !row.error && row.prediction !== null && row.prediction !== (row.question === 'unit' ? 'no' : 'none') &&
    (threshold === null || (row.confidence !== null && row.confidence >= threshold));
}

function fraction(n: number, d: number) { return d ? (100 * n / d).toFixed(1) : '—'; }

function precisionCoverage(accepted: number, correct: number, total: number) {
  return fraction(correct, accepted) + ' / ' + fraction(accepted, total);
}

export function questionMetrics(rows: ReplayDecision[], threshold: number | null) {
  const accepted = rows.filter(r => positive(r, threshold));
  const hits = accepted.filter(r => r.prediction === r.gold).length;
  const priced = rows.filter(r => r.costUsd !== null);
  return { total: rows.length, correct: rows.filter(r => !r.error && r.prediction === r.gold).length,
    accepted: accepted.length, hits, p50: quantile(rows.map(r => r.latencyMs), .50),
    p90: quantile(rows.map(r => r.latencyMs), .90), unpriced: rows.length - priced.length,
    cost: priced.length ? priced.reduce((sum, r) => sum + r.costUsd!, 0) : null };
}

// A catalog miss is a successful route when the selector defers. Count request
// errors separately so a failed call earns no credit for a linguistic decision.
export function selectorRoutes(senseRows: ReplayDecision[], cutoff: number | null) {
  let rawNoneOnMiss = 0, correctDeferrals = 0, wrongOnMiss = 0, rightCards = 0, wrongOnFit = 0;
  let missedFits = 0, errors = 0;
  for (const row of senseRows) {
    if (row.question !== 'sense') throw new Error('Expected only sense decisions');
    if (row.error) {
      errors++;
      continue;
    }
    const shown = positive(row, cutoff);
    if (row.gold === 'none') {
      if (row.prediction === 'none') rawNoneOnMiss++;
      if (shown) wrongOnMiss++;
      else correctDeferrals++;
    } else if (shown) {
      if (row.prediction === row.gold) rightCards++;
      else wrongOnFit++;
    } else missedFits++;
  }
  return { rawNoneOnMiss, correctDeferrals, wrongOnMiss, rightCards, wrongOnFit, missedFits, errors,
    intended: correctDeferrals + rightCards, total: senseRows.length };
}

// Score the single sense decision the reader uses. Unit trials are a separate diagnostic.
export function selectorByCategory(rows: ReplayDecision[], fixtures: readonly DecisionCase[], cutoff: number | null) {
  const senses = rows.filter(r => r.question === 'sense');
  const groups = new Map<DecisionCategory, ReplayDecision[]>(decisionCategories.map(category => [category, []]));
  const groupById = new Map(fixtures.map(c => [c.id, groups.get(c.category)!]));
  for (const row of senses) {
    const group = groupById.get(row.caseId);
    if (!group) throw new Error('Missing category for ' + row.caseId);
    group.push(row);
  }
  const report = [{ category: 'overall', ...selectorRoutes(senses, cutoff) }];
  for (const [category, group] of groups) {
    if (group.length) report.push({ category, ...selectorRoutes(group, cutoff) });
  }
  return report;
}

export function printSelectorReport(rows: ReplayDecision[], fixtures: readonly DecisionCase[]) {
  const cutoff = rows.some(r => r.confidence !== null) ? rows[0].threshold ?? readerDecisionPolicy.threshold : null;
  const operatingPoint = cutoff === null ? 'selected option' : 'cutoff ≥' + cutoff.toFixed(2);
  console.log(`\n${rows[0].model} selector · provisional labels · ${rows.every(r => r.error) ? 'all calls failed' : operatingPoint}`);
  console.log('Category | Right cards | Wrong cards | Correct deferrals | Missed fits | Errors | Intended / trials');
  for (const r of selectorByCategory(rows, fixtures, cutoff)) {
    console.log([r.category, r.rightCards, r.wrongOnMiss + r.wrongOnFit, r.correctDeferrals,
      r.missedFits, r.errors, r.intended + '/' + r.total].join(' | '));
  }
}

export function jointMetrics(rows: ReplayDecision[], threshold: number | null) {
  const units = rows.filter(r => r.question === 'unit');
  const senseByKey = new Map(rows.filter(r => r.question === 'sense').map(r => [[r.caseId, r.repeat].join('/'), r]));
  let accepted = 0, hits = 0;
  const times: number[] = [];
  for (const u of units) {
    const s = senseByKey.get([u.caseId, u.repeat].join('/'));
    if (!s || u.model !== s.model) throw new Error('Unpaired trial');
    if (positive(u, threshold) && positive(s, threshold)) {
      accepted++;
      if (u.prediction === u.gold && s.prediction === s.gold) hits++;
      times.push(u.latencyMs + s.latencyMs);
    }
  }
  return { total: units.length, accepted, hits, p50: quantile(times, .50), p90: quantile(times, .9) };
}

function price(m: ReturnType<typeof questionMetrics>) {
  return (m.cost?.toFixed(6) ?? 'unknown') + (m.cost !== null && m.unpriced ? ` + ${m.unpriced} unpriced` : '');
}

export function probeSummary(rows: ReplayDecision[]) {
  const groups = new Map<string, ReplayDecision[]>();
  for (const row of rows) {
    const p = row.probe;
    if (!p) throw new Error('Expected a measured decision');
    const condition = p.requested === 'new' ? 'new' : p.connection === 'new' ? 'reconnected' : p.connection;
    const name = row.model + ' · ' + condition;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(row);
  }
  const { timeoutMs, threshold } = readerDecisionPolicy;
  return Array.from(groups, ([name, group]) => {
    const onTime = group.filter(r => !r.error && r.latencyMs <= timeoutMs);
    const all = selectorRoutes(group, threshold);
    const live = selectorRoutes(onTime, threshold);
    const split = group.flatMap(r => {
      const setup = r.probe!.setupMs;
      return setup === null ? [] : [{ setup, after: r.latencyMs - setup }];
    });
    return { name, ...questionMetrics(group, threshold), errors: all.errors, onTime: onTime.length,
      right: all.rightCards, wrong: all.wrongOnFit + all.wrongOnMiss,
      liveRight: live.rightCards, liveWrong: live.wrongOnFit + live.wrongOnMiss,
      split: split.length, setup: quantile(split.map(t => t.setup), .5), after: quantile(split.map(t => t.after), .5) };
  });
}

export function printProbes(rows: ReplayDecision[]) {
  const { threshold, timeoutMs } = readerDecisionPolicy;
  console.log(`Sense cards at ≥${threshold} · provisional labels · live limit ${timeoutMs} ms · times in ms`);
  const lines = [['Option · route · socket', 'Right/wrong', 'On-time right/wrong', 'Errors',
    'Valid on time', 'p50/p90', 'Setup/after p50 (n)', 'USD']];
  // Keep the same readout when the shell expands the result files in a different order.
  for (const m of probeSummary(rows).sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push([m.name, m.right + '/' + m.wrong, m.liveRight + '/' + m.liveWrong, String(m.errors),
      `${m.onTime}/${m.total} (${fraction(m.onTime, m.total)}%)`, m.p50 + '/' + m.p90,
      `${m.setup ?? '—'}/${m.after ?? '—'} (${m.split})`, price(m)]);
  }
  const widths = lines[0].map((_, i) => Math.max(...lines.map(line => line[i].length)));
  for (const line of lines) {
    console.log(line.map((s, i) => i ? s.padStart(widths[i]) : s.padEnd(widths[i])).join('  '));
  }
}

if (import.meta.main) {
  const { fixtures, positionals: paths } = decisionPanelArgs(process.argv.slice(2));
  if (!paths.length) throw new Error('Usage: decision-metrics.ts [--panel original|missing-senses] ARM.jsonl [ARM.jsonl ...]');
  const { rows } = exportDecisions(paths, fixtures);
  if (rows[0]?.probe) printProbes(rows);
  else printPaired(rows, fixtures);
}

function printPaired(rows: ReplayDecision[], fixtures: readonly DecisionCase[]) {
  const models = [...new Set(rows.map(r => r.model))];
  for (const model of models) {
    const panel = rows.filter(r => r.model === model);
    printSelectorReport(panel, fixtures);
    for (const question of ['unit', 'sense'] as const) {
      const q = panel.filter(r => r.question === question);
      const hasScores = q.some(r => r.confidence !== null);
      const m = questionMetrics(q, null);
      const points = [null, ...thresholds].map(t => {
        const p = questionMetrics(q, t);
        return t !== null && !hasScores ? '—' : precisionCoverage(p.accepted, p.hits, p.total);
      });
      console.log('|', [model, question, m.correct + '/' + m.total, ...points,
        m.p50 + ' / ' + m.p90, price(m)].join(' | '), '|');
    }
  }
  console.log('\nSelector alone (intended route = correct card or correct deferral)');
  console.log('Arm | cutoff | explicit none on miss | correct deferrals | wrong on miss | correct cards | wrong on fit | intended / trials');
  for (const model of models) {
    const senses = rows.filter(r => r.model === model && r.question === 'sense');
    const cutoffs = senses.some(r => r.confidence !== null) ? [null, ...thresholds] : [null];
    for (const cutoff of cutoffs) {
      const r = selectorRoutes(senses, cutoff);
      console.log([model, cutoff ?? 'all', r.rawNoneOnMiss, r.correctDeferrals, r.wrongOnMiss,
        r.rightCards, r.wrongOnFit, r.intended + '/' + r.total].join(' | '));
    }
  }
  console.log('\nJoint catalog acceptance (precision / coverage; accepted-lookups p50 / p90 ms)');
  for (const model of models) {
    const panel = rows.filter(r => r.model === model);
    for (const t of [null, ...thresholds]) {
      if (t !== null && panel.every(r => r.confidence === null)) continue;
      const m = jointMetrics(panel, t);
      console.log(model, t ?? 'all', precisionCoverage(m.accepted, m.hits, m.total),
        `(${m.hits}/${m.accepted} correct, ${m.total} lookups; ${m.p50 ?? '—'} / ${m.p90 ?? '—'} ms)`);
    }
  }
  console.log('\nSelected-option calibration, including rejections (mean probability / observed accuracy %)\n' +
    'Bands: <.80 | [.80,.85) | [.85,.90) | [.90,.95) | [.95,.99) | [.99,1]');
  for (const model of models) {
    for (const question of ['unit', 'sense'] as const) {
      const scored = rows.filter(r => r.model === model && r.question === question && !r.error && r.confidence !== null);
      if (!scored.length) continue;
      const edges = [0, ...thresholds, Infinity];
      const bins = edges.slice(0, -1).map((lo, i) => {
        const bin = scored.filter(r => r.confidence! >= lo && r.confidence! < edges[i + 1]);
        const mean = fraction(bin.reduce((sum, r) => sum + r.confidence!, 0), bin.length);
        const correct = bin.filter(r => r.prediction === r.gold).length;
        return `${mean} / ${fraction(correct, bin.length)} (${correct}/${bin.length})`;
      });
      console.log('|', [model, question, ...bins].join(' | '), '|');
    }
  }
}
