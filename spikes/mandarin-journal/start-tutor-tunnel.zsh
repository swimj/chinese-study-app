#!/bin/zsh
set -eu
unsetopt XTRACE VERBOSE

cd -- "${0:A:h}"
export JOURNAL_PORT="${JOURNAL_PORT:-4320}"
if [[ $JOURNAL_PORT != <1-65535> ]]; then
  print -u2 'JOURNAL_PORT must be a port number between 1 and 65535.'
  exit 1
fi

if ! tunnel_client=$(whence -p -- "${JOURNAL_TUNNEL_CLIENT_BIN:-tunnel-client}"); then
  print -u2 'Put tunnel-client on PATH or set JOURNAL_TUNNEL_CLIENT_BIN to its executable path.'
  exit 1
fi
if ! whence -p node >/dev/null; then
  print -u2 'Put Node on PATH before starting the journal tutor tunnel.'
  exit 1
fi

print -u2 "Journal tutor target is http://127.0.0.1:$JOURNAL_PORT. Check the running journal's startup line."
if ! read -rs 'tunnel_id?Tunnel ID: ' </dev/tty || [[ -z $tunnel_id ]]; then
  print -u2 '\nEnter the tunnel ID in a local terminal.'
  exit 1
fi
print -u2
if ! read -rs 'runtime_key?Tunnel runtime key: ' </dev/tty || [[ -z $runtime_key ]]; then
  print -u2 '\nEnter the tunnel runtime key in a local terminal.'
  exit 1
fi
print -u2

export CONTROL_PLANE_TUNNEL_ID="$tunnel_id" CONTROL_PLANE_API_KEY="$runtime_key"
exec "$tunnel_client" run \
  --mcp.command "command=/usr/bin/env -u CONTROL_PLANE_TUNNEL_ID -u CONTROL_PLANE_API_KEY JOURNAL_PORT=$JOURNAL_PORT node tutor-mcp.ts" \
  --health.listen-addr 127.0.0.1:0
