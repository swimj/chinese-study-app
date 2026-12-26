import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { cleanEnv, pinned, release, requireThat, run, Stop } from './release.ts';

export const settings = z.object({
  projectId: z.string().min(1), environmentId: z.string().min(1),
  profile: z.enum(['trial', 'standard']), domain: z.string().regex(/^[a-z0-9.-]+$/),
  volumeSizeMB: z.int().positive(), migratorPassword: z.string().min(1),
  adopted: release.optional(),
});
type Settings = z.infer<typeof settings>;
export const apps = ['web', 'worker'] as const;
const deployment = z.object({
  id: z.string().min(1), status: z.string(), deploymentStopped: z.boolean(),
  instances: z.array(z.object({ status: z.string() })),
  meta: z.object({ imageDigest: z.string().nullish() }).nullish(),
});
const service = z.object({
  serviceName: z.string(), source: z.object({ image: z.string() }),
  activeDeployments: z.array(deployment), latestDeployment: deployment.nullable(),
});
const project = z.object({
  id: z.string(), environments: z.object({ edges: z.array(z.object({ node: z.object({
    id: z.string(), unmergedChangesCount: z.unknown().optional(),
    serviceInstances: z.object({ edges: z.array(z.object({ node: z.unknown() })) }),
  }) })) }),
});
type Service = z.infer<typeof service>;
export type Services = Record<typeof apps[number], Service>;
const wrongTarget = 'Wrong linked Railway project or environment. Check railway link in ~/.config/mandarin-journal.';
const login = 'Cannot verify the Railway link. Check railway login and run railway link in ~/.config/mandarin-journal.';

const pendingChanges = 'Railway has staged changes. Review them privately and retry once they are resolved.';
const unclearChanges = "Couldn't tell whether changes are staged in Railway. Check CLI access, wait for any changes to finish applying and retry.";
const stagedQuery = `query StagedChanges($environmentId: String!) {
  environmentStagedChanges(environmentId: $environmentId) { status patch(decryptVariables: false) }
}`;

// https://backboard.railway.com/schema/environment.schema.json
// Inspect only the section boundaries. An entry can be a deletion (even a
// null variable), so never prune empty-looking values inside a populated map.
function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const section = z.custom<Record<string, unknown>>(isObject);
const resources = section.refine(map => Object.values(map).every(isObject)).nullish();
const stagedReply = z.strictObject({
  errors: z.array(z.unknown()).max(0).optional(),
  extensions: section.optional(),
  data: z.strictObject({
    environmentStagedChanges: z.strictObject({
      status: z.literal('STAGED'),
      patch: z.strictObject({
        services: resources, volumes: resources, buckets: resources, groups: resources,
        sharedVariables: section.refine(map => Object.values(map).every(v => v === null || isObject(v))).nullish(),
        privateNetworkDisabled: z.boolean().nullish(),
        degraded: z.array(z.string()).nullish(), stopServices: z.array(z.string()).nullish(),
      }),
    }).nullable(),
  }),
});

function hasStagedChanges(raw: string) {
  let reply;
  try { reply = stagedReply.parse(JSON.parse(raw)); }
  catch { throw new Stop(unclearChanges); }
  const staged = reply.data.environmentStagedChanges;
  return staged !== null && Object.values(staged.patch).some(value =>
    value != null && (typeof value === 'boolean' || Object.keys(value).length > 0));
}

export function running(s: Service) {
  const [active] = s.activeDeployments;
  return s.activeDeployments.length === 1 && active.id === s.latestDeployment?.id &&
    active.status === 'SUCCESS' && !active.deploymentStopped &&
    active.instances.filter(i => i.status === 'RUNNING').length === 1;
}
export function stopped(s: Service) {
  const last = s.latestDeployment;
  return s.activeDeployments.length === 0 && (last === null ||
    (last.status === 'REMOVED' && last.deploymentStopped &&
     last.instances.every(i => ['REMOVED', 'STOPPED', 'EXITED'].includes(i.status))));
}
export function onImage(s: Service, image: string) {
  return running(s) && s.source.image === image && s.activeDeployments[0].meta?.imageDigest === image.split('@')[1];
}

