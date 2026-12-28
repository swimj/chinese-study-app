import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import type { Timing } from '../lookup-experiment/decision-probes.ts';
import { decisionKeyName, runDecision, runNativeDecision, type DecisionResult } from '../lookup-experiment/decision-provider.ts';
import { experiments, manifest, observation, prefix, projectName, railwayRegion, region, serviceName, trials, type Run } from './experiment.ts';
import { measure, newAgent } from './transport.ts';

// Only these locally constructed messages may reach the deployment log.
class WorkerStop extends Error {}
const timeLimit = 'Time limit reached.';

export async function execute(run: Run, budget: { calls: number; milliseconds: number } = experiments[run.experiment].limits,
  pause: (ms: number) => Promise<void> = wait) {
  const start = performance.now();
  const env = process.env;
  const actual = railwayRegion.safeParse(env.RAILWAY_REPLICA_REGION).data;
  if (actual !== region) {
    throw new WorkerStop(`RAILWAY_REPLICA_REGION is ${actual ?? 'unconfirmed'}. Expected Singapore (${region}).`);
  }
  if (env.RAILWAY_PROJECT_NAME !== projectName) throw new WorkerStop(`Wrong Railway project name. Expected ${projectName}.`);
  if (env.RAILWAY_SERVICE_NAME !== serviceName) throw new WorkerStop(`Wrong Railway service name. Expected ${serviceName}.`);
  if (!env.RAILWAY_DEPLOYMENT_ID?.trim()) throw new WorkerStop('Missing RAILWAY_DEPLOYMENT_ID.');
  if (!env.RAILWAY_REPLICA_ID?.trim()) throw new WorkerStop('Missing RAILWAY_REPLICA_ID.');
  const jobs = trials(run.experiment);
  if (!jobs.length) throw new WorkerStop('Empty experiment panel.');
  if (jobs.length > budget.calls) throw new WorkerStop(`Call limit of ${budget.calls} exceeded by panel of ${jobs.length}.`);
  const keys = jobs.map(job => 'probe' in job
    ? job.probe.route === 'openai' ? 'OPENAI_API_KEY' : 'OPENROUTER_API_KEY'
    : decisionKeyName(job.arm));
  const missing = [...new Set(keys)].filter(key => !env[key]?.trim());
  if (missing.length) throw new WorkerStop(`Missing ${missing.join(', ')}.`);
  const tag = prefix(run, env.RAILWAY_DEPLOYMENT_ID);
  let agent: ReturnType<typeof newAgent> | undefined;
  try {
    for (const [index, job] of jobs.entries()) {
      const { input, timeoutMs } = job;
      if ('probe' in job && job.probe.experiment === 'lookup-timing' && index) {
        const gap = job.probe.requested === 'reuse' ? 50 : 6_000;
        if (performance.now() - start + gap + timeoutMs > budget.milliseconds) throw new WorkerStop(timeLimit);
        await pause(gap);
      }
      // Never shorten a deadline to squeeze in one more sample.
      if (performance.now() - start + timeoutMs > budget.milliseconds) throw new WorkerStop(timeLimit);
      const at = new Date().toISOString();
      let decision: DecisionResult;
      let timing: Timing | undefined;
      if ('probe' in job) {
        const { requested, route } = job.probe;
        if (requested === 'new') {
          agent?.destroy();
          agent = newAgent();
        }
        if (!agent) throw new Error('Reuse requires an earlier request');
        const transport = measure(agent, route);
        timing = transport.timing;
        decision = await runNativeDecision(job.model, input.question, input.options, input.state, timeoutMs,
          route === 'openai' ? 'openai' : 'openrouter', transport.post);
      } else {
        decision = await runDecision(job.arm, input.question, input.options, input.state, timeoutMs);
      }
      const { elapsedMs, selectedId, probabilities, confidence, providerConfidence, costUsd, error } = decision;
      // Keep raw responses, request bodies and all free-form provider text off stdout.
      const row = observation.parse({ index, at, elapsedMs, selectedId, probabilities, confidence, providerConfidence,
        timing, costUsd, error: !error || /^(Decision timed out|Decision transport failed|HTTP \d{3})$/.test(error)
          ? error : 'Invalid decision' });
      console.log(tag + JSON.stringify(row));
    }
  } finally {
    agent?.destroy();
  }
  if (performance.now() - start >= budget.milliseconds) throw new WorkerStop(timeLimit);
  console.log(tag + JSON.stringify({ complete: jobs.length, region: actual, revision: run.revision }));
}

if (import.meta.main) {
  const incomplete = 'Incomplete experiment. ';
  let timer;
  try {
    const run = manifest.parse(JSON.parse(readFileSync(new URL('./run.json', import.meta.url), 'utf8')));
    // Bound a stalled request independently of the per-call AbortSignal.
    timer = setTimeout(() => {
      console.error(incomplete + timeLimit);
      process.exit(1);
    }, experiments[run.experiment].limits.milliseconds);
    await execute(run);
  } catch (error) {
    console.error(incomplete + (error instanceof WorkerStop ? error.message : 'Unexpected worker error.'));
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
  }
}
