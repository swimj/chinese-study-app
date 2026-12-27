import { readFileSync } from 'node:fs';
import { decisionKeyName, runDecision } from '../lookup-experiment/decision-provider.ts';
import { limits, manifest, observation, prefix, projectName, region, serviceName, trials, type Run } from './experiment.ts';

export async function execute(run: Run, budget = limits) {
  const start = performance.now();
  const env = process.env;
  const actual = env.RAILWAY_REPLICA_REGION;
  if (actual !== region || !env.RAILWAY_REPLICA_ID || !env.RAILWAY_DEPLOYMENT_ID ||
      env.RAILWAY_PROJECT_NAME !== projectName || env.RAILWAY_SERVICE_NAME !== serviceName) {
    throw new Error('Unexpected runtime');
  }
  const jobs = trials(run.experiment);
  if (!jobs.length || jobs.length > budget.calls || jobs.some(j => !env[decisionKeyName(j.arm)])) {
    throw new Error('Check panel size and provider keys');
  }
  const tag = prefix(run, env.RAILWAY_DEPLOYMENT_ID);
  for (const [index, { arm, input, timeoutMs }] of jobs.entries()) {
    // Never shorten the live deadline to squeeze in one more sample.
    if (performance.now() - start + timeoutMs > budget.milliseconds) throw new Error('Time limit');
    const at = new Date().toISOString();
    const { elapsedMs, selectedId, probabilities, confidence, providerConfidence, costUsd, error } =
      await runDecision(arm, input.question, input.options, input.state, timeoutMs);
    // Keep raw responses, request bodies and all free-form provider text off stdout.
    const row = observation.parse({ index, at, elapsedMs, selectedId, probabilities, confidence, providerConfidence,
      costUsd, error: !error || /^(Decision timed out|Decision transport failed|HTTP \d{3})$/.test(error)
        ? error : 'Invalid decision' });
    console.log(tag + JSON.stringify(row));
  }
  if (performance.now() - start >= budget.milliseconds) throw new Error('Time limit');
  console.log(tag + JSON.stringify({ complete: jobs.length, region: actual, revision: run.revision }));
}

if (import.meta.main) {
  // Bound a stalled request independently of the per-call AbortSignal.
  const timer = setTimeout(() => process.exit(1), limits.milliseconds);
  try {
    await execute(manifest.parse(JSON.parse(readFileSync(new URL('./run.json', import.meta.url), 'utf8'))));
  } catch {
    console.error('Incomplete experiment. Check placement, keys and limits.');
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
}
