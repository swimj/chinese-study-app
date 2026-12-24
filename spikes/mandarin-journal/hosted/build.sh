#!/usr/bin/env bash
# Run from spikes/mandarin-journal in a clean checkout. Preserve the four
# shared modules' relative paths. Neither Git metadata nor local state ships.
set -euo pipefail
out=${1:?Specify a new output directory}
[[ $(node -v) == v24.24.0 ]] || { echo 'Use Node 24.24.0' >&2; exit 1; }
mkdir "$out"
mkdir -p "$out"/{scripts/lib,src/lib}
cp ../../scripts/lib/{cc-cedict,canonical-words}.ts "$out/scripts/lib/"
cp ../../src/lib/{align-vocabulary-pinyin.ts,pinyin-syllable.js} "$out/src/lib/"
printf '%s\n' '{"type":"module","private":true}' > "$out/package.json"

app="$out/spikes/mandarin-journal"
mkdir -p "$app"
cp "$(node -p process.execPath)" "$app/node"
cp hosted/deploy/{Caddyfile,journal@.service,worker-network.conf} "$app/"
for file in package.json package-lock.json *.ts media/*.ts situations/*.ts \
    public/*.{js,css,html} hosted/*.ts hosted/storage/*.ts \
    lookup-experiment/{decision-provider.ts,decision-questions.ts,models.ts,reader-dictionary.sample.u8,sense-catalog.sample.json} \
    language-assets/releases/{index.json,seed/manifest.json,v1/{manifest.json,LICENSE.txt,NOTICE.md}} \
    language-assets/registry/{v1.json,transitions/seed-to-v1.jsonl}; do
  case "$file" in
    hosted/operator.ts|hosted/language-import.ts|reader-language-release.ts|reader-gloss-report.ts) continue ;;
    *.test.ts|*.d.ts|journal-cli.ts|server.ts|start-live.ts|hosted-import.ts|tutor-mcp.ts|pull-dev-notes.ts|compare-open.ts|admission-rerun.ts) continue ;;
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
import './journal.ts';
import './application.ts';
import './hosted/worker.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { hostedManifest } from './hosted/language.ts';
hostedManifest();
createLookupService({ dictionaryPath: 'lookup-experiment/reader-dictionary.sample.u8' });
JS
)
