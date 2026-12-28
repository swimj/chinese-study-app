import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { preparationStory } from '../../public/preparation-story.js';
import { actionSpend, activityClock, createTraceDisclosure, money, recallShadowAnswer, recallShadowVersion, sortRows, traceLayout, traceStatus } from '../../public/model-activity.js';

test('activity times use the local date and the zone offset at each instant', () => {
  const clock = activityClock('America/New_York');
  const winter = new Date('2026-01-01T02:03:04Z');
  assert.equal(activityClock('UTC').format(winter), '1 Jan 2026, 02:03:04');
  assert.equal(clock.format(winter), '31 Dec 2025, 21:03:04');
  assert.equal(clock.format(new Date('2026-07-01T02:03:04Z')), '30 Jun 2026, 22:03:04');
});

test('model spend preserves zero, small amounts, partial coverage and missing prices', () => {
  const action = { callCount: 3, unpriced: 1, knownUsd: 0.00002 };
  assert.equal(actionSpend(action), '$0.00002 + unknown');
  assert.equal(actionSpend({ ...action, unpriced: 3 }), 'Unknown');
  assert.equal(actionSpend({ callCount: 0, knownUsd: 0, unpriced: 0 }), '$0.00');
  assert.equal(money(0.000000001), '<$0.000001');
  assert.equal(money(null), 'Unknown');
  assert.equal(money(0), '$0.00');
  assert.deepEqual(sortRows([{ ...action, id: 'unpriced', unpriced: 3 }, { ...action, id: 'zero', knownUsd: 0 }], 'spend', true).map(row => row.id), ['zero', 'unpriced']);
});

const instant = ms => new Date(Date.UTC(2026, 10, 24) + ms).toISOString();
const row = (id, parentId, kind, start, end, props = {}) => ({
  id, parentId, kind, label: id, phase: 'foreground', startedAt: instant(start), finishedAt: end === null ? null : instant(end), ...props,
});

test('timeline places the reply beside overlapping spans and preserves hierarchy and tool dependencies', () => {
  const a = row('Capture', null, 'action', 0, 900);
  const run = row('Agent', a.id, 'run', 0, 1600);
  const call = row('Decide', run.id, 'model', 2, 1499);
  const tool = row('Lookup', run.id, 'tool', 1499, 1600, { dependsOn: [call.id], phase: 'background' });
  const open = row('Next turn', run.id, 'model', 1640, null, { dependsOn: [tool.id], outcome: 'interrupted' });
  const { entries, throughMs } = traceLayout(a, [run, call, tool, open]);
  assert.deepEqual(entries.map(item => item.kind), ['run', 'model', 'reply', 'tool', 'model']);
  assert.equal(throughMs, 1640);
  assert.equal(entries[2].start, 900);
  assert.deepEqual(entries[3].dependencies, ['#2 Decide']);
  assert.equal(entries[3].parent, 1);
  assert.equal(entries[3].depth, 1);
  assert.deepEqual(entries[4].dependencies, ['#4 Lookup']);
  assert.equal(entries[4].duration, null);
});

test('background roots and interrupted requests have no server reply event', () => {
  assert.deepEqual(traceLayout(row('legacy', null, 'action', 0, 600, { phase: 'background' }), []), { entries: [], throughMs: 600 });
  assert.deepEqual(traceLayout(row('incomplete', null, 'action', 0, null), []), { entries: [], throughMs: 0 });
});

function status(action, spans = [], detail = {}) {
  return traceStatus({ action, spans, ...detail }, traceLayout(action, spans).throughMs);
}

test('a lookup stays open through background work and uses the full timeline after a retry', () => {
  const action = row('Lookup', null, 'action', 0, 90, { outcome: 'dictionary' });
  const attempt = row('First', action.id, 'model', 10, 30, { outcome: 'error' });
  const retry = row('Retry', action.id, 'model', 35, 80, { outcome: 'ok', dependsOn: [attempt.id] });
  const job = row('Growth', action.id, 'job', 100, null, { phase: 'background' });
  assert.equal(status({ ...action, finishedAt: null }), 'Under way · 0 ms through latest recorded event');
  assert.equal(status(action, [attempt, retry]), 'Finished in 90 ms');
  assert.equal(status(action, [attempt, retry, job]), 'Under way · 100 ms through latest recorded event');
  assert.equal(status(action, [{ ...job, finishedAt: instant(1260) }]), 'Finished in 1.26 s');
  for (const outcome of ['error', 'unavailable', 'Failed']) {
    assert.equal(status({ ...action, outcome }), 'Failed after 90 ms');
  }
  assert.match(status({ ...action, finishedAt: null, outcome: 'interrupted' }), /^Interrupted/);
  assert.match(status(action, [{ ...job, outcome: 'interrupted' }]), /^Interrupted/);
});

