// Offline scoring. The only semantic input is the editor's judgment for this
// occurrence. IDs may include a seed sense and, for an offered CC-CEDICT card,
// the literal token "dictionary". A dash records that no card fits.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readerDecisionPolicy } from '../../src/reading/decision-policy.ts';

const { values, positionals } = parseArgs({ allowPositionals: true,
  options: { run: { type: 'string' }, 'extension-run': { type: 'string' } } });
const [base = fileURLToPath(new URL('.', import.meta.url)), extension = join(base, 'extension'), ...extra] = positionals;
assert(!extra.length && Boolean(values.run) === Boolean(values['extension-run']),
  'Usage: node score.mjs [BASE_DIR [EXTENSION_DIR]] [--run BASE.jsonl --extension-run EXTENSION.jsonl]');
const read = (path) => readFileSync(path, 'utf8').trimEnd();
const readLines = path => read(path).split('\n').map(line => JSON.parse(line));
const lines = (dir, name) => readLines(join(dir, name));
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
function index(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const id = row[key];
    assert(nonempty(id) && !map.has(id), 'Missing or duplicate ' + key + ': ' + id);
    map.set(id, row);
  }
  return map;
}

const requests = lines(base, 'requests.jsonl');
const generation = lines(base, 'generation.jsonl');
assert.equal(requests.length, 128);
assert.equal(generation.length, requests.length);
index(requests, 'form');
index(requests, 'key');
for (const [i, r] of requests.entries()) {
  assert(Number.isSafeInteger(r.count) && r.count > 0);
  const prev = requests[i - 1];
  assert(!prev || prev.count > r.count || (prev.count === r.count && prev.form < r.form), 'Ranks out of order at ' + r.key);
  const row = generation[i];
  assert.equal(row.key, r.key);
  assert(Array.isArray(row.held) && row.held.every(nonempty) && (row.entries.length || row.held.length));
  for (const w of row.entries) {
    const p = w.provenance;
    assert(p.input === r.key && nonempty(p.generator) && p.checker === null && p.batch ===
      'raw-' + String(Math.floor(i / 16) + 1).padStart(2,'0') && p.attempt === 1, 'Bad provenance: ' + w.wordId);
    assert.equal(w.forms[0], r.form);
    assert.equal(w.pinyin, w.pinyin.normalize('NFC').toLowerCase());
    for (const s of w.senses) {
      const marked = /^([^【】]*)【([^【】]+)】([^【】]*)$/su.exec(s.example);
      assert(marked && (s.forms ?? w.forms).includes(marked[2]), 'Bad marked example: ' + s.senseId);
    }
  }
}
function inventory(words) {
  index(words, 'wordId');
  const senses = [];
  const byForm = new Map();
  for (const w of words) {
    assert(w.forms.length && w.senses.length && nonempty(w.pinyin));
    assert(new Set(w.forms).size === w.forms.length && w.forms.every(nonempty));
    for (const s of w.senses) {
      const forms = s.forms ?? w.forms;
      assert(forms.length && new Set(forms).size === forms.length && forms.every(f => w.forms.includes(f)));
      assert(nonempty(s.label));
      senses.push({ ...s, pinyin: w.pinyin });
      for (const f of forms) {
        if (!byForm.has(f)) byForm.set(f, []);
        byForm.get(f).push(s.senseId);
      }
    }
  }
  return { byForm, byId: index(senses, 'senseId') };
}
const catalog = {
  pilot: inventory(generation.flatMap(r => r.entries)),
  seed: inventory(JSON.parse(read(new URL('../../lookup-experiment/sense-catalog.sample.json', import.meta.url)))),
};
for (const id of catalog.pilot.byId.keys()) assert(!catalog.seed.byId.has(id), 'Overlapping inventories: ' + id);

const [header, ...records] = readFileSync(join(base, 'judgments.tsv'), 'utf8').trimEnd().split('\n');
assert.equal(header, 'tapId\tfitSenseIds\tacceptedSubspan\tnote');
const judgments = index(records.map(line => {
  const [tapId, fitSenseIds, subspanValue, noteValue, ...more] = line.split('\t');
  assert(nonempty(subspanValue) && nonempty(noteValue), 'Incomplete judgment: ' + tapId);
  const acceptedSubspan = subspanValue === '-' ? '' : subspanValue;
  const note = noteValue === '-' ? '' : noteValue;
  assert(['', 'valid', 'invalid'].includes(acceptedSubspan), 'Bad span judgment: ' + tapId);
  assert(!more.length && nonempty(fitSenseIds), 'Malformed judgment: ' + tapId);
  const fits = fitSenseIds === '-' ? [] : fitSenseIds.split(',');
  assert.equal(fits.length, new Set(fits).size, 'Repeated fit ID: ' + tapId);
  return { tapId, fits, acceptedSubspan, note };
}), 'tapId');

