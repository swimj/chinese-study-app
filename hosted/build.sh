#!/usr/bin/env bash
# Run from the repository root. Neither Git metadata nor local state ships.
set -euo pipefail
app=${1:?Specify a new output directory}
[[ $(node -v) == v24.24.0 ]] || { echo 'Use Node 24.24.0' >&2; exit 1; }
mkdir "$app"
cp "$(node -p process.execPath)" "$app/node"
cp hosted/deploy/{Caddyfile,journal@.service,worker-network.conf} "$app/"
sources=()
while IFS= read -r -d '' file; do
  sources+=("$file")
done < <(find src -type f -name '*.ts' -print0)
for file in package.json package-lock.json "${sources[@]}" \
    public/*.{js,css,html} hosted/*.ts hosted/storage/*.ts \
    lookup-experiment/{decision-provider.ts,decision-questions.ts,models.ts,reader-dictionary.sample.u8,sense-catalog.sample.json} \
    language-assets/releases/{index.json,seed/manifest.json,v1/{manifest.json,LICENSE.txt,NOTICE.md}} \
    language-assets/registry/{v1.json,transitions/seed-to-v1.jsonl}; do
  case "$file" in
    hosted/invite-hosted-learner.ts|hosted/hosted-clerk-invite.ts|hosted/operator.ts|hosted/language-import.ts) continue ;;
    src/reading/reader-language-release.ts|src/reading/reader-gloss-report.ts) continue ;;
    *.test.ts|*.d.ts|src/tools/journal-cli.ts|src/server/server.ts|src/server/start-live.ts|src/tools/hosted-import.ts|src/tutor/tutor-mcp.ts|src/tools/pull-dev-notes.ts|src/tools/compare-open.ts|src/tools/admission-rerun.ts) continue ;;
  esac
  if [[ "$file" == */* ]]; then mkdir -p "$app/${file%/*}"; fi
  cp "$file" "$app/$file"
done
(
  cd "$app"
  npm ci --omit=dev --ignore-scripts --no-fund --no-audit
  # Use the same restricted runtime as web and worker. Any transitive
  # SQLite dependency must fail here, before the image can ship.
  ./node --no-experimental-sqlite --input-type=module <<'JS'
import './src/journal.ts';
import './src/server/application.ts';
import './hosted/worker.ts';
import { createLookupService } from './src/reading/reader-lookup-service.ts';
import { hostedManifest } from './hosted/language.ts';
hostedManifest();
createLookupService({ dictionaryPath: 'lookup-experiment/reader-dictionary.sample.u8' });
JS
)
