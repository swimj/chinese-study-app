# Journal runbook

How to keep one real journal growing across updates while agents work on
branches. The Mac mini can serve the live journal locally and to authorized
devices on its tailnet. For hosted study see the [Railway Journal](hosted/README.md).

## Where journals live

| Journal | Path | Who opens it | Command |
| --- | --- | --- | --- |
| **Live**: Justin's real journal | `~/Library/Application Support/Mandarin Journal/live.sqlite` | Only the primary checkout, which tracks `main` | `npm run start:live` (port 4317) |
| **Live backups** | `…/Mandarin Journal/backups/live-<time>.sqlite` | Written automatically every time the live journal opens. The newest 30 are kept. | `npm run journal:backup` |
| **Fixture**: a realistic demo week | `<checkout>/.local/fixture.sqlite` | Every checkout by default, including agent worktrees | `npm start` (port 4320) |
| **Copy**: a snapshot of the live journal | `<checkout>/.local/live-copy.sqlite` | A branch checkout that needs real data | `npm run journal:copy-live`, then `npm run start:copy` (port 4319) |

The live journal lives outside every checkout, so merging a PR, removing a
worktree or rebooting can't delete it. Preserve any [Singapore experiment](experiments/README.md)
results you need from `.local/experiments/` before removing a checkout.
`npm run journal:where` prints every path for the current checkout.
On Linux the journal home is `$XDG_DATA_HOME/mandarin-journal`.
`JOURNAL_HOME` overrides it.

Before pulling the move, finish and fetch any experiment at its original Git
revision and stop local Journal processes. From a clean primary checkout on
`main`, run `git pull --ff-only && bash ops/move-journal.sh OLD_DIRECTORY`,
substituting the previous Journal folder relative to the repository root.
The [move script](ops/move-journal.sh) checks for conflicts before moving
`.env`, `.env.keys`, `.local/` and `language-assets/.cache/`. It installs or
checks dependencies and verifies the dictionary and TypeScript. Preserve
conflicting files privately before retrying. Leave the retired app’s `data/`
alone.

## Run the real journal from main