test('scheduled selection closes immediately but writing can still be running or between attempts', () => {
  const action = row('Reviews', null, 'action', 0, 0, { phase: 'background', outcome: 'ok' });
  const job = row('Writer', action.id, 'job', 10, 300);
  const result = (state, spans = [job]) => status(action, spans, {
    preparation: { cards: [{ result: 'ready' }, { result: state }] },
  });
  assert.match(result('ready', [{ ...job, finishedAt: null }]), /^Under way/);
  assert.equal(result('incomplete'), 'Under way · 300 ms through latest recorded event');
  assert.match(result('incomplete', [{ ...job, finishedAt: null, outcome: 'interrupted' }]), /^Interrupted/);
  assert.equal(result('ready', [{ ...job, outcome: 'error' }, row('Retry', action.id, 'job', 420, 1700)]),
    'Finished in 1.7 s');
  for (const state of ['failed', 'deferred']) assert.equal(result(state), 'Some cards failed · 300 ms total');
  assert.equal(status(action, [job], { preparation: { cards: [{ result: 'deferred' }] } }),
    'Card preparation failed · 300 ms total');
  assert.match(result('invalidated'), /skipped cards/);
  assert.match(result('unknown'), /^Result unknown/);
});

test('a comparison can fail or select nothing, and partial history cannot establish completion', () => {
  const action = row('Compare', null, 'action', 0, 700, { phase: 'background', outcome: 'ok' });
  const comparison = preparation => status(action, [], { preparation });
  assert.equal(comparison({ cards: [], failure: '' }), 'Failed after 700 ms');
  assert.equal(comparison({ cards: [] }), 'Finished in 700 ms');
  for (const preparation of [null, { legacyComparison: true, cards: [] }, { single: true, cards: [{ result: 'ready' }] }]) {
    assert.equal(comparison(preparation), 'Result unknown · 700 ms through latest recorded event');
  }
});

test('preparation explains missing retries, withdrawals and failed comparisons', () => {
  const { document } = new Window();
  const render = preparation => preparationStory(preparation, [{ row: { id: 'retry', outcome: 'interrupted' } }], {
    node(tag, text = '') {
      const el = document.createElement(tag);
      el.textContent = text;
      return el;
    },
    outcome: row => row.outcome,
  });
  const story = render({ others: [], cards: [
    { result: 'ready', status: 'invalidated', detail: 'Withdrawn form', unmatched: [],
      attempts: [{ outcome: 'ready', uncertain: true }], exercises: [{ prompt: 'From memory: windowsill.', servings: [] }] },
    { result: 'incomplete', attempts: [{ outcome: 'rejected' }], exercises: [], unmatched: ['retry'] },
  ] });
  assert.match(story.querySelector('h3').textContent, /1 of 2 ready/);
  for (const text of ['uncertain match by order', 'Withdrawn form', 'windowsill.', 'Writer job interrupted', 'No retry result recorded']) {
    assert.ok(story.textContent.includes(text), text);
  }
  const failed = render({ failure: 'Comparison unavailable', cards: [], others: [] });
  assert.equal(failed.querySelector('h3').textContent, 'Comparison failed');
  assert.ok(failed.textContent.includes('Comparison unavailable'));
});

test('pending and interrupted recall checks remain visible after an answer', () => {
  const action = row('Answer', null, 'action', 0, 500);
  const shadow = { binary: {}, fourWay: null };
  assert.match(status(action, [], { typedRecallShadow: shadow }), /^Under way/);
  assert.match(status(action, [], { typedRecallShadow: { ...shadow, interrupted: true } }), /^Interrupted/);
});

test('a trace toggles beneath its opener and switching openers aborts the old request', () => {
  let focused;
  function button() {
    return {
      setAttribute(name, value) { assert.equal(name, 'aria-expanded'); this.expanded = value; },
      focus() { focused = this; },
    };
  }
  function content() {
    return { replaceChildren() { this.text = ''; } };
  }
  const calls = [];
  const disclosure = createTraceDisclosure((opener, host, signal) => {
    host.text = 'Loading';
    calls.push({ opener, host, signal });
  });
  const action = button();
  const detailCell = content();
  const row = { hidden: true, cells: [detailCell] };
  const lookup = button();
  const entry = content();

  disclosure.toggle(action, row);
  assert.equal(action.expanded, 'true');
  assert.equal(row.hidden, false);
  assert.equal(calls[0].host, detailCell);
  assert.equal(focused, action);

  disclosure.toggle(lookup, entry);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(detailCell.text, '');
  assert.equal(row.hidden, true);
  assert.equal(action.expanded, 'false');
  assert.equal(lookup.expanded, 'true');
  assert.equal(entry.hidden, false);
  assert.equal(calls[1].host, entry);
  assert.equal(focused, lookup);

  disclosure.toggle(lookup, entry);
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(calls.length, 2);
  assert.equal(lookup.expanded, 'false');
  assert.equal(entry.hidden, true);
  assert.equal(focused, lookup);
});

function useTestDocument(t) {
  globalThis.document = {
    createElement(tag) {
      const children = [];
      return {
        tag, children, dataset: {}, attributes: {},
        append(...nodes) { children.push(...nodes); },
        setAttribute(name, value) { this.attributes[name] = value; },
        textContent: '',
      };
    },
  };
  t.after(() => { delete globalThis.document; });
}

