import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { manifest, projectName, railwayRegion, serviceName, region } from './experiment.ts';

export class Stop extends Error {}
export const resume = 'Setup stopped partway. Fix the problem and rerun node experiments/main.ts setup to resume.';
const capacity = 'Railway project or service limit reached. Free capacity in the workspace or upgrade the plan.';
const workspaceHelp = 'Set WORKSPACE_TOKEN in owner.env to a Railway token created with one workspace selected.';
const runnerHelp = 'Restore the original target.json or check the Experiment runner token in Railway.';
const id = z.string().regex(/^[\w-]+$/);
const secret = z.string().trim().min(1).regex(/^\S+$/);
export const receipt = z.strictObject({
  workspaceId: id, projectId: id, environmentId: id, marker: z.uuid(),
  serviceId: id.optional(), token: secret.optional(),
  last: manifest.extend({ deploymentId: id.optional() }).optional(),
});
export type Target = z.infer<typeof receipt>;

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Stop(message);
}

const endpoint = 'https://backboard.railway.com';
function api(token: string, project = false) {
  const auth: Record<string, string> = project ? { 'Project-Access-Token': token } : { Authorization: 'Bearer ' + token };
  const tokenHelp = project ? runnerHelp : workspaceHelp;
  async function post<T>(step: string, schema: z.ZodType<T>, path: string, body: string | Uint8Array<ArrayBuffer>, type: string) {
    const signal = AbortSignal.timeout(45_000);
    const unexpected = `Unexpected Railway reply while ${step}. Check Railway status and the API response format.`;
    let reply: unknown;
    let status: number;
    try {
      const response = await fetch(endpoint + path, {
        method: 'POST', redirect: 'error', signal, headers: { ...auth, 'Content-Type': type }, body,
      });
      status = response.status;
      if (status === 401 || status === 403) throw new Stop(`Railway refused the token while ${step} (HTTP ${status}). ${tokenHelp}`);
      if (status === 429) throw new Stop(`Railway rate limit while ${step} (HTTP 429). Wait before retrying.`);
      if (status >= 500) throw new Stop(`Railway failed while ${step} (HTTP ${status}). Check Railway status and retry later.`);
      reply = await response.json();
    } catch (error) {
      if (error instanceof Stop) throw error;
      if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
        throw new Stop(`Railway timed out while ${step}. Check your connection and Railway status.`);
      }
      if (error instanceof SyntaxError) throw new Stop(unexpected);
      throw new Stop(`Cannot reach Railway while ${step}. Check your network and access to backboard.railway.com.`);
    }
    // Only classify server text. Even an error message or invalid field can echo credentials.
    const errors = z.object({ errors: z.array(z.unknown()) }).safeParse(reply);
    if (errors.success && errors.data.errors.length) {
      const diagnostic = JSON.stringify(errors.data.errors);
      if (/(unauth|forbidden|access denied|permission|invalid token|not authorized|not authenticated)/i.test(diagnostic)) {
        throw new Stop(`Railway refused the token or its permissions while ${step}. ${tokenHelp}`);
      }
      if (/(service|project).{0,80}(limit|maximum|quota)|(limit|maximum|quota|too many).{0,80}(service|project)/i.test(diagnostic)) {
        throw new Stop(capacity);
      }
      throw new Stop(`Railway rejected the request while ${step}. Check the project and API permissions. ${tokenHelp}`);
    }
    check(status < 400, `Railway rejected the request while ${step} (HTTP ${status}). Check the project and API permissions.`);
    const result = schema.safeParse(reply);
    check(result.success, unexpected);
    return result.data;
  }
  return {
    async query<T>(step: string, schema: z.ZodType<T>, query: string, variables: object = {}) {
      const reply = await post(step, z.object({ data: schema }), '/graphql/v2', JSON.stringify({ query, variables }), 'application/json');
      return reply.data;
    },
    async upload(t: Target, archive: Buffer) {
      const path = `/project/${t.projectId}/environment/${t.environmentId}/up?serviceId=${t.serviceId}`;
      const reply = await post('uploading the experiment', z.object({ deploymentId: id }), path, new Uint8Array(archive), 'application/gzip');
      return reply.deploymentId;
    },
  };
}
type Api = ReturnType<typeof api>;
const edge = <T extends z.ZodType>(node: T) => z.object({ edges: z.array(z.object({ node })) });
const resource = z.object({ id, name: z.string() });
const inventory = z.object({ edges: z.array(z.unknown()) });
const targetInfo = z.object({
  ...resource.shape, description: z.string().nullable(), workspaceId: id, deletedAt: z.string().nullable(), isPublic: z.boolean(),
  environments: edge(resource), services: edge(resource), volumes: inventory, buckets: inventory,
});
const fields = `id name description workspaceId deletedAt isPublic
  environments(first: 2) { edges { node { id name } } }
  services(first: 2) { edges { node { id name } } }
  volumes(first: 1) { edges { node { id } } }
  buckets(first: 1) { edges { node { id } } }`;
