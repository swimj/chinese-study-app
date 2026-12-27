import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { exportDecisions } from '../lookup-experiment/export-decisions.ts';
import { experiments, observation, prefix, region, trials, type Run } from './experiment.ts';

// Log delivery can lag exit and need not preserve order. Rebuild the immutable
// question fields locally, at the same revision, instead of logging full prompts.
export function collect(run: Run, deployment: string, messages: string[]) {
  const tag = prefix(run, deployment);
  const jobs = trials(run.experiment);
  const end = z.strictObject({ complete: z.literal(jobs.length), revision: z.literal(run.revision), region: z.literal(region) });
  const entries = messages.filter(m => m.startsWith(tag)).map(m => JSON.parse(m.slice(tag.length)) as unknown);
  if (entries.length < jobs.length + 1) return;
  const markers = entries.filter(entry => end.safeParse(entry).success);
  if (entries.length !== jobs.length + 1 || markers.length !== 1) throw new Error('Invalid completion record');
  const info = end.parse(markers[0]);
  const rows = entries.filter(entry => entry !== markers[0]).map(entry => observation.parse(entry));
  return rows.sort((a, b) => a.index - b.index).map(({ index, ...result }, i) => {
    if (i !== index) throw new Error('Missing or duplicate observation');
    return { ...jobs[i], ...result, region: info.region, revision: info.revision };
  });
}

export function saveResults(root: string, run: Run, rows: NonNullable<ReturnType<typeof collect>>) {
  const { arms } = experiments[run.experiment];
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(root, '.partial-'));
  try {
    const files = arms.map(arm => {
      const path = join(temp, arm + '.jsonl');
      const lines = rows.filter(row => row.arm === arm).map(row => JSON.stringify(row));
      writeFileSync(path, lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
      return path;
    });
    // Check the complete panel and each answer against its options before publishing.
    const { rows: scored } = exportDecisions(files);
    const name = run.experiment + '-' + new Date().toISOString().replaceAll(':', '-');
    renameSync(temp, join(root, name));
    return { name, scored };
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}