function elements(element, tag) {
  const matches = element.tag === tag ? [element] : [];
  return matches.concat(element.children.flatMap(child => elements(child, tag)));
}

test('shadow version presents both disagreement counts, separate matrices and a trace opener', t => {
  useTestDocument(t);
  const stats = { calls: 2, errors: 1, knownUsd: 0.000007, unpriced: 1, pending: 1, interrupted: 0, latency: { count: 2, median: 90, p90: 120 } };
  const section = recallShadowVersion({
    version: 'recall-shadow-v2', threshold: 0.85, answers: 3, binary: stats, fourWay: stats,
    highWithoutEndorsement: 0, endorsedBelowThreshold: 1,
    probabilityBands: [{ judgment: 'valid_alternative', band: '80to85', count: 1 }],
    topLabels: [{ judgment: 'tutor_unavailable', label: 'typo', count: 1 }],
    examples: [{ kind: 'endorsedBelowThreshold', actionId: 'action-1', answerId: 'answer-1' }],
  });
  assert.equal(elements(section, 'h3')[0].textContent, 'Version recall-shadow-v2');
  assert.match(elements(section, 'p')[1].textContent, /2 completed · 1 error · 1 pending · 0 interrupted/);
  assert.match(elements(section, 'p')[2].textContent, /Median 90 ms · p90 120 ms · 2 samples/);
  assert.match(elements(section, 'p')[3].textContent, /Spend \$0\.000007 \+ unknown/);
  assert.deepEqual(elements(section, 'dt').map(cell => cell.textContent), [
    'P(yes) ≥ 0.85 without valid_alternative', 'valid_alternative with P(yes) < 0.85',
  ]);
  assert.deepEqual(elements(section, 'dd').map(cell => cell.textContent), ['0', '1']);
  const [binary, fourWay] = elements(section, 'table');
  const binaryRow = elements(binary, 'tbody')[0].children[0];
  assert.equal(binaryRow.children[0].textContent, 'Valid alternative');
  assert.equal(binaryRow.children[3].dataset.label, '0.80–<0.85');
  assert.equal(binaryRow.children[4].dataset.label, '0.85–<0.90');
  assert.equal(binaryRow.children[5].dataset.label, '≥ 0.90');
  assert.equal(binaryRow.children[3].textContent, '1');
  const unavailable = elements(fourWay, 'tbody')[0].children.at(-1);
  assert.equal(unavailable.children[0].textContent, 'Tutor unavailable');
  assert.equal(unavailable.children[2].dataset.label, 'Likely typo');
  assert.equal(unavailable.children[2].textContent, '1');
  const button = elements(section, 'button')[0];
  assert.equal(button.dataset.action, 'action-1');
  assert.equal(button.attributes['aria-expanded'], 'false');
  assert.ok(elements(section, 'div').some(target => target.id === button.attributes['aria-controls'] && target.hidden));
});

test('shadow answer preserves an endorsed 0.873 and distinguishes pending, interrupted and failed calls', t => {
  useTestDocument(t);
  const shadow = {
    version: 'meaning-v1', answerId: 'answer-1', judgment: 'valid_alternative',
    cue: '两份报告____。', submission: '毫无关系', reference: '毫不相关',
    binary: { model: 'd1-ultra', servedModel: 'd1-ultra-test', selectedId: 'yes', probabilities: { yes: 0.873, no: 0.127 }, elapsedMs: 90 },
    fourWay: null, interrupted: false,
  };
  const detail = recallShadowAnswer(shadow);
  const values = elements(detail, 'dd');
  const fields = Object.fromEntries(elements(detail, 'dt').map((term, index) => [term.textContent, values[index].textContent]));
  assert.equal(fields['Tutor judgment'], 'Valid alternative');
  assert.equal(fields.Cue, '两份报告____。');
  assert.equal(fields.Submission, '毫无关系');
  assert.equal(fields.Reference, '毫不相关');
  assert.equal(fields.Selected, 'Yes');
  assert.equal(fields['P(yes)'], '0.873');
  assert.equal(fields['Save wait'], '—');
  assert.equal(fields['Model time'], '90 ms');
  assert.equal(elements(detail, 'p')[0].textContent, 'Pending');
  assert.equal(elements(recallShadowAnswer({ ...shadow, interrupted: true }), 'p')[0].textContent, 'Interrupted');
  const failed = recallShadowAnswer({ ...shadow, fourWay: { model: 'd1-ultra', saveMs: 1400, elapsedMs: 1200, error: 'timeout' } });
  assert.equal(elements(failed, 'dd').at(-3).textContent, '1.4 s');
  assert.equal(elements(failed, 'dd').at(-2).textContent, '1.2 s');
  assert.equal(elements(failed, 'dt').at(-1).textContent, 'Error');
  assert.equal(elements(failed, 'dd').at(-1).textContent, 'timeout');
});