function verify(info: z.infer<typeof targetInfo>, t: Target) {
  const envs = info.environments.edges, services = info.services.edges;
  const help = ' Check mandarin-experiments in Railway and restore its original target.json before retrying.';
  check(info.id === t.projectId && info.workspaceId === t.workspaceId, 'Project or workspace ID differs from target.json.' + help);
  check(info.name === projectName, 'Railway project name differs from mandarin-experiments.' + help);
  check(info.description === 'Experiment owner ' + t.marker, 'Project ownership marker differs from target.json.' + help);
  check(info.deletedAt === null, 'Project marked for deletion. Check Railway and retire target.json once deletion is confirmed.');
  check(!info.isPublic, 'Project is public. Make it private in Railway and rotate the service keys.');
  check(!info.volumes.edges.length && !info.buckets.edges.length, 'Unexpected storage. Review volumes and buckets in Railway before continuing.');
  check(envs.length === 1 && envs[0].node.id === t.environmentId && envs[0].node.name === 'production',
    'Expected only the original production environment.' + help);
  if (!t.serviceId) {
    check(!services.length, 'Found a service with no saved ID. Check the one-shot creation time in mandarin-experiments. ' +
      'Remove only a service from this unfinished setup before retrying.');
  } else {
    check(services.length === 1 && services[0].node.id === t.serviceId && services[0].node.name === serviceName,
      'Expected only the original one-shot service.' + help);
  }
}
async function inspect(client: Api, t: Target) {
  const { project } = await client.query('checking project ownership', z.object({ project: targetInfo }),
    `query Target($id: String!) { project(id: $id) { ${fields} } }`, { id: t.projectId });
  verify(project, t);
}

async function preflight(client: Api) {
  const { apiToken } = await client.query('checking WORKSPACE_TOKEN', z.object({
    apiToken: z.object({ workspaces: z.array(z.object({ id })) }).nullable(),
  }), 'query Scope { apiToken { workspaces { id } } }');
  check(apiToken?.workspaces.length === 1, 'Expected a single-workspace token. ' + workspaceHelp);
  const workspaceId = apiToken.workspaces[0].id;
  const { workspace } = await client.query('checking workspace capacity', z.object({ workspace: z.object({
    id, plan: z.string(), customer: z.object({ isTrialing: z.boolean() }),
    projects: edge(z.object({ name: z.string(), services: edge(z.unknown()) }))
      .extend({ pageInfo: z.object({ hasNextPage: z.boolean() }) }),
  }) }), `query Capacity($workspaceId: String!) {
    workspace(workspaceId: $workspaceId) {
      id plan customer { isTrialing }
      projects(first: 101) { pageInfo { hasNextPage } edges { node {
        name services(first: 5) { edges { node { __typename } } }
      } } }
    }
  }`, { workspaceId });
  check(workspace.id === workspaceId, 'Railway returned a different workspace. ' + workspaceHelp);
  check(!workspace.projects.pageInfo.hasNextPage, 'Cannot check all project names. Use a workspace with at most 101 projects.');
  const projects = workspace.projects.edges.map(e => e.node);
  check(!projects.some(p => p.name === projectName), 'Railway still lists mandarin-experiments. Restore its original target.json if active. ' +
    'After teardown, wait for deletion (48-hour grace period) and retry setup.');
  if (workspace.customer.isTrialing) {
    check(projects.reduce((sum, p) => sum + p.services.edges.length, 0) < 5, capacity);
  } else {
    check(workspace.plan !== 'FREE', 'Free cannot pin Singapore. Check the plan before setup.');
  }
  return workspaceId;
}

export const credentials = z.object({
  WORKSPACE_TOKEN: secret, OPENROUTER_API_KEY: secret, OPENAI_API_KEY: secret,
});
type Keys = z.infer<typeof credentials>;

export async function setup(keys: Keys, confirm: () => Promise<boolean>, save: (t: Target) => void, partial: Target | null) {
  const client = api(keys.WORKSPACE_TOKEN);
  const workspaceId = partial?.workspaceId ?? await preflight(client);
  if (!await confirm()) return;
  let t = partial;
  if (t) {
    await inspect(client, t);
  } else {
    try {
      const marker = randomUUID();
      const { projectCreate: project } = await client.query('creating the project', z.object({ projectCreate: targetInfo }),
        `mutation Create($input: ProjectCreateInput!) { projectCreate(input: $input) { ${fields} } }`,
        { input: { name: projectName, description: 'Experiment owner ' + marker, workspaceId, isPublic: false } });
      t = { projectId: project.id, environmentId: project.environments.edges[0]?.node.id, workspaceId, marker };
      verify(project, t);
      save(t);
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      throw new Stop(error.message + ' Setup stopped before saving a receipt. Check Railway for mandarin-experiments before retrying setup.');
    }
  }
  try {
    await finishSetup(client, keys, t, save);
    return t;
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    throw new Stop(error.message + ' ' + resume);
  }
}

