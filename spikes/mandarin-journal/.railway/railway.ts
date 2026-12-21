import { defineRailway, github, image, preserve, project, service, volume } from 'railway/iac';

const region = 'asia-southeast1-eqsg3a';
const domain = 'journal.invalid'; // Replace in the operator checkout before planning web.
export const postgresImage = 'ghcr.io/railwayapp-templates/postgres-ssl:17@sha256:e82ac65d4576e87b386dcdb0141a29e3177f004c1490feead4e4780e7353ea7f';

// Provisional per-replica ceilings. Tune independently after measuring on Railway.
function placement(cpu: number, memoryMiB: number, requiredMountPath?: string) {
  return {
    replicas: { [region]: 1 },
    deploy: {
      sleepApplication: false, requiredMountPath,
      limitOverride: { containers: { cpu, memoryBytes: memoryMiB * 1024 ** 2 } },
    },
  };
}

export default defineRailway(() => {
  const mount = '/var/lib/postgresql/data';
  const data = volume('journal-data', { region });
  const postgres = service('postgres', {
    source: image(postgresImage),
    ...placement(1, 1024, mount),
    volumeMounts: { [mount]: data },
    env: {
      PGDATA: mount + '/pgdata',
      POSTGRES_DB: 'journal',
      POSTGRES_USER: 'postgres',
      POSTGRES_PASSWORD: { generator: '${{secret(48)}}', isSealed: true },
      POSTGRES_INITDB_ARGS: '--auth-host=scram-sha-256',
      // railway connect --tunnel-only prints this URL. Keep it credential-free.
      DATABASE_URL: 'postgresql://postgres.railway.internal:5432/journal',
    },
  });

  const source = github('swimj/chinese-study-app', { branch: 'main', rootDirectory: '/spikes/mandarin-journal' });
  const build = { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' } as const;
  const worker = service('worker', {
    source, build, ...placement(1, 512),
    start: './node hosted/run-worker.ts',
    env: { JOURNAL_DB_HOST: postgres.env.RAILWAY_PRIVATE_DOMAIN, JOURNAL_DB_PASSWORD: preserve() },
  });
  const web = service('web', {
    source, build, ...placement(1, 512),
    start: './node hosted/web.ts',
    healthcheck: '/health',
    domains: [{ domain, port: 8080 }],
    env: {
      JOURNAL_DB_HOST: postgres.env.RAILWAY_PRIVATE_DOMAIN, JOURNAL_DB_PASSWORD: preserve(),
      PORT: '8080', JOURNAL_ORIGIN: 'https://' + domain,
      CLERK_ISSUER: preserve(), CLERK_PUBLISHABLE_KEY: preserve(),
      CLERK_PUBLIC_DER: preserve(), CLERK_KEY_SHA256: preserve(),
    },
  });
  return project('mandarin-journal', { resources: [postgres, data, worker, web] });
});
