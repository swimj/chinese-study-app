# Run a synthetic Journal in Singapore

Use [the service definition](../.railway/railway.ts) from
`spikes/mandarin-journal`. This procedure is for a **new, empty environment**
and synthetic accounts only. Start with the [owner checklist](#owner-checklist-for-a-new-project).
Keep personal journals, model keys, Clerk secret keys and provider calls out.
For synthetic reply testing set `JOURNAL_REPLIES=synthetic` on worker only.

Use the [cost estimates and readings](../design/railway-cost.md)
to compare quiet trial usage with the later backup rehearsal.

## Choose the deployment profile

Edit [target.ts](../.railway/target.ts) only in the operator checkout. Keep
the placeholder and default settings in Git. Both paths start with
`profile` set to `'bootstrap'` for the first database plan only.

| Setting | Sign-in trial (`trial`) | Standard rehearsal (`standard`, default) |
| --- | --- | --- |
| Web | Generated Railway hostname on port 8080 | Custom domain and DNS |
| Clerk | Development, Invite-only, two synthetic users | Production, Invite-only |
| Recovery | Release archive and activation only | Also PITR, [daily copy](OFFSITE.md#set-up-once) and restore drills |
| App source | One image from the tested branch commit by digest | One archived image from reviewed main by digest |

Use the trial only to check sign-in and isolation. Leave replies off. Skip the
offline import. Keep the environment running for the backup rehearsal. Before
personal use, require the custom domain, production Clerk and verified recovery
described in the [backup runbook](RECOVERY.md).

The owner runs commands that can show connection details, credentials or IDs
in a private terminal. Keep tracing and recording off. Report yes or no for
each check. Keep a short list of passed, failed and pending checks with reasons
for failures or skipped checks. Omit identifiers, URLs, screenshots and raw logs.
Review every plan together, including the fresh preview from interactive apply.
Stop on deletions, changes to an existing volume, credential replacement or
unexpected public access. Verify generated domains and TCP proxies separately
under each service's **Settings → Networking → Public Networking**. Creation
buttons alone do not indicate an active endpoint. Private DNS is expected.
[Railway IaC](https://docs.railway.com/infrastructure-as-code/reference)
omits generated domains.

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
  Only web uses [public networking](https://docs.railway.com/networking/public-networking).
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

Before provisioning, run the [local checks](RUNBOOK.md#local-https-rehearsal)
and the container checks above or verify the matching Linux CI run. Agree on
image visibility and registry access. Check [pricing](https://docs.railway.com/pricing/plans)
and usage charges. [Railway Trial](https://docs.railway.com/pricing/free-plan#trial)
pulled both the public database image and the public Journal image by digest.
Trial can restrict networking and provides only 0.5 GB of
volume storage. Check remaining credit and time before each session. To keep
the environment running, upgrade before 30 days or the initial $5 runs out,
whichever comes first. Hobby supports public pulls. [Private pulls](https://docs.railway.com/builds/private-registries)
require Pro. Use Buildx on the build machine or Linux runner. The operator
needs Skopeo and private archive storage.

1. Choose a workspace and plan that allow the intended limits, volume and
   operator access. Create an empty project and dedicated environment. Restrict
   membership and GitHub access. The new project's default environment
   is sufficient. Dismiss the service picker and leave the canvas empty.
   On paid workspaces set a compute email alert under Usage. A
   [compute hard limit](https://docs.railway.com/pricing/cost-control)
   can take **all workloads offline**, including PostgreSQL. This configuration
   sets none. The provisional ceilings are 1 vCPU per service, 512 MiB each
   for web, worker and copy and 1 GiB for PostgreSQL. Adjust each `placement` call
   independently and verify the resulting limits in Settings.
2. Use a clean operator checkout at the tested commit for the chosen profile,
   Node 24.24.0 and `npm ci`. Verify the v1 assets. Install the current
   Railway CLI, run `railway login`, `railway link` and `railway status`.
   Verify project and environment IDs before every change. Register a
   [public SSH key](https://docs.railway.com/cli/ssh). For example, if
   the operator uses the default Ed25519 pair and the public key is
   missing from `railway ssh keys`, run
   `railway ssh keys add --key ~/.ssh/id_ed25519.pub`.
   Keep command tracing, session recording and secret previews off.
3. **Only on first creation in the empty environment**, set `profile` to
   `'bootstrap'` in [target.ts](../.railway/target.ts). Run
   `railway config plan --verbose`. Expect only two additions, service
   `postgres` and volume `journal-data`, with no changes or deletions.
   Even verbose output can omit settings for new resources. Check the
   [definition](../.railway/railway.ts) for the official postgres-ssl:17 major tag, one replica and
   its Singapore volume. Check the required mount at
   `/var/lib/postgresql/data`, PGDATA subdirectory, sealed generated
   administrator password, SCRAM host authentication and absence of all
   public endpoints. Run `railway config apply` interactively and pause at
   confirmation. Proceed only if the fresh preview still matches. Verify
   the mount, placement, volume capacity, private DNS, absence of public
   routes and ready server in Railway. Record the running
   linux/amd64 digest privately for step 6. Never apply `bootstrap` again
   over existing services.

   After creation, set `volumeSizeMB` in the local `target.ts` to the
   **existing** capacity in MB. For example, our Railway Trial volume
   reported 500 MB. Copy the actual value for the environment. The CLI
   can plan an update from the current size to `null` if the field is
   omitted. Stop and correct the declaration before proceeding. A fresh
   plan must leave the volume untouched.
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
   separate random passwords from a password manager. Leave the dump login
   without a password for the trial. For standard only, set a fifth with
   `\password journal_dump` for the [copy service](OFFSITE.md). Only this
   read-only Journal login needs BYPASSRLS. Keep journal_owner
   NOLOGIN. In psql check role attributes with `\du journal_*` and grants
   with `\drg journal_*`. Only journal_migrator can assume journal_owner,
   with SET and without INHERIT or ADMIN. Runtime users must have no
   memberships, superuser, BYPASSRLS, replication, role or database creation.
   Quit. Never put passwords in SQL files, URLs, shell arguments or logs.
5. **Trial** — Check the linked environment, then create an
   [empty web service](https://docs.railway.com/cli/add) without a source
   and [generate its domain](https://docs.railway.com/cli/domain).

   ```sh
   railway status
   railway add --service web
   railway domain --service web --port 8080
   railway domain list --service web
   ```

   The CLI links the directory to the new service. Do not create it again
   in the dashboard. Check that only web has a public address and that its
   target port is 8080. **Offline** is expected until the app image is
   deployed in step 8. Leave PostgreSQL running privately.

   **Standard** — [Enable and verify PITR](RECOVERY.md#enable-pitr) on
   postgres and choose the custom hostname.

   **Both** — Set `profile` to `'trial'` or `'standard'` and `domain` to the
   bare hostname in [target.ts](../.railway/target.ts). Follow
   [Clerk owner setup](RUNBOOK.md#owner-setup) with the exact HTTPS origin.
   Outside the checkout create a private mode 0600 migrator file with
   `JOURNAL_TUNNEL_PORT=15432`, the migrator's `JOURNAL_DB_PASSWORD` and
   `CLERK_ISSUER`. Substitute its path for `/etc/journal/migrator.env`
   throughout. Use a clean shell without inherited Journal, Clerk or PG
   settings. Only an import needs a separate importer file with its own
   password and the same tunnel port.
6. Open the [SSH tunnel](https://docs.railway.com/cli/connect) in a private
   terminal. Confirm its listener is local only. The CLI prints connection
   details, so first verify the database service still has the credential-free
   DATABASE_URL in the definition. Keep the terminal open during maintenance.

   ```sh
   railway connect postgres --tunnel-only --port 15432
   ```

   In another terminal, with web and worker stopped, [record the deployment](RECOVERY.md#record-a-deployment).
   Run prepare, migrate and activate while the tunnel is open and access is
   closed. For each verified synthetic Clerk subject, substitute its confirmed
   learning time zone below. Run one line at a time and enter the subject
   at the silent read prompt to keep it out of command history.

   ```sh
   read -rs clerk_subject
   node --env-file=/etc/journal/migrator.env hosted/operator.ts invite "$clerk_subject" Asia/Shanghai
   unset clerk_subject
   ```

   Record returned UUIDs privately.
   For a separate offline import rehearsal use a
   separate empty synthetic account and follow the [sealed-copy procedure](RUNBOOK.md#rehearse-the-offline-import)
   with these tunnel files, including independent destination confirmation,
   disable, load and compare. Keep the importer and sealed copy on the operator
   machine. Keep that learner disabled. Close the tunnel with Ctrl+C. Repeat
   the tunnel and downtime procedure for later maintenance.
7. **Trial** — Reuse `web` and its generated domain. Create only `worker`.
   **Standard** — Create `web`, `worker` and `copy`. Create each new service
   empty in the same environment without a source or domain.
   Set and [seal](https://docs.railway.com/variables#sealed-variables)
   each service's **own** JOURNAL_DB_PASSWORD. Only web gets CLERK_ISSUER,
   CLERK_PUBLISHABLE_KEY, CLERK_PUBLIC_DER and CLERK_KEY_SHA256 from owner
   setup. Standard only, give copy [the writer settings](OFFSITE.md#set-up-once)
   and the published activation ID. Review any
   [staged changes](https://docs.railway.com/deployments/staged-changes)
   under **Details**. If only the expected variable edits are pending,
   hold Alt (Option on Mac) while selecting **Deploy** to commit them
   without redeploying. Confirm each password is sealed before planning.
   Never re-enter a password because a sealed value is unreadable.
   The configuration preserves existing
   values. Keep model keys and shared credentials absent. Sealed variables
   can reach builds. Trust only reviewed sources, disable automatic branch
   deployments for maintenance and never echo the environment.
8. Run `railway config plan --verbose`. Expect existing services and volume to stay
   in place, one replica each in [Singapore](https://docs.railway.com/deployments/regions),
   both app services on the same archived image digest, independent ceilings,
   private database references, the exact public HTTPS origin and internal
   web port 8080.
   For the trial, expect `CLERK_INSTANCE=development` on web, zero custom
   domains and no copy service. The CLI counts individual variable changes
   separately from image and deployment settings. With empty web and worker,
   we expected four web variables, one worker variable, two sources and two
   deployment updates. Moving those empty services to Singapore is expected.
   Review every line. Stop on any database or volume change, credential
   replacement, deletion or unexpected public route. Warnings about unmatched
   WAL or reply ignore patterns are expected when those variables are absent.
   For standard, check the private scheduled
   copy build, custom web domain, PITR bucket and postgres-only WAL references.
   Review `railway config apply` before confirming. Configure DNS for standard.
   Verify only web is public, TLS works, HTTP redirects and edge caching is off.
9. Check both startup messages, the [health probe](https://docs.railway.com/deployments/healthchecks)
   and public GET /health returning exactly HTTP 200 and `ok`. Verify the
   running image digests and activation receipt against the private archive.
   Complete the [live checks](#live-checks). For standard also observe the
   scheduled copy and [restore it off Railway](OFFSITE.md#restore-into-a-fresh-cluster).

## Live checks

- Verify a foreign Host and a foreign Origin separately. Expect refusal
  (403 in Node). The public trial returned 404 for a foreign Host and 403
  for a foreign Origin. A public refusal alone does not identify the layer
  that rejected it.
  Expect 404 for an unknown route and 413 for a POST to `/api/saves` with
  the correct Origin and a synthetic body over 1,536 KiB.
- In a fresh browser try an uninvited address. Verify registration and Journal
  access are closed. Sign in as A on the web origin. Save a Mandarin note with
  a synthetic JPEG. Wait for its interpretation. Keep the tab active for over
  90 seconds, confirm [token refresh](https://clerk.com/docs/guides/how-clerk-works/overview)
  succeeded and look up text in the saved note. Check for blocked scripts or
  connections. The [Clerk browser SDK](https://clerk.com/docs/guides/secure/best-practices/csp-headers)
  creates timer workers from blob URLs. The trial reproduced two blocked
  starts on the sign-in page. Keep this permission in `worker-src` only.
  Investigate any new block before changing CSP. Keep browser URLs,
  network traces and console output private.
- Sign out. Check the page clears, including on Back and reload. Sign in as
  B in the same browser. Check the empty history, then save a different note
  and JPEG. Switch back through sign-out. Each account should see only its
  own note, image and lookup history.
- Restart web, worker and then postgres in turn. Check readiness after each,
  reopen both originals and verify their images. After worker progress resumes,
  use the step 4 administrator socket to count capture requests privately.
  Expect two requests and zero exceptions for the two-save exercise.

  ```sql
  with captures as (
    select r.learner_id, r.request_id, count(i.job_id) as results
    from journal.receipts r
    join journal.actions a using (learner_id, action_id)
    left join journal.jobs j on j.learner_id = r.learner_id
      and j.action_id = r.action_id and j.kind = 'interpret'
    left join journal.interpretations i on i.learner_id = j.learner_id and i.job_id = j.job_id
    where a.kind = 'capture'
    group by r.learner_id, r.request_id
  )
  select count(*) as requests, count(*) filter (where results <> 1) as exceptions from captures;
  ```

- Inspect service and HTTP logs privately for tokens, credentials and learner
  content. Check [metrics](https://docs.railway.com/observability/metrics)
  against the ceilings. Run [operator status](RECOVERY.md#routine-checks)
  and retain the expected trial gaps alongside any other failures.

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