const arms = ['seed', 'pilot'];
function summary() {
  return { taps: 0, accepted: 0, invalidAccepted: 0, unreviewedAccepted: 0, acceptedOtherSpan: [], fallback: 0,
    fallbackByCause: { 'no-candidate': 0, no: 0, 'none-fits': 0, 'below-threshold': 0, failure: 0 },
    unnecessaryOffered: 0, unnecessaryOffMenu: 0, unnecessaryByCause: {}, mustDefer: 0, correctlyDeferred: 0, invalid: [] };
}
const counts = Object.fromEntries(['natural', 'challenge'].map(cohort =>
  [cohort, { seed: summary(), pilot: summary() }]));
const challenges = [];
const allIds = new Set();
function validRange(text, start, end) {
  return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= text.length &&
    !/[\uD800-\uDFFF]/u.test(text.slice(start,end));
}
let presentation;
// The original pilot ran at 0.90. Supplied runs must agree on one operating point.
let threshold = values.run ? undefined : 0.90;
for (const [dir, override] of [[base, values.run], [extension, values['extension-run']]]) {
  const taps = index(lines(dir, 'taps.jsonl'), 'id');
  const goldRows = dir === base ? taps : index(lines(dir, 'gold.jsonl'), 'id');
  assert.equal(goldRows.size, taps.size, 'Missing or extra gold');
  const passages = index(lines(dir, 'passages.jsonl'), 'id');
  const original = lines(dir, 'run.jsonl');
  const runs = override ? readLines(override) : original;
  const acceptedOriginal = new Map(arms.map(arm => [arm, index(original.filter(r => r.arm === arm && r.card), 'tapId')]));
  for (const r of runs) {
    const requested = r.presentation ?? { window: 'paragraph', format: 'fields' };
    presentation ??= requested;
    assert.deepEqual(requested, presentation, 'Mixed decision presentations across runs');
  }
  assert.equal(new Set(runs.map(row => row.runHash)).size, 1, 'Mixed run fingerprints in ' + dir);
  const paired = new Map(arms.map(arm => [arm, index(runs.filter(r => r.arm === arm), 'tapId')]));
  assert.equal(runs.length, 2 * taps.size);
  for (const tap of taps.values()) {
    const id = tap.id;
    assert(!allIds.has(id), 'Duplicate tap across panels: ' + id);
    allIds.add(id);
    const text = passages.get(tap.passageId)?.text;
    const gold = goldRows.get(id);
    assert(nonempty(text) && gold && validRange(text, tap.start, tap.end) &&
      validRange(text, gold.goldStart, gold.goldEnd) && gold.goldStart <= tap.start && tap.end <= gold.goldEnd, 'Bad spans: ' + id);
    assert(['tap', 'selection'].includes(tap.kind) && (tap.kind === 'selection' || [...text.slice(tap.start,tap.end)].length === 1));
    assert.equal(text.slice(gold.goldStart, gold.goldEnd), gold.focus, id);
    assert(typeof gold.mustDefer === 'boolean' && nonempty(gold.meaning) && (nonempty(gold.reading) || (gold.reading === null && gold.mustDefer)), id);
    const judgment = judgments.get(id);
    const fits = judgment?.fits ?? [];
    const rows = arms.map(arm => paired.get(arm).get(id));
    const eligible = arms.flatMap(arm => catalog[arm].byForm.get(gold.focus) ?? []);
    if (eligible.length || rows.some(r => r?.decision)) assert(judgment, 'Missing explicit judgment: ' + id);
    assert(!gold.mustDefer || !fits.length, 'Intrinsic must-defer has a fit: ' + id);
    for (const fit of fits) {
      assert(fit === 'dictionary' ? rows.some(r => r?.decision?.source === 'dictionary' &&
        r.localSpan?.start === gold.goldStart && r.localSpan?.end === gold.goldEnd) : eligible.includes(fit), 'Ineligible fit ' + fit + ' for ' + id);
    }
    let reviewedSubspan = false;
    for (const [i, arm] of arms.entries()) {
      const r = rows[i];
      assert(r && r.cohort === tap.cohort && counts[r.cohort], 'Missing or wrong run row: ' + id + '/' + arm);
      const n = counts[r.cohort][arm];
      const {localSpan: span, decision: d, card} = r;
      if (span) assert(validRange(text, span.start, span.end) && text.slice(span.start,span.end) === span.form &&
        span.start <= tap.start && tap.end <= span.end, 'Bad resolved span: ' + id);
      assert.deepEqual(r.candidateSenseIds, catalog[arm].byForm.get(span?.form) ?? [], id);
      const exact = span?.start === gold.goldStart && span.end === gold.goldEnd;
      const usable = fits.filter(f => catalog[arm].byId.has(f) || (f === 'dictionary' && d?.source === 'dictionary' && exact));
      // A previously reviewed subspan may still have a fitting card in the
      // menu even when this run defers or picks a different sense.
      const priorCards = !exact && span ? arms.map(a => acceptedOriginal.get(a).get(id))
        .filter(prior => prior?.localSpan?.start === span.start && prior.localSpan.end === span.end) : [];
      const reviewedFitOffered = judgment?.acceptedSubspan === 'valid' && priorCards.some(prior =>
        prior.card.senseId ? r.candidateSenseIds.includes(prior.card.senseId)
          : d?.source === 'dictionary' && prior.decision.candidate === d.candidate);
      const offered = reviewedFitOffered || (exact && usable.some(f => f === 'dictionary' || r.candidateSenseIds.includes(f)));
      const defer = r.route === 'sol';
      let mustDefer = !offered;
      if (d) {
        threshold ??= d.threshold;
        assert(span && d.model === 'liquid/d1-ultra' && (threshold === 0.90 || threshold === readerDecisionPolicy.threshold) &&
          d.threshold === threshold, 'Wrong decision settings: ' + id);
        assert.equal(d.source, r.candidateSenseIds.length ? 'catalog' : 'dictionary', id);
        assert.deepEqual(d.options.flatMap(o => o.senseId ? [o.senseId] : []), r.candidateSenseIds, id);
      }
      n.taps++;
      if (defer) {
        assert(card === null && Object.hasOwn(n.fallbackByCause, r.cause));
        assert.equal(r.cause, d?.outcome === 'error' ? 'failure' : d?.outcome ?? 'no-candidate', id);
        n.fallback++;
        n.fallbackByCause[r.cause]++;
        if (offered || usable.length) n.unnecessaryByCause[r.cause] = (n.unnecessaryByCause[r.cause] ?? 0) + 1;
        if (offered) n.unnecessaryOffered++;
        else if (usable.length) n.unnecessaryOffMenu++;
      } else {
        assert(d && card && r.route === d.source && d.outcome === 'accepted' && r.cause === null);
        const option = d.options.find(o => o.id === d.selectedOption);
        assert(option && option !== d.options.at(-1) &&
          d.probabilities[d.selectedOption] >= d.threshold && option.senseId === card.senseId && card.senseId === d.acceptedSenseId, id);
        if (card.senseId) {
          const stored = catalog[arm].byId.get(card.senseId);
          assert(stored && stored.pinyin === card.pinyin && stored.label === card.label, id);
        }
        n.accepted++;
        let valid;
        if (exact) {
          valid = usable.includes(card.senseId ?? 'dictionary');
        } else {
          // A subspan review judges the displayed card. A different span or sense
          // at the same tap needs its own judgment before it can count as right or wrong.
          const previouslyShown = priorCards.some(prior => prior.card.senseId === card.senseId &&
            prior.card.pinyin === card.pinyin && prior.card.label === card.label);
          const verdict = previouslyShown && judgment?.acceptedSubspan;
          if (verdict) {
            assert(judgment.note, 'Missing note on reviewed span: ' + id);
            valid = verdict === 'valid';
            reviewedSubspan = true;
          } else {
            assert(override, 'Unreviewed accepted span: ' + id);
            n.unreviewedAccepted++;
          }
          mustDefer = !offered && valid === false;
          n.acceptedOtherSpan.push({ id, form: span.form, gold: gold.focus, verdict: verdict || 'unreviewed',
            ...(!verdict && { span, card }) });
        }
        if (valid === false) {
          n.invalidAccepted++;
          n.invalid.push({ id, passage: tap.passageId, span, card, gold: gold.meaning, note: judgment?.note });
        }
      }
      // A missing sense requires deferral even on an independently clear span.
      // An invalid local span must also be declined even if the full gold word has a card.
      if (mustDefer) {
        n.mustDefer++;
        if (defer) n.correctlyDeferred++;
      }
      if (r.cohort === 'challenge' && arm === 'pilot') {
        challenges.push({ id, focus: gold.focus, reason: gold.mustDefer ? 'intrinsic' :
          !usable.length ? 'missing-sense' : !offered ? 'not-offered' : 'fit-offered', route: r.route, cause: r.cause });
      }
    }
    if (!override) assert.equal(Boolean(judgment?.acceptedSubspan), reviewedSubspan, 'Unexpected span verdict: ' + id);
  }
}
for (const id of judgments.keys()) assert(allIds.has(id), 'Unknown judgment: ' + id);
console.log(JSON.stringify({ requests: requests.length, pilotReadings: generation.flatMap(r => r.entries).length,
  pilotSenses: catalog.pilot.byId.size, counts, challenges }, null, 2));
