# Run the hosted Journal with synthetic accounts

Use a clean checkout, a new origin and an empty dedicated PostgreSQL 17 cluster.
This slice stores notes, optional JPEGs, lookups, quick chats, Tutor follow-ups
and imported readings. Replies wait by default. Keep
personal material out until a [full restore](RESTORE.md) passes on Railway.

For Railway use the [Singapore checklist](RAILWAY.md) for the container
rehearsal, role checks, private operator tunnel and ordered owner setup.
Follow the [backup runbook](RECOVERY.md) for PITR, release records, checks
and failure response. The Linux procedures below
remain available for socket-based rehearsal.

## Local HTTPS rehearsal

Use an ordinary user with the official Node **24.24.0** distribution, npm,
Python 3, Bash, Caddy 2 and PostgreSQL 17 server and client binaries on PATH. From
`spikes/mandarin-journal` run the following on Linux.

```sh
export PATH=/usr/lib/postgresql/17/bin:$PATH
npm ci
npm run check
python3 language-assets/tools/fetch_release.py v1
npm run test:hosted
npx playwright install --with-deps chromium
bash hosted/test/postgres.sh browser
```

The [browser run](test/browser.mjs) needs free loopback ports 8787 and 9443.
It builds an isolated package, runs the offline commands, uses a temporary
PostgreSQL socket with SCRAM for app logins and starts Caddy with a local
certificate. It closes the browsers and restarts web and worker. It also stops and
restarts the temporary database while both processes stay alive and checks
that the same worker handles a new save. It removes
the cluster and package on exit. Synthetic screenshots go in `.local/hosted`.
Only Playwright intercepts the two external Clerk scripts and supplies
locally signed short-lived tokens. The package has no issuer fixture, private
signing key, test login route or bypass flag. No Clerk account is needed.

## Operate real replies

This option is for an authorized developer-only Railway environment.
Complete the [Railway setup](RAILWAY.md), [restore rehearsal](RESTORE.md)
and offline migration through `012_reply_usage` before personal use. Keep
real calls off on copies and during recovery. Review provider disclosures
before inviting others.

- **Default off.** Leave both worker variables absent. An explicit
  `JOURNAL_REPLIES=off` also works without a key. Sending saves the message
  and leaves the reply pending without spending an attempt. Interpretation,
  lookup and growth stay synthetic in every mode.
- **Enable.** Review the pending queue first. Enabling can immediately send
  previously saved questions, conversation context, recent reading excerpts
  and selected screenshots to OpenAI. Set a provider spending limit where available. Stop the worker,
  verify the old instance has exited and use Railway's worker service settings
  to stage `JOURNAL_REPLIES=openai` and a sealed `OPENAI_API_KEY` together.
  Use a dedicated project key. Never put the value on a command line or in
  a shared variable. Start the worker on the reviewed image. A missing half
  or an unexpected mode stops startup. Check worker readiness, send one
  quick chat, reopen it and check the totals below.
- **Disable.** Stop all worker replicas first. A settings edit alone cannot
  change a running process. Remove both variables together, restart and
  verify a new message stays pending. An already sent request can still
  finish and incur cost. Revoke the key at the provider for an emergency
  stop. Never switch a real journal to synthetic mode to clear a queue.
- **Rotate.** Stop the worker, replace the sealed value on worker only,
  restart with the switch enabled, verify an answer and retire the old
  key. For a suspected leak revoke the old key immediately.
- **Restore.** Leave both variables absent through verification, opening
  and binding review. [Review held jobs](RESTORE.md) individually. A call
  made after the recovery point can be missing from this database. Check
  provider usage before deciding whether to release work and re-enable.

