#!/usr/bin/env bash
# Run from spikes/mandarin-journal in a clean checkout. Preserve the four
# shared modules' relative paths. Neither Git metadata nor local state ships.
set -euo pipefail
out=${1:?Specify a new output directory}
[[ $(node -v) == v24.24.0 ]] || { echo 'Use Node 24.24.0' >&2; exit 1; }
python3 language-assets/tools/fetch_release.py v1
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
    public/*.{js,css,html} hosted/*.ts hosted/{storage,source,import}/*.ts \
    hosted/storage/bootstrap.sql hosted/storage/migrations/*.sql \
    lookup-experiment/{decision-provider.ts,decision-questions.ts,models.ts,reader-dictionary.sample.u8,sense-catalog.sample.json} \
    language-assets/releases/{index.json,seed/manifest.json,v1/{manifest.json,LICENSE.txt,NOTICE.md}} \
    language-assets/registry/{v1.json,transitions/seed-to-v1.jsonl} \
    language-assets/.cache/v1/releases/v1/{lex,catalog}.sqlite; do
  case "$file" in
    *.test.ts|*.d.ts|journal-cli.ts|server.ts|start-live.ts|hosted-import.ts|tutor-mcp.ts|pull-dev-notes.ts|compare-open.ts|admission-rerun.ts) continue ;;
  esac
  if [[ "$file" == */* ]]; then mkdir -p "$app/${file%/*}"; fi
  cp "$file" "$app/$file"
done
(
  cd "$app"
  npm ci --omit=dev --ignore-scripts --no-fund --no-audit
  ./node --input-type=module <<'JS'
import './journal.ts';
import './hosted/source/reader.ts';
import { openLanguageRelease } from './reader-language-release.ts';
import { createLookupService } from './reader-lookup-service.ts';
import { hostedRelease } from './hosted/config.ts';
for (const id of ['seed', hostedRelease.id]) {
  const release = openLanguageRelease(id);
  if (id === hostedRelease.id && release.identity.digest !== hostedRelease.digest)
    throw new Error('Unexpected hosted language manifest');
  if (!release.generated) createLookupService({ dictionaryPath: 'lookup-experiment/reader-dictionary.sample.u8' });
  release.close();
}
JS
)
