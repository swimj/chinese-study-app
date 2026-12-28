# Set up the Mini for backups and updates

For a running Journal, use a private terminal, FileVault and a home folder
outside sync services. Copies contain every learner's data and are unencrypted.
Reuse the existing private settings and link if you already update here.

## Install once

Use the [official macOS installer for Node 24.24.0](https://nodejs.org/dist/v24.24.0/node-v24.24.0.pkg)
with npm. With [Homebrew](https://brew.sh/) on PATH, run
`brew install git python postgresql@17`.

Add this line at the end of `~/.zshrc` so new terminals find the pinned
Node and Railway CLI and Homebrew's gzip-enabled PostgreSQL 17 tools.

```sh
export PATH="$(brew --prefix postgresql@17)/bin:$HOME/.local/bin:/usr/local/bin:$PATH"
```

Open a new terminal. Check `node -v` is `v24.24.0`, then run
`npm install --global --prefix "$HOME/.local" --allow-scripts=@railway/cli @railway/cli@5.91.2`.
If npm reports a missing `node`, fix the Node install or PATH first.
From the repository root, verify Railway 5.91.2 and PostgreSQL
17.x, check gzip support and install the checkout's dependencies.

```sh
railway --version
python3 --version
git --version
pg_restore --version
pg_restore --exit-on-error -f /dev/null hosted/recovery/gzip.dump
npm ci
```

## Link one directory

Link only this private directory outside Git. Check the project and
environment against the Railway dashboard. Skip completed steps and keep
the registered [SSH key](https://docs.railway.com/cli/ssh) available to the SSH agent.

```sh
umask 077
mkdir -p ~/.config/mandarin-journal
cd ~/.config/mandarin-journal
chmod 700 .
export RAILWAY_NO_AUTO_UPDATE=1
railway login
railway ssh keys add
railway link
touch railway.json
chmod 600 railway.json
cd -
```

In a private editor, check or enter these fields in the JSON object in
`~/.config/mandarin-journal/railway.json`. Keep application credentials and
model settings on Railway. Backup needs only the first row.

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

## Preview an update

Wait for [Journal PostgreSQL](../.github/workflows/journal-postgres.yml)
on main to publish `ghcr.io/swimj/mandarin-journal-main`. Check the package,
source and full commit tag yourself before making it
[public](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility).
**That change cannot be undone.** The updater and the trial need anonymous
pulls. The workflow never contacts Railway.

In a **fresh terminal**, from the repository root, check without
changing Railway. Expect **No changes made** or **Already up to date**.
Fix any reported problem before the
[first backup and update](UPDATE.md#after-a-merge).

```sh
npm run update:hosted -- --preview
```