const source = z.strictObject({ type: z.literal('image'), image: pinned });
const artifact = z.object({
  kind: z.literal('railway.config.plan'), version: z.literal(1), environmentId: z.string(),
  destructive: z.literal(false), claim: z.literal(false).optional(), configEtag: z.string().min(1),
  changeSet: z.strictObject({
    version: z.literal(1), declared: z.array(z.string()),
    // An unused WAL_ARCHIVE_* ignore rule produces this warning on the trial.
    diagnostics: z.array(z.object({ severity: z.literal('warning'), path: z.literal('variables.ignore') })),
    telemetry: z.object({ language: z.string() }).optional(),
    changes: z.array(z.strictObject({
      kind: z.literal('resource.update'), field: z.literal('source'), address: z.string(), path: z.string(),
      before: source, after: source, severity: z.literal('safe'), deployEffect: z.literal('deploy'),
      summary: z.string(), details: z.array(z.string()).optional(),
    })),
  }),
});
const unsafe = 'Unsafe or unfamiliar Railway plan. Review drift privately. Only the web and worker images may change.';

// CLI 5.91.2 abbreviates changes on stdout. The saved artifact contains the
// complete before/after values and is what apply actually sends to Railway.
export function checkPlan(raw: unknown, environment: string, services: Services, image: string) {
  const parsed = artifact.safeParse(raw);
  requireThat(parsed.success && parsed.data.environmentId === environment, unsafe);
  const { declared, changes } = parsed.data.changeSet;
  requireThat(declared.sort().join() === 'service.postgres,service.web,service.worker,volume.journal-data', unsafe);
  const expected = apps.filter(name => services[name].source.image !== image);
  requireThat(changes.length === expected.length, unsafe);
  for (const name of expected) {
    const change = changes.find(c => c.address === 'service.' + name);
    requireThat(change && change.path === 'resources.service.' + name + '.source' &&
      change.before.image === services[name].source.image && change.after.image === image, unsafe);
  }
  return changes.length;
}

