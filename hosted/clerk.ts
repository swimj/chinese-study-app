import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const publicMetadata = z.object({ journalInvitation: z.unknown().optional() }).nullish();
const marker = z.object({ origin: z.string(), id: z.uuid() });
const user = z.object({
  id: z.string().regex(/^user_[a-zA-Z0-9]+$/),
  primary_email_address_id: z.string().nullish(),
  email_addresses: z.array(z.object({
    id: z.string(), email_address: z.string().min(1), verification: z.object({ status: z.string() }).nullish(),
  })),
  public_metadata: publicMetadata,
});
const invitation = z.object({
  id, public_metadata: publicMetadata, email_address: z.string().min(1), status: z.enum(['pending', 'accepted', 'expired', 'revoked']),
  revoked: z.boolean().optional(), created_at: z.number(), expires_at: z.number().nullish(),
});
const page = z.object({ data: z.array(invitation), total_count: z.number().int().nonnegative() });

export function summary(row: z.infer<typeof invitation>) {
  const status = row.revoked || row.status === 'revoked' ? 'cancelled' :
    row.status === 'pending' && row.expires_at != null && row.expires_at <= Date.now() ? 'expired' : row.status;
  return { id: row.id, email: row.email_address, sent: row.created_at, status };
}

export class Refusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function rejected(status: number, code?: string) {
  if (status >= 500) return new Error();
  if (status === 429) return new Refusal(429, 'Clerk’s rate limit was reached. Try again later.');
  if (code === 'not_allowed_access') return new Refusal(400, 'Clerk blocked this address. Check for an existing account or signup restrictions.');
  if (status === 401 || status === 403) return new Refusal(503, 'Clerk refused access. Check the web service’s secret key.');
  if (code === 'duplicate_record') return new Refusal(409, 'An invitation is already pending for this address.');
  if (['form_identifier_exists', 'email_address_exists', 'invitation_already_accepted'].includes(code ?? ''))
    return new Refusal(409, 'This address already has an account. Ask them to sign in.');
  if (code === 'form_param_format_invalid' || code === 'form_identifier_invalid')
    return new Refusal(400, 'Enter a valid email address.');
  if (status === 404 || code === 'invitation_already_revoked')
    return new Refusal(409, 'This invitation is no longer active. Refresh the list.');
  if (status === 400 || status === 422) return new Refusal(400, 'Clerk declined the request. Check the address and invitation settings.');
  return new Error();
}

// Use a fixed destination, one deadline for the entire operation and no automatic
// retries. Never forward provider messages, metadata or signup tickets.
export function clerk(secret: string) {
  const signal = AbortSignal.timeout(10_000);
  async function request(path: string, body?: object) {
    const response = await fetch('https://api.clerk.com/v1' + path, {
      signal, redirect: 'error', method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json', 'Clerk-API-Version': '2026-05-12' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = z.object({ errors: z.array(z.object({ code: z.string() })) }).safeParse(await response.json().catch(() => null));
      throw rejected(response.status, error.data?.errors[0]?.code);
    }
    return response.json();
  }

  async function list(status?: 'pending' | 'revoked' | 'accepted') {
    const rows = [];
    do {
      const query = '/invitations?paginated=true&limit=100&offset=' + rows.length;
      const result = page.parse(await request(status ? query + '&status=' + status : query));
      rows.push(...result.data);
      if (rows.length >= result.total_count) return rows;
      if (!result.data.length) throw new Error();
    } while (true);
  }

  return {
    async pending() { return (await list('pending')).map(summary); },
    accepted: () => list('accepted'),
    // The pilot uses a small dedicated instance. Page by offset so neither
    // user ids nor email addresses appear in any URL, even on Clerk requests.
    async users() {
      const users = [];
      do {
        const batch = z.array(user).parse(await request('/users?limit=100&offset=' + users.length));
        users.push(...batch);
        if (batch.length < 100) return users;
      } while (true);
    },
    async all() {
      // The default list excludes revoked invitations.
      const pages = await Promise.all([list(), list('revoked')]);
      const unique = new Map(pages.flat().map(row => [row.id, row]));
      return [...unique.values()].sort((a, b) => b.created_at - a.created_at);
    },
    async revoke(target: string) {
      const row = invitation.parse(await request('/invitations/' + target + '/revoke', {}));
      if (row.id !== target || summary(row).status !== 'cancelled') throw new Error();
    },
    invitations: {
      async createInvitation({ emailAddress, redirectUrl, notify }: { emailAddress: string; redirectUrl: string; notify: boolean }) {
        return z.object({ id }).parse(await request('/invitations', {
          email_address: emailAddress, redirect_url: redirectUrl, notify,
          public_metadata: { journalInvitation: { origin: redirectUrl, id: randomUUID() } },
        }));
      },
    },
  };
}

export type ClerkUser = z.infer<typeof user>;
export type Invitation = z.infer<typeof invitation>;

export function verifiedAddresses(person: ClerkUser) {
  return person.email_addresses.filter(address => address.verification?.status === 'verified');
}

// Clerk copies backend-written invitation metadata to the accepting user.
// Even a verified email by itself could later belong to a different account.
// Only an operator can recover a signup with missing (never conflicting) metadata.
export function acceptedInvitation(origin: string, person: ClerkUser, rows: Invitation[], recovery = false) {
  const copied = person.public_metadata?.journalInvitation;
  const proof = marker.safeParse(copied).data;
  return rows.find(row => {
    if (row.status !== 'accepted' || row.revoked || (row.expires_at != null && row.expires_at <= Date.now())) return false;
    const tag = row.public_metadata?.journalInvitation;
    const sent = marker.safeParse(tag).data;
    if (tag !== undefined && sent?.origin !== origin) return false;
    if (!recovery || copied !== undefined) {
      if (!sent || proof?.origin !== origin || sent.id !== proof.id) return false;
    }
    return verifiedAddresses(person).some(address => address.email_address.toLowerCase() === row.email_address.toLowerCase());
  });
}
