# Deploy the Journal on Railway

For a running Journal, [update from the Mini](#update-from-the-mini).
For a stopped one, [resume the trial](#pause-and-resume-a-trial) on its
original PostgreSQL 17 volume. For first installation use a new,
empty project in Singapore. Keep the older hosted prototype separate.
Its recovery commands target a different schema. This setup does not
provision the old scheduled copy service or certify a restore.

The [service definition](../.railway/railway.ts) starts web and worker from
one image. Only web has a public route. Both connect to PostgreSQL over
[private networking](https://docs.railway.com/networking/private-networking)
using different database roles. The Journal needs no web or worker volume.
Use a private terminal without tracing or recording for operator actions.
Keep credentials, account identifiers, images, prompts and responses out of
logs. Never put an environment file in the checkout.

## Update from the Mini

### One-time setup for an existing deployment

1. Wait for [Journal PostgreSQL](../../../.github/workflows/journal-postgres.yml)
   on main to publish `ghcr.io/swimj/mandarin-journal-main`. Check the package,
   source and full commit tag yourself before making it
   [public](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).
   **That change cannot be undone.** This command and the trial need anonymous
   pulls. The workflow never contacts Railway.
2. Use Git, official Node 24.24.0, npm, Python 3 and Railway CLI 5.91.2.
   In a checkout containing the updater, run `npm ci` once in
   `spikes/mandarin-journal`. Register an [SSH key](https://docs.railway.com/cli/ssh).
   In a private terminal, link a directory **outside Git** to the existing
   project and environment. Check the selection against the Railway dashboard.

   ```sh
   umask 077
   mkdir -p ~/.config/mandarin-journal
   cd ~/.config/mandarin-journal
   chmod 700 .
   railway login
   railway link
   touch railway.json
   chmod 600 railway.json
   ```

3. Open that file in a private editor. Enter a JSON object with the following
   fields. Copy the existing values, including any private edits to the old
   target. Keep application credentials and model settings in Railway.

   | Field | Value |
   | --- | --- |
   | `projectId`, `environmentId` | Exact IDs from Railway, both strings |
   | `profile`, `domain` | `"trial"` and the generated bare hostname, or `"standard"` and the existing custom hostname |
   | `volumeSizeMB` | Existing volume size in whole MB as a number |
   | `migratorPassword` | Password for `journal_migrator` as a string |

   The updater looks up the running digest's revision label even for another
   public GHCR package. Only if that lookup is unavailable, verify the original
   build record yourself and add `adopted`, an object with `image` (full
   registry path pinned by digest) and `commit` (full main SHA). Keep that
   image available for rollback. Never guess the revision.

### After a merge

From `spikes/mandarin-journal` run

```sh
npm run update:hosted
```

The command uses the newest first-parent commit on main with a published
image. It clones into a private temporary directory. Your branch and local
edits stay put. Check the two running revisions, target, included changes
and database work. Answer **yes** once to proceed. Keep Railway changes
and other operators paused during the update. A live worker can call models
immediately. A migration or dictionary installation stops both services
and rules out going back. No copy is made or verified. If you need one,
decline and arrange it before proceeding.

- `npm run update:hosted -- --preview` checks without applying.
- `npm run update:hosted -- COMMIT` selects a published main commit by SHA.
- `npm run update:hosted -- --previous` returns to the preceding verified
  image after an image-only update. Keep the private update records.

On the **first real update**, look for the intended commit, both digests
matching, web `/health` returning `ok` and **Worker ready**. Confirm both
active deployments in Railway, then open the Journal, sign in and check
an existing entry and Practice. A working sign-in page alone is insufficient.

### If the update stops

Check the private deployment history and logs. Rerun the same command.
An unfinished update pins its target in `pending.json`. The updater checks
what is running and what PostgreSQL has committed. It skips completed work.
A stopped service already configured for the new image can restart from
that pinned source. A successful check moves the record to `last.json`.

If an image-only rollout fails, `npm run update:hosted -- --previous`
can restore the last working image while that update is pending.
If migration fails, leave both services stopped. The schema can advance
before dictionary installation fails. Resolve the cause and retry the same
release. Never force the previous image, edit the migration history or
repeat bootstrap. For unexpected plans, a changed link, unresolved rollout
or unknown digest, check the link, staged changes, deployment status and
private settings before retrying. Keep the original volume attached.

## Choose the deployment profile

Before creating services, check the workspace's remaining credit, expiry,
usage forecast and [compute limit](https://docs.railway.com/pricing/cost-control).
Include other running projects. Exhausting credit or reaching a workspace
hard limit can stop them too. Agree on a spending checkpoint before starting.

The `trial` profile describes sign-in and networking. Check the actual
[Railway plan](https://docs.railway.com/pricing/plans) for Singapore placement,
three services and one persistent [volume](https://docs.railway.com/volumes/reference).
The ephemeral disk allowance does not measure database capacity.
Check workspace capacity as well as per-project limits. In one Trial
workspace Railway rejected the sixth service across two projects, even
though the new project had only two. If this happens, leave the existing
services and volume in place. Check the plan with the owner before any
upgrade, then resume at the missing service. Never repeat bootstrap.
[Limited Trial](https://docs.railway.com/pricing/free-plan) can restrict
outbound article downloads and model calls. Check
[registry access](https://docs.railway.com/builds/private-registries)
before building. Trial and Hobby need an image that allows anonymous pulls.

| Setting | Trial and owner use (`trial`) | Invited use (`standard`) |
| --- | --- | --- |
| Public origin | Generated Railway HTTPS domain | Custom HTTPS domain with DNS |
| Clerk | Development instance, synthetic accounts and the owner's own journal only | Production instance, invite-only |
| Models | Scripted for synthetic checks, live for the owner | Live for real accounts |

The owner may use the generated address and development instance for
personal study for now. Use the standard profile before inviting anyone
else. Keep the owner's account non-synthetic in either profile.

Use `bootstrap` only to create the initial database. For manual provisioning,
create the same private file as [above](#one-time-setup-for-an-existing-deployment).
Set `export JOURNAL_RAILWAY_TARGET="$HOME/.config/mandarin-journal/railway.json"`
in that terminal so [the graph](../.railway/target.ts) reads the file.
Keep all local values out of Git.
Plan for one replica per service with the initial limits of one vCPU
each, 512 MiB for web and 1 GiB each for worker and PostgreSQL. Verify the
effective limits with `railway metrics --all --memory`. Trial can cap a
1 GiB request at 1 GB (about 954 MiB). Check
[capacity](../design/hosted-service.md#capacity) against concurrent
active journals, background work and the shared
dictionary. Allow headroom on the database volume for every learner’s
images, history and write traffic.

## Build one image

Use a clean checkout at the tested revision. Run the [local checks](RUNBOOK.md)
or verify the corresponding [CI run](../../../.github/workflows/journal-postgres.yml).
Use the official Node 24.24.0 distribution for the operator checkout. Install
Docker Buildx, authenticate to a registry the project can pull from and set
`image` to its repository name. From the **repository root**, build and push
the reviewed code.

```sh
image=ghcr.io/REPLACE/mandarin-journal
rev=$(git rev-parse HEAD)
docker buildx build --platform linux/amd64 --provenance=false --sbom=false \
  --label "org.opencontainers.image.revision=$rev" \
  --file spikes/mandarin-journal/Dockerfile --tag "$image:$rev" --push .
docker buildx imagetools inspect "$image:$rev"
```

A one-off GitHub Actions job can run this build on a Linux runner when
Docker is unavailable locally. Limit the job to the intended repository
and operator, with `contents: read` and `packages: write`. Check out the
tested application commit with `persist-credentials: false`. Verify HEAD
and a clean tree before building. A separate workflow branch has its own
commit, so use the application checkout for the revision label and tag.
Authenticate to GitHub Container Registry with the
[job token](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
Keep credentials out of build arguments and logs.

New GitHub container packages start private. For anonymous pulls, verify
the package and tag before changing
[visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).
Making a package public is irreversible. Verify an anonymous pull by
digest, including the platform and revision label, before provisioning.

Record the image reference as `registry/namespace/name@sha256:…` using the
reported digest. Both app profiles require a digest. Configure registry
access for both services if the image is private. No application secrets
belong in the build or its arguments.

The [Dockerfile](../Dockerfile) uses its
[own allowlist](../Dockerfile.dockerignore) for the
[repository-root context](https://docs.docker.com/build/concepts/context/#dockerignore-files).
The [build script](build.sh) installs locked production dependencies,
includes the language manifests and shared pinyin and dictionary helpers,
and checks module loading with SQLite disabled. The operator installs the
verified dictionary in PostgreSQL before starting the services. The final image runs as
`node` from `/journal/spikes/mandarin-journal`. The following commands run
from `spikes/mandarin-journal` in the matching operator checkout.

## Owner checklist for a new project

1. Create the empty project and dedicated environment. Limit membership to
   operators. Install the Railway CLI and run `npm ci`, `railway login`,
   `railway link` and `railway status`. Verify the selected project and
   environment before every change. Register a public
   [SSH key](https://docs.railway.com/cli/ssh) to reach the private database.
2. Set `"profile": "bootstrap"` in the private JSON and omit `volumeSizeMB`. Run `railway config plan --verbose`. Expect just `postgres`
   and `journal-data` to be added. Review
   [`railway config apply`](https://docs.railway.com/cli/config) interactively.
   Stop on unexpected changes, deletions, password resets or public endpoints.
   Verify the PostgreSQL 17 image, the volume mounted at
   `/var/lib/postgresql/data`, the private hostname and the absence of
   public domains and TCP proxies. Record the **existing** volume size in MB
   as `volumeSizeMB` in the private JSON so subsequent plans preserve it.
   Never apply the bootstrap profile over existing services.
3. Check database identity and authentication through the administrator
   socket inside the private service.

   ```sh
   railway ssh -s postgres -- psql -X -U postgres -d journal
   ```

   ```sql
   select current_database(), current_user, current_setting('server_version_num'),
          rolsuper, rolcreaterole from pg_roles where rolname = current_user;
   show password_encryption;
   select type, address, auth_method, error from pg_hba_file_rules;
   ```

   Expect the empty `journal` database, PostgreSQL 17, a `postgres`
   superuser able to create roles and SCRAM for passwords and host access.
   Quit with `\q`. Run [bootstrap](storage/bootstrap.sql) exactly once
   and reopen psql.

   ```sh
   railway ssh -s postgres -- psql -X -U postgres -v ON_ERROR_STOP=1 -1 -d journal -f - < hosted/storage/bootstrap.sql
   railway ssh -s postgres -- psql -X -U postgres -d journal
   ```

   In psql set four different random passwords with
   `\password journal_web`, `\password journal_worker`,
   `\password journal_migrator` and `\password journal_importer`.
   Check `\du journal_*` and `\drg journal_*`. Keep `journal_owner`
   NOLOGIN. Only the migrator should be able to assume the owner role.
   Runtime roles must have no elevated privileges or memberships. Quit
   with `\q`.
4. Create the two [empty app services](https://docs.railway.com/cli/add).
   Confirm both remain in the selected environment.

   ```sh
   railway add --service web
   railway add --service worker
   railway status
   ```

   For trial only, [generate the web domain](https://docs.railway.com/cli/domain)
   with `railway domain --service web --port 8080` and confirm it using
   `railway domain list --service web`. For standard choose a custom hostname.
   Set the private `profile`, `appImage` and `domain` to the chosen profile,
   full image reference with digest and bare lowercase hostname. Use this
   exact HTTPS origin in the [Clerk setup](RUNBOOK.md).
5. Outside the checkout prepare private mode 0600 environment files. In
   `/etc/journal/migrator.env` set `JOURNAL_TUNNEL_PORT=15432`,
   `JOURNAL_DB_PASSWORD` for the migrator and `CLERK_ISSUER`. For an
   offline import only, use a separate file with the importer password
   and same tunnel port. Keep these roles off web and worker. In a private
   terminal confirm the database service has the credential-free
   `DATABASE_URL` from the definition. The
   [tunnel command](https://docs.railway.com/cli/connect) can print
   connection details.

   ```sh
   railway connect postgres --tunnel-only --port 15432
   ```

   If the port is already occupied, leave that listener alone and pick
   a free port for both `--port` and `JOURNAL_TUNNEL_PORT`. Verify that
   the new tunnel listens only on loopback. In a separate
   terminal with no inherited PostgreSQL, Journal, model or Clerk variables,
   run the offline migration. Use Python 3 and Node 24.24.0 in the
   operator checkout. The migration converts the verified release and
   checks both public indexes. Repeating it verifies the existing data.

   ```sh
   python3 language-assets/tools/fetch_release.py v1
   node --env-file=/etc/journal/migrator.env hosted/operator.ts migrate
   ```

   Follow the [runbook](RUNBOOK.md) for verified invitations, operator access,
   learner time zones and any sealed import. Use `--synthetic` for made-up
   accounts. Keep real accounts disabled until a live worker is ready.
   Run these commands locally with
   the tunnel open. Keep the sealed copy on the operator machine. Stop the
   tunnel with Ctrl+C when finished.
6. Set the following service-specific variables before applying the graph.
   [Seal](https://docs.railway.com/variables#sealed-variables) passwords in
   Railway. Commit only the intended staged variable changes. The
   [definition](https://docs.railway.com/infrastructure-as-code/reference)
   preserves these values.

   | Service | Values to supply |
   | --- | --- |
   | web | Its own `JOURNAL_DB_PASSWORD`, `CLERK_ISSUER`, `CLERK_PUBLISHABLE_KEY`, `CLERK_PUBLIC_DER`, `CLERK_KEY_SHA256` |
   | worker | Its own `JOURNAL_DB_PASSWORD` |

   Keep the Clerk secret key and shared credentials out of both services.
   Leave model settings absent for the synthetic smoke test. An offline
   worker refuses to open enabled accounts without the synthetic flag.
   The graph supplies
   `JOURNAL_DB_HOST` from the private database service to both processes.
   It supplies web with `PORT=8080`, `JOURNAL_ORIGIN=https://` followed by
   the exact domain and, for trial only, `CLERK_INSTANCE=development`.
   Standard defaults to production Clerk.
7. Run `railway config plan --verbose` then review `railway config apply`
   before confirming. Expect the same image digest for web and worker with
   [start commands](https://docs.railway.com/deployments/start-command)
   `./node --no-experimental-sqlite hosted/web.ts` and
   `./node --no-experimental-sqlite hosted/run-worker.ts`.
   Stop if the database or volume would change. Confirm the web health check
   uses `/health`. For standard complete the DNS records shown in the web
   service's domain settings. Check that only web is public, the port is
   8080, TLS works and no edge cache retains responses.

## Live checks

For a new synthetic trial start with scripted answers. For the owner's
move, follow [the switch procedure](IMPORT.md#switch-to-hosted-study).
A 200 response with body `ok` from
`GET /health` confirms web startup. Check that worker is running the
same digest and can finish work.

1. On Home choose **A word**, enter 散场 and choose **Save word**. Try
   透透气 on the other device. For the second account use 图书馆 and 值得.
   Stick to the [scripted examples](../word-intake-demo.ts). An “outside
   the offline examples” message means the word did not save.
2. Use **Photo or screenshot** and **Just keep it** with a different
   nonpersonal image on each device. Reload, browse Scrapbook and reopen
   the word and photo. Check that they also open on the other device.
3. In **Library** choose **Import reading** and use a public article URL.
   Scroll several paragraphs, choose **Set bookmark** and reopen the
   article on the other device. Pasting text skips the network check.
4. Switch accounts in the same browser. Check Back and copied links to
   the first account’s entries and images. Check that a learner cannot
   access Model activity, the dictionary tools or developer notes.
5. Restart web, worker and PostgreSQL separately. After each restart,
   verify both accounts’ saves, images and bookmarks. Check that work
   interrupted by a restart completes once. Review service logs privately
   for accidental disclosure and monitor memory and volume usage.

## Pause and resume a trial

Confirm the linked project and environment before each change. To pause
the entire trial, run [`railway down --service`](https://docs.railway.com/cli/down)
for web, then worker, then postgres. This removes active deployments.
Verify zero active deployments and the original volume still attached.
Check [Trial retention](https://docs.railway.com/pricing/free-plan)
before relying on that volume for a later session.

Keep the existing trial profile, volume size and domain. For an unchanged
release keep the pinned app digest. Resume the same release before [updating](#update-from-the-mini).
Review the plan for unexpected changes. Never repeat bootstrap. After
`down`, `railway redeploy` can fail because there is no active deployment.
Check status before retrying. In that case, use the prior deployment in
[Railway history](https://docs.railway.com/deployments/deployment-actions)
or the Railway API's `deploymentRedeploy` with the verified prior deployment
ID and `usePreviousImageTag: true`. Verify the resulting image digest.

Start PostgreSQL first and verify the saved accounts and migrations over
the private connection. Check the worker settings even if the services
were stopped. A previous deployment can already have live keys.

For the owner's move, leave web and worker stopped while you
[disable](RUNBOOK.md#create-or-suspend-an-account) both synthetic accounts.
Confirm zero enabled accounts before applying any plan that could start
a worker. Check [spending and live settings](RUNBOOK.md#operate-the-worker)
before starting a live worker. Verify the plan preserves PostgreSQL, the
volume, credentials and routing. Check each running image digest, worker
readiness and web health separately. Only web should be public.
Keep local study running through the [pre-import checks](IMPORT.md#before-stopping-local-study).

## Enabling models and updating the service

For authorized live use follow the [model procedure](RUNBOOK.md). On
**worker only**, set `JOURNAL_MODELS=live` and sealed `OPENAI_API_KEY`
and `OPENROUTER_API_KEY` together. The graph leaves these three values
under operator control. Starting a live worker can immediately send
previously saved material to providers for pending work and practice
preparation. Verify Tutor follow-up, a lookup and a full Practice session
after enabling. To turn calls off stop all workers and suspend web intake. Keep real
accounts disabled before restarting in demo mode. Removing credentials
while a real account is enabled makes the worker fail closed.

For later releases use [the update command](#after-a-merge).