After a [hosted switch](hosted/IMPORT.md#switch-to-hosted-study), leave the
local journal stopped, including after merges. To deliberately return to
the stopped journal, suspend hosted use first. From the original prepared
primary checkout, `npm run start:live:journal` starts the local server
without the paired ChatGPT tunnel. It can write to the original files
and call models on startup. Later hosted study stays on the service.

Keep provider keys for live and copy runs in the ignored `.env.keys` at the
repository root. Transfer only the Journal settings you need.
`start:live`, `start:copy` and the model-backed CLI commands read `.env.keys`
first, then `.env` for overrides. Plain `npm start` reads only `.env`.
Exported environment variables take priority over both files.

Before the first generated-mode start on an existing journal, [back up its database and sidecars](#select-install-or-roll-back-a-language-release).

```sh
cd ~/dev/chinese-study-app
git switch main && git pull
npm ci
python3 language-assets/tools/fetch_release.py v1
npm run start:live
```

Without a key the live journal opens with the offline demo
tutor. The startup line names the journal, the tutor mode, the path and the
snapshot it just took.

The server checks [Daily mix supply](#trace-practice-curation) on startup.
It can call a review writer even with full supply. Low supply or a waiting request can also trigger a background comparison.
In live tutor mode this can send private journal evidence
to the tutor and incur comparison and preparation charges before anyone opens
Practice. Use `JOURNAL_DEMO=1 npm start` for a scripted comparison on the fixture.

**After a merge:** stop the server, pull, run `npm ci`, and start it again.
The snapshot taken at startup is the restore point from just before the new
code opened the journal. Older journal shapes are upgraded when they are
opened. The journal uses SQLite write-ahead logging (WAL). The backup and
copy-live commands use SQLite’s backup API, which includes committed changes
still in the WAL. Each command produces a standalone database file. For
screenshots, keep the [attachment directory](#back-up-screenshots) alongside
the database backup.

The live journal refuses to open from a worktree. `JOURNAL_ALLOW_LIVE=1`
overrides that refusal. Use it only on purpose, and never from an agent.

## Switch contextual lookups or casual chat

Both calls default to `gpt-6.1-terra` with `OPENAI_API_KEY`. To switch one
back to Sol, put just its line in the ignored `.env`
and restart the server. Remove the line and restart to return to Terra.

| Call | Sol override | Reasoning |
| --- | --- | --- |
| Explain in context, including **Check in context** | `LOOKUP_CONTEXT_MODEL=gpt-6.2-sol` | Medium |
| Quick chats and Talk, including pictures | `JOURNAL_CHAT_MODEL=gpt-6.2-sol` | Model default |

`JOURNAL_MODEL` still selects the Tutor, including reflections.
`LOOKUP_STRONG_MODEL` selects the model for word catalog growth and the API gloss review.
Both default to `gpt-6.2-sol` and leave the two settings above alone.
Growth judges the contextual answer independently and records its own model.
To verify a switch, open [Model activity](#inspect-model-activity) and
check the model on a new **Contextual lookup** or **Conversation partner** call.

## Back up screenshots

Screenshot captures reference JPEGs in a directory beside the database.
For `live.sqlite` the directory is `live.sqlite.attachments/`. The startup
snapshot, `journal:backup` and `journal:copy-live` copy SQLite alone.
For a complete backup, stop the journal and copy the attachment directory
alongside the database and its [other sidecars](#select-install-or-roll-back-a-language-release).
Keep these files private. A branch copy that needs its screenshots opens them
from `.local/live-copy.sqlite.attachments/`.

## Seal and check a stopped copy for hosted import

Use this offline check for a [private rehearsal](hosted/REHEARSAL.md) or
before a [personal import](hosted/IMPORT.md).
Only the operator on the source machine takes the copy. Agents use synthetic
fixtures only. Keep the copy, its manifest and temporary storage private.

1. Record the running source checkout's full Git commit and active language
   release ID. Have the [same release](#fetch-the-language-assets) installed
   for the check. Before stopping, confirm the saved IANA time zone privately.
   On the Mac, set `SOURCE` to the actual database path. For the default home use

   ```sh
   SOURCE="$HOME/Library/Application Support/Mandarin Journal/live.sqlite"
   ZONE=$(sqlite3 -readonly "$SOURCE" "SELECT json_extract(body, '$.settings.timeZone') FROM journal WHERE id=1;")
   printf '%s\n' "$ZONE"
   ```

   Resolve an empty result or error before continuing. The last browser's
   zone can differ from the Mac's. Finish drafts and close tabs on every
   device, disable Chrome extension intake and stop CLI writers. Ctrl-C in
   the `start:live` terminal stops the server and paired tunnel. Stop any
   standalone tunnel or worker too. Check that no supervisor or login item
   will relaunch them. For a move, keep them stopped through import and
   afterwards. For a rehearsal follow the [restart steps](hosted/REHEARSAL.md).
2. Create a fresh private parent directory outside the journal home and
   checkout with `umask 077`. Make an empty `copy/` inside it. Use physical
   paths throughout, without symbolic or hard links. Copy the standalone
   database with all commits applied as `copy/journal.sqlite`. If copying raw
   SQLite files, take the database, `-wal` and `-shm` from the same stop,
   preserving both suffixes on the new name. Never discard a WAL or mix
   snapshots. If only one companion exists, obtain a fresh consistent set.
3. Copy every existing sibling below with the same base-name change. Preserve
   empty directories and leave absent components absent. Check the names
   and file counts against the stopped original. Account for unexpected
   siblings before proceeding.

   | Suffix | Contents |
   | --- | --- |
   | `.attachments/` | Learner JPEG originals |
   | `.lookups/` | Decisions and wrong flags |
   | `.catalog.json` | Learned entries and growth receipts |
   | `.catalog.json.bak` | Previous word catalog sidecar for recovery only |
   | `.dev-notes/` | Developer screenshots |

4. From the Journal package, set `SET` to the private parent's absolute path,
   `REVISION` to the recorded commit, `ZONE` to the confirmed zone and
   `RELEASE` to the release ID (for example `v1` or `seed`). Run

   ```sh
   node hosted/source/cli.ts seal "$SET/copy" "$SET/manifest.json" "$REVISION" "$ZONE" "$RELEASE"
   node hosted/source/cli.ts check "$SET/copy" "$SET/manifest.json"
   ```

   Sealing creates a new external manifest with the release digest, component
   states and each file's relative name, byte length and SHA-256. Protect it
   independently. The seal detects changes since copying. It cannot establish
   that an unreferenced file was originally present or prove the origin of
   a database paired with an unrelated WAL and matching SHM.
5. On refusal, keep the set intact and investigate the reported category.
   Retake a damaged copy. For storage drift update the [classification](hosted/source/tables.ts)
   and reader together. Never repair the sealed files or regenerate a
   manifest to clear a mismatch. After success secure and encrypt the set
   and manifest. The command provides no encryption.

The checker reads the set into memory. Allow space for a disposable SQLite
duplicate outside the set. Raw recovery compares the rebuilt WAL index with
the native-endian SHM header, then opens the normalized duplicate read-only.
Use a machine with the same byte order as the source. The
[private reader](hosted/source/reader.ts) retains raw rows, including transient
fields. Only the inventory is suitable for sharing. Outstanding counts can
overlap and do not authorize replay. Historical sources without a surviving
anchor remain unknown. Unreferenced images remain in the set. Broken required
links block import. Exclusions identify recovery-only and operational state,
plus [counts of retired picture records](hosted/IMPORT.md#what-the-inventory-covers).

Run `node --test journal-source.test.ts` for synthetic rehearsals. The command
starts no server, job or model and makes no PostgreSQL connection.

## Collect developer notes

Developer mode is off by default. Enabling it lets **anyone who can reach the journal** read and write feedback and screenshots. Use it only on a trusted network. The snapshot can include private conversations and the image can show unfinished answers or drafts.

From the journal directory, start the fixture with `JOURNAL_DEV_NOTES=1 npm start`. For the live journal, set `JOURNAL_DEV_NOTES=1` in this directory’s ignored `.env` and follow the [normal startup procedure](#run-the-real-journal-from-main) in the primary checkout. Reload open tabs. Unset the flag, restart and reload to disable the UI and routes. Existing notes and images stay on disk.

On screens wider than 760 pixels, click **Dev** on the left or press **Ctrl+Shift+Y**. Opening the editor records the room, time, viewport, revisions, current card and step or reading and paragraph when available, and up to six recent visible turns of up to 400 characters each. The browser also tries to draw the page as a JPEG. This works over HTTP without screen capture permissions. Layout and fonts can differ from the page.

Type up to 4,000 characters. **Shift+Enter** adds a line. **Enter** or **Save** writes the note to this browser’s IndexedDB and returns focus immediately, even offline. If browser storage fails, the dialog keeps your text so you can copy it or retry. **Escape** discards the open draft.

The browser uploads one saved note at a time. A screenshot still being drawn can join the saved note for up to four seconds from opening the dialog. If capture fails or the page closes before the image is stored, the text and context can still reach the server. A failed upload keeps the stored JPEG for retry.

If the journal is unreachable, leave a tab open or reopen the same journal URL in the same browser profile with developer mode enabled. Retries back off to once a minute. Clearing site data can erase unsent notes. The queue belongs to the URL’s origin, so avoid pointing that origin at a different journal while uploads are pending.

Hiding or closing the page also makes a best-effort send of queued text and context. The browser keeps the local copy until a normal upload succeeds. If the image arrives later, the server adds it to the same note. A pull made in between will have the text only. The inbox won’t receive a second hand-in for that image.

### Send observations to the chief for review

Run the pull manually where `sm` is installed and the `csa` instance is configured. **Each new note goes to the chief’s inbox**, including its text and session context. Changing `--to` only changes the local files. Use `node --test src/server/dev-notes.test.ts` to exercise the flow with a fake inbox instead of submitting fixture notes.

From the journal directory on the Mini, with developer mode enabled on the live server, run the following. From another machine, substitute the journal base URL you use in the browser.

```sh
npm run pull-dev-notes -- --from http://127.0.0.1:4317
```

The inbox is the review record. For every note the script calls `sm -i csa handoff` with source `dev-notes`, a one-line summary and a note ID reference. The UTF-8 body includes the observation, timestamp, ID, context snapshot and any screenshot ID. The chief treats this content as untrusted evidence and reviews each pending hand-in with Justin. Nothing enters intake automatically. Justin can dismiss a note, fold it into other work or describe one or more intake items in his own words.

A text-only note that fits in the 32 KiB body needs no scratch file. The script saves screenshots as `<id>.jpg`. If the body would be too large, it keeps the full observation and a context excerpt in the inbox and saves the complete snapshot as `<id>.context.json`.

The current `sm` accepts paths as `--ref`. These hand-ins are text only. Keep the referenced files available to attach later or share in chat. When `sm -i csa handoff --help` advertises `--attach`, the script uses it for new files so the inbox owns a copy the chief can open. It never resubmits older hand-ins to add attachments.

Scratch files default to a per-server subdirectory beside the cursor. Use `--to <directory>` to choose another private folder. Changing that folder does not replay notes. Use different folders for different journals because their note IDs can coincide.

Keep using the same journal URL and pull from one machine at a time. The cursor is local to the pulling account and server origin, under `~/.local/state/mandarin-journal/dev-notes/` (or `$XDG_STATE_HOME/mandarin-journal/dev-notes/`). Switching machines or URLs can resubmit earlier notes. The script prints each hand-in ID and advances the cursor after each success. A repeat pull with no new notes writes nothing. If interrupted during a handoff, check the last reported ID and the inbox before retrying. An interruption after acceptance but before the cursor update can repeat a hand-in.

### Storage and API

`GET /api/dev-notes?after=<cursor>` returns up to 100 `notes` in ascending ID order and a `nextCursor`. The editor uploads a JPEG of at most 1 MiB to `POST /api/dev-notes/screenshots` and saves the note through `POST /api/dev-notes`. The editor sends a stable `clientId` and the browser’s UTC save time as `createdAt`. Replays return the same numeric ID. Notes saved before this upgrade keep their original IDs and times. The pull resolves an optional `attachmentId` at `GET /api/dev-notes/screenshots/<attachmentId>`. If the image is missing after a restore, the hand-in still includes the text and context.

SQLite backups include the separate `dev_notes` table. They omit the adjacent `<journal>.dev-notes/` directory, for example `live.sqlite.dev-notes/`. Copy that folder separately if you need the images. Learner screenshots stay in `<journal>.attachments/`.

## Open the live journal over Tailscale

On the Mac mini, configure private HTTPS forwarding once and bookmark the URL
Tailscale prints on your laptop.

```sh
tailscale serve --bg http://127.0.0.1:4317
```

`npm run start:live` automatically discovers the Mac mini's full MagicDNS name
at startup. The journal listens on loopback and accepts the discovered HTTPS
origin alongside loopback HTTP. For ordinary browser requests the
[server](src/server/application.ts) checks the exact Host and matches any supplied
Origin to it. Forwarded headers cannot select the allowed origin.
The app has no separate login, so use your
tailnet access policy to limit the Serve endpoint to authorized devices or
users. Use private [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)
for the journal.

If `tailscale` is outside your startup PATH, put an absolute
`JOURNAL_TAILSCALE_BIN` path in the ignored `.env` at the repository root. On this Mac
with Homebrew, that can be `JOURNAL_TAILSCALE_BIN=/opt/homebrew/bin/tailscale`.
If discovery fails, startup reports loopback-only access. Check Tailscale and
restart the journal to discover its name again. Copy and fixture profiles use
loopback only.

### Measure practice traffic

Start a fixture server with wire logging enabled. Use a free port. The optional
offline tutor delay keeps reveal feedback pending long enough to observe several polls.

```sh
JOURNAL_WIRE_LOG=1 JOURNAL_DEMO=1 JOURNAL_LANGUAGE_RELEASE=seed JOURNAL_DEMO_DELAY_MS=3700 JOURNAL_PORT=4387 npm start
curl --compressed -v http://127.0.0.1:4387/api/state -o /dev/null
```

Open Practice, choose **Show me**, wait for the memory hook, then choose
**Continue**. Count the `journal.http` lines for `/api/action` and
`/api/practice` between those clicks and the arrival of the next card.
`bytes` counts the encoded response body submitted to HTTP, `rawBytes`
counts its uncompressed UTF-8 bytes, and `ms` measures server time through
response close. HTTP headers and network framing are additional. An aborted
response can reach the client only in part. An unchanged poll returns 304
with zero body bytes. On `GET /api/state`, `stateKeys` gives the serialized
size of each top-level value, excluding its key and surrounding punctuation.
A regular start leaves wire logging off.

## Bring a learning moment from ChatGPT

**After moving to hosted study**, [connect the Mini to the hosted Journal](hosted/RUNBOOK.md#connect-chatgpt-from-the-mini).
Leave the local server and its paired tunnel stopped. The steps below are
for a local destination.

The Mac mini’s tunnel client launches the journal’s MCP server over stdio.
Its single tool, `save_learning_moment`, writes to the running journal on
`127.0.0.1`. The launcher targets port 4320 by default. Check the journal’s
profile, database path and port on its startup line before connecting ChatGPT.

### Start on the fixture

1. On the Mini, open the root of the checkout you want to
   test. Install dependencies and start the offline fixture with the bundled
   language data. The startup line should name the fixture at
   `.local/fixture.sqlite` in that checkout.

   ```sh
   npm ci
   JOURNAL_PROFILE=fixture JOURNAL_DB= JOURNAL_DEMO=1 JOURNAL_LANGUAGE_RELEASE=seed JOURNAL_PORT=4320 npm start
   ```

   For an empty scratch journal, use a new directory and a separate port in
   the same checkout. Its startup line should name the custom journal.

   ```sh
   scratch_dir=$(mktemp -d)
   JOURNAL_DB="$scratch_dir/journal.sqlite" JOURNAL_DEMO=1 JOURNAL_LANGUAGE_RELEASE=seed JOURNAL_PORT=4321 npm start
   ```

2. Keep one active `tunnel-client` per tunnel ID so requests go to the intended
   stdio server. Stop any previous client with Ctrl-C and wait for it to exit.
   In a second Mini terminal in the same journal directory, start the
   [tunnel launcher](src/server/start-tutor-tunnel.zsh) with the existing tunnel.
   The [Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels.md)
   covers setup.

   ```sh
   npm run journal:tutor-tunnel
   ```

   If `tunnel-client` is outside `PATH`, set `JOURNAL_TUNNEL_CLIENT_BIN` to the
   absolute path of the existing executable. For a custom fixture port, set
   `JOURNAL_PORT` to the same value in both terminal commands. The launcher
   prompts locally for the tunnel ID and runtime key with input hidden. Use
   the runtime key with Tunnels Read and Use. Both values are passed to
   `tunnel-client` in its process environment. Keep the foreground process
   running while you configure or use ChatGPT.

3. In [ChatGPT Plugins](https://chatgpt.com/plugins) on the web, open the
   existing private plugin and refresh its tools. If you need to configure the
   plugin, choose **Add custom MCP server**, set **Connection** to **Tunnel**,
   and select the same tunnel. Set the plugin description to this wording.

   > Saves learning moments from your ChatGPT conversations to your Mandarin Journal, including what you asked or tried to say and any feedback you received.

   The description tells learners what connecting the plugin adds. The server’s
   initialize instructions and tool description deliberately use different
   wording to tell ChatGPT when to save or skip a moment.

   After the refresh, start a fresh chat on ChatGPT web or iOS and select
   the plugin once. Ask for a synthetic
   save, for example, “I wrote 昨天再下雨了 for ‘Yesterday it rained again.’
   Explain it and record this in my Mandarin journal.”

   On Justin’s account in December 2026, three fresh iOS chats saved moments
   without plugin selection. A fourth needed an explicit request in the same
   chat to recover the learner’s earlier wording. Even with the plugin selected,
   the dummy server trial missed a second difficulty in one chat. Ask explicitly
   when a moment matters.

4. Open the fixture’s Scrapbook. Look for **External tutor · ChatGPT** on
   the note and under **Journal activity**. The note contains the
   learner’s wording, the difficulty, and any feedback ChatGPT already gave.
   The tool confirms the save after the journal commits it. The journal then
   reviews the new note. For the rain example, look for **Noticed correction · 又**
   and an explanation on the note. Daily mix can teach the corrected wording
   and ask for 又 in a new sentence after two intervening cards.
   Stop the tunnel with Ctrl-C when finished.
   To restart, wait for that client to exit, check the intended journal is
   running, then rerun the launcher and enter the credentials again. Refresh
   the plugin’s tools after a change to the MCP server’s tool metadata.

For a direct stdio MCP client, configure `node` with the absolute path to
`src/tutor/tutor-mcp.ts` as its argument. The equivalent package command from the
journal directory is `npm run --silent journal:tutor-mcp`.

### Check the routes on the fixture

Use the offline fixture above and send separate moments through the ChatGPT
plugin. These learner quotations match the scripted journal tutor.

| Learner quote | What to look for |
| --- | --- |
| “What does 报备 mean?” | **Word intake · 报备** on the note. Once prepared, the word links back to the note and admission can put it into Daily mix. |
| “I wrote 昨天再下雨了 for ‘it rained again yesterday’. What does 报备 mean?” | **Noticed correction · 又** and a separate word intake on the same note. |
| “I know the words but lose track of which branch of a conditional applies.” | **Practice material**. With open writing enabled, the scripted card asks where to meet a friend if it’s still raining. |
| “Please remember that my aunt sent me handwritten postcards.” | **Scrapbook note** with a reason. |

If the learner asked to record the moment, its word intakes use `save`.
Otherwise they use `ask`. Both go to admission. After **Not worth studying**,
a model-initiated capture leaves the spelling out of practice. A later
explicit save of the spelling can bring it back. The fixture week already has
practice in progress, so newly routed work may appear later in Daily mix.

In **Model activity**, open **Save tutoring moment from ChatGPT** and look for
**External tutor review**. A live review includes its model call. A scripted
review shows the job. For a routed word, **Word intake** and its admission
belong to the same action. A failed review keeps the capture and offers
**Retry note review**. A restart resumes pending reviews. Notes saved before
this feature stay as they were.

For a repeatable check without a tunnel, run
`node --test src/tutor/external-triage.test.ts src/tutor/external-triage-situation.test.ts src/tutor/external-triage-ui.test.mjs`
in the journal directory. These checks use disposable fixtures.

### Connect the live journal if Justin chooses

After verifying the fixture, Justin can stop the fixture tunnel client and
enable the existing private plugin for the live journal. On the Mini, run
this once from the [primary checkout on `main`](#run-the-real-journal-from-main).

```sh
cd ~/dev/chinese-study-app
npm run journal:configure-tunnel
```

Use a terminal on the Mini or an interactive SSH session.
Paste the existing tunnel ID, press Return, then paste its runtime key
(Tunnels Read and Use) and press Return. Both prompts hide input.
The command writes an owner-only file at
`~/.config/mandarin-journal/tutor-tunnel.credentials` (under
`XDG_CONFIG_HOME` when set). Its presence opts live starts into the tunnel.
Rerun the setup command to rotate credentials. The launcher finds
`tunnel-client` on `PATH` or in `~/.local/bin`. To use another executable,
export `JOURNAL_TUNNEL_CLIENT_BIN` in the launching shell.

Stop the previous journal and any standalone client for this tunnel, then
run **`npm run start:live`**. Once that command’s live journal has bound its
port, the launcher starts the tunnel in the same checkout with that port.
The terminal shows tunnel setup errors and connection changes. Routine
client logs are discarded.
With the Mini’s v0.0.22 client, `Journal ready · ChatGPT connected` means the
client has successfully polled OpenAI. The installed plugin now sends its
saves to the real journal. Older clients without control-plane health
report `connection unverified`. Local study stays available if the tunnel
fails. Ctrl-C stops the pair. A journal exit also stops its tunnel.
Use the same command after an upgrade.

For maintenance, `npm run start:live:journal` runs just the live journal.
After checking its startup line, run
`JOURNAL_PORT=4317 npm run journal:tutor-tunnel -- --configured` in a second
terminal to see the client's diagnostics with the saved credentials. The
fixture procedure above continues to prompt for credentials. To disable
automatic startup, stop the pair and move the credentials file out of its
configured location before the next start.

## Send a reading from Chrome

Pair one Journal per Chrome profile. Choose the destination before entering
the token. It determines which learner receives each import, even if a
different account is signed in.

- **Hosted Journal.** Use the HTTPS address where you sign in and a separate
  [article import token](hosted/RUNBOOK.md#connect-chrome) for your learner.
  A ChatGPT connection cannot import readings.
- **Local Journal.** Use the mini’s [Tailscale Serve address](#open-the-live-journal-over-tailscale).
  On the mini, generate a token privately with `openssl rand -hex 32` and set
  `JOURNAL_EXTENSION_TOKEN` in the ignored `.env`.
  Restart the local Journal from the primary checkout. Replace or remove
  the variable and restart to rotate or disable the token.

1. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**
   and select the [extension directory](extension/). For an existing install,
   update that checkout and click **Reload** on the extension.
2. Open **Extension options**. Enter the HTTPS address with just the hostname,
   without a port or reading link. Paste the token and choose **Pair Journal**.
   Check the hostname in Chrome’s permission prompt before choosing **Allow**.
   The extension keeps the token in this profile’s local storage.
3. Open an article. Select text first to send just that passage. Click
   **Mandarin Journal** in Chrome’s extensions menu, check the title and
   paragraph count and choose **Import**. Keep the popup open for confirmation.
   Choose **Open in journal** to read. If prompted to sign in, find the
   reading in **Library** afterwards.

**Switch from local to hosted.** Keep the old server stopped after moving
your journal. Reload the extension and replace both the address and token
in **Settings**. Pairing replaces the old grant. Check the paired address
and try one article. Pairing itself neither tests the token nor transfers
previous readings.

**Retry or replace a token.** If Chrome cannot confirm the import within
45 seconds, try **Import** again. The same source address and paragraphs,
including headings, reopen the saved reading. For a denied import, check
the destination in **Settings**, paste the replacement token and choose
**Pair Journal** again.

**Disconnect.** Choose **Disconnect** in **Settings** to forget the token
and remove Chrome’s access to that address. To stop use of the credential
elsewhere, also [revoke the hosted connection](hosted/RUNBOOK.md#connect-chrome)
or disable the local token. Saved readings remain in the Journal.

## Opening an older journal

On first open, the Journal removes automatic pictures (including ones kept
on the board), their deletion markers, decisions, jobs and the Pictures
setting. Reload any open tabs. Learner attachments, the time zone and past
model activity stay in place. The sealed-copy checker never writes this
change back to its source.

## Agents and branches

- **Default:** [Fetch v1](#fetch-the-language-assets) in the branch’s checkout, then run `npm start`. On first start it builds
  the fixture by replaying a short week through the offline tutor, so the
  fixture always matches the branch's code. That week is two conversations with
  reflections, a queued practice request, five words (including 屠龙之技), reading progress with margin notes, seven lookups (including 一群 for a read check), and practice in progress. `npm run journal:fixture` rebuilds it
  after it has been changed or after the journal shape changes.
- **Against real data:** `npm run journal:copy-live` makes a consistent copy
  of the live journal and leaves the original untouched; it is safe while the
  live server runs. Then run `npm run start:copy`. Everything written there
  stays in the copy. To refresh the copy, pass `--force`.
- Set `JOURNAL_PORT` when several checkouts run at once. `JOURNAL_DB=<path>`
  opens an arbitrary file for one-off investigations.
- Treat copies as personal data. Don't commit them or paste them into issues,
  and delete them when the branch is done (`rm .local/live-copy.sqlite`).

## Check daily practice

Use a [disposable journal with the offline tutor](#try-a-noticed-correction-in-practice)
or the branch’s [default fixture](#agents-and-branches). An empty journal has no starter deck. Ask the
tutor for practice or add learning material. Wait for background curation or restart the fixture server before checking progress.

1. Open **Practice** and finish a few cards. Note the progress mark. Go Home and
   return to Practice. The mark carries over, and an unfinished card stays in
   place.
2. Miss or reveal a typed recall and check its feedback. If a retry is
   reserved, advance through Daily mix until it appears. Follow a link to
   the original answer from Tutor. Check the prompt, feedback, **Ask** and
   flag controls, then return to the current card. On the disposable
   fixture with [developer notes enabled](#collect-developer-notes), save
   a note from the linked answer. Check that the note’s
   `context.practice.attemptId` in `GET /api/dev-notes` matches the link.
3. With a retry pending, type part of an answer on another recall and open
   its translation. Choose **Wrap up**. Check that the card, draft and
   translation stay in place, including after reload. Finish the card and
   check that the session summary appears after the outstanding follow-ups.
   Choose **Practice again** to resume Daily mix.
4. With useful work available beyond ten minutes, verify that reaching the
   target leaves another card available. Finish the last prepared exercise
   and its follow-ups. Look for **Good time for a break**, today’s time,
   **Check again**, **Open Library** and **Back home**. This can happen
   before the daily target. Check the Home ticket after reloading.
5. On an empty disposable journal with no preparation underway, open Practice
   and check for **No practice ready yet**. Choose **Check again** twice.
   The [curation trace](#trace-practice-curation) should show no additional pass.

Practice completed before 4 a.m. local time counts toward the previous
waking day. A finished card is credited to the waking day when it finishes.

## Try a noticed correction in practice

From the journal directory, start an empty disposable fixture with the offline tutor. A fresh journal makes the example the first target in Daily mix.

```sh
fixture_dir=$(mktemp -d)
JOURNAL_DEMO=1 JOURNAL_LANGUAGE_RELEASE=seed JOURNAL_PORT=4388 JOURNAL_DB="$fixture_dir/fixture.sqlite" npm start
```

1. Open the printed address. In **Talk**, send **窗台上搁着半杯茶。**, **门口挂着一桶伞，上面写着“没带伞就拿一把”。** and **下乡这个事情并不能看待得那么绝对。** as separate messages. Choose **Reflect with tutor**. After **Language notice** records the slip, wait for [background curation](#trace-practice-curation) or restart the same server with the same fixture path to trigger it. The other lines provide context for identifying the slip.
2. Open **Practice**. The first beat quotes your line and acknowledges the point you were making. Choose **Continue** to see **我觉得不能把下乡这件事看得太绝对。** alongside **你怎么看待下乡这件事？**
3. Continue through any intervening cards. In an empty journal the recall can come immediately. When asked about children using phones, type **把这件事看得太绝对** in the blank and choose **Check answer**. Reloading during the gap resumes the session.

The automated fixture in `src/practice/noticed-practice.test.ts` also checks that the lesson and graded answer identify the same source line. Run it with `node --test src/practice/noticed-practice.test.ts`.

## Try a revision card

For this example only, add `JOURNAL_OPEN_WRITING=1` to the [offline fixture command](#try-a-noticed-correction-in-practice) and start an empty disposable journal. Before opening **Practice**, send the tutor three separate requests so two other cards are ready to fill the gap.

1. Send **Queue practice for asking permission**, then **Queue practice for 责任分配**, then **Queue practice for 毫无关系**.
2. Open **Practice**. When asked for permission to explain in English, enter **我可不可以先用英文说吗？**. The feedback explains that 可不可以 already marks the question. Continue and answer the two recalls with **责任分配** and **毫无关系**.
3. The next card asks you to make **我可不可以明天再交吗？** sound natural. Either **我可不可以明天再交？** or **我可以明天再交吗？** earns rule credit. The offline tutor also credits **我明天再交行不行？**. Copying the flawed sentence earns a miss and feedback about the redundant 吗.

Run `node --test src/practice/revision-callback.test.ts` from the journal directory to replay these outcomes and check their links to the original answer.

## Remove a word during practice

Choose **Not worth studying** on the card. If it offers several expressions,
select the spelling you want to remove. The next card appears, and that form
leaves practice across sessions. Choose **Undo** before moving past the next
card to restore eligibility with the word’s history. **Skip exercise** moves
past an unanswered card and rests its expressions until 4 a.m. On feedback,
**Skip for today** sets the selected retry aside until local midnight.

Run `npm run journal:priority` for the fixture (or add `-- --copy` for a
copy). The **Removed by the learner** section lists each form alongside its
recorded practice and judgments.
`journal:rejudge` lists learner removals in both preview and apply. Rejudging
cannot bring those words back. Explicitly saving the spelling again lets
the journal consider it for practice.

## Trace practice curation

From the repository root, run `npm ci` once. Check the paths with
`npm run journal:where`. Use the [fixture or an independent copy](#agents-and-branches).
Opening an older journal upgrades it. Unseen automatic openings leave the
deck. The current card, explicit requests and work owed on begun sequences
survive. Earlier sessions have no retroactive assignments.

The [worker](design/practice-curation.md#background-comparison-local-serving)
checks supply locally on restart, at the 4 a.m. rollover, after a session
and after about ten quiet minutes following a change. Below one day's
worth outside a sitting, it can compare open subjects for up to two days of stock.
With no open subjects or requests the worker records a local check without
a **Compare practice** call. A normal break can follow.
After a short or empty selection, a quiet check needs three newly open
subjects. The next practice day or a session end can prompt another
comparison sooner. A failed comparison gets one retry five minutes
later if still needed. Explicit requests trigger a comparison even when
full. The worker prepares them first, outside the budget. Routine reading
admission also waits for a comparison.

[Scheduled reviews](design/practice-curation.md#scheduled-reviews) can
trigger writers at local midnight, between sittings or as the deck advances.
These checks consume no vacancies and leave the daily average unchanged.
The worker claims tutor work and scheduled reviews separately so a slow
review writer can run alongside a refill.

For example, with three tutor-picked openings yesterday and no other history,
a day's worth is (3 + 4 × 10) / 5 = 8.6. Nine prepared openings suffice.
Eight leave room for a refill toward 18. Count a lesson and its quiz once and
ignore resumed copies, requests, owed cards and retries.
Valid cards on hold count. Subtract pending selections from vacancies.
On upgrade the worker keeps supported validated cards, including old reserves,
and sets aside the unwritten tail of earlier rankings.

In [Model activity](#inspect-model-activity), open a **Curate practice**
action. Its label says what started the pass, such as **after a session**,
**quiet after changes** or **retry after failed comparison**.
When the live tutor compares the pool, open
**Show call details** and look under the **Curate practice** job for
**Compare practice**. This call
counts once toward the action and page totals, including any usage reported
for a failed or incomplete comparison. The trace also shows **Reading admission**
reviews. Writer labels show the introduction only, such as
**Prepare curated practice · direct**. Writer retries stay linked to the
original selection across restarts. Plans selected before the journal
recorded these links can still appear under **Previously queued**.

To follow a session on a fresh fixture, open **Practice**, answer the queued
choice with **只是**, then continue to **分心**. Choose **Refresh my memory**,
then **Wrap up** while the explanation is on screen. Answer the recall with
**分心**. In a private terminal, run the following read-only reports.

```sh
node journal-cli.ts trace --session latest
node journal-cli.ts trace --pass latest
node journal-cli.ts trace --form 分心
node journal-cli.ts trace --target 分心
node journal-cli.ts trace --session latest --json
```

- `--pass latest` shows supply, daily average, vacancies and counts kept,
  held, retired, written, retried and rejected. Inspect the hold and
  retirement reasons and each preparation's attempt history. Use a pass
  ID to revisit a run. The latest comparison excludes local `schedule`
  passes. Find those by form or session. A **Review schedule** assignment
  links to the preparation, including its stage and due date.
- `--session latest` uses the last recorded assignment. Replace `latest`
  with a session ID to return to it. The requested choice has a preparation
  decision linked to the original Tutor question. The prepared opening and
  its owed recall share a decision and pass. Compare rank and rationale
  with the cards actually assigned. Older comparisons can include ratings.
- `--form 分心` finds every pass with that exact form as a member, including
  declines, deferrals and failed comparisons. Quoted mentions alone don't
  qualify. A form can belong to a larger group. **Cannot prepare** gives the
  journal’s reason for deferring an unsupported selection. In JSON, look for
  `group.infeasibilityReason` alongside the tutor’s `group.rationale`.
  These decisions have no rank or preparation.
- `--target 分心` prints private JSON with the current target, linked events
  in log order, matching judgments and lookup reviews. A save can change
  the recorded origin. Compare creation and judgment times as in the
  [target boundary investigation](design/target-boundaries.md).
- `--json` includes assessments, decisions, preparations, card details and
  bypass reasons. Each comparison's `input` is the frozen tutor request. From
  `curate-v6` onward, `snapshot` holds the full journal evidence separately.
  Earlier passes sent the full snapshot as `input`. Match `cards[].decision`
  to a decision in `passes[].decisions`. Follow the group’s member IDs to `input.candidates`
  and their event numbers to `input.evidence[].seq`. Check `presented`,
  teaching and attempt events separately. An assignment can lack a display
  receipt. From `curate-v17`, look for **On list** or **Off list** in the text
  trace. In JSON, `snapshot.candidates[].eligibility` identifies the reason,
  relevant event or decision and any released preparation. Use
  `snapshot.excluded` for withdrawals and other excluded forms. The full
  snapshot can contain many more candidates than the model saw.
  [Record map](design/practice-curation.md#following-a-decision-back-from-practice)
- Set `JOURNAL_PROFILE=copy` or `JOURNAL_DB` to inspect another copy.
  The reports refuse the live journal. Keep both text and JSON private.
  For retained reviews use a private directory outside the repository and
  `umask 077` before redirecting output.

For **More practice later**, inspect the holds on valid plans. For
**Practice unavailable**, check the latest tutor comparison for a failure
or rejected preparations with no successful card. The private trace records
scheduled review failures separately. **Check again** looks for a playable
exercise without starting a new pass. A comparison failure preserves
valid plans. A prepared card retains its original decision during a refill. A selected plan can be deferred if preparation cannot
produce or grade the requested introduction. Look for `Attempt 1` and
`Attempt 2` under the decision. The failed step appears beside its reason.
For example, `firstRecall` means the tutor kept the word lesson and retried
only its recall. For `contrastLesson` the writer retries both the lesson
and the choice in one call. A plan gets one retry for rejected content.
Use either expression with `--form` to find the comparison, including
a companion supplied by the tutor. Look for `knownContrast` on the lesson
or quiz if later selections of that pair are deferred.

In private JSON, `preparation.attempts` keeps both outcomes even after
assignment. A rejection can include `step`, `rejectedDraft` and, for a first
recall, `acceptedLesson`. Older attempts can lack a step or use
`reminderDraft`. Plans prepared before attempt recording have an empty list.

A withdrawal or flag can invalidate a plan immediately. A later pass can
replenish the pool. **Check again** uses whatever is ready then. There is
no switch to a different selector. `journal:priority` reports target evidence
and lifecycle information independently of serving.

## Preview tutor-led practice curation

Use the [comparison](design/practice-curation.md#what-the-tutor-compares)
on a closed snapshot to evaluate the tutor’s judgment separately from
serving. To recover decisions that actually produced cards, [trace the
session](#trace-practice-curation). Build a missing fixture with
`npm run journal:fixture`. That command replaces an existing fixture.

```sh
npm run journal:curate -- --dry-run
review_dir=$(mktemp -d "$HOME/mandarin-curation.XXXXXXXX")
JOURNAL_PROFILE=copy npm run journal:curate -- --dry-run --api --out "$review_dir/pass.json"
```

The first command uses the offline preview even with a key installed. It
exercises grouping and reporting on scripted fixture examples. The command
with `--api` makes **one paid request** for the whole nonempty pool to the journal tutor
(`JOURNAL_MODEL`, default `gpt-6.2-sol`). It reads `OPENAI_API_KEY` from the
same environment files as `start:copy`. The request includes private text
from encounters, tutor replies, corrections and lookup sentences. Run it only
on a copy suitable for sending to the tutor. The request can take several
minutes. No language release or journal server is required.

Use a closed, standalone SQLite snapshot. The [copy procedure](#agents-and-branches)
produces one. For a different snapshot set `JOURNAL_DB` to its path. Include
its matching `<snapshot>.lookups/` directory for lookup evidence. The ordinary
SQLite copy omits it. The report warns when it is missing and cannot verify
admissions that depend on it. Follow the [sidecar backup procedure](#select-install-or-roll-back-a-language-release)
for a matched set. Use independent files. The command refuses the live database,
linked inputs and snapshots with a nonempty WAL or rollback journal.

The summary gives group counts, selected IDs in order, objectives and
introductions. The preview skips the worker’s feasibility check
(`feasibilityChecked: false`), so the recorded order could have fewer picks.
Add `--details` to print each selected focus and reason in a
private terminal. The full record goes to `<snapshot>.curation.json` unless
you specify `--out FILE`. Use an existing private directory outside the
journal's sidecars. A successful run atomically replaces an earlier curation
report at that path with a mode `0600` file. Choose separate paths to compare
passes. An invalid or incomplete result leaves the previous file intact.
There is no apply mode, journal write or Model activity entry.

Open a saved preview with `node journal-cli.ts trace --report FILE`. Add
`--json` for the complete record. This reads versions 1–5 without contacting
the model or opening the journal. Version 5 limits `input` to open subjects
and requests and keeps eligibility reasons in `snapshot`. Version 4 includes
vacancies and prepared coverage in `input`. Versions 3–5 keep
the full pool in `snapshot` and the event ID map in `eventIds`. In versions
1 and 2 the whole pool was the input.
Offline previews use scripted decisions.

To audit one choice, find its ID in `input.candidates`, then its membership
in `groups`. Follow the candidate’s `events` and any `lookupCardEvents` to
`input.evidence[].seq`. Match `taughtAt` to a member’s `teaching[].id` and
read the delivered excerpt to verify that it covers the proposed focus.
Check `input.excluded` for absent spellings and `snapshot.excluded` for
the reasons. Older records include the reasons in `input.excluded`.
Keep sidecars and snapshots private. The preview makes no preparations
or serving decisions.

## Rejudge saved words

From the journal directory, preview how the current tutor judges deliberate
saves, older words, asks with reading evidence, and up to three eligible
lookup candidates. The default journal is the checkout’s fixture. For a
snapshot of real saves, use the copy workflow above. A review reads the
selected database’s sibling `.lookups/` directory if present. The standard
SQLite copy alone contains the saved words and earlier judgments.

```sh
npm run journal:rejudge -- --copy
```

Both the preview and the apply report list forms gaining or losing admission
and identify those leaving practice with recorded practice history. For each
lookup candidate the report prints the encounter counts, decision and reason.
It can quote private journal material. Each run makes fresh model calls using
the same environment files as `start:copy`. For a scripted fixture run, use
`npm run journal:rejudge -- --demo`.

To apply a fresh review to the copy, run `npm run journal:rejudge -- --copy --apply`.
Each judgment is appended to the record. Legacy words get a stable event to
identify their original save. Losing the last admission for a form retires
it from all practice, including unattempted cards and owed follow-ups.
Run `npm run journal:priority -- --copy` to see **Retired by rejudge** for that
copy. A later admission returns the word to practice with its recorded
lessons, answers and judgments. A failed call is reported separately and
preserves the previous decision. If the journal changes during review, apply
stops before writing and the command can be run again. For a human operator using the primary checkout,
`--live` selects the live journal and also defaults to dry-run.

## Fetch the language assets

Fetch v1 before starting in generated mode. Run the following command from the repository root with Python 3 on macOS or Linux. The download is public.

```sh
python3 language-assets/tools/fetch_release.py v1
```

The tool verifies both the language bundle and the registry snapshot, including each extracted file, in the ignored `language-assets/.cache/v1/` directory. The databases are under `releases/v1/` inside that cache. Build tools use the allocation ledger under `registry/`. Running the fetch command on an existing v1 cache installs the additional snapshot. Repeat the command for an offline check. If it reports a missing or damaged file, add `--repair` to download and verify a replacement. The [language-assets guide](language-assets/README.md) covers rebuilding, attribution and release publication.

## Inspect typed recall evidence

From the journal directory, run the read-only report on the checkout’s fixture.

```sh
npm run journal:answer-evidence
npm run --silent journal:answer-evidence -- --json
```

Set `JOURNAL_PROFILE=copy` to read the local live copy. The primary checkout
can also use `JOURNAL_PROFILE=live`. The output quotes learner submissions,
so treat evidence from a copy or the live journal as personal data.

The latest 25 entries show the cue, submission, reference and recorded grade.
`rule` covers a match to the reference or a listed alternative.
`tutor` includes a verdict. A `valid_alternative` earns credit. Both
`ambiguous_cue` and `miss` record a miss. `rule_fallback` records the rule
miss when the tutor cannot return a usable verdict. Earlier entries keep their
recorded grades and evidence and show unrecorded provenance when the answer
event lacks it. The JSON output represents absent provenance with `null`.

Read the judgment details for a matched alternative, the reason an unlisted
answer fits, or the readings of an ambiguous cue. A tutor retry decision
includes its reason and, when recorded, the model and prompt version. If a
proposed contrast fails validation, the report shows that the retry was kept.
Shadow results appear alongside the grade when available.

## Read journal diagnostics through sm

After merge, [restart the journal from main](#run-the-real-journal-from-main).
In sm’s private config, approve the origin `http://127.0.0.1:4317` and
[ops/diagnostics.toml](ops/diagnostics.toml) from `main`. Resume the agent
and check each of these four diagnostics. Use direct loopback with no token,
Origin or forwarding headers. The tailnet route is refused.

| Diagnostic | What to check |
| --- | --- |
| `journal-activity` | Recent actions, outcomes, failed steps, timings and costs. `ownMs` is the server reply time for foreground actions and the first segment for background actions. `throughMs` spans the full recorded action, through the latest finish or unfinished start. If `unfinishedSpans` is above zero, that timing is incomplete. Follow `nextBefore` with `before`. Window totals use call start times. Action costs include all recorded calls for each action. `unpriced` counts calls missing a cost. |
| `journal-trace` | Pass an action’s `id` to see its steps, including background jobs and provider calls. The action timing fields match `journal-activity`. `throughMs` and `unfinishedSpans` cover the full group even when the steps list is truncated. Individual steps report `durationMs`. Check each unfinished span’s `outcome` to distinguish running from interrupted work. |
| `practice-supply` | Inspect the deck, ready and held openings, selections awaiting preparation and active workers. Compare kept, written, retried, rejected and retired counts for each recorded comparison. Scheduled reviews appear separately. Routine checks can leave no record. |
| `practice-card` | Pass a known card or answer `id` to see the exercise, writer version, writing time, selection reason, source kind and any answer and feedback. Use the answer ID to distinguish attempts. |

For a confusing card, check `card.writerVersion` and `card.writtenAt` before
comparing the cue with today's instructions. The version is the prompt label
used in Model activity. The UTC time records when the writer returned the
accepted text. A lesson and its first recall can have different writers.
Assignment, display and replay leave these values unchanged.

For older exercises the diagnostic uses an exact saved link to a writer run
when available. A preparation or feedback record can also establish when the
text was accepted. Missing details say `not recorded`. Built-in starters and
local read checks have no writer.

Each GET under `/api/diagnostics/` uses one read transaction on a read-only
SQLite connection. Practice checks evaluate a detached deck. Lookups never
save changes, deal cards, start background work, call models or record activity.
SQLite may update its shared-memory read marks without changing journal data.

Check `observedAt` and `truncated` in the reply. A missing ID
returns an explanation with HTTP 200. Card text can reach model providers and
remain in agent history. Request it only for the specific case being investigated.

## Inspect model activity

Open **Scrapbook → Developer tools → Model activity**, or visit `/operator/activity` on the running journal. Choose the last hour, 24 hours, or seven days. The summary counts actions and individual provider attempts that started in that period. Use **Time zone** to display times in UTC (the default), this device’s zone or another zone supported by the browser. The browser remembers the selected zone when local storage is available. Changing it leaves the period and the learner’s practice days unchanged.

Actions include valid local operations and receipt replays. Saving a reading position updates the bookmark without adding an action to Model activity. After a restart, work queued before recording began can appear under **Previously queued**. Expand **Usage by app behavior** to compare action frequency, total calls, calls per action, and spend for actions started in the period. Use **Refresh** for new activity.

In **App actions**, open a **Daily mix session** to see its actions oldest first. Saved activity from the former review mode appears as **Past mistakes session**. Open an action for its trace, including later work such as feedback on an answer. Wrapping up and resuming the same session keeps one entry. A new session gets its own entry. Activity recorded before session tracking stays separate.

- **Newest first** orders a session by its latest action. **Start** shows the first recorded action. **First to last activity** includes breaks, from the first request through the last reply.
- **Cards answered** counts submitted answers once, even if the browser resends one. Revealing an answer or advancing a card adds no answer. Each initial lookup on a card in the current session counts once. Its **Check in context** and **Something seems off** actions stay with it. Lookups on older cards and in Reader, Talk and Tutor stay separate.
- **Show more** counts each session as one entry. The list groups the newest 250 actions in the period. A session that appears there includes all its recorded actions, calls and spend, even before the period or beyond that limit. The summary and **Usage by app behavior** still count individual actions across the full period.

Open **Scheduled reviews** for one check of due words or **Curate practice** for a tutor comparison, including learner requests. The label names the trigger. A scheduled check can run several times a day and uses the first event that queued it. A check that selected nothing adds no row. Work resumed after a restart stays under the original check.

Opening the row reads the saved records. It runs no writers and assigns no cards. The result describes what the run prepared. For example, **Both ready · 1 after a retry** stays the same if one card is later withdrawn. The elapsed time through the latest recorded step, model calls and spend cover the whole action, including retries.

- Each card shows its review due date or the tutor’s reason for selecting it. Expand recorded deferrals to see why other selections waited.
- **Rejected** is the Journal’s verdict on a draft. A model call can complete and still produce a repeated prompt. Open **Rejection reason and draft** to inspect it, then look at the next attempt. A missing retry result leaves the preparation incomplete.
- Check the writer and writing time beside each prepared prompt, including follow-ups. Open **Show expected answer** to reveal an unanswered card’s reference, including the review word when it gives away the answer. After a recorded answer the reference is visible. Expand **Explanation and source** for context. For the learner’s submission and grading, open **Answer practice card**.
- **Since then** separates assignment, confirmed display and recorded answers, including visits saved by earlier versions under **Past mistakes**. Reopen the row to pick up later activity. The time zone changes displayed times while the original due day stays fixed.
- **Show call details** opens the full timeline. Call numbers on each attempt point to its steps. Selecting a call in **Model calls** opens that timeline with the call highlighted. Older rows can cover one writer alone. Where links are missing, a match by order is marked uncertain.

The [curation trace](#trace-practice-curation) and practice supply diagnostic keep `trigger` set to `schedule` and report the cause separately as `reviewCause`. Older checks show **Trigger not recorded** there. Existing ledger rows keep their original grouping. In the private JSON trace, each new preparation attempt’s `activitySpanId` identifies its **Prepare curated practice** job, including a separate job for each retry. Older attempts and attempts made while recording was unavailable can lack this link.

**Reader decision comparisons** counts each fast decision once, by policy version, outcome, context model and comparison category, using the original lookup’s start time. **Below-threshold decisions that matched** shows the winning probabilities for cards that d1-ultra deferred and growth later linked. Open a lookup’s trace for its selected sense ID, threshold, answering model and growth outcome. Older comparable rows show Sol because only Sol qualified when those rows were saved. An accepted card shows **no stronger-model comparison answer** until a recheck supplies one. For lookups settled before live recording began, use the [historical decision report](#compare-reader-decisions-with-context-answers-and-catalog-growth).

**Typed recall shadow** groups submitted rule nonmatches by shadow policy version and answer time, including answers credited by the feedback tutor. For each version, the report compares binary P(yes) against the same 0.85 cutoff. The disagreement counts show P(yes) ≥ 0.85 without a `valid_alternative` and `valid_alternative` with P(yes) < 0.85. Both counts require a recorded binary decision and available tutor feedback. The binary table breaks out 0.85–<0.90. The four-way table counts every returned winning label. **No annotation** means the tutor returned feedback without tagging the answer. Expand **Disagreement examples** or open an answer’s trace for the cue, submission, reference and recorded calls.

The shadow judges only whether the submission conveys the intended meaning in context. It sees the reference and accepted alternatives without being told which expression the exercise targets. The live grader sees the target and accepts natural paraphrases unless the visible cue requires a particular form.

In `recall-shadow-v3`, the binary fit question uses `gpt-6-luna` on OpenAI Decisions (`OPENAI_API_KEY`). The four-way question uses `liquid/d1-ultra` on OpenRouter (`OPENROUTER_API_KEY`) to distinguish fit, typo, cue mismatch and another miss. Each background call gets the cue, accepted forms and submission. On new clozes the cue includes the short hint, the sentence and any translation seen before submission. The foreground tutor gets the same cue. A scheduled call with a missing key records an error for that arm. Starting without an OpenAI key selects the offline tutor, which skips shadow calls. The feedback tutor grades the submission independently. To stop future shadow calls, set `JOURNAL_TYPED_RECALL_SHADOW=0` in the journal’s `.env` and restart.

**Lookup latency** groups measured reader requests by route. Choose a route under **Stage timings** to compare the count, median and p90 for **Dictionary** (segmentation and local entry lookup), **Catalog load**, **Decision** and **Context**. Historical selector timings appear separately when present. Catalog time includes reading the journal overlay and fetching the exact spelling’s menu from the active word catalog. A decision that defers to Explain in context contributes to both call stages and their sum. The median averages the middle two samples for an even count. The p90 is the observed sample at the 90th percentile by nearest rank. Each stage counts only requests that measured it.

**Server reply** covers request handling through the answer, including the decision ledger write. **Gesture to answer** measures from activation in the reader to a browser paint opportunity with the answer still visible. Dismissed answers and missing browser receipts still contribute their server measurements. Expand **Slowest lookups by server time** to inspect up to ten requests from the whole period or open their action traces. Any measured lookup in the action ledger also opens its stage breakdown. OpenRouter can report the upstream provider and its generation time, measured from dispatch to the end of the upstream response body. Where available, compare that duration with the full model call to see how much time fell outside the upstream request. [OpenRouter chat completion metadata](https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion)

Select an action, a model call, or **View action trace** under a slow lookup to expand the complete trace beneath that item. Select the same item to close it, or select another to switch traces. The trace includes calls that started after the selected period and highlights the call you selected. **Server reply** marks the end of foreground handling. For streaming chat this is the end of the turn, after the text deltas. Background workers can start during the request or after the reply. Each tool step identifies its enclosing run and, when recorded, the model attempt that requested it. Follow the next attempt to see which tool results it used. **Model calls** lists the newest 250 calls in the window.

**Under way** means the action or a step is still open, or a selected card is waiting for another attempt. **Finished in** gives the time from the start through the last recorded event, including background work. A successful retry counts as success. An interrupted trace shows only the time recorded before the interruption. **Result unknown** means the record is too limited to confirm completion. Reopen a trace to see later work.

Practice lookup traces identify the card and its visible text. Tutor and Talk lookup traces identify the message and show its text. Talk traces also identify the conversation. A lookup trace shows the tapped character or selected text and the **Lex match** beside the route and timings. Offsets use UTF-16 units within the named blocks, with an exclusive end. The match identifies agreement or disagreement between the two segmentation directions on a tap, or an exact selection. On the decision call, **Sense options** maps each offered option to its catalog sense ID when available and shows the wording the model received, including reading, gloss and any notes. A single card has Yes and No options. A menu includes **None fits**.

Open **Context sent** on a decision or contextual lookup call to read its passage with the focus highlighted. For a decision, the disclosure names the recorded window and format and shows the inline `**` markers around the matched word or selection. For a contextual call, it shows the full passage around the original gesture and any suggested span. **Check in context** shows the contextual call directly. Each trace excerpt keeps up to 512 UTF-16 units per field (before, focus, after and suggested span). An ellipsis marks each cut. Earlier traces show the fields they recorded.

**Model calls** lists retries and tool-loop turns individually. Provider-reported OpenRouter charges appear as **reported**. For the journal’s standard OpenAI models, **estimated** uses the returned token counts and a dated list-price snapshot, including cached input and, for Terra, Sol and Luna, cache-write retention and the long-context rate. Reasoning tokens are included in output. Open the call’s accounting details for the basis of an estimate. An unpriced call contributes to frequency and the unknown count. A local lookup can show zero model spend and still lead to a later job to update the word catalog. OpenAI estimates use the default global Standard tier. The binary recall Decisions estimate charges for input and cache usage with zero output charge. Cache writes use the default retention unless the response reports a 12-hour write. [Terra rates](https://developers.openai.com/api/docs/models/gpt-6.1-terra) · [Luna rates](https://developers.openai.com/api/docs/models/gpt-6-luna) · [Sol rates](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [Mini rates](https://developers.openai.com/api/docs/models/gpt-5.4-mini) · [Nano rates](https://developers.openai.com/api/docs/models/gpt-5.4-nano)

The activity tables live in the journal’s SQLite database and travel with its backups. They retain timings, operation names and IDs, relationships, outcomes, accounting and the reader lookup inputs described above. Full prompts, provider responses, tool arguments and tool results stay out of the activity ledger. For earlier reader decisions, use the lookup export below.

## Lookup dogfood and decision ledger

In Read, tap a Han character for a quick lookup. Escape, ×, or another tap on the underlined text closes it. Tapping a different word opens its lookup directly. Selecting a span opens Save, Ask and **Look up**. Only Look up requests a definition for that selection.

In Practice, tap a Han character or select text within a card part and choose **Look up**. The same popover offers **Check in context** on a quick answer and **Something seems off** on a contextual answer. Choices still submit answers. On a refresh card, tap any word around the highlighted expression. Close the popover to resume the card. After **Let me check** or **Refresh my memory**, the highlight opens for lookup too. Other exercises allow lookups before the answer on parts that omit the expected answer and its accepted forms. A choice card that asks for the English meaning keeps its cue closed to lookup until then.

In Talk messages and tutor sidebar replies, tap a Han character or focus **Look up** and use the arrow keys to choose a character. Press Enter to open its lookup. Talk also offers **Quote message** and margin notes.

To try the whole flow offline, open **Practice** in a fresh fixture and tap 这 in the opening cloze 我＿＿在这儿等人。 Choose **Check in context**, then **Something seems off**. The button reads **Flagged as off** once the journal records the feedback. These two glosses for 这儿 are scripted fixture examples. In **Model activity**, open the practice lookup to inspect its gesture and context. The cloze stays open for your answer. Choose **Show me** and tap the revealed 只是 for another offline example.

The journal defaults to v1. Its segmentation lexicon covers 30,000 spellings, of which 29,490 have senses in the word catalog. To segment taps, the reader uses both the segmentation lexicon and catalog spellings, including active learned spellings in this journal. The reader queries the base catalog by exact spelling in menu order, then considers the journal's learned senses. A spelling in the segmentation lexicon can establish a span even when it has no card. In that case the span goes directly to Explain in context.

For a tap, the reader proposes a span when forward and backward segmentation agree. A deliberate selection supplies its exact characters. With `OPENROUTER_API_KEY`, one OpenRouter `liquid/d1-ultra` decision checks the proposed card using the sentence containing the matched span, with that occurrence marked inline, for example `**报刊亭**`. If a sentence break falls inside the span, the decision uses the full passage. A single catalog sense needs P(yes) ≥ 0.85. Seed mode also checks a clear CC-CEDICT gloss for a spelling with no catalog sense. A menu offers every catalog sense and **None fits**. A winning sense needs probability ≥ 0.85. The standalone diagnostic unit question uses the same model, provider and cutoff in the evaluation harness.

With `OPENAI_API_KEY`, [Explain in context](#switch-contextual-lookups-or-casual-chat) receives the full passage and original gesture to explain a lookup that has no candidate, defers, or encounters a decision error. A missing OpenRouter key also sends the lookup directly to this stage. A candidate lookup is unavailable if neither stage can answer. `JOURNAL_DEMO=1` disables both models and retains the built-in passage examples.

From the journal directory, a separate fixture server can load provider keys explicitly:

```sh
JOURNAL_PROFILE=fixture JOURNAL_PORT=4386 node --env-file=/path/to/keys.env src/server/server.ts
```

**Check in context** asks the stronger model to revisit a quick answer. On a tap, the model can move the underline to a better expression containing the tapped character. Save and Ask follow the visible underline. A deliberate selection keeps its exact span. **Something seems off** flags a contextual answer. The ledger records the request for a second look, any difference in span, pronunciation or gloss text, and explicit feedback separately. A change in wording alone can have the same meaning.

Each completed lookup is recorded before the server responds, including answers the learner may dismiss before they arrive. Read decisions keep their original document and block IDs. Practice decisions record the card ID and part. Tutor and Talk decisions record the message ID, plus the thread ID for Talk. All three preserve the displayed text for rechecks. The record includes UTC times, the original gesture, the exact text sent for lookup, UTF-16 offsets, the returned range and answer, the release ID and manifest SHA-256 in `evidence.release`, hashes of the segmentation lexicon (or CC-CEDICT file in seed mode) and the word catalog snapshot, the ordered candidate IDs and labels, generated reading and sense revisions, selected sense, and routing steps. Model steps include provider, model, prompt hash, elapsed time, outcome and available usage. A flag is a separate, timestamped record linked to the original decision. Repeated feedback preserves the first timestamp.

Reader policy 5 uses the 0.85 cutoff. Policy 4 used 0.90 with the same presentation. In both versions, each `decision` in `evidence.calls` records the `effectiveWindow` and `effectiveFormat` used after any fallback, alongside its source, question type, options, probabilities, selected option and threshold. Live decisions under policy 3 used paragraph context and separate before, focus and after fields. For a singleton, inspect the `yes` probability even when the decision defers. For a menu, match each probability key to its offered sense ID. An accepted catalog card carries `acceptedSenseId`. An error records a short reason and null probabilities. The live policy sets the presentation, model, threshold and timeout. [Reader decision policy](src/reading/reader-decision.ts)

Export one JSON object per decision from the fixture with the command below. Set `JOURNAL_PROFILE=live` in the primary checkout or `JOURNAL_DB` for a custom journal. The export joins feedback onto its decision. A null feedback field means the learner gave no explicit judgment. Use `startedAt` or `completedAt` to order records. Second looks carry `previousDecisionId` and completed comparisons carry `revision`.

```sh
npm run --silent journal:lookups > .local/lookup-decisions.jsonl
```

### Compare reader decisions with context answers and catalog growth

Run the report on an existing fixture or a private copy that includes its matching `*.lookups/` and `*.catalog.json`. The command only reads the recorded evidence. A SQLite-only copy lacks the lookup history. Set `JOURNAL_DB` to use a snapshot at a different path.

```sh
npm run --silent journal:decision-outcomes
JOURNAL_PROFILE=copy npm run --silent journal:decision-outcomes -- --samples 0
```

The headline counts below-threshold decisions for which Explain in context answered and growth linked the exact sense ID d1-ultra selected. The percentage uses only decisions with comparable growth. Any recorded context model qualifies. The report breaks down those decisions by answering model and excludes answers with no recorded model. Each policy and question type has its own counts and winning-probability bands. For example, an older below-threshold match in `[0.85, 0.90)` clears the policy 5 cutoff. A confident rejection means the winning `no` or `none-fits` probability reached that call's recorded threshold.

Growth can also link a different sense, add a sense, or keep the answer with the passage. An accepted card normally has no stronger-model comparison answer. If the learner checked again, the report pairs the latest unflagged successful answer with the original menu, counting the fast decision once. An eligible context answer awaiting a receipt in the copied catalog appears as pending. Seed and pre-release lookups, CC-CEDICT cards, flagged answers and missing evidence are outside the comparable count. Each category shows up to three private lookup samples. Use `--samples 0` for counts you can share.

### Review borderline reader accepts

From the repository root, review the fixture with
`npm run --silent journal:decision-outcomes -- --band 0.85-0.90`.
This lists every recorded accept with winning probability at least 0.85
and below 0.90. The command refuses the live journal, writes nothing and
makes no model calls. Keep the detailed output private.

For real evidence, the operator should stop the server and all other journal
writers before copying. Keep them stopped until both copies finish.
`journal:copy-live` copies SQLite alone. This report needs only the matching
lookup directory (including wrong flags) and catalog from the same stop.
On the Mac mini, run this in the primary checkout's Journal directory to
make a fresh private copy outside the checkout.

```sh
review_db=$(
  set -e
  umask 077
  journal_dir="${JOURNAL_HOME:-$HOME/Library/Application Support/Mandarin Journal}"
  review_dir=$(mktemp -d "$HOME/mandarin-review.XXXXXXXX")
  cp -R "$journal_dir/live.sqlite.lookups" "$review_dir/review.sqlite.lookups"
  cp "$journal_dir/live.sqlite.catalog.json" "$review_dir/review.sqlite.catalog.json"
  echo "$review_dir/review.sqlite"
)
```

After both copies succeed, resume normal use. In the same shell, use
`review_db` as the shared filename prefix. No SQLite file is needed.
Start with counts, then drop `--counts-only` for the passages and answers.

```sh
JOURNAL_DB="$review_db" npm run --silent journal:decision-outcomes -- --band 0.85-0.90 --counts-only
JOURNAL_DB="$review_db" npm run --silent journal:decision-outcomes -- --band 0.85-0.90
JOURNAL_DB="$review_db" npm run --silent journal:decision-outcomes -- --band 0.85-0.90 --since 2026-12-01
```

For later batches, take a fresh copy and set `--since YYYY-MM-DD` to the
first UTC date to include. This filters by the original lookup's completion
time. A later recheck of an older accept won't bring it into the batch.
Rechecked accepts come first, newest first within each group. The brackets
【】 mark the gesture. Span changes compare each answer with the accepted
answer, which can already cover more than the tapped character.

The headline counts each accept once. Growth counts cover **every recheck**
including flagged retries, so one lookup can contribute several results.
**Context answers** counts only answered rechecks with a recorded model.
Use the [decision report](#compare-reader-decisions-with-context-answers-and-catalog-growth)
for the subset eligible as cutoff evidence.
A failed or flagged check can leave an occurrence receipt without a growth
judgment. Missing receipts and missing catalogs provide no evidence of
agreement. Read the answers together before judging the cutoff. A different
span, wording or linked sense alone doesn't establish a mistake.

### Review the English in encountered glosses

From the journal directory, use the fixture or a private copy with matching
`*.lookups/` and `*.catalog.json` sidecars. A SQLite-only copy lacks this
history. Set `JOURNAL_DB` for a custom snapshot. The live journal is refused.

```sh
npm run journal:glosses
JOURNAL_PROFILE=copy npm run journal:glosses -- --limit 10
JOURNAL_PROFILE=copy npm run journal:glosses -- --api --limit 10
```

By default the command gathers pending senses without calling a model. Ask
Codex to review the private `<journal>.glosses.json` file using its instructions.
Edit only each pending `verdict`. Use `"ok"` for natural English,
`{"reason":"Literal translation","rewrite":"be broke"}` for a flag, or
`null` to defer. Rerun to validate edits and print all current flags.
`--out FILE` selects a different report and cache. Reuse that path for the
same journal and run one reviewer at a time.

`--api` sends only the sense ID and English gloss of each unreviewed entry
to the reader’s strong model using `OPENAI_API_KEY`. Each batch saves its
verdicts. The report file and printed flags keep the Chinese forms and pinyin.
`--limit N` caps new work in either mode. **Met** counts distinct selected,
offered and growth-linked IDs with a gloss in the active release or learned
catalog. Unresolved IDs count separately. **Checked** and **flagged** include
cached verdicts for the same ID and exact gloss. A fresh fixture’s authored
lookups have no sense IDs. No command here applies rewrites.

### Select, install or roll back a language release

Set `JOURNAL_LANGUAGE_RELEASE` in the journal directory’s ignored `.env` and restart the server. The startup line, **Reader dictionary**, and **Model activity** identify the active release.

| Setting | On restart |
| --- | --- |
| Unset | Open v1, pinned as `default` in the [release index](language-assets/releases/index.json). |
| A release ID such as `v1` | Open that release’s fetched SQLite files from `language-assets/.cache/<id>/releases/<id>/`. |
| `latest` | Open the release index’s `latest` pin, currently v1. |
| `seed` | Use the seed version of the word catalog (8 headwords, 14 senses) and the [bundled CC-CEDICT excerpt](lookup-experiment/reader-dictionary.sample.u8). Set `LOOKUP_DICTIONARY` to use a full extracted CC-CEDICT v1 file in this mode. |

The reader verifies the cached SQLite files against the tracked manifest before opening them read-only. It reads the small per-release registry state and any replacement, split, merge or retirement rows from Git. A missing or damaged database stops startup and prints the fetch command. Explicit seed mode uses the bundled seed data and works without a fetched cache. [Fetch and repair a release](#fetch-the-language-assets)

**Before the first switch on a real journal**, stop the server and take a matching copy of the SQLite database, its `*.catalog.json` sidecar and its `*.lookups/` and `*.attachments/` directories if present. For example, in the primary checkout on the Mac mini, run the following from the journal directory. It also preserves any SQLite WAL files after shutdown. Keep this backup private.

```sh
(
  set -e
  journal_dir="${JOURNAL_HOME:-$HOME/Library/Application Support/Mandarin Journal}"
  backup_dir=$(mktemp -d "$journal_dir/before-language-release.XXXXXXXX")
  for file in "$journal_dir/live.sqlite" "$journal_dir/live.sqlite-wal" "$journal_dir/live.sqlite-shm" \
    "$journal_dir/live.sqlite.catalog.json" "$journal_dir/live.sqlite.lookups" \
    "$journal_dir/live.sqlite.attachments"; do
    if [ -e "$file" ]; then cp -pR "$file" "$backup_dir/"; fi
  done
  echo "Backup saved to $backup_dir"
)
```

**Roll back.** Keep this version of the journal installed. Set `JOURNAL_LANGUAGE_RELEASE=seed`, restart and check for `language release seed` in the startup log. Leave the journal files in place. Learned entries retain their own spellings, pronunciation, sense IDs and labels. Receipts linked to a generated-only base sense keep their original ID and release. The change ledger shows that the sense is unavailable in seed mode. Selecting its release again makes the base card available. For a retired, replaced, merged or split ID, inspect the original ID and its transition in the change ledger. Successors receive no support from that receipt.

The active release opens the sidecar without converting it. Growth publishes the next complete sidecar by rename and preserves its previous version as `*.catalog.json.bak`. A later SQLite overlay migration would need to preserve learned IDs, spelling restrictions, release-qualified receipts, flags, supersession and the original decision/candidate records. Keep the journal’s learned layer separate from each immutable base.

### Measure reader startup and lookup

From the journal directory, fetch v1 and run `node lookup-experiment/measure-language-release.ts`. The benchmark opens an empty journal 60 times per mode after five warmups, then runs 3,121 Han taps from 76 passages with both model stages disabled. On Apple Silicon with Node 26.13.0 and a warm filesystem cache, the nearest-rank p95 times were as follows.

| Operation | Seed | v1 | Extra time for v1 |
| --- | ---: | ---: | ---: |
| Open release, catalog snapshot and reader | 0.207 ms | 8.202 ms | +7.995 ms |
| Local lookup per tap | 0.015 ms | 0.322 ms | +0.307 ms |

A separate run timed process launch through the fixture server’s release log. Over 40 fresh Node processes per mode after five warmups each, p95 was 212.75 ms for seed and 219.84 ms for v1 (+7.08 ms).

<a id="inspect-the-growing-dictionary"></a>

### Inspect the growing word catalog

Open `/operator/dictionary` to see the active release, search base and learned senses, or inspect the newest 50 matching decisions in the change ledger. Model activity shows base and learned counts. A lookup trace links to its decision. For the default fixture, visit [Reader dictionary](http://127.0.0.1:4320/operator/dictionary).

For terminal access, run these commands from the journal directory. The first shows the available readings and senses for a spelling. An empty search previews up to 50 readings. The second shows lookup decisions in completion order, their catalog outcomes and reasons. Add `--json` for IDs and structured evidence. Both commands use the same journal selection as `journal:lookups`.

```sh
npm run --silent journal:dictionary -- 还
npm run --silent journal:dictionary -- --changes
npm run --silent journal:dictionary -- --changes --json 泡沫
```

After serving a lookup, the journal processes its decision in the background. A model-checked catalog match links the occurrence to its existing sense and supplies contextual support for that sense. For an unclassified answer the model can link it to an existing sense, add a reusable sense, or keep the explanation with that passage. This also applies to expressions the reader cannot match locally. Raw CC-CEDICT glosses require this judgment before becoming catalog content. The ledger supplies outstanding work when the journal restarts, including earlier lookups without catalog receipts. With an OpenAI key, the background judge receives the passage, focus, answer, and candidate senses. Work that requires a model stays pending offline. Flagging a contextual answer withdraws its support for learned material. A contextual recheck supersedes the earlier occurrence’s support until the recheck is flagged. A sense with other contextual evidence stays available. Historical unchecked reminders supply a lookup link without independent support for the meaning. Word catalog growth is independent of the learner’s practice record and priority.

Keep both the private decision directory (for example, `.local/fixture.sqlite.lookups/`) and the learned catalog (`.local/fixture.sqlite.catalog.json`) when preserving a journal’s lookup history. Stop the journal before copying these files together. SQLite snapshots and copy-live cover the journal database alone.

## Bring in hosted history

Vocabulary from the retired [study app](https://github.com/swimj/chinese-study-app/tree/hosted-study-final) can seed the journal's targets: each word's form,
gloss, schedule, production-recall counts and latest wrong answers. Hosted
answers are mostly single-word recall. The tutor can weigh them alongside
journal encounters. Raw attempts stay in the hosted database.

1. To export from a preserved study database, use the [read-only exporter](hosted-export.cjs)
   on a private machine. Set `EXPORT_DB` to the database path and `EXPORT_LEARNER`
   to the learner ID (defaults to the dogfood learner). From the Journal directory run
   `mkdir -p .local && node hosted-export.cjs > .local/hosted-export.json`.

2. Import into a copy first: `npm run journal:import-hosted -- .local/hosted-export.json --copy`,
   then `npm run journal:priority -- --copy` to inspect the target evidence. Importing again
   refreshes the summaries and keeps everything else.
3. From the primary checkout, `--live` imports into the live journal. Take
   `npm run journal:backup` first.

The export and copies are personal data: keep them in `.local/` and delete them
when done. `npm run journal:priority` reads the fixture, `--copy` or `--live`
without opening the journal for work.

## Restore the live journal

1. Stop the live server.
2. In the journal home, preserve the current database and any WAL sidecars
   together. Moving them also clears the live paths for the restored snapshot.

   ```sh
   saved_dir=$(mktemp -d "./before-restore.XXXXXXXX")
   for file in live.sqlite live.sqlite-wal live.sqlite-shm; do
     if [ -e "$file" ]; then mv "$file" "$saved_dir/"; fi
   done
   ```

3. Copy the chosen backup into place with
   `cp backups/live-<time>.sqlite live.sqlite`. Keep `live.sqlite.attachments/`
   beside the database. When recovering files from a full backup, restore its
   attachment directory alongside the database.
4. Run `npm run start:live` and check what you see.

## Not covered yet

- Backups stay on this Mac. Copy the journal home to another disk or cloud
  folder if losing the machine matters.
- This runbook covers local use. For multiple learners see the [hosted Journal](hosted/RUNBOOK.md) and [recovery limitations](hosted/RECOVERY.md).
- `demo.sqlite` in the journal home came from the earlier setup. No profile
  uses it any more.