export function railway(directory: string, target: Settings) {
  const { projectId, environmentId, profile, domain, volumeSizeMB } = target;
  // Validate the actual link before pinning subprocesses, even if the user
  // switches their link or has Railway variables set in another terminal.
  const env = { ...cleanEnv, RAILWAY_PROJECT_ID: projectId, RAILWAY_ENVIRONMENT_ID: environmentId };
  const cli = (args: string[], failure: string) => run(directory, 'railway', args, failure, env);
  async function checkStaged(count: unknown) {
    if (count != null) {
      requireThat(typeof count === 'number' && Number.isSafeInteger(count) && count >= 0, unclearChanges);
      requireThat(count === 0, pendingChanges);
      return;
    }
    const raw = await run(directory, 'railway', ['api', stagedQuery, '--variables', '@-'],
      unclearChanges, env, 30_000, JSON.stringify({ environmentId }));
    requireThat(!hasStagedChanges(raw), pendingChanges);
  }

  async function status(phase: 'review' | 'before-apply' | 'poll'): Promise<Services> {
    const linked = phase === 'review';
    if (linked) {
      const list = await run(directory, 'railway', ['environment', 'list', '--json'], login);
      const { environments } = z.object({ environments: z.array(z.object({
        isLinked: z.boolean(), id: z.string(),
      })) }).parse(JSON.parse(list));
      const linkedEnvironments = environments.filter(e => e.isLinked);
      requireThat(linkedEnvironments.length === 1, login);
      requireThat(linkedEnvironments[0].id === environmentId, wrongTarget);
    }
    const data = project.parse(JSON.parse(await run(directory, 'railway', ['status', '--json'], login,
      linked ? cleanEnv : env)));
    const current = data.environments.edges.find(e => e.node.id === environmentId)?.node;
    requireThat(data.id === projectId && current, wrongTarget);
    const services = current.serviceInstances.edges.map(e => service.parse(e.node));
    function get(name: string) {
      const matches = services.filter(s => s.serviceName === name);
      requireThat(matches.length === 1, 'Expected the existing web, worker and postgres services.');
      return matches[0];
    }
    requireThat(running(get('postgres')), 'PostgreSQL is not running normally. Check it privately before updating.');
    const web = get('web'), worker = get('worker');
    requireThat(pinned.safeParse(web.source.image).success && pinned.safeParse(worker.source.image).success,
      'Both application services must already use digest-pinned images.');
    const pair = { web, worker };
    if (phase !== 'poll') {
      try { await checkStaged(current.unmergedChangesCount); }
      catch (error) {
        // A retry can be blocked before the usual per-service report.
        const down = apps.filter(name => stopped(pair[name]));
        if (down.length) console.error('Keep ' + down.join(' and ') + ' stopped. Do not deploy the old version.');
        throw error;
      }
    }
    return pair;
  }

  async function plan(app: string, services: Services, image: string) {
    // The throwaway entry point also works with a pre-updater graph. Never
    // write a hostname, an image or credentials into the Git checkout.
    const entry = '.railway/update.ts';
    writeFileSync(join(app, entry), `import { definitionFor } from './railway.ts';
const { image, profile, domain, volumeSizeMB } = JSON.parse(process.env.JOURNAL_GRAPH!);
export default definitionFor(image, profile, domain, volumeSizeMB);
`, { flag: 'wx' });
    const file = join(app, '..', '..', '..', 'plan.json');
    const output = await run(app, 'railway', ['config', 'plan', '--file', entry, '--json', '--out', file],
      'Railway could not plan this release. Check the CLI version, private profile, domain and volume size.',
      { ...env, JOURNAL_GRAPH: JSON.stringify({ image, profile, domain, volumeSizeMB }) });
    const result = z.object({ ok: z.literal(true), currentEnvironment: z.object({
      projectId: z.literal(projectId), environmentId: z.literal(environmentId),
    }) }).safeParse(JSON.parse(output));
    requireThat(result.success, unsafe);
    const raw = readFileSync(file, 'utf8');
    const changes = checkPlan(JSON.parse(raw), environmentId, services, image);
    async function apply() {
      if (!changes) return;
      requireThat(readFileSync(file, 'utf8') === raw, unsafe);
      const message = 'Railway did not confirm the image change. Check deployments and staged changes, then retry.';
      const applied = await run(app, 'railway', ['config', 'apply', '--plan', file, '--json', '--yes'], message, env);
      requireThat(z.object({ status: z.literal('applied'), changes: z.array(z.object({
        status: z.literal('applied'),
      })).length(changes) }).safeParse(JSON.parse(applied)).success, message);
    }
    return { changes, apply };
  }

  async function down(services: Services) {
    for (const name of apps) {
      if (stopped(services[name])) continue;
      requireThat(running(services[name]), 'Cannot safely stop ' + name + '. Check its deployments first.');
      await cli(['down', '--service', name, '--yes'], 'Could not stop ' + name + '. Check deployments and retry.');
    }
    for (let n = 0; n < 30; n++) {
      const now = await status('poll');
      if (apps.every(name => stopped(now[name]))) return;
      await sleep(2_000);
    }
    throw new Stop('Cannot confirm both services stopped. Migration has not started. Check deployments and retry.');
  }

  async function verify(image: string, resume: boolean) {
    let reason = '';
    const deadline = Date.now() + 180_000;
    do {
      const now = await status('poll');
      const pending = apps.find(name => !onImage(now[name], image));
      if (pending) {
        const s = now[pending];
        requireThat(!['FAILED', 'CRASHED', 'NEEDS_APPROVAL'].includes(s.latestDeployment?.status ?? ''),
          pending + ' failed to start. Check the latest deployment privately.');
        // Changing source normally starts a deployment. For a previously
        // applied source left down, ordinary redeploy has no active build.
        if (resume && Date.now() >= deadline - 160_000) {
          resume = false;
          for (const name of apps) if (stopped(now[name]) && now[name].source.image === image) {
            await cli(['redeploy', '--from-source', '--service', name, '--yes', '--json'],
              'Could not restart ' + name + ' from its pinned source. Check Railway history.');
          }
        }
        reason = pending + ' is not running the expected digest.';
      } else {
        const healthy = await fetch('https://' + domain + '/health', {
          redirect: 'error', signal: AbortSignal.timeout(5_000),
        }).then(async r => r.status === 200 && await r.text() === 'ok').catch(() => false);
        const id = now.worker.activeDeployments[0].id;
        const query = `query Ready($id: String!, $filter: String) {
          deploymentLogs(deploymentId: $id, filter: $filter, limit: 1) { message }
        }`;
        const logs = await run(directory, 'railway', ['api', query, '--variables', '@-'],
          'Cannot check worker readiness. Check access to deployment logs.', env, 30_000,
          JSON.stringify({ id, filter: '"Journal worker ready"' }));
        const { data } = z.object({ data: z.object({
          deploymentLogs: z.array(z.object({ message: z.string() })),
        }) }).parse(JSON.parse(logs));
        if (healthy && data.deploymentLogs[0]?.message === 'Journal worker ready') {
          const final = await status('poll');
          if (apps.every(name => onImage(final[name], image) &&
              final[name].activeDeployments[0].id === now[name].activeDeployments[0].id)) return;
        }
        reason = healthy ? 'Worker readiness was not confirmed for this deployment.' : 'Web /health did not return ok.';
      }
      await sleep(3_000);
    } while (Date.now() < deadline);
    throw new Stop(reason + ' Check Railway deployments and logs privately.');
  }
  return { status, plan, down, verify, env };
}
