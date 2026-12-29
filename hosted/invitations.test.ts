import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { invitationService } from './invitations.ts';

const origin = 'https://study.example.test';
const secret = 'sk_test_fixture';
const email = 'learner@example.test';
const send = { action: 'send', email };
const pending = { id: 'inv_A', email_address: email, created_at: 4, status: 'pending', url: 'private-ticket' };
const resend = { action: 'resend', id: pending.id, status: 'pending' };
const cancel = { action: 'cancel', id: pending.id };

function service(instance: string, key: string) {
  const { handle } = invitationService(origin, instance, key);
  return (input?: unknown) => handle(input, {
    list: async () => new Map(), open: async () => assert.fail(), setAccess: async () => assert.fail(),
  });
}

function fixture(t: TestContext) {
  const rows = [{ ...pending }];
  const posts: string[] = [];
  let failure: [number, string] | undefined;
  let lost: 'revoke' | 'create' | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { origin: provider, pathname, searchParams } = new URL(url);
    assert.equal(provider, 'https://api.clerk.com');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + secret);
    assert.ok(!decodeURIComponent(url).includes(email));
    if (init.method === 'GET') {
      if (pathname === '/v1/users') return Response.json([]);
      const status = searchParams.get('status');
      const matches = rows.filter(row => status ? row.status === status : row.status !== 'revoked');
      const offset = Number(searchParams.get('offset'));
      return Response.json({ data: matches.slice(offset, offset + 1), total_count: matches.length });
    }
    posts.push(pathname);
    if (pathname === '/v1/invitations/inv_A/revoke') {
      rows[0].status = 'revoked';
      if (lost === 'revoke') throw new Error(secret + email);
      return Response.json(rows[0]);
    }
    assert.equal(pathname, '/v1/invitations');
    const { public_metadata, ...input } = JSON.parse(String(init.body));
    assert.equal(public_metadata.journalInvitation.origin, origin);
    assert.match(public_metadata.journalInvitation.id, /^[a-f0-9-]{36}$/);
    assert.deepEqual(input, { email_address: email, notify: true, redirect_url: 'https://study.example.test' });
    if (failure) return Response.json({ errors: [{ code: failure[1], message: secret + email }] }, { status: failure[0] });
    const created = { ...pending, id: 'inv_new', created_at: 5 };
    rows.unshift(created);
    if (lost === 'create') throw new Error(secret + email);
    return Response.json(created);
  });
  return { handle: service('development', secret), rows, posts,
    loseReply: (step: 'create' | 'revoke') => { lost = step; },
    reject: (status: number, code: string) => { failure = [status, code]; } };
}

test('missing or mismatched web keys cannot make requests', async t => {
  const calls = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  for (const [instance, key, reason] of [['development', '', /set up/], ['production', secret, /production/],
    ['development', 'sk_live_fixture', /development/]] as const) {
    const handle = service(instance, key);
    for (const input of [undefined, send, resend, cancel]) {
      const result = JSON.stringify((await handle(input)).body);
      assert.match(result, reason);
      assert.doesNotMatch(result, /fixture/);
    }
  }
  assert.equal(calls.mock.callCount(), 0);
});

test('paged Clerk history uses only display fields, including dashboard changes and expiry', async t => {
  const { handle, rows } = fixture(t);
  rows.push({ ...pending, id: 'inv_B', created_at: 3 }, { ...pending, id: 'inv_C', status: 'expired', created_at: 2 });
  assert.deepEqual((await handle()).body, { people: [], invitations: [
    { id: 'inv_A', status: 'pending', email, sent: 4 }, { id: 'inv_B', status: 'pending', email, sent: 3 },
    { id: 'inv_C', status: 'expired', email, sent: 2 },
  ] });
  rows[0].status = 'accepted';
  rows[1].status = 'revoked';
  assert.deepEqual((await handle()).body, { people: [], invitations: [
    { id: 'inv_A', status: 'accepted', email, sent: 4 }, { id: 'inv_B', status: 'cancelled', email, sent: 3 },
    { id: 'inv_C', status: 'expired', email, sent: 2 },
  ] });
  assert.equal((await handle(cancel)).status, 409);
});

test('send and replacement retries after lost replies cannot send a second email', async t => {
  const { handle, posts, rows } = fixture(t);
  rows.length = 0;
  assert.equal((await handle({ ...send, email: 'invalid' })).status, 400);
  assert.equal((await handle(send)).status, 200);
  const restarted = service('development', secret);
  assert.equal((await restarted({ ...send, email: email.toUpperCase() })).status, 409);
  rows[0] = { ...pending };
  assert.equal((await restarted(resend)).status, 200);
  assert.equal((await restarted(resend)).status, 409);
  assert.deepEqual(posts, ['/v1/invitations', '/v1/invitations/inv_A/revoke', '/v1/invitations']);
  assert.deepEqual(rows.map(r => r.status), ['pending', 'revoked']);
});

test('cancel and send again use fresh Clerk state and cannot substitute another address', async t => {
  const { handle, posts } = fixture(t);
  assert.equal((await handle({ ...resend, email: 'other@example.test' })).status, 400);
  assert.equal((await handle(cancel)).status, 200);
  assert.equal((await handle(cancel)).status, 409);
  assert.equal((await handle({ ...resend, status: 'cancelled' })).status, 200);
  assert.deepEqual(posts, ['/v1/invitations/inv_A/revoke', '/v1/invitations']);
});

test('Clerk failures are specific without leaking provider messages or claiming an uncertain outcome', async t => {
  const { handle, rows, reject } = fixture(t);
  for (const [status, code, message] of [
    [400, 'duplicate_record', /already pending/], [422, 'form_identifier_exists', /already has an account/],
    [422, 'email_address_exists', /already has an account/], [429, 'rate', /rate limit/],
    [403, 'not_allowed_access', /existing account/], [503, 'unavailable', /confirm delivery/],
  ] as const) {
    rows[0] = { ...pending };
    reject(status, code);
    const result = JSON.stringify((await handle(resend)).body);
    assert.match(result, /old link was cancelled/);
    assert.match(result, message);
    if (status === 503) assert.doesNotMatch(result, /No replacement/);
    else assert.match(result, /No replacement/);
    assert.doesNotMatch(result, /fixture|example.test|private-ticket/);
  }
});

test('losing a reply at either replacement step never repeats the mutation', async t => {
  const { handle, posts, rows, loseReply } = fixture(t);
  loseReply('revoke');
  const uncertain = await handle(resend);
  assert.deepEqual(uncertain.body, {
    error: 'Couldn’t confirm cancellation with Clerk. No new link was sent. Refresh to check.', refresh: true,
  });
  assert.equal((await handle(resend)).status, 409);
  assert.deepEqual(posts, ['/v1/invitations/inv_A/revoke']);
  rows[0] = { ...pending };
  loseReply('create');
  const partial = await handle(resend);
  assert.deepEqual(partial.body, {
    error: 'The old link was cancelled. Couldn’t confirm delivery with Clerk. Refresh before trying again.', refresh: true,
  });
  assert.equal((await handle(resend)).status, 409);
  assert.equal((await handle(send)).status, 409);
  assert.equal(posts.length, 3);
});
