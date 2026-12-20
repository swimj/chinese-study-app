import { channel } from 'node:diagnostics_channel';

// In-process observers only. Publish outside transactions, so even a
// suspended observer never holds the control lock or a pooled connection.
// Input events include private text. Never forward them to a log.
const stages = channel('journal.stage');
export async function stage(name: string, learnerId: string, input?: unknown) {
  if (!stages.hasSubscribers) return;
  const pending: Promise<void>[] = [];
  stages.publish({ name, learnerId, input, waitUntil: (work: Promise<void>) => pending.push(work) });
  await Promise.all(pending);
}
