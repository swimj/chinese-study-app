import { createClerkClient } from '@clerk/backend';
import {
  HostedClerkInviteError,
  inviteHostedLearner,
} from './hosted-clerk-invite.ts';

try {
  const [arg, extra] = process.argv.slice(2);
  if (!arg?.startsWith('--email-env=') || extra !== undefined) {
    throw new HostedClerkInviteError('INVALID_EMAIL_ENV_NAME');
  }
  const result = await inviteHostedLearner({
    client: createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY }),
    emailEnvName: arg.slice('--email-env='.length).trim(),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  const code = error instanceof HostedClerkInviteError ? error.safeCode : 'CLERK_INVITE_FAILED';
  process.stderr.write(`${JSON.stringify({ status: 'failed', code })}\n`);
  process.exitCode = 1;
}
