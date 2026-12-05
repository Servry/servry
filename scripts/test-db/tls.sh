#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Creates a throwaway certificate authority and a server certificate for localhost in directory $1.
# Used by postgres.sh and mysql.sh; nothing is downloaded.
set -euo pipefail
dir=$1
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=Servry test CA' \
  -keyout "$dir/ca.key" -out "$dir/ca.pem" >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -subj '/CN=localhost' \
  -keyout "$dir/server.key" -out "$dir/server.csr" >/dev/null 2>&1
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\n' > "$dir/server.ext"
openssl x509 -req -in "$dir/server.csr" -CA "$dir/ca.pem" -CAkey "$dir/ca.key" -CAcreateserial -days 2 \
  -extfile "$dir/server.ext" -out "$dir/server.pem" >/dev/null 2>&1
chmod 600 "$dir/server.key" "$dir/ca.key"
