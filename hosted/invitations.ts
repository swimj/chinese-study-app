import { createHash } from 'node:crypto';
import { z } from 'zod';
import { acceptedInvitation, clerk, Refusal, summary, verifiedAddresses } from './clerk.ts';
import { createInvitation } from './hosted-clerk-invite.ts';
import type { operatorAccounts } from './storage/access.ts';
import { AccessDenied } from './storage/transaction.ts';

type Accounts = ReturnType<typeof operatorAccounts>;
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('send'), email: z.string().trim().max(254).pipe(z.email()) }),
  z.strictObject({ action: z.literal('cancel'), id }),
  z.strictObject({ action: z.literal('resend'), id, status: z.enum(['pending', 'expired', 'cancelled']) }),
  z.strictObject({ action: z.enum(['open', 'enable', 'disable']), person: id }),
]);
const failure = (status: number, error: string, refresh = status === 409) => ({ status, body: { error, refresh } });
const ok = (body: object) => ({ status: 200, body });

async function directory(client: ReturnType<typeof clerk>, origin: string, accounts: Accounts) {
  const [rows, users] = await Promise.all([client.all(), client.users()]);
  const bound = await accounts.list(users.map(user => user.id));
  const people = [];
  for (const user of users) {
    const account = bound.get(user.id);
    if (account?.kind === 'operator' || account?.kind === 'synthetic') continue;
    const addresses = verifiedAddresses(user);
    const primary = addresses.find(a => a.id === user.primary_email_address_id) ?? addresses[0];
    const email = account ? primary?.email_address : acceptedInvitation(origin, user, rows, true)?.email_address;
    if (!email) continue;
    const status = !account ? 'ready' : account.kind === 'reserved' ? 'reserved' : account.enabled ? 'joined' : 'off';
    // Recompute from fresh Clerk and database records on every action. A
    // stale confirmation can't follow a reassigned address or access change.
    const id = createHash('sha256').update(JSON.stringify([user.id, email, account?.generation])).digest('base64url');
    people.push({ subject: user.id, account, display: { id, email, status } });
  }
  return { invitations: rows.map(summary), people };
}

export function invitationService(origin: string, instance: string, secret?: string) {
  const configured = secret?.startsWith(instance === 'development' ? 'sk_test_' : 'sk_live_');
  async function accepts(subject: string) {
    if (!secret || !configured) return false;
    const client = clerk(secret);
    const [users, rows] = await Promise.all([client.users(), client.accepted()]);
    const person = users.find(user => user.id === subject);
    return !!person && !!acceptedInvitation(origin, person, rows);
  }

  // One operator console on web. Don't queue a second mutation behind a slow
  // one. Across restarts Clerk's pending-invitation guard remains authoritative.
  let changing = false;
  async function handle(input: unknown, accounts: Accounts) {
    if (!secret) return ok({ unavailable: 'Invitations aren’t set up. Add a sealed Clerk secret key to the web service.' });
    if (!configured)
      return ok({ unavailable: 'The Clerk secret key must match the ' + instance + ' instance. Check the web service settings.' });

    const client = clerk(secret);
    const reading = input === undefined;
    if (!reading && changing) return failure(409, 'An invitation change is in progress. Refresh in a moment.');
    if (!reading) changing = true;
    let phase: 'read' | 'cancel' | 'send' | 'access' = 'read';
    let cancelled = false, replacing = false;
    try {
      if (reading) {
        const { invitations, people } = await directory(client, origin, accounts);
        return ok({ invitations, people: people.map(p => p.display) });
      }
      const parsed = action.safeParse(input);
      if (!parsed.success) return failure(400, 'Check the invitation and enter a valid email address.');
      const data = parsed.data;
      if ('person' in data) {
        const { people } = await directory(client, origin, accounts);
        const target = people.find(p => p.display.id === data.person);
        const stale = failure(409, 'Access has changed. Check the refreshed list.');
        if (!target) return stale;
        phase = 'access';
        const { account, subject } = target;
        const changed = data.action === 'open' ? !account && await accounts.open(subject) :
          account?.kind === 'learner' && await accounts.setAccess(account, data.action === 'enable');
        return changed ? ok({ changed }) : stale;
      }
      replacing = data.action === 'resend';
      let email: string;
      if (data.action === 'send') {
        email = data.email;
        const rows = await client.pending();
        if (rows.some(row => row.email.toLowerCase() === email.toLowerCase() && row.status === 'pending'))
          return failure(409, 'An invitation is already pending for this address. Use Send again to replace it.');
      } else {
        const rows = (await client.all()).map(summary);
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
      if (error instanceof AccessDenied) throw error;
      if (phase === 'access') return failure(503, 'Couldn’t confirm the access change. Refresh to check.', true);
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
  }
  return { handle, accepts: configured ? accepts : undefined };
}
