#!/usr/bin/env bash
# Run from the Journal checkout. Never copy an existing directory recursively.
set -euo pipefail
out=${1:?Specify a new output directory}
[[ $(node -v) == v24.24.0 ]] || { echo 'Use Node 24.24.0' >&2; exit 1; }
python3 language-assets/tools/fetch_release.py v1
mkdir "$out"
mkdir -p "$out"/{hosted/{storage/migrations,public},language-assets/{releases/{seed,v1},registry/transitions,.cache/v1/releases/v1},lookup-experiment}
cp "$(node -p process.execPath)" "$out/node"
cp hosted/deploy/{package.json,package-lock.json,Caddyfile,journal@.service} "$out/"
cp import-reading.ts import-validation.ts article.ts reading.ts history-view.ts conversation-context.ts attachments.ts reader-match.ts reader-lookup-input.ts reader-language-release.ts "$out/"
cp hosted/{auth,download,capture,config,operator,reader,run-worker,stages,web,worker}.ts "$out/hosted/"
cp hosted/storage/{admin,url-import,captures,conversations,readings,replies,reply-worker,jobs,lookups,sessions,transaction}.ts hosted/storage/bootstrap.sql "$out/hosted/storage/"
cp hosted/storage/migrations/{001_capture,002_browser,003_lookup,004_import,005_board,006_recovery,007_conversations,008_replies,009_restore,010_dump,011_readings,012_url_import}.sql "$out/hosted/storage/migrations/"
cp hosted/public/{index.html,journal.js,journal.css} "$out/hosted/public/"
for file in lookup-experiment/sense-catalog.sample.json language-assets/{releases/{seed/manifest.json,v1/{manifest.json,LICENSE.txt,NOTICE.md}},registry/{v1.json,transitions/seed-to-v1.jsonl},.cache/v1/releases/v1/{lex,catalog}.sqlite}; do
  cp "$file" "$out/$file"
done
(
  cd "$out"
  npm ci --omit=dev --ignore-scripts --no-fund
  ./node --input-type=module -e "import {openLanguageRelease} from './reader-language-release.ts'; openLanguageRelease('v1').close()"
)