// Read the committed replica map even before the first deployment. Never request decrypted variables.
const placementFields = 'environment(id: $env) { id config(decryptVariables: false) }';
const deploySettings = z.object({
  multiRegionConfig: z.partialRecord(railwayRegion, z.object({ numReplicas: z.int().nonnegative().nullish() }).nullable()).nullish(),
  restartPolicyType: z.string().nullish(),
});
const environment = z.object({
  id, config: z.object({ services: z.record(id, z.object({ deploy: deploySettings.nullish() })) }),
});
const regionHelp = `In the Railway dashboard, open ${projectName} → production → ${serviceName} → Settings → Scale → Regions. ` +
  `Keep only one replica in Southeast Asia (Singapore, ${region}). Check that Restart Policy is Never and apply the changes.`;
const unconfirmed = 'Railway region unconfirmed. ';
function unreadable(error: unknown): never {
  if (!(error instanceof Stop)) throw error;
  throw new Stop(unconfirmed + error.message + ' ' + regionHelp);
}

function placement(env: z.infer<typeof environment>, environmentId: string, serviceId: string) {
  const service = env.config.services[serviceId];
  check(env.id === environmentId && service, unconfirmed + 'Check the saved environment and service IDs.');
  const map = service.deploy?.multiRegionConfig ?? {};
  const active = Object.entries(map).filter(([, config]) => config?.numReplicas);
  return { active, singapore: active.length === 1 && map[region]?.numReplicas === 1,
    restart: service.deploy?.restartPolicyType };
}

function verifyPlacement(current: ReturnType<typeof placement>) {
  check(current.active.length, unconfirmed + regionHelp);
  const found = current.active.map(([name, config]) => `${name} × ${config?.numReplicas}`).join(', ');
  check(current.singapore, `Railway reports ${found}. ${regionHelp}`);
  check(current.restart === 'NEVER', 'Automatic restarts can repeat paid calls. Set the one-shot restart policy to Never in Railway.');
}

async function finishSetup(client: Api, keys: Keys, t: Target, save: (t: Target) => void) {
  const { projectId, environmentId } = t;
  const creating = !t.serviceId;
  if (!t.serviceId) {
    const { serviceCreate } = await client.query('creating the service', z.object({ serviceCreate: resource.extend({ projectId: id }) }),
      'mutation Service($input: ServiceCreateInput!) { serviceCreate(input: $input) { id name projectId } }',
      { input: { projectId, environmentId, name: serviceName, variables: {
        OPENROUTER_API_KEY: keys.OPENROUTER_API_KEY, OPENAI_API_KEY: keys.OPENAI_API_KEY,
      } } });
    check(serviceCreate.projectId === projectId && serviceCreate.name === serviceName,
      'Unexpected Railway reply while creating the service. Check the service name and project in Railway.');
    t.serviceId = serviceCreate.id;
    save(t);
  }
  const serviceId = t.serviceId;
  async function readPlacement() {
    const reply = await client.query('checking Singapore placement', z.object({ environment }),
      `query Placement($env: String!) { ${placementFields} }`, { env: environmentId }).catch(unreadable);
    return placement(reply.environment, environmentId, serviceId);
  }
  let current = await readPlacement();
  // Leave a manual correction alone. An unreadable saved placement needs operator review.
  if (creating || (current.active.length > 0 && !current.singapore)) {
    // Railway merges patches. Remove the old region explicitly, as the CLI does for zero replicas.
    const remove = Object.fromEntries(current.active.map(([name]) => [name, null]));
    const deploy = { multiRegionConfig: { ...remove, [region]: { numReplicas: 1 } }, restartPolicyType: 'NEVER' };
    await client.query('setting Singapore placement', z.object({ environmentPatchCommit: z.string() }), `
      mutation Place($env: String!, $patch: EnvironmentConfig!) {
        environmentPatchCommit(environmentId: $env, patch: $patch)
      }`, { env: environmentId, patch: { services: { [serviceId]: { deploy } } } });
    current = await readPlacement();
  }
  verifyPlacement(current);
  const { projectTokenCreate } = await client.query('creating the project token', z.object({ projectTokenCreate: secret }),
    'mutation Token($input: ProjectTokenCreateInput!) { projectTokenCreate(input: $input) }',
    { input: { projectId, environmentId, name: 'Experiment runner' } });
  t.token = projectTokenCreate;
  save(t);
}

