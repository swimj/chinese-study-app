# Run the hosted Journal

Deploy web and worker from the same release against the dedicated
PostgreSQL 17 database. Start fresh only on first installation.
The [Railway checklist](RAILWAY.md) covers the
image, database bootstrap, private connections, settings and startup order.
This guide covers verification, identity, account operations and provider
access. Keep the prototype and its data separate.
The owner studies here daily. Treat the database as live and private.
[Save on the Mini](RECOVERY.md) before the next database-changing update
and every such update thereafter. [Later recovery work](../design/hosted-service.md#recovery-during-beta)
does not block daily use or invitations.

## Verify a release without outside services

Use a clean checkout, official Node 24.24.0, npm, Python 3, zsh and PostgreSQL
17 binaries on PATH. Run as an ordinary user. From the repository root
prepare dependencies, Firefox and a new standalone package. Setup downloads
the locked dependencies, browser and checked language assets. No credentials
are required. Keep model keys unset. Never use a personal journal for tests.

```sh
unset OPENAI_API_KEY OPENROUTER_API_KEY JOURNAL_DB JOURNAL_PROFILE JOURNAL_DEMO JOURNAL_LANGUAGE_RELEASE
npm ci
npx playwright install --with-deps firefox
out=$(mktemp -d)
bash hosted/build.sh "$out/release"
export JOURNAL_PACKAGE="$out/release"
python3 language-assets/tools/fetch_release.py v1
npm run check
npm test
npm run test:scenarios
npm run test:hosted
bash hosted/test/postgres.sh scenarios
bash hosted/test/postgres.sh browser
bash hosted/test/postgres.sh benchmark
```

The [PostgreSQL harness](test/postgres.sh) starts a disposable private
socket cluster and drops it on exit. It refuses other major versions.
The [launcher](../scenarios/setup/hosted.mjs) starts web and worker
from the package, creates fresh accounts per test, signs short-lived
fixture tokens and substitutes only the Clerk browser scripts and external
requests. Local scenarios use the checkout's SQLite server. The automated
suites never need an existing database or a provider.

Before publishing on main, CI also requires the Journal Node tests and
the [browser suite](../README.md#checks). To run the suite locally,
install Google Chrome, run `npx playwright install --with-deps webkit`,
then `npm run test:browser`. Chrome covers desktop and selected phone layouts.
WebKit runs selected phone interactions. The optional `npm run benchmark:browser`
measures local Chrome performance separately from the PostgreSQL benchmark
above. See [scenario scope](../scenarios/README.md) and
[timing limits](../design/hosted-service.md#size-and-timing-evidence).

Expect Home, saved photos, chats, Tutor, the reader and Practice to work
through the existing UI. Confirm that signing out with another tab open
clears both views, a new sign-in has an empty draft, and an already accepted
turn still completes for its sender. Test losses of web and worker separately.
The release contains no fixture credentials, provider stubs or SQLite
databases. Both production entry points run with `--no-experimental-sqlite`.
The test harness and the offline operator tools use the matching source
checkout, which can read SQLite for conversion and local comparisons.
Real Clerk interaction, model quality, public networking and Railway capacity
still require operator observation in the intended environment.

## Clerk setup

Use a dedicated instance. Set up the production domain and Clerk DNS for
invited use. Railway's [trial profile](RAILWAY.md#choose-the-deployment-profile)
also allows the owner to use the generated address and development Clerk
instance for their own journal for now, alongside disabled synthetic accounts.
Choose [invite-only access](https://clerk.com/docs/guides/secure/restricting-access),
single-session mode and a direct sign-in method such as email code. Use the
exact public HTTPS origin with no trailing slash, redirect to `/` and keep
server clocks synchronized. Do not log headers, query strings or bodies,
including at the proxy. Development redirects can carry sensitive values.

Use standard [v2 session tokens](https://clerk.com/docs/guides/sessions/session-tokens)
with their short default lifetime. The server requires a matching Frontend
API issuer and authorized party, session ID, subject and time claims, a
token age of at most 90 seconds and an active session when status is present.
Impersonation tokens are denied. Existing accounts need only the public
key for sign-in. Get the active [public signing key](https://clerk.com/docs/guides/sessions/manual-jwt-verification)
in PEM format. In a private terminal convert it to base64 DER and verify
the SHA-256 fingerprint against an independently trusted copy. Repeat and
restart web on key rotation.

```sh
openssl pkey -pubin -in clerk.pem -outform DER | openssl base64 -A
openssl pkey -pubin -in clerk.pem -outform DER | openssl dgst -sha256
```

| Web setting | Value |
| --- | --- |
| `JOURNAL_ORIGIN` | Exact public HTTPS origin, also token `azp` |
| `CLERK_ISSUER` | Exact HTTPS Frontend API origin, also token `iss` |
| `CLERK_PUBLISHABLE_KEY` | Publishable key for that instance |
| `CLERK_PUBLIC_DER` | Single-line output of the first command |
| `CLERK_KEY_SHA256` | Lowercase hex digest alone |
| `CLERK_INSTANCE` | Defaults to `production`. Use `development` with a trial instance and matching test key only. |
| `CLERK_SECRET_KEY` | Optional, sealed on web only. See [Railway invitation setup](RAILWAY.md#enable-invitations-on-web). |

## Create or suspend an account

**Save before updating.** [007_learner_access](storage/migrations/007_learner_access.sql)
is an additive migration. Follow the [update procedure](UPDATE.md) with
a fresh [hosted save](RECOVERY.md). Existing accounts keep their owners,
roles and access. Restoring an older backup requires running the migrations
again before starting this release.

Before inviting beta learners, check that the [worker](#operate-the-worker)
is running in live mode. Tell them this is a beta and their data could be
lost. For an import, operator or synthetic account, start with the
[terminal instructions](#terminal-setup-and-recovery) instead.

On Home open **Developer tools → Invitations**, enter one address and
choose **Send invitation**. The learner follows the link, signs up and
lands on their own empty Home. Web checks the accepted invitation against
their verified Clerk email and the Journal marker on their account.
The browser supplies their time zone. Web uses UTC until it gets a valid
zone. If Clerk is slow or unavailable, ask them to choose **Reload**.

**Refresh** checks people and invitation history, including changes in
Clerk's dashboard. **Accepted** records signup. Check **People** for access.

| Status | What to do |
| --- | --- |
| Joined | Their journal is open. **Turn access off** blocks requests immediately, closes connected pages and pauses background work. Saved material stays in place. |
| Access off | Verify the person, then **Turn access on** to resume the same journal. Ask them to reload. Another link or sign-in cannot turn access back on. |
| Signed up | For an older invitation or interrupted setup, verify the address, then choose **Create journal** and have the learner reload. This creates an ordinary empty journal. |
| Reserved | A terminal-created account awaits first activation. Complete setup or [import](IMPORT.md) in the terminal. |

If an accepted invitation has no matching person, check the account and
verified address privately in Clerk. Use terminal recovery for a changed
address or conflicting invitation details. Never give a second account
someone else's journal. Operators and synthetic accounts stay out of this
list. If a reply is lost, refresh before trying the action again.

**Cancel** invalidates a pending link. **Send again** cancels a pending
link first, then sends a new one. If sending fails after cancellation, the
old link stays cancelled. For an uncertain result, refresh before retrying.
If a new invitation is pending, the email may already be on its way.
[Clerk blocks duplicate invitations and existing accounts](https://clerk.com/docs/reference/backend/invitations/create-invitation).
Keep Clerk in invite-only mode. [Revocation](https://clerk.com/docs/reference/backend/invitations/revoke-invitation)
only invalidates the link.

If invitations aren’t configured, [enable them on web](RAILWAY.md#enable-invitations-on-web)
or use the terminal fallback below. The web key can manage every Clerk user.
Use a dedicated key, rotate it in the web settings and remove it when no
longer needed. Never give it to the worker.

### Terminal setup and recovery

For the operator's own account, synthetic tests and imports, use a
Dashboard or terminal invitation from the start. These links leave journal
creation to the operator. Do not choose **Create journal** or **Send again**
on the page for these accounts. A replacement sent from the page opens
an ordinary journal automatically.

[Clerk Dashboard invitations](https://clerk.com/docs/guides/users/inviting)
open Clerk's Account Portal by default. Both the page and the
[invitation command](invite-hosted-learner.ts) set the destination on each new
invitation so the recipient completes signup on the Journal site.

In a private terminal, prepare a mode 0600 file outside Git at
`/etc/journal/invite.env`. Include only the Journal instance's
`CLERK_SECRET_KEY`, `CLERK_AUTHORIZED_PARTY` set to the exact HTTPS
`JOURNAL_ORIGIN` and one `HOSTED_INVITE_EMAIL`. Use a separate key for this command.
Keep it and the address out of shell history. From the Journal directory run

```sh
npm ci
env -i PATH="$PATH" HOME="$HOME" node --env-file=/etc/journal/invite.env \
  hosted/invite-hosted-learner.ts --email-env=HOSTED_INVITE_EMAIL
```

An existing email keeps its original destination. If a Dashboard invitation
is pending, revoke it in Clerk before sending a replacement. If the recipient
already signed up, skip the email step and have them sign in at the Journal
origin after you enable access.

For manual setup, verify the Clerk user ID and the learner's IANA time zone
after acceptance. Keep the resulting Journal UUID and its mapping private.
For recovery, look up the existing binding first. If it exists, skip
creation and use that UUID for access changes.

Use the [private operator tunnel](RAILWAY.md#owner-checklist-for-a-new-project)
and a mode 0600 `/etc/journal/migrator.env` outside Git. Include the same
`CLERK_ISSUER`, `JOURNAL_TUNNEL_PORT=15432` and the migrator's
`JOURNAL_DB_PASSWORD`. Start with a clean environment. Set `SUBJECT` to
the verified Clerk ID and `ZONE` to the confirmed zone. Run migration
before starting either process. Use the root of the matching operator checkout
with Node 24.24.0 and Python 3. Prepare the
pinned assets in this checkout before migration. The command applies
the SQL migrations and then loads and verifies the shared dictionary.
If conversion fails, correct the source assets and repeat the migration
before starting the services.

```sh
npm ci
python3 language-assets/tools/fetch_release.py v1
node --env-file=/etc/journal/migrator.env hosted/operator.ts migrate
node --env-file=/etc/journal/migrator.env hosted/operator.ts invite "$SUBJECT" "$ZONE" --synthetic
```

The final command is for a **made-up test account**. The flag allows
scripted demo answers and grades. Use distinct Clerk subjects for each
test. To make the operator's test journal replace `invite` with `operator`.
That role can open Model activity, dictionary tools and developer notes
only for that account. With the optional key, **every operator** can
also see invitation addresses and manage ordinary learner access across the instance.
Find these pages under **Developer tools** at the bottom of Home.

For manual setup create a disabled account first, without the
synthetic flag. For existing material follow [Import](IMPORT.md) **instead**
so the account stays empty until comparison. For a fresh learner run the
following once. Use `operator` in place of `invite` only for the service
operator.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts invite "$SUBJECT" "$ZONE" --disabled
```

Set `DEST` to the printed UUID. Verify the binding privately and start the
live worker before enabling real accounts. To activate that binding, run

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts enable "$DEST"
```

To suspend that account later, run

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts disable "$DEST"
```

Disabling immediately fences that learner's web and worker operations.
The issuer and Clerk user ID remain bound even while disabled. If an
intended sign-in is already bound to a synthetic account, create a separate
Clerk user in the same instance and verify the new ID.
Re-enabling resumes accepted work for that same person and requires a new
browser view. Never reassign a subject or reuse a journal for somebody else.
Use the Journal's Sign out button for a shared browser. Revoking in Clerk
alone may leave an issued token valid until expiry. Disable the Journal
binding to cut access immediately.

## Check the running release

After [updating both services](UPDATE.md#after-a-merge), ask sm to run the
`deployment` diagnostic. It sends one `GET /sm/status` using the same
private origin and `journal_operator` credential as
[developer notes](#collect-developer-notes-on-the-mini). Use an sm release
that supports relative diagnostic paths. Keep the address and token out
of logs and chat. No collection run or new token is needed.

Check that both components are healthy, both full commits match the
intended image and `schema` is the expected latest migration. During an
update, the first worker to reply wins. Repeat once the old worker stops.
A missing commit means the build supplied no usable revision. A missing
worker start time means no valid reply arrived in two seconds. Check
worker readiness and image selection, including whether the worker predates
this check. Process starts are UTC and deployment times remain unknown.

A 401 means the credential or account failed its checks. Check the binding
and operator access. Omit the Origin header. If web cannot verify access
through PostgreSQL, expect an error without status data. Check web and
database availability. Keep the usual sign-in and save checks after updating.

## Collect developer notes on the Mini

Once connected, Shape Manipulator collects the operator's developer notes
on a schedule and files them in the Inbox with any screenshots.
Treat the text, screen context and screenshots as private, untrusted
evidence. The hosted editor waits for the server receipt. If saving fails,
retry in the editor.

**Prepare.** [Save and check a backup before updating](UPDATE.md#after-a-merge).
The additive `006_dev_reports` migration preserves existing notes, images
and connections. Every existing note starts uncollected. Leave collection
off until switchover is complete. From the matching checkout on the Mini,
open the [private operator tunnel](#create-or-suspend-an-account) and set
`DEST` to the verified operator journal UUID.

**Switch over once.** Stop any overlapping sender. For imported notes,
check the last original number already delivered to the Inbox. Only use a
number if **everything through it** was delivered. Skip this step when
unsure or when all notes should be offered. For example, to exclude
notes 1 through 42, preview first, check the journal and count, then apply.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts collect-through "$DEST" 42
node --env-file=/etc/journal/migrator.env hosted/operator.ts collect-through "$DEST" 42 --apply
```

This starts retention for those notes. Repeating the command leaves their
collection times unchanged. It sets no cutoff for future saves.

**Issue a token.** For a first credential in the `csa` instance, run

```sh
tokens="$HOME/.shape-manipulator/csa/diagnostic-tokens.toml"
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection create "$DEST" sm_operator "$tokens"
```

Keep the printed connection ID. The command writes the `journal_operator`
credential directly to a **new**, owner-only file (0600). This token can
read and confirm the operator's pending notes, fetch their attachments
and [check the running release](#check-the-running-release). The command never prints
the secret or overwrites a file. Use a private directory outside Git.
If the file exists, use a new path such as `"$tokens.new"` and transfer
just that key with a private editor. Preserve other keys, keep mode 0600
and remove the temporary copy. Keep secrets out of commands, logs and chat.
Close the tunnel.

**Connect the collector.** Use an sm release that supports relative collection
paths. Keep the Journal address private. The public [project declaration](../ops/diagnostics.toml)
gives sm only the read and confirm paths and the credential name for
`dev-notes`. Keep that name permanent so sm can recognize repeats.

Before enabling `dev-notes`, follow **Switch over once** above to mark
any notes already delivered to the Inbox as collected. The first read
takes everything still offered. Even a manual collection can file and
confirm real notes.

In sm's private config, replace the example address under
`[diagnostics.origins]` with the Journal's exact HTTPS origin and bind it
to `journal_operator`. Check the binding, then enable collection by adding
`dev-notes` to `collections` under `[diagnostics]`. Preserve existing entries
when merging this example.

```toml
[diagnostics]
declaration = "ops/diagnostics.toml"
collections = ["dev-notes"]

[diagnostics.origins]
"https://app.example.org" = ["journal_operator"]
```

**Replace or revoke.** List the operator's connections. Set `CONNECTION`
to the old `sm_operator` ID. If it might have leaked, revoke it immediately.
For routine rotation, issue a replacement in a new file, install it,
check the next collection, then revoke the old ID. Use the private tunnel
for each database command and close it afterwards.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection list "$DEST"
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection revoke "$DEST" "$CONNECTION"
```

Revocation, disabling the account or removing operator access blocks both
collection and status checks. To retire it, also disable the collection in sm and remove the
credential there. ChatGPT and Chrome use separate connections.

**Retries and cleanup.** A read leaves the queue untouched. Confirm only
the IDs saved with their files. Repeating a confirmation is safe. Web
checks at startup and hourly for notes collected at least 30 days ago,
even with the worker asleep. It removes only their developer screenshots
that no remaining note uses. A fresh upload protects matching notes and
bytes for a day. Cleanup leaves backups and Inbox copies alone.

After a restore, check for revocations and switchover marks made after
the backup before reconnecting. Revoke any superseded tokens again.
Previously pending notes return under the same IDs, even when migrating
a pre-006 backup. Keep the collection name so sm recognizes repeats.

## Connect Chrome

Use the root of the matching checkout and the
[private operator tunnel](#create-or-suspend-an-account). Set `DEST` to the
verified, enabled learner’s Journal UUID. In a private terminal create a
connection for this Chrome profile.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection create "$DEST" import_article
```

Keep the connection ID for revocation. The next line shows the token once.
Keep it out of shell commands, logs and chat. Close the tunnel.
[Pair Chrome](../RUNBOOK.md#send-a-reading-from-chrome) with the exact
`JOURNAL_ORIGIN` and that token, then clear the clipboard. When switching
from local study, leave the local Journal stopped. Try a short passage
and open it while signed in as the intended learner.

**Replace or revoke.** For rotation, create a new article connection,
replace the saved token in Chrome and test an import. Revoke the old ID.
If a token may have leaked, revoke it first. Reopen the operator tunnel,
list the learner’s connections and set `CONNECTION` to the relevant
`import_article` ID. Close the tunnel when done.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection list "$DEST"
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection revoke "$DEST" "$CONNECTION"
```

To retire the pairing, also choose **Disconnect** in the extension settings.
Revocation blocks new imports and replies on that token. A queued import
can still finish for its owner. Other connections and sign-in stay active.

## Connect ChatGPT from the Mini

Keep the existing ChatGPT plugin and OpenAI tunnel. Leave the local Journal
stopped. Run just **one** client for this tunnel. A second client, including
one started by `npm run start:live`, could send notes to the wrong journal.

1. After the release and its migration, use the root of the matching checkout
   on the Mini with `npm ci` complete. If needed,
   [save the existing tunnel ID and runtime key](../RUNBOOK.md#save-the-chatgpt-tunnel-credentials)
   with `npm run journal:configure-tunnel`.
2. In a private terminal open the [operator database tunnel](#create-or-suspend-an-account).
   Set `DEST` to the verified, enabled Journal UUID from the import. Create a connection
   and keep its ID for revocation. The next line is the **only** display of
   the token. Keep it out of commands, logs and chat.

   ```sh
   node --env-file=/etc/journal/migrator.env hosted/operator.ts connection create "$DEST" save_learning_moment
   npm run journal:tutor-tunnel -- --configure-hosted
   ```

   At the hidden prompts enter the exact HTTPS origin used for `JOURNAL_ORIGIN`
   (no trailing slash), then paste the token. Clear the clipboard and close
   the database tunnel. The adapter reads the owner-only file
   `~/.config/mandarin-journal/tutor-hosted.credentials` (under
   `XDG_CONFIG_HOME` when set).
3. Start the standalone tunnel and leave it running. Repeat this command
   after restarting the Mini.

   ```sh
   npm run journal:tutor-tunnel -- --hosted
   ```

<a id="update-the-chatgpt-plugin"></a>

**Update the ChatGPT plugin.** For an existing connection, deploy the hosted
Journal through the usual release process to update note review. On the Mini,
stop the standalone tunnel with Ctrl-C and wait for it to exit. In its clean
checkout on `main`, run `git pull --ff-only`, `npm ci`, then
`npm run journal:tutor-tunnel -- --hosted`. Leave that terminal running.
In [ChatGPT Plugins](https://chatgpt.com/plugins) on the web, open the existing
private plugin, update its [description](../RUNBOOK.md#plugin-description)
and refresh its tools. Start a fresh chat and select the plugin. Cached tools
can still send `difficulty`. Refresh only after restarting the adapter so it
can accept `learningPoint`. The connection token stays the same.

**Check the first note.** In a fresh ChatGPT web or iPhone chat with the
plugin selected, ask “What does 散场 mean after a movie? Please save this
to my Mandarin Journal.” After the ✅ receipt, refresh the hosted Journal
and check Home’s **History** for one note with your wording. Open it to see
**External tutor · ChatGPT**. Review can follow later. If it fails, use **Retry note
review** on the note. If ChatGPT cannot confirm a save within 45 seconds,
check History again after service resumes before retrying. A queued save
can finish after a lost reply. There is no local fallback or sync.

**Turn it off.** Ctrl-C stops the client. To cut off the token, reopen the
operator database tunnel, list connections, set `CONNECTION` to the chosen ID
and revoke it. Other connections and browser sign-in stay active.
Close the database tunnel when finished.

```sh
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection list "$DEST"
node --env-file=/etc/journal/migrator.env hosted/operator.ts connection revoke "$DEST" "$CONNECTION"
```

**Replace a token.** Stop the client, create a new connection, repeat
`--configure-hosted` and restart with `--hosted`. Check a note, then revoke
the old ID. If the old token may have leaked, revoke it first. Close the
database tunnel after administration.

## Operate the worker

The worker owns all model calls and reading downloads. Both services require
their own database password and exactly one transport. Use
`JOURNAL_DB_HOST` for the private Railway PostgreSQL hostname on port 5432,
or `JOURNAL_SOCKET` for a private socket directory. The database name is
`journal`. Web binds to `PORT` on Railway and loopback port 8787 by default
with a socket. Keep model, importer and migrator credentials off web.
Use the pinned v1 language release. The seed override is for disposable
socket checks.

* With `JOURNAL_MODELS` absent or `off`, remove both provider keys. Only
  enable accounts created with `--synthetic`. This mode runs the local
  demo tutor and can save scripted grades. Even one enabled real account
  makes the worker refuse to run. The web health endpoint alone cannot
  detect this condition.
* Before the first live trial, review saved material and outstanding work
  in **every enabled account** with the owner. Include unfinished imports,
  word requests and background Practice preparation. Check provider spending
  controls before entering either key. For a dedicated trial key, check
  [OpenAI hard limit enforcement](https://developers.openai.com/api/docs/guides/spend-limits)
  and set an [OpenRouter key credit limit](https://openrouter.ai/docs/api_reference/authentication)
  without automatic reset. An alert alone allows further calls. If enforcement
  is unavailable, agree on how to cap spending before proceeding. Allow for
  calls already underway and delays in reporting and enforcement.
* Before real use, stop all demo workers. Set `JOURNAL_MODELS=live`,
  `OPENAI_API_KEY` and `OPENROUTER_API_KEY` together on **worker only**.
  Leave `JOURNAL_DEMO` unset. See [the local model choices](../RUNBOOK.md#switch-contextual-lookups-or-casual-chat).
  The same clients construct model requests. Tracing is disabled. Starting
  a worker or enabling a learner can immediately send pending work, images,
  reading context and practice evidence to providers. Verify consent and
  billing limits before enabling. Confirm worker startup. Keep synthetic
  accounts disabled on the owner's live service.
* For a separate synthetic trial, use a synthetic account for the first
  sign-in and save. Scripted cards and grades persist.
  An empty Practice deck can still have cards prepared in advance. For
  the live check, choose an account with no cards in `practice_cards` and
  no ready cards in `curation_preparations`. Check for selected work there
  too. Saving a word does not guarantee an immediate exercise. If Practice
  says **No practice ready yet**, ask Tutor directly, for example “Please
  queue typed recall for 迫不及待 in Practice.” A practice request
  [starts selection](../src/journal.ts) without waiting for the
  [quiet period](../src/practice/curation-worker.ts). Once preparation finishes, choose
  **Check again**. Check provider usage and the account’s Model activity
  where available. Verify card preparation and grading separately. An
  [accepted typed answer](../src/journal.ts) earns immediate rule credit.
  To exercise model feedback on a synthetic card, submit a plausible
  alternative outside the accepted forms and check the recorded grade
  source and feedback call. Background comparisons can run independently.
* To stop provider traffic, stop every worker and suspend web intake.
  Calls already dispatched may have reached providers. Preserve the queue.
  Restart in live mode to resume. To run a demo again, first disable all
  real accounts. Keep the same database and access mappings intact.

Enable restart-on-failure supervision. Check both service logs for the
ready messages and verify an authenticated read and save. Web `/health`
reports web liveness only. A database connection failure can deliberately
stop the worker. Confirm recovery with a saved item and a Practice action.
Keep access logs, SQL parameters and request tracing off. Monitor memory,
volume use and oldest outstanding request age using aggregate values.
See [capacity](../design/hosted-service.md#capacity) before adding people.

## Alternative private Linux host

Use the same Node and build steps on the target platform. Copy the entire
release directory to `/opt/journal`, retaining its relative layout. Create
unprivileged service accounts `journal-web` and `journal-run-worker`.
Create the empty UTF-8 `journal` database in PostgreSQL 17. From the root of the
matching operator checkout, run the bootstrap
once as administrator.

```sh
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -1 -d journal -f - < hosted/storage/bootstrap.sql
```

Use the four role password commands in the [Railway checklist](RAILWAY.md).
Configure SCRAM for those roles on the local socket before any general peer
rule and reload PostgreSQL. In separate root-owned mode 0600 files under
`/etc/journal` named `web.env`, `run-worker.env`, `migrator.env` and
`importer.env`, use `JOURNAL_SOCKET=/var/run/postgresql` in place of the
tunnel or host. Add the corresponding role password, Clerk values and worker
settings above. Omit `CLERK_SECRET_KEY` here. The packaged systemd web unit
allows only loopback, so use the [terminal fallback](#create-or-suspend-an-account).
Run the asset preparation and migration commands above
from the operator checkout. Then install the included systemd files
from the release.

```sh
cd /opt/journal
sudo install -m 644 journal@.service /etc/systemd/system/
sudo install -D -m 644 worker-network.conf /etc/systemd/system/journal@run-worker.service.d/network.conf
sudo systemctl daemon-reload
sudo systemctl enable --now journal@run-worker journal@web
```

Install Caddy on the public host, set `JOURNAL_ORIGIN` for Caddy to match
web, use the supplied `Caddyfile` and allow public HTTP and HTTPS only for
the proxy. Verify DNS, TLS, web health and the signed-in smoke checks in
[the deployment guide](RAILWAY.md#live-checks).
