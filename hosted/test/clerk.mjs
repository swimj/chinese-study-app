import assert from 'node:assert/strict';

// In-memory Clerk instance behind the isolated server's intercepted fetch.
// Signup transfers the public metadata from the actual outgoing invitation.
export function clerkFixture() {
  const invites = [], users = [], requests = [];
  async function invitations({ url, method, body }) {
    assert.doesNotMatch(decodeURIComponent(url), /@|user_/);
    const { pathname, searchParams } = new URL(url);
    requests.push(pathname);
    if (pathname === '/v1/users') {
      assert.equal(method, 'GET');
      const offset = Number(searchParams.get('offset'));
      return { data: users.slice(offset, offset + Number(searchParams.get('limit'))) };
    }
    assert.equal(pathname, '/v1/invitations');
    if (method === 'POST') {
      const row = { ...body, id: 'inv_' + invites.length, created_at: Date.now(), status: 'pending', url: 'private-ticket' };
      invites.push(row);
      return { data: row };
    }
    const status = searchParams.get('status');
    const data = invites.filter(row => status ? row.status === status : row.status !== 'revoked');
    return { data: { data, total_count: data.length } };
  }

  function accept(who) {
    const invite = invites.find(row => row.email_address === email(who) && row.status === 'pending');
    assert.ok(invite);
    invite.status = 'accepted';
    const user = { id: 'user_' + who, public_metadata: structuredClone(invite.public_metadata),
      primary_email_address_id: 'address', email_addresses: [
        { id: 'address', email_address: invite.email_address, verification: { status: 'verified' } },
      ] };
    users.push(user);
    return { invite, user };
  }

  async function signup(app, who) {
    await app.json(directory, { action: 'send', email: email(who) });
    return accept(who);
  }
  return { invitations, requests, users, invites, accept, signup };
}

export const email = who => who.toLowerCase() + '@example.test';
export const directory = '/api/operator/invitations';