export async function teardown(token: string, t: Target) {
  const client = api(token);
  await inspect(client, t);
  await client.query('scheduling project deletion', z.object({ projectScheduleDelete: z.literal(true) }),
    'mutation Remove($id: String!) { projectScheduleDelete(id: $id) }', { id: t.projectId });
}

export class DeploymentFailed extends Stop {}
const status = z.object({ id, status: z.string(), deploymentStopped: z.boolean() });
export async function runner(t: Target) {
  check(t.token && t.serviceId, 'Missing project token or service ID. Run node experiments/main.ts setup.');
  const { serviceId, environmentId } = t;
  const client = api(t.token, true);
  const { projectToken } = await client.query('checking the project token', z.object({
    projectToken: z.object({ environmentId: id, project: targetInfo }).nullable(),
  }), `query Runner { projectToken { environmentId project { ${fields} } } }`);
  check(projectToken && projectToken.environmentId === t.environmentId, 'Wrong project token or environment. ' + runnerHelp);
  verify(projectToken.project, t);
  return {
    async deploy(archive: Buffer, onUpload: () => void) {
      const { serviceInstance: instance, tcpProxies, environment: env } = await client.query('checking the service before upload', z.object({
        environment,
        serviceInstance: z.object({
          serviceId: id, environmentId: id, cronSchedule: z.string().nullable(),
          domains: z.object({ serviceDomains: z.array(z.unknown()), customDomains: z.array(z.unknown()) }),
          latestDeployment: status.nullable(),
        }), tcpProxies: z.array(z.unknown()),
      }), `query BeforeUpload($env: String!, $service: String!) {
        ${placementFields}
        serviceInstance(environmentId: $env, serviceId: $service) {
          serviceId environmentId cronSchedule domains { serviceDomains { id } customDomains { id } }
          latestDeployment { id status deploymentStopped }
        }
        tcpProxies(environmentId: $env, serviceId: $service) { id }
      }`, { env: environmentId, service: serviceId }).catch(unreadable);
      check(instance.serviceId === serviceId && instance.environmentId === environmentId,
        'Railway returned a different service or environment. ' + runnerHelp);
      check(instance.cronSchedule === null, 'Scheduled runs can repeat paid calls. Disable the one-shot schedule in Railway.');
      check(!tcpProxies.length && !instance.domains.customDomains.length && !instance.domains.serviceDomains.length,
        'Unexpected public endpoint. Review one-shot domains and TCP proxies in Railway before uploading.');
      const last = instance.latestDeployment;
      check(!last || (last.deploymentStopped && ['SUCCESS', 'FAILED', 'CRASHED', 'REMOVED', 'SKIPPED'].includes(last.status)),
        'An earlier deployment may still be running. Wait for it to finish and use node experiments/main.ts fetch.');
      verifyPlacement(placement(env, environmentId, serviceId));
      onUpload();
      return client.upload(t, archive);
    },
    async stopped(deploymentId: string) {
      const { deployment } = await client.query('checking deployment status', z.object({ deployment: status.extend({
        projectId: id, environmentId: id, serviceId: id, instances: z.array(z.object({ status: z.string() })),
      }) }), `query Status($id: String!) {
        deployment(id: $id) { id projectId environmentId serviceId status deploymentStopped instances { status } }
      }`, { id: deploymentId });
      check(deployment.id === deploymentId && deployment.projectId === t.projectId &&
        deployment.environmentId === t.environmentId && deployment.serviceId === t.serviceId,
        'Deployment differs from the saved run. Check the deployment in Railway and restore the matching target.json.');
      const failed = ['FAILED', 'CRASHED', 'REMOVING', 'REMOVED', 'SKIPPED', 'NEEDS_APPROVAL'].find(s => s === deployment.status);
      if (failed) throw new DeploymentFailed(`Incomplete experiment (${failed}). Check the build and deployment logs in Railway before starting another run.`);
      if (deployment.status !== 'SUCCESS' || !deployment.deploymentStopped) return false;
      // The CLI's Completed state is SUCCESS + deploymentStopped. Instance
      // records may have gone away by the time an operator retries fetch.
      check(deployment.instances.length <= 1 && deployment.instances.every(i => ['STOPPED', 'EXITED', 'REMOVED'].includes(i.status)),
        'Incomplete experiment. Unexpected replica history. Check one-shot replica and restart settings in Railway.');
      return true;
    },
    async logs(deploymentId: string) {
      const { deploymentLogs } = await client.query('reading deployment logs', z.object({ deploymentLogs: z.array(z.object({ message: z.string() })) }),
        'query Logs($id: String!) { deploymentLogs(deploymentId: $id, limit: 500) { message } }', { id: deploymentId });
      return deploymentLogs.map(log => log.message);
    },
  };
}