With the [operator tunnel](RAILWAY.md) and private migrator file, run
from the matching Journal checkout.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts usage
```

The command totals real dispatch reservations across this database.
`calls` includes `unknown` attempts, including in-flight work and crashes
before the result committed. A reservation can survive without a send.
`unpriced` counts every attempt lacking an estimate, including unknowns.
Input and output tokens and estimated USD sum known values only. A null
sum means no values were recorded. Compare with provider billing, especially
after a restore. The [local rates](../activity-pricing.ts) are estimates.

A timeout, network failure, HTTP 408, 429 or server error can retry after
one then two seconds. Crashed workers leave a lease to expire. Each message
gets at most three automatic attempts including crashes. Rejections such
as a bad key, refusals and unusable answers fail immediately. Fix any
configuration problem before using **Retry reply**. This starts a fresh
allowance on the same message.

## Rehearse replies

Run both checks above with synthetic accounts and no external model traffic.
The browser and restore fixtures explicitly select `JOURNAL_REPLIES=synthetic`.
The provider tests route requests only to a temporary loopback server.
They compare the local and hosted requests, hold a reply for 45 seconds
and kill a worker after each answer until its allowance runs out.
The [storage suite](test/postgres.test.ts) kills a child after claim,
after the stub returns and after commit. It expires only the abandoned
fixture lease and checks for one assistant turn and one publication.
It also checks exact screenshot bytes, concurrent learners, rollback and
explicit retry after three failed calls.

In the [packaged browser run](test/browser.mjs), expect an imported chat
to keep its earlier turns. The stale tab should show the competing message
and retain the draft. A failed reply should offer **Retry reply**. After
closing and reopening the browser, check for one reply in the new quick
chat. A saved screenshot question should finish across sign-out and appear
only on a fresh authorized visit. Inspect the synthetic `quick.png` and
`tutor.png` under `.local/hosted` for layout.

For a manual check start **New quick chat**, send text and reopen the
first item in **Quick chats**. For Tutor, open the piece in **History**
and use **Ask Tutor**. Reload and reopen the same destination to recover
unsent text. If delivery is uncertain, refresh the conversation before
editing. Retry a failed reply in place. Never reset attempts or clear
a lease manually on a running service. Disablement cancels outstanding
jobs and re-enabling does not revive them.

## Rehearse the offline import

Use synthetic data only. From the full Journal checkout with the dependencies
and v1 assets above, `npm run test:hosted` creates a [sealed fixture](test/sealed.ts)
and loads it into two empty PostgreSQL 17 databases. It tests interruption,
comparison failure, retry and learner isolation. The offline importer stays
out of the web and worker package.

Use migrations through `012_reply_usage` and converter `readings-v4` together.
Import receipts pin the full migration list.
A rehearsal loaded by any earlier converter cannot be upgraded in place. Start again in an
empty database. Preserve the previous database and sealed input.

For a manual rehearsal use a fresh, dedicated test cluster and database
`journal`. Follow [installation](#fresh-linux-installation) through bootstrap,
role passwords and migration. On a disposable cluster bootstrapped before
004, an administrator must first run `create role journal_importer login`
and configure its SCRAM access. Keep the three other logins separate.
Use the same checkout for the operator, migrations and importer. Keep web,
workers and model egress off.

1. [Seal and check](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import)
   a stopped synthetic journal with release `v1`. Keep `SET` pointing to
   that private directory. Use a fresh synthetic invitation. Verify its UUID
   independently against the intended learner binding. The source contains
   no sign-in identity that could verify this choice for you.
2. Set `DEST` to the invited learner UUID and `CONFIRMED` to the UUID from
   the independent check. Use lowercase UUIDs. Disable only this empty test
   account. Disabling an in-use account cancels its active work. Run from
   `spikes/mandarin-journal` as the offline operator with access to the
   protected environment files.

   ```sh
   node --env-file=/etc/journal/migrator.env hosted/operator.ts disable "$DEST"
   node --env-file=/etc/journal/importer.env hosted/import/cli.ts load \
     "$SET/copy" "$SET/manifest.json" "$DEST" --confirm-learner "$CONFIRMED"
   node --env-file=/etc/journal/importer.env hosted/import/cli.ts compare \
     "$SET/copy" "$SET/manifest.json" "$DEST" --confirm-learner "$CONFIRMED"
   ```

3. Expect exit zero and the same counts twice. `foundation` covers the
   [saved records](README.md#offline-import-boundary), including individually
   hidden saves and those hidden by group placement. `board` covers the
   other hidden pieces, archived and deleted groups, word requests and
   results, media, decisions, work and the pictures setting.
   [Conversations](README.md#conversation-history-and-tutor-context) appear
   under `conversations`. Check thread, quick chat, turn, reflection,
   takeaway and Tutor message counts, including the hidden subsets.
   Under [readings](README.md#library-and-bookmarks), check imported documents
   and blocks separately from the two pinned built-ins. Check receipt links,
   positions, dated bookmarks, sitting starts and finishes. Older bookmarks
   can contribute to `unknown.visitTimes` or `unknown.sittingStarts`.
   For a journal predating explicit finishes, the local rule counts bookmarks
   on the last paragraph as finished.
   `waiting.journal` includes legacy reading notes and annotation threads.
   The saved passage and passage discussion counts are overlapping subsets
   of those threads. A passage with no replies still counts as saved.
   `unknown.tutorMessageIds` counts messages preserved by position alone.
   `held.tutorDeliveries` counts interrupted deliveries. Their confirmation
   records await delivery work. The importer also holds pending word
   preparation, clarifications, external reviews and media jobs. No worker
   resumes them. `waiting` lists remaining
   journal collections, physical tables and sidecars separately. Counts overlap.
   The event ledger still awaits conversion even where it supplied original text.
   Review `unknown`, `unreferenced` and `exclusions` too.
   Keep the account disabled. This verifies a partial rehearsal only.
4. If interrupted, repeat the identical load. A committed receipt changes
   the command to verification only. On refusal, run the source checker
   again, check the binding, maintenance state, role, migrations and v1 pin,
   and investigate discrepancies privately. A different source or converter
   needs a new empty destination. Never edit a seal or clear an existing
   receipt to retry. Repeat with the same set in a second fresh test database.

### Check reading continuity

The packaged browser rehearsal above uses a separate disposable invitation.
It opens a reading from a saved piece, then uses **Library** on a narrow
phone with enlarged text. Check the imported place before scrolling. Move
forward, then reopen in a fresh desktop browser after a web restart. Check
the same paragraph. Reach the end, wait for **Finished** and restart again.
Use **Bookmark here** at an earlier paragraph and reopen. Completion should persist alongside the new
place. A stale update must fail, as must an update held across sign-out.
The offline comparison checks the original import, so run it before changing
progress. A changed bookmark is a comparison failure.

## Extend the isolation suite

The [CI workflow](../../../.github/workflows/journal-postgres.yml) runs both
commands above with separate disposable clusters. Run both after a change.

1. Add a pair of synthetic inputs and expected outputs in
   [fixture.ts](test/fixture.ts). Use distinct markers, shared source IDs
   and colliding request IDs. The reader example pairs local ledger and
   catalog shapes with the expected hosted answer and learned label.
2. Extend [storage tests](test/postgres.test.ts) with the new tables, unfiltered
   reads, rollback, foreign writes and parent references. Exercise each
   ownership layer separately. The negative controls run a mutated repository
   module against an administrator connection, then drop and replace a policy
   while probing through a runtime login. Each probe must detect its fault.
3. Add a scenario to [browser.mjs](test/browser.mjs) or a module like
   [isolation.mjs](test/isolation.mjs). Use the packaged service through
   Caddy. Assert private headers, missing versus foreign responses, DOM,
   original bytes, database effects and model inputs independently.
   [switch.mjs](test/switch.mjs) covers missed notifications, object URLs
   and a frozen Chromium tab. Only synthetic screenshots go to CI artifacts.
4. For races, emit a named [stage](stages.ts) outside any transaction.
   Arm [hold](test/signals.mjs) before starting an operation, await the
   signal, change access or the source, then release it. To simulate death,
   kill the signalled child, expire only its lease in the fixture database
   and restart. Poll observable state with a deadline for asynchronous
   completion. Never use elapsed time as evidence that work started.
5. The [test preload](test/observe.mjs) limits each packaged pool to one
   connection and rejects Node socket connections outside the temporary
   database socket or the container database endpoint. Playwright intercepts Clerk scripts and checks other
   requests. The storage tests inspect reply inputs in process. The browser
   observer forwards only their stage signals. Other dispatch events carry
   the stub input with images reduced to digests. Assert ownership of all fields. Never attach an input observer to real data or log these events.

The package contains no test controller or model credentials. The rehearsal
doesn't exercise real Clerk, external providers, a public host or restoration.

## Owner setup

1. For Railway start at [step 5](RAILWAY.md#owner-checklist-for-a-new-project)
   with the selected web hostname. For Linux point a fresh hostname at the
   server, allow inbound HTTP and HTTPS for Caddy and restrict SSH to operators.
   Keep port 8787 and PostgreSQL private.

   **Railway trial only** — Use a dedicated Clerk development instance.
   The trial profile sets `CLERK_INSTANCE=development` on web and requires
   its development publishable key. Use the instance's Frontend API origin
   for `CLERK_ISSUER` and the generated HTTPS origin for `JOURNAL_ORIGIN`.
   [Development sessions](https://clerk.com/docs/guides/development/managing-environments)
   can carry sensitive information in query strings. Use the embedded sign-in
   form at the Journal root and check redirects and logs privately.

   **Standard and Linux** — Use a dedicated production Clerk instance, its DNS
   records and live publishable key. Web defaults to production.

   **Both** — Use the exact Journal HTTPS origin and return to `/`. Development
   [home origin detection](https://clerk.com/docs/guides/account-portal/getting-started)
   depends on the browser. Choose [Invite-only](https://clerk.com/docs/guides/secure/restricting-access),
   single-session mode and a direct sign-in method such as email code. Use two
   synthetic identities with distinct inbox aliases you control. Complete
   Clerk invitations through the Account Portal and verify each user ID in
   the dashboard. With the trial web service still offline, accepting an
   invitation can land on Clerk's default page. Confirm both users appear
   in Clerk. Only the later Journal `invite` command binds a learner.
   Test sign-in at the Journal address after deployment.
2. Use standard [v2 session tokens](https://clerk.com/docs/guides/sessions/session-tokens)
   with the default short lifetime, a matching Frontend API issuer and exact
   Journal authorized party. Avoid custom templates or impersonation. Keep
   server time synchronized. Privately record the matching publishable key and obtain the
   instance's [RSA public key](https://clerk.com/docs/guides/sessions/manual-jwt-verification).
   In [API keys](https://dashboard.clerk.com/~/api-keys), find **Signing keys**.
   Click the eye on the **Active** row and copy the public key in PEM
   format, including its BEGIN and END lines. Leave **Quick copy** closed
   because it also includes the Clerk secret key.
   Convert the public PEM to single-line base64 DER and check its fingerprint
   against an independently trusted copy. The commands print key material.
   Run them in a private terminal. Repeat on rotation and restart web.

```sh
openssl pkey -pubin -in clerk.pem -outform DER | openssl base64 -A
openssl pkey -pubin -in clerk.pem -outform DER | openssl dgst -sha256
```

## Fresh Linux installation

On Ubuntu with systemd, install the official Node distribution above, Python 3,
Caddy 2 and PostgreSQL 17 (use the PostgreSQL apt repository where necessary).
Build on the target OS and architecture. From the Journal directory run

```sh
bash hosted/build.sh /tmp/journal-release
sudo cp -a /tmp/journal-release /opt/journal
sudo chown -R root:root /opt/journal
sudo chmod -R a+rX,go-w /opt/journal
sudo useradd --system --no-create-home journal-web
sudo useradd --system --no-create-home journal-run-worker
sudo install -d -m 700 /etc/journal
cd /opt/journal
sudo -u postgres createdb journal
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -1 -d journal -f hosted/storage/bootstrap.sql
sudo -u postgres psql -X -d journal
```

In psql use `\password journal_migrator`, `\password journal_importer`, `\password journal_web` and
`\password journal_worker` with distinct long random passwords and SCRAM
encryption. Leave the [daily copy](OFFSITE.md) login without a password
unless configured. Deny trust or peer access for `journal_dump` and require
SCRAM for any use. Quit with `\q`. Put this line before general peer rules in
`pg_hba.conf` and reload PostgreSQL. Use the cluster on port 5432 with the
socket directory below. Keep the administrator on local peer authentication.

```text
local journal journal_migrator,journal_importer,journal_web,journal_worker scram-sha-256
```

Create root-owned mode 0600 files under `/etc/journal`. In each of
`migrator.env`, `importer.env`, `web.env` and `run-worker.env` set
`JOURNAL_SOCKET=/var/run/postgresql` and `JOURNAL_DB_PASSWORD` for that role.
Use single-line `NAME=value` settings. Add `CLERK_ISSUER` to migrator and web.
Only web needs the remaining settings shown here. Replace all examples.

```text
CLERK_ISSUER=https://clerk.example.com
JOURNAL_ORIGIN=https://journal.example.com
CLERK_PUBLISHABLE_KEY=pk_live_REPLACE
CLERK_PUBLIC_DER=REPLACE
CLERK_KEY_SHA256=REPLACE
```

For synthetic reply rehearsal only, set `JOURNAL_REPLIES=synthetic` in
`run-worker.env`. Leave model keys and Clerk secret keys out. The browser obtains tokens
directly from Clerk. Verification uses the pinned public key. Run migrations
offline before starting either process. Invite each verified synthetic user
once and record the printed learner UUID privately.

```sh
cd /opt/journal
sudo ./node --env-file=/etc/journal/migrator.env hosted/operator.ts migrate
sudo ./node --env-file=/etc/journal/migrator.env hosted/operator.ts invite user_REPLACE Asia/Shanghai
sudo install -m 644 journal@.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now journal@web journal@run-worker
# Substitute the same public origin as web.env.
sed 's|{$JOURNAL_ORIGIN}|https://journal.example.com|' Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl enable caddy
sudo systemctl restart caddy
curl -fsS https://journal.example.com/health
```

Expect only `ok`. Check both units with `systemctl status`. Confirm systemd
enforces the unit IP filters on this kernel or enforce equivalent outbound
firewall rules for both UIDs before use. Permit loopback only. Verify public
TLS, Clerk sign-in, sign-out, a two-account switch, a JPEG round trip and
restart with synthetic data. A successful health check only shows web
startup. To stop a learner's requests and outstanding jobs run

```sh
sudo ./node --env-file=/etc/journal/migrator.env hosted/operator.ts disable LEARNER_UUID
```

Use `enable` for future work. Cancelled jobs stay cancelled. For startup
errors check the exact Node patch, v1 files, role credentials, issuer and key
pins, then the migration history. Rebuild a damaged package from the clean
checkout. Never point these commands at the local app or a live journal.
