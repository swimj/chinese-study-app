import { z } from 'zod';
import { createInvitation } from './hosted-clerk-invite.ts';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('send'), email: z.string().trim().max(254).pipe(z.email()) }),
  z.strictObject({ action: z.literal('cancel'), id }),
  z.strictObject({ action: z.literal('resend'), id, status: z.enum(['pending', 'expired', 'cancelled']) }),
]);
const invitation = z.object({
  id, email_address: z.string(), status: z.enum(['pending', 'accepted', 'expired', 'revoked']),
  revoked: z.boolean().optional(), created_at: z.number(), expires_at: z.number().nullish(),
});
const page = z.object({ data: z.array(invitation), total_count: z.number().int().nonnegative() });

function summary(row: z.infer<typeof invitation>) {
  const status = row.revoked || row.status === 'revoked' ? 'cancelled' :
    row.status === 'pending' && row.expires_at != null && row.expires_at <= Date.now() ? 'expired' : row.status;
  return { id: row.id, email: row.email_address, sent: row.created_at, status };
}

class Refusal extends Error {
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
function clerk(secret: string) {
  const signal = AbortSignal.timeout(10_000);
  async function request(path: string, body?: object) {
    const response = await fetch('https://api.clerk.com/v1/invitations' + path, {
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

  async function list(status?: 'pending' | 'revoked') {
    const rows = [];
    do {
      const query = '?paginated=true&limit=100&offset=' + rows.length;
      const result = page.parse(await request(status ? query + '&status=' + status : query));
      rows.push(...result.data.map(summary));
      if (rows.length >= result.total_count) return rows;
      if (!result.data.length) throw new Error();
    } while (true);
  }

  return {
    pending: () => list('pending'),
    async all() {
      // The default list excludes revoked invitations.
      const pages = await Promise.all([list(), list('revoked')]);
      const unique = new Map(pages.flat().map(row => [row.id, row]));
      return [...unique.values()].sort((a, b) => b.sent - a.sent);
    },
    async revoke(target: string) {
      const row = invitation.parse(await request('/' + target + '/revoke', {}));
      if (row.id !== target || summary(row).status !== 'cancelled') throw new Error();
    },
    invitations: {
      async createInvitation({ emailAddress, redirectUrl, notify }: { emailAddress: string; redirectUrl: string; notify: boolean }) {
        return z.object({ id }).parse(await request('', { email_address: emailAddress, redirect_url: redirectUrl, notify }));
      },
    },
  };
}

const failure = (status: number, error: string, refresh = status === 409) => ({ status, body: { error, refresh } });
const ok = (body: object) => ({ status: 200, body });

export function invitationService(origin: string, instance: string, secret?: string) {
  // One operator console on web. Don't queue a second mutation behind a slow
  // one. Across restarts Clerk's pending-invitation guard remains authoritative.
  let changing = false;
  return async function handle(input?: unknown) {
    if (!secret) return ok({ unavailable: 'Invitations aren’t set up. Add a sealed Clerk secret key to the web service.' });
    if (!secret.startsWith(instance === 'development' ? 'sk_test_' : 'sk_live_'))
      return ok({ unavailable: 'The Clerk secret key must match the ' + instance + ' instance. Check the web service settings.' });

    const client = clerk(secret);
    const reading = input === undefined;
    if (!reading && changing) return failure(409, 'An invitation change is in progress. Refresh in a moment.');
    if (!reading) changing = true;
    let phase: 'read' | 'cancel' | 'send' = 'read';
    let cancelled = false, replacing = false;
    try {
      if (reading) return ok({ invitations: await client.all() });
      const parsed = action.safeParse(input);
      if (!parsed.success) return failure(400, 'Check the invitation and enter a valid email address.');
      const data = parsed.data;
      replacing = data.action === 'resend';
      let email: string;
      if (data.action === 'send') {
        email = data.email;
        const rows = await client.pending();
        if (rows.some(row => row.email.toLowerCase() === email.toLowerCase() && row.status === 'pending'))
          return failure(409, 'An invitation is already pending for this address. Use Send again to replace it.');
      } else {
        const rows = await client.all();
        const row = rows.find(r => r.id === data.id);
        if (!row || row.status !== (data.action === 'cancel' ? 'pending' : data.status))
          return failure(409, 'This invitation has changed. Refresh the list.');
        email = row.email;
        if (data.action === 'resend' && rows.some(other => other.id !== row.id &&
            other.email.toLowerCase() === row.email.toLowerCase() && (other.status === 'pending' || other.sent > row.sent)))
          return failure(409, 'Check the latest invitation for this address first.');
        if (row.status === 'pending') {
          phase = 'cancel';
          await client.revoke(row.id);
          cancelled = true;
        }
        if (data.action === 'cancel') return ok({ cancelled });
      }
      phase = 'send';
      await createInvitation(client, email, origin);
      return ok({ sent: true });
    } catch (error) {
      const prefix = cancelled ? 'The old link was cancelled. ' : '';
      if (error instanceof Refusal) {
        const replacement = replacing && phase !== 'read' ? 'No replacement was sent. ' : '';
        return failure(error.status, prefix + replacement + error.message, cancelled || error.status === 409);
      }
      const detail = phase === 'read' ? 'Couldn’t load invitations from Clerk. Try refreshing.' :
        phase === 'cancel' ? 'Couldn’t confirm cancellation with Clerk. No new link was sent. Refresh to check.' :
        'Couldn’t confirm delivery with Clerk. Refresh before trying again.';
      return failure(502, prefix + detail, phase !== 'read');
    } finally {
      if (!reading) changing = false;
    }
  };
}
