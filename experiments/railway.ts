import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { manifest, projectName, serviceName, region } from './experiment.ts';

export class Stop extends Error {}
const wrong = 'Cannot confirm the dedicated experiment project, owner marker, environment and service. Refusing.';
const capacity = 'Railway project or service limit reached. Check workspace capacity. No other service was changed.';
const id = z.string().regex(/^[\w-]+$/);
const secret = z.string().trim().min(1).regex(/^\S+$/);
export const receipt = z.strictObject({
  workspaceId: id, projectId: id, environmentId: id, marker: z.uuid(),
  serviceId: id.optional(), token: secret.optional(),
  last: manifest.extend({ deploymentId: id.optional() }).optional(),
});
export type Target = z.infer<typeof receipt>;

function check(value: unknown, message = wrong): asserts value {
  if (!value) throw new Stop(message);
}

const endpoint = 'https://backboard.railway.com';
function api(token: string, project = false) {
  const auth: Record<string, string> = project ? { 'Project-Access-Token': token } : { Authorization: 'Bearer ' + token };
  async function post(path: string, body: string | Uint8Array<ArrayBuffer>, type: string) {
    const response = await fetch(endpoint + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45_000),
      headers: { ...auth, 'Content-Type': type }, body,
    });
    const reply: unknown = await response.json();
    // Never pass through server text, URLs, headers or GraphQL diagnostics.
    const errors = z.object({ errors: z.array(z.unknown()) }).safeParse(reply);
    if (errors.success && errors.data.errors.length) {
      const diagnostic = JSON.stringify(errors.data.errors);
      if (/(service|project).{0,80}(limit|maximum|quota)|(limit|maximum|quota|too many).{0,80}(service|project)/i.test(diagnostic)) {
        throw new Stop(capacity);
      }
      throw new Stop('Railway refused the request. Check token scope, permissions and project state.');
    }
    check(response.ok, 'Railway request failed. Check access and API limits.');
    return reply;
  }
  return {
    async query<T>(schema: z.ZodType<T>, query: string, variables: object = {}) {
      const reply = await post('/graphql/v2', JSON.stringify({ query, variables }), 'application/json');
      const result = z.object({ data: schema }).safeParse(reply);
      check(result.success);
      return result.data.data;
    },
    async upload(t: Target, archive: Buffer) {
      const path = `/project/${t.projectId}/environment/${t.environmentId}/up?serviceId=${t.serviceId}`;
      const reply = await post(path, new Uint8Array(archive), 'application/gzip');
      return z.object({ deploymentId: id }).parse(reply).deploymentId;
    },
  };
}
type Api = ReturnType<typeof api>;
const edge = <T extends z.ZodType>(node: T) => z.object({ edges: z.array(z.object({ node })) });
const resource = z.object({ id, name: z.string() });
const empty = z.object({ edges: z.array(z.unknown()).length(0) });
const targetInfo = z.object({
  ...resource.shape, description: z.string(), workspaceId: id, deletedAt: z.null(), isPublic: z.literal(false),
  environments: edge(resource), services: edge(resource), volumes: empty, buckets: empty,
});
const fields = `id name description workspaceId deletedAt isPublic
  environments(first: 2) { edges { node { id name } } }
  services(first: 2) { edges { node { id name } } }
  volumes(first: 1) { edges { node { id } } }
  buckets(first: 1) { edges { node { id } } }`;
function verify(info: z.infer<typeof targetInfo>, t: Target) {
  const envs = info.environments.edges, services = info.services.edges;
  check(info.name === projectName && info.id === t.projectId && info.workspaceId === t.workspaceId &&
    info.description === 'Experiment owner ' + t.marker &&
    envs.length === 1 && envs[0].node.id === t.environmentId && envs[0].node.name === 'production' &&
    (t.serviceId ? services.length === 1 && services[0].node.id === t.serviceId &&
      services[0].node.name === serviceName : !services.length));
}
async function inspect(client: Api, t: Target) {
  const { project } = await client.query(z.object({ project: targetInfo }),
    `query Target($id: String!) { project(id: $id) { ${fields} } }`, { id: t.projectId });
  verify(project, t);
}

