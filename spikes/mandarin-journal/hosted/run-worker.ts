import { start } from './config.ts';
import { replyProvider } from './provider.ts';
import { runWorker, replyStub } from './worker.ts';

const replies = replyProvider(process.env);
const { pool, release } = await start('worker');
const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => stop.abort());
try {
  console.log('Journal worker ready');
  await runWorker(pool, stop.signal, undefined, replies === 'off' ? undefined : replies === 'synthetic' ? replyStub : replies);
} catch {
  throw new Error('Journal worker stopped unexpectedly');
} finally {
  release.close();
  await pool.end();
}
