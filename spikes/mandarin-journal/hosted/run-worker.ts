import { start } from './config.ts';
import { runWorker } from './worker.ts';

const { pool, release } = await start('worker');
const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => stop.abort());
try {
  console.log('Journal worker ready');
  await runWorker(pool, stop.signal);
} catch {
  throw new Error('Journal worker stopped unexpectedly');
} finally {
  release.close();
  await pool.end();
}