async function preflight(client: Api) {
  const { apiToken } = await client.query(z.object({
    apiToken: z.object({ workspaces: z.array(z.object({ id })).length(1) }),
  }), 'query Scope { apiToken { workspaces { id } } }');
  const workspaceId = apiToken.workspaces[0].id;
  const { workspace } = await client.query(z.object({ workspace: z.object({
    id, plan: z.string(), customer: z.object({ isTrialing: z.boolean() }),
    projects: edge(z.object({ name: z.string(), services: edge(z.unknown()) }))
      .extend({ pageInfo: z.object({ hasNextPage: z.literal(false) }) }),
  }) }), `query Capacity($workspaceId: String!) {
    workspace(workspaceId: $workspaceId) {
      id plan customer { isTrialing }
      projects(first: 101) { pageInfo { hasNextPage } edges { node {
        name services(first: 5) { edges { node { __typename } } }
      } } }
    }
  }`, { workspaceId });
  check(workspace.id === workspaceId);
  const projects = workspace.projects.edges.map(e => e.node);
  check(!projects.some(p => p.name === projectName), 'Experiment project already exists. Never adopt by name.');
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
export async function setup(keys: z.infer<typeof credentials>, confirm: () => Promise<boolean>,
  save: (t: Target | null) => void) {
  const client = api(keys.WORKSPACE_TOKEN);
  const workspaceId = await preflight(client);
  if (!await confirm()) return;
  const marker = randomUUID();
  const { projectCreate: project } = await client.query(z.object({ projectCreate: targetInfo }),
    `mutation Create($input: ProjectCreateInput!) { projectCreate(input: $input) { ${fields} } }`,
    { input: { name: projectName, description: 'Experiment owner ' + marker, workspaceId, isPublic: false } });
  const t: Target = { projectId: project.id, environmentId: project.environments.edges[0]?.node.id, workspaceId, marker };
  verify(project, t);
  save(t);
  await inspect(client, t);
  const { projectId, environmentId } = t;
  try {
    const { serviceCreate } = await client.query(z.object({ serviceCreate: resource.extend({ projectId: id }) }),
      'mutation Service($input: ServiceCreateInput!) { serviceCreate(input: $input) { id name projectId } }',
      { input: { projectId, environmentId, name: serviceName, variables: {
        OPENROUTER_API_KEY: keys.OPENROUTER_API_KEY, OPENAI_API_KEY: keys.OPENAI_API_KEY,
      } } });
    check(serviceCreate.projectId === projectId && serviceCreate.name === serviceName);
    t.serviceId = serviceCreate.id;
    save(t);
  } catch (error) {
    if (error instanceof Stop && error.message === capacity) {
      // A quota race can leave our new empty project. Only remove that exact shell.
      await teardown(keys.WORKSPACE_TOKEN, t);
      save(null);
    }
    throw error;
  }
  await inspect(client, t);
  const serviceId = t.serviceId;
  await client.query(z.object({ serviceInstanceUpdate: z.literal(true) }), `
    mutation Place($serviceId: String!, $environmentId: String!, $input: ServiceInstanceUpdateInput!) {
      serviceInstanceUpdate(serviceId: $serviceId, environmentId: $environmentId, input: $input)
    }`, { serviceId, environmentId, input: { region, numReplicas: 1, restartPolicyType: 'NEVER' } });
  await inspect(client, t);
  const { projectTokenCreate } = await client.query(z.object({ projectTokenCreate: secret }),
    'mutation Token($input: ProjectTokenCreateInput!) { projectTokenCreate(input: $input) }',
    { input: { projectId, environmentId, name: 'Experiment runner' } });
  t.token = projectTokenCreate;
  save(t);
  await runner(t);
}

export async function teardown(token: string, t: Target) {
  const client = api(token);
  await inspect(client, t);
  await client.query(z.object({ projectScheduleDelete: z.literal(true) }),
    'mutation Remove($id: String!) { projectScheduleDelete(id: $id) }', { id: t.projectId });
}

const status = z.object({ id, status: z.string(), deploymentStopped: z.boolean() });
export async function runner(t: Target) {
  check(t.token && t.serviceId);
  const client = api(t.token, true);
  const { projectToken } = await client.query(z.object({
    projectToken: z.object({ environmentId: id, project: targetInfo }),
  }), `query Runner { projectToken { environmentId project { ${fields} } } }`);
  check(projectToken.environmentId === t.environmentId);
  verify(projectToken.project, t);
  return {
    async deploy(archive: Buffer, onUpload: () => void) {
      const { serviceInstance: instance, tcpProxies } = await client.query(z.object({
        serviceInstance: z.object({
          serviceId: id, environmentId: id, cronSchedule: z.null(),
          domains: z.object({ serviceDomains: z.array(z.unknown()), customDomains: z.array(z.unknown()) }),
          latestDeployment: status.nullable(),
        }), tcpProxies: z.array(z.unknown()),
      }), `query BeforeUpload($env: String!, $service: String!) {
        serviceInstance(environmentId: $env, serviceId: $service) {
          serviceId environmentId cronSchedule domains { serviceDomains { id } customDomains { id } }
          latestDeployment { id status deploymentStopped }
        }
        tcpProxies(environmentId: $env, serviceId: $service) { id }
      }`, { env: t.environmentId, service: t.serviceId });
      check(instance.serviceId === t.serviceId && instance.environmentId === t.environmentId &&
        !tcpProxies.length && !instance.domains.customDomains.length && !instance.domains.serviceDomains.length);
      const last = instance.latestDeployment;
      check(!last || (last.deploymentStopped && ['SUCCESS', 'FAILED', 'CRASHED', 'REMOVED', 'SKIPPED'].includes(last.status)),
        'An earlier deployment may still be running. Check it before starting another.');
      onUpload();
      return client.upload(t, archive);
    },
    async stopped(deploymentId: string) {
      const { deployment } = await client.query(z.object({ deployment: status.extend({
        projectId: id, environmentId: id, serviceId: id, instances: z.array(z.object({ status: z.string() })),
      }) }), `query Status($id: String!) {
        deployment(id: $id) { id projectId environmentId serviceId status deploymentStopped instances { status } }
      }`, { id: deploymentId });
      check(deployment.id === deploymentId && deployment.projectId === t.projectId &&
        deployment.environmentId === t.environmentId && deployment.serviceId === t.serviceId);
      check(!['FAILED', 'CRASHED', 'REMOVING', 'REMOVED', 'SKIPPED', 'NEEDS_APPROVAL'].includes(deployment.status),
        'Incomplete experiment. Check the deployment in Railway.');
      if (deployment.status !== 'SUCCESS' || !deployment.deploymentStopped) return false;
      // The CLI's Completed state is SUCCESS + deploymentStopped. Instance
      // records may have gone away by the time an operator retries fetch.
      check(deployment.instances.length <= 1 && deployment.instances.every(i => ['STOPPED', 'EXITED', 'REMOVED'].includes(i.status)),
        'Incomplete experiment. Unexpected replica history.');
      return true;
    },
    async logs(deploymentId: string) {
      const { deploymentLogs } = await client.query(z.object({ deploymentLogs: z.array(z.object({ message: z.string() })) }),
        'query Logs($id: String!) { deploymentLogs(deploymentId: $id, limit: 500) { message } }', { id: deploymentId });
      return deploymentLogs.map(log => log.message);
    },
  };
}
