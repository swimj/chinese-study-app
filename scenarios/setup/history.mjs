import assert from 'node:assert/strict';

// The small scenario journals fit on the first page. Inspect the same details
// a learner sees, including all the words under a single day.
export function savedRows(state) {
  assert.ok(!state.history.next, 'Scenario expects a single page of History');
  return state.history.entries.filter(entry => entry.label === 'Saved');
}

export async function savedDetails(app, state) {
  const pieces = [];
  for (const row of savedRows(state)) {
    const { detail } = await app.json('/api/history?open=' + encodeURIComponent(row.key));
    pieces.push(...(detail.words ?? [detail.save]));
  }
  return pieces;
}
