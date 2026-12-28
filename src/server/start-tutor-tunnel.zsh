#!/bin/zsh
set -eu
unsetopt XTRACE VERBOSE

cd -- "${0:A:h:h:h}"
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/mandarin-journal"
credentials="$config_dir/tutor-tunnel.credentials"
hosted="$config_dir/tutor-hosted.credentials"
mode=${1:-}

read_hidden() {
  local label="$1"
  while true; do
    printf '%s: ' "$label" >&$prompt_fd
    if ! IFS= read -rs REPLY <&$input_fd; then
      print -u $prompt_fd "\nInput ended while reading $label. Run the command again to retry."
      return 1
    fi
    print -u $prompt_fd
    [[ -n $REPLY ]] && return 0
    print -u $prompt_fd "Nothing entered for $label. Paste it and press Return, or press Ctrl-C to cancel."
  done
}

prompt_credentials() {
  local input_fd=0 prompt_fd=2 REPLY
  if [[ ! -t 0 || ! -t 2 ]]; then
    if ! { exec {prompt_fd}<>/dev/tty; } 2>/dev/null; then
      print -u2 'This session has no interactive terminal. Open a terminal on the Mini or connect with ssh -t and try again.'
      return 1
    fi
    input_fd=$prompt_fd
  fi
  print -u $prompt_fd 'Input is hidden, including while pasting. Press Return after each value.'
  if [[ $mode == --configure-hosted ]]; then
    read_hidden 'Exact Journal HTTPS origin (no trailing slash)'
    journal_origin=$REPLY
    read_hidden 'Journal connection token'
    journal_token=$REPLY
  else
    read_hidden 'Tunnel ID'
    tunnel_id=$REPLY
    read_hidden 'Tunnel runtime key'
    runtime_key=$REPLY
  fi
  if [[ $input_fd != 0 ]]; then exec {prompt_fd}>&-; fi
}

if [[ $mode == --configure || $mode == --configure-hosted ]]; then
  prompt_credentials
  umask 077
  mkdir -p -- "$config_dir"
  temporary=$(mktemp "$config_dir/.tutor-tunnel.XXXXXXXX")
  trap 'rm -f -- "$temporary"' EXIT
  if [[ $mode == --configure-hosted ]]; then
    builtin printf '%s\n' "$journal_origin" "$journal_token" > "$temporary"
    node src/tutor/tutor-mcp.ts --check-hosted "$temporary"
    mv -f -- "$temporary" "$hosted"
    print "Saved Journal connection for the next --hosted start."
  else
    builtin printf '%s\n' "$tunnel_id" "$runtime_key" > "$temporary"
    mv -f -- "$temporary" "$credentials"
    print "Saved tunnel credentials to $credentials for the next live start."
  fi
  exit 0
fi

case "$mode" in
  --hosted|--configured)
    if [[ ! -e $credentials ]]; then
      print -u2 'ChatGPT tunnel not configured. Run npm run journal:configure-tunnel to enable it.'
      if [[ $mode == --hosted ]]; then exit 1; fi
      exit 0
    fi
    zmodload zsh/stat
    if [[ ! -f $credentials || -L $credentials || ! -O $credentials ]] ||
        (( $(zstat +mode -- "$credentials") & 8#77 )); then
      print -u2 'Tunnel credentials must be an owner-only regular file. Run npm run journal:configure-tunnel again.'
      exit 1
    fi
    if ! { IFS= read -r tunnel_id && IFS= read -r runtime_key; } < "$credentials" ||
        [[ -z $tunnel_id || -z $runtime_key ]]; then
      print -u2 'Incomplete tunnel credentials. Run npm run journal:configure-tunnel again.'
      exit 1
    fi
    ;;
  '') ;;
  *) print -u2 'Use --configure, --configure-hosted, --configured or --hosted.'; exit 1 ;;
esac

client_bin="${JOURNAL_TUNNEL_CLIENT_BIN:-tunnel-client}"
if ! tunnel_client=$(whence -p -- "$client_bin"); then
  if [[ -z ${JOURNAL_TUNNEL_CLIENT_BIN:-} && -x $HOME/.local/bin/tunnel-client ]]; then
    tunnel_client="$HOME/.local/bin/tunnel-client"
  else
    print -u2 'Put tunnel-client on PATH or set JOURNAL_TUNNEL_CLIENT_BIN to its executable path.'
    exit 1
  fi
fi
if ! whence -p node >/dev/null; then
  print -u2 'Put Node on PATH before starting the journal tutor tunnel.'
  exit 1
fi

if [[ $mode == --hosted ]]; then
  node src/tutor/tutor-mcp.ts --check-hosted
  adapter='node src/tutor/tutor-mcp.ts --hosted'
  print -u2 'Journal tutor target is the configured hosted Journal.'
else
  default_port=4320
  if [[ $mode == --configured ]]; then default_port=4317; fi
  export JOURNAL_PORT="${JOURNAL_PORT:-$default_port}"
  if [[ $JOURNAL_PORT != <1-65535> ]]; then
    print -u2 'JOURNAL_PORT must be a port number between 1 and 65535.'
    exit 1
  fi
  adapter="JOURNAL_PORT=$JOURNAL_PORT node src/tutor/tutor-mcp.ts"
  print -u2 "Journal tutor target is http://127.0.0.1:$JOURNAL_PORT."
  if [[ $mode != --configured ]]; then
    print -u2 "Check the running journal's startup line."
    prompt_credentials
  fi
fi

health_args=(--health.listen-addr 127.0.0.1:0)
if [[ -n ${2:-} ]]; then
  health_args+=(--health.url-file "$2")
  # The paired launcher reports connection changes from this health endpoint.
  # Keep setup errors above visible and silence the client's polling logs.
  exec >/dev/null 2>&1
fi
export CONTROL_PLANE_TUNNEL_ID="$tunnel_id" CONTROL_PLANE_API_KEY="$runtime_key"
exec "$tunnel_client" run \
  --mcp.command "command=/usr/bin/env -u CONTROL_PLANE_TUNNEL_ID -u CONTROL_PLANE_API_KEY $adapter" \
  "${health_args[@]}"
