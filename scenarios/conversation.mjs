import assert from 'node:assert/strict';

// The browser treats deltas as provisional. Even errors can arrive on HTTP 200.
export async function send(app, action) {
  const res = await app.request('/api/action', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
    body: JSON.stringify({ id: crypto.randomUUID(), ...action }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/x-ndjson/);
  return res;
}

export async function read(res, errorStatus) {
  const lines = (await res.text()).trim().split('\n').map(line => JSON.parse(line));
  const last = lines.pop();
  assert.ok(lines.every(line => line.type === 'delta'));
  assert.equal(last.type, errorStatus ? 'error' : 'done', last.error);
  if (errorStatus) assert.equal(last.status, errorStatus);
  return { draft: lines.map(line => line.text).join(''), state: last.state };
}

export const texts = turns => turns.map(turn => turn.text);
