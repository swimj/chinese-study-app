import { defineRailway, github, image, preserve, project, service, volume } from 'railway/iac';
import { appImage, domain } from './target.ts';

const region = 'asia-southeast1-eqsg3a';

export const postgresImage = 'ghcr.io/railwayapp-templates/postgres-ssl:17';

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

export const definitionFor = (releaseImage: string) => defineRailway(() => {
  const mount = '/var/lib/postgresql/data';
  const data = volume('journal-data', { region });
  const postgres = service('postgres', {
    source: image(postgresImage, { autoUpdates: { type: 'disabled' } }),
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

  const app = releaseImage ? { source: image(releaseImage) } : {
    source: github('swimj/chinese-study-app', { branch: 'main', rootDirectory: '/spikes/mandarin-journal' }),
    build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' } as const,
  };
  const job = placement(1, 512);
  const copy = service('copy', {
    source: github('swimj/chinese-study-app', { branch: 'main', rootDirectory: '/spikes/mandarin-journal' }),
    build: { builder: 'DOCKERFILE', dockerfilePath: 'hosted/recovery/Dockerfile' },
    ...job,
    deploy: { ...job.deploy, cronSchedule: '17 18 * * *', restartPolicyType: 'NEVER' },
    start: 'timeout --kill-after=30s 2h bash /copy.sh',
    env: {
      JOURNAL_DB_HOST: postgres.env.RAILWAY_PRIVATE_DOMAIN, JOURNAL_DB_PASSWORD: preserve(),
      COPY_DEPLOYMENT: preserve(), COPY_ENDPOINT: preserve(), COPY_REGION: preserve(), COPY_BUCKET: preserve(),
      COPY_RECIPIENT: preserve(), AWS_ACCESS_KEY_ID: preserve(), AWS_SECRET_ACCESS_KEY: preserve(),
    },
  });
  const worker = service('worker', {
    ...app, ...placement(1, 512),
    start: './node hosted/run-worker.ts',
    env: { JOURNAL_DB_HOST: postgres.env.RAILWAY_PRIVATE_DOMAIN, JOURNAL_DB_PASSWORD: preserve() },
  });
  const web = service('web', {
    ...app, ...placement(1, 512),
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
  return project('mandarin-journal', {
    variables: { ignore: ['postgres/WAL_ARCHIVE_*', 'worker/JOURNAL_REPLIES', 'worker/OPENAI_API_KEY'] },
    resources: [postgres, data, worker, web, copy],
  });
});

export default definitionFor(appImage);
