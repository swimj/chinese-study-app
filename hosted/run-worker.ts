import { start } from './config.ts';

// Configure providers before importing the shared engine, which captures
// its backend once. The web service has no need for provider credentials.
process.env.OPENAI_AGENTS_DISABLE_TRACING = '1';
const models = process.env.JOURNAL_MODELS ?? 'off';
if (models === 'off') {
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  process.env.JOURNAL_DEMO = '1';
} else if (models !== 'live' || !process.env.OPENAI_API_KEY || !process.env.OPENROUTER_API_KEY || process.env.JOURNAL_DEMO) {
  throw new Error('Use JOURNAL_MODELS=off or live with both provider keys and no demo override.');
}

function fatal(): never {
  // A failed commit invalidates all in-memory decisions. The supervisor
  // restarts from durable requests. Never print an SQL or provider payload.
  console.error('Journal worker lost its committed state. Restart the worker.');
  process.exit(1);
}
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
const { checkpointProviderCalls, runWorker } = await import('./worker.ts');
checkpointProviderCalls();
const { pool, release } = await start('worker');
await runWorker(pool, release, fatal);
console.log('Journal worker ready');
process.send?.({ type: 'listening' });
