#!/usr/bin/env bash
# Check the value used by both services before publishing the image.
set -euo pipefail
image=${1:?Specify a local image}
expected=${2:?Specify the full commit}
label=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
reported=$(docker run --rm --platform linux/amd64 --network none "$image" ./node --no-experimental-sqlite \
  --input-type=module -e "import { commit } from './hosted/status.ts'; console.log(commit)")
if [[ ! $expected =~ ^[0-9a-f]{40}$ || $label != "$expected" || $reported != "$expected" ]]; then
  echo 'The image label and Journal status must both match the full commit.' >&2
  exit 1
fi
