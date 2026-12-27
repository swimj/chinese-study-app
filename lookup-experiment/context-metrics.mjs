// Summarize a complete one-pass presentation arm using the two harnesses' fixture checks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { decisionCases, missingSenseCases } from './decision-cases.ts';
import { exportDecisions } from './export-decisions.ts';

const pilotScore = fileURLToPath(new URL('../design/word-catalog-pilot/score.mjs', import.meta.url));
const readRows = path => readFileSync(path, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
const reviewKey = (id, start, end, form, senseId) => JSON.stringify([id, start, end, form, senseId]);
const reviews = new Map();
const reviewFile = new URL('./context-subspans.tsv', import.meta.url);
for (const line of readFileSync(reviewFile, 'utf8').trimEnd().split('\n').slice(1)) {
  const [id, start, end, form, senseId, verdict, reason] = line.split('\t');
  const key = reviewKey(id, Number(start), Number(end), form, senseId);
  assert(!reviews.has(key) && reason && ['valid', 'invalid'].includes(verdict));
  reviews.set(key, verdict);
}

function evalCalls(path, fixtures, presentation) {
  const { rows } = exportDecisions([path], fixtures);
  return readRows(path).map((r, i) => {
    assert.deepEqual(r.presentation, presentation);
    assert.equal(r.repeats, 1);
    const { prediction, gold, question } = rows[i];
    const negative = question === 'unit' ? 'no' : 'none';
    const outcome = r.error ? 'error' : prediction === negative ? 'no' :
      r.confidence < r.threshold ? 'below-threshold' : 'accepted';
    return { ...r, question, outcome, correct: prediction === gold, effectiveFormat: r.input.effectiveFormat };
  });
}

function summarize(presentation, calls, wrong, unreviewed = 0) {
  const count = outcome => calls.filter(c => c.outcome === outcome).length;
  assert(calls.length > 0);
  const times = calls.map(c => c.elapsedMs).sort((a, b) => a - b);
  const ms = p => times[Math.ceil(times.length * p) - 1];
  const tokens = calls.map(c => c.inputTokens).filter(n => n !== null);
  assert(tokens.every(n => Number.isSafeInteger(n) && n >= 0));
  const no = count('no') + count('none-fits');
  const low = count('below-threshold');
  const accepted = count('accepted');
  const errors = count('error');
  assert.equal(accepted + no + low + errors, calls.length);
  const timeouts = calls.filter(c => c.error === 'Decision timed out').length;
  return [presentation.window + '/' + presentation.format, accepted - wrong - unreviewed, wrong, unreviewed,
    no, low + ' (' + (100 * low / calls.length).toFixed(1) + '%)', timeouts + ' / ' + (errors - timeouts),
    ms(.50) + ' / ' + ms(.90), tokens.reduce((a, b) => a + b, 0) + (tokens.length < calls.length ? ' (' + (calls.length - tokens.length) + ' missing)' : ''),
    presentation.format === 'named' ? calls.filter(c => c.effectiveFormat === 'fields').length : '—'];
}

const { positionals: dirs, values } = parseArgs({ allowPositionals: true, options: { evidence: { type: 'string' } } });
if (!dirs.length) throw new Error('Usage: context-metrics.mjs [--evidence NEW.tsv] ARM_DIR [ARM_DIR ...]');
const evidence = ['window\tformat\tinventory\ttapId\twinner\tprobability\toutcome\tassessment\telapsedMs\tinputTokens'];
const tables = new Map();
let threshold;
function checkCutoffs(calls) {
  for (const call of calls) {
    threshold ??= call.threshold;
    assert.equal(call.threshold, threshold, 'Mixed cutoffs across presentation matrix');
  }
}
function add(title, row) {
  if (!tables.has(title)) tables.set(title, []);
  tables.get(title).push(row);
}
for (const dir of dirs) {
  const first = join(dir, 'pilot.jsonl'), extension = join(dir, 'pilot-extension.jsonl');
  const pilot = [...readRows(first), ...readRows(extension)];
  const { presentation } = pilot[0];
  for (const r of pilot) assert.deepEqual(r.presentation, presentation);
  const { counts } = JSON.parse(execFileSync(process.execPath, [pilotScore, '--run', first, '--extension-run', extension], { encoding: 'utf8' }));
  const assessments = new Map();
  for (const cohort of Object.values(counts)) {
    for (const [inventory, c] of Object.entries(cohort)) {
      for (const r of c.invalid) assessments.set(inventory + '/' + r.id, 'invalid');
      for (const r of c.acceptedOtherSpan.filter(r => r.verdict === 'unreviewed')) {
        const key = reviewKey(r.id, r.span.start, r.span.end, r.form, r.card.senseId);
        assessments.set(inventory + '/' + r.id, reviews.get(key) ?? 'unreviewed');
      }
    }
  }
  const decisions = pilot.flatMap(r => r.decision ? [r.decision] : []);
  checkCutoffs(decisions);
  const verdicts = [...assessments.values()];
  add('Catalog pilot', summarize(presentation, decisions, verdicts.filter(v => v === 'invalid').length,
    verdicts.filter(v => v === 'unreviewed').length));
  if (values.evidence) {
    for (const { decision: d, tapId, arm } of pilot) {
      if (!d) continue;
      const option = d.options.find(o => o.id === d.selectedOption);
      const verdict = d.outcome === 'accepted' ? assessments.get(arm + '/' + tapId) ?? 'valid' : '';
      evidence.push([presentation.window, presentation.format, arm, tapId, option?.senseId ?? d.selectedOption,
        d.probabilities?.[d.selectedOption], d.error ?? d.outcome, verdict, d.elapsedMs, d.inputTokens ?? 'NA'].join('\t'));
    }
  }
  for (const [panel, fixtures] of [['original', decisionCases], ['missing-senses', missingSenseCases]]) {
    const trials = evalCalls(join(dir, panel + '.jsonl'), fixtures, presentation);
    checkCutoffs(trials);
    for (const question of ['sense', 'unit']) {
      const calls = trials.filter(r => r.question === question);
      const wrong = calls.filter(r => r.outcome === 'accepted' && !r.correct).length;
      add(panel + ' · ' + question, summarize(presentation, calls, wrong));
    }
  }
}
if (values.evidence) writeFileSync(values.evidence, evidence.join('\n') + '\n', { flag: 'wx' });
for (const [title, rows] of tables) {
  console.log('\n' + title + '\n');
  console.log(`| Window/format | Right | Wrong | Unreviewed | No/None | Below ${threshold.toFixed(2)} | Timeout / error | p50 / p90 ms | Input tokens | Named → fields |`);
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const row of rows) console.log('| ' + row.join(' | ') + ' |');
}
