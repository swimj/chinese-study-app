# Run a synthetic Journal in Singapore

Use [the service definition](../.railway/railway.ts) from
`spikes/mandarin-journal`. This procedure is for a **new, empty environment**
and synthetic accounts only. Follow the [backup runbook](RECOVERY.md) alongside
this checklist and prepare the [independent daily copy](OFFSITE.md#set-up-once).
Keep personal journals, model keys, Clerk secret keys and provider calls out.
For synthetic reply testing set `JOURNAL_REPLIES=synthetic` on worker only.

## Worker settings after rehearsal

For a separately authorized personal environment, follow
[Operate real replies](RUNBOOK.md#operate-real-replies). The Railway graph
leaves two optional variables under operator control on **worker only**.
`JOURNAL_REPLIES` defaults to off and `OPENAI_API_KEY` must be absent
while off. Neither belongs in shared variables, web, copy, postgres, the release
archive, Docker build arguments or Git. Use the archived image deployment
path for personal use. Verify the plan preserves only the intended worker
values. The synthetic setup below never needs a provider key.

## What the evidence covers

- Railway documents [TypeScript IaC](https://docs.railway.com/infrastructure-as-code/reference),
  [Singapore placement](https://docs.railway.com/deployments/regions) and
  [private DNS over WireGuard](https://docs.railway.com/networking/private-networking).
  The database is an explicit single-node image service with a volume.
  Only web declares a [custom domain](https://docs.railway.com/networking/public-networking).
  No service needs a TCP proxy.
- Railway's [PostgreSQL documentation](https://docs.railway.com/databases/postgresql)
  identifies the [17 image](https://github.com/railwayapp-templates/postgres-ssl/blob/main/Dockerfile.17).
  Its [wrapper](https://github.com/railwayapp-templates/postgres-ssl/blob/main/wrapper.sh)
  calls the [official entrypoint](https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh).
  On an empty volume, initdb creates POSTGRES_USER as the initial superuser.
  This permits [bootstrap](storage/bootstrap.sql) including role creation,
  owner membership and revoking public privileges. Railway supplies the platform
  and publishes images. Under its [support boundary](https://docs.railway.com/databases#database-support-scope)
  custom SQL roles alone make the database owner-managed. The Journal owner
  handles role grants and rotation, image updates, upgrades,
  storage capacity and database monitoring.
- The [workflow](../../../.github/workflows/journal-postgres.yml) runs the SDK
  graph check, storage tests and packaged synthetic browser cases. To repeat
  the container job on Linux with Docker, cgroup v2, Bash 4+, OpenSSL and
  the [rehearsal dependencies](RUNBOOK.md#local-https-rehearsal), run
  `npm ci`, `npm run check`, `python3 language-assets/tools/fetch_release.py v1`,
  `npx playwright install --with-deps chromium` and `bash hosted/test/containers.sh`.
  The storage suite uses a disposable socket. The browser suite starts fresh
  with SCRAM over a Docker network, maps only loopback for operator access
  and test HTTPS, and mounts an observer for synthetic dispatches and crashes.
  Caddy terminates test TLS without filtering. CPU seconds and peak memory
  are cgroup readings before stopping individual containers. These short
  runs don't predict costs or sustained capacity.
- [Planning](https://docs.railway.com/cli/config) needs a Railway project.
  The steps below check what local validation cannot establish, including
  platform permissions, image resolution, SSH, routing, secrets and limits.

## Owner checklist for a new project

1. Choose a workspace and plan that allow the intended limits, volume and
   operator access. Create an empty project and dedicated environment. Restrict
   membership and GitHub access. Choose billing alerts. A
   [compute hard limit](https://docs.railway.com/pricing/cost-control)
   can take **all workloads offline**, including PostgreSQL. This configuration
   sets none. The provisional ceilings are 1 vCPU per service, 512 MiB each
   for web, worker and copy and 1 GiB for PostgreSQL. Adjust each `placement` call
   independently and verify the resulting limits in Settings.
2. Use a clean operator checkout at the reviewed main commit, the pinned
   Node version and `npm ci`. Run the checks above. Install the current
   Railway CLI, run `railway login`, `railway link` and `railway status`.
   Verify project and environment IDs before every change. Register an
   [SSH key](https://docs.railway.com/cli/ssh). Keep command tracing, session
   recording and secret previews off.
3. **Only on first creation in the empty environment**, temporarily change
   the returned resource list locally to `[postgres, data]`. Run
   `railway config plan`. Expect only the official postgres-ssl:17 major tag, one replica and
   its Singapore volume. Check the required mount at
   `/var/lib/postgresql/data`, PGDATA subdirectory, sealed generated
   administrator password, SCRAM host authentication and absence of all
   public endpoints. Review and run `railway config apply`. Confirm the digest,
   volume capacity, private DNS and ready server. Restore the full resource
   list locally now. Never apply the reduced list over existing app services.
4. From the Journal directory verify shell access and database privileges.
   Use the image's local socket inside the private database service.

   ```sh
   railway ssh -s postgres -- psql -X -U postgres -d journal
   ```

   ```sql
   select current_database(), current_user, current_setting('server_version_num'),
          rolsuper, rolcreaterole from pg_roles where rolname = current_user;
   show password_encryption;
   select type, address, auth_method, error from pg_hba_file_rules;
   ```

   Expect an empty journal database, postgres with superuser and role creation,
   version 17, SCRAM passwords and SCRAM on TCP including loopback. If these
   checks fail, stop. Keep all roles and forced RLS. Quit with `\q`. Bootstrap
   once in one transaction and reopen psql.

   ```sh
   railway ssh -s postgres -- psql -X -U postgres -v ON_ERROR_STOP=1 -1 -d journal -f - < hosted/storage/bootstrap.sql
   railway ssh -s postgres -- psql -X -U postgres -d journal
   ```

   Use `\password journal_web`, `\password journal_worker`,
   `\password journal_migrator` and `\password journal_importer` with four
   separate random passwords from a password manager. Set a fifth with
   `\password journal_dump` for the [copy service](OFFSITE.md). Only this
   read-only Journal login needs BYPASSRLS. Keep journal_owner
   NOLOGIN. Use `\du journal_*` to confirm only journal_migrator can assume
   journal_owner, with no inherited membership. Runtime users must have no
   memberships, superuser, BYPASSRLS, replication, role or database creation.
   Quit. Never put passwords in SQL files, URLs, shell arguments or logs.
5. [Enable and verify PITR](RECOVERY.md#enable-pitr) on postgres before
   proceeding. Choose the web hostname and follow the Clerk steps in
   [owner setup](RUNBOOK.md#owner-setup) for two synthetic users. Substitute
   that hostname for `journal.invalid` in [.railway/target.ts](../.railway/target.ts). Use the same
   HTTPS origin in Clerk. Prepare private mode 0600 migrator and importer
   files outside the checkout as in [Linux setup](RUNBOOK.md#fresh-linux-installation).
   Replace JOURNAL_SOCKET with `JOURNAL_TUNNEL_PORT=15432` in both. Keep
   the role-specific JOURNAL_DB_PASSWORD in each and CLERK_ISSUER in migrator.
   Use a clean shell without inherited Journal or PG variables.
6. Open the [SSH tunnel](https://docs.railway.com/cli/connect) in a private
   terminal. Confirm its listener is local only. The CLI prints connection
   details, so first verify the database service still has the credential-free
   DATABASE_URL in the definition. Keep the terminal open during maintenance.

   ```sh
   railway connect postgres --tunnel-only --port 15432
   ```

   In another terminal, with web and worker stopped, [prepare a release](RECOVERY.md#record-a-deployment)
   and run its migrate and activate commands while the tunnel is open and
   access is still closed. Invite each
   verified synthetic Clerk subject with its confirmed learning time zone.

   ```sh
   node --env-file=/etc/journal/migrator.env hosted/operator.ts invite user_REPLACE Asia/Shanghai
   ```

   Record returned UUIDs privately. For an offline import rehearsal use a
   separate empty synthetic account and follow the [sealed-copy procedure](RUNBOOK.md#rehearse-the-offline-import)
   with these tunnel files, including independent destination confirmation,
   disable, load and compare. Keep the importer and sealed copy on the operator
   machine. Keep that learner disabled. Close the tunnel with Ctrl+C. Repeat
   the tunnel and downtime procedure for later maintenance.
7. Create empty services named `web`, `worker` and `copy` in the same environment
   without sources or domains. Set and [seal](https://docs.railway.com/variables#sealed-variables)
   each service's **own** JOURNAL_DB_PASSWORD. Only web gets CLERK_ISSUER,
   CLERK_PUBLISHABLE_KEY, CLERK_PUBLIC_DER and CLERK_KEY_SHA256 from owner
   setup. Only copy gets [the writer settings](OFFSITE.md#set-up-once).
   Commit these settings first. The configuration preserves existing
   values. Keep model keys and shared credentials absent. Sealed variables
   can reach builds. Trust only reviewed sources, disable automatic branch
   deployments for maintenance and never echo the environment.
8. Plan the full configuration. Expect existing services and volume to stay
   in place, one replica each in [Singapore](https://docs.railway.com/deployments/regions),
   both app services on the same archived image digest, independent ceilings,
   the separate private scheduled copy build, private hostname references
   and the single web domain targeting 8080.
   Check that the PITR bucket and postgres-only WAL references survive
   unchanged. Stop on deletes, new credentials, volume changes or unplanned exposure.
   Apply after reviewing. Check generated domains and TCP proxies separately
   in Settings, since generated domains are outside the IaC file. Configure
   Railway's DNS records and verify TLS, HTTP redirect and no edge caching.
9. Check both startup messages, the [health probe](https://docs.railway.com/deployments/healthchecks)
   and public GET /health returning only `ok`. Verify wrong Host and Origin
   refusal, unknown routes, oversized requests, sign-in and switching, distinct
   JPEG saves, lookups and sign-out. Restart each app, reopen each original
   and check one result per request. Confirm the volume survives a database
   restart, and check logs privately for leaks. Compare [metrics](https://docs.railway.com/observability/metrics)
   with the ceilings. Health alone proves neither worker progress nor database
   durability. Run the [operator checks](RECOVERY.md#routine-checks) and
   verify image digests and the activation receipt. Observe the scheduled
   copy and [restore it off Railway](OFFSITE.md#restore-into-a-fresh-cluster).
   Keep this environment synthetic.

## Limits of the deployment

The [Linux unit](deploy/journal@.service) enforces loopback egress, restricted
address families, protected home and system files, private temporary space
and no privilege escalation. The Dockerfile uses a non-root user and
root-owned release files. It does not reproduce those unit policies. Railway
has **no documented general outbound deny rule**. [Static IPs and disabling
outbound IPv6](https://docs.railway.com/networking/outbound-networking)
still allow IPv4. The test observer detects unexpected Node connections
during rehearsal only. Never rely on a network block to prevent model calls.

Railway terminates HTTPS. The [web entry](web.ts) strips cookies inside Node
before routing, so unlike Caddy the edge and HTTP parser can still see them.
Keep request headers out of telemetry. It ignores forwarded authority, requires
the configured Host and checks any Origin, with Origin mandatory for writes.
Only GET /health also accepts healthcheck.railway.app. Node limits headers
to 10 seconds, receiving the request to 30 seconds and the response to 45
seconds from headers. The body cap is 1,536 KiB, including streamed JSON.
