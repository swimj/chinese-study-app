#!/bin/sh
# Disposable loopback-only certificate. Generate inside a private test directory.
set -eu
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost -days 1 -keyout - -out - > "$1"
# The unprivileged node user in the smoke container reads this bind mount.
chmod 644 "$1"
