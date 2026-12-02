import test from 'node:test';
import assert from 'node:assert/strict';
import { actionSpend, createTraceDisclosure, money, sortRows, traceLayout } from './public/model-activity.js';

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
