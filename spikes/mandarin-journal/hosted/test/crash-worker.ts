import { loopback, provider } from './fake-provider.ts';
import { channel } from 'node:diagnostics_channel';
import { queue } from '../storage/transaction.ts';
import { claim } from '../storage/jobs.ts';
import { replyStub, stub, workOnce } from '../worker.ts';
import { connect } from './fixture.ts';

const [, , learner, phase, port] = process.argv;
if (port) loopback(Number(port));
const pool = connect('journal_worker');
const scope = (await queue(pool)).find(s => s.learnerId === learner);
if (!scope) throw new Error('No worker scope');

function pause(): Promise<never> {
  process.send!(phase);
  setInterval(() => {}, 1000);
  return new Promise(() => {});
}

channel('journal.stage').subscribe(event => {
  const { name, waitUntil } = event as { name: string; waitUntil: (work: Promise<void>) => void };
  if (name === phase) waitUntil(pause());
});
if (phase === 'claimed') {
  if (!await claim(pool, scope)) throw new Error('No claim');
  await pause();
}
const published = await workOnce(pool, scope, async input => {
  const reply = await stub(input);
  if (phase === 'replied') await pause();
  return reply;
}, port ? provider() : replyStub);
if (phase.startsWith('reply.')) throw new Error('Missed reply stage');
if (!published) throw new Error('No publication');
await pause();
