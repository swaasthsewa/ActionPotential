#!/usr/bin/env bash
# Runs on the host. Writes /opt/actionpotential/.env (mode 600) from every parameter under /actionpotential/.
# The parameter name after the last slash becomes the variable name, for example /actionpotential/AUTH_SECRET -> AUTH_SECRET.
set -euo pipefail
APP_DIR="${APP_DIR:-/opt/actionpotential}"
REGION="${AWS_REGION:-ap-south-1}"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
umask 077
aws ssm get-parameters-by-path --region "$REGION" --path /actionpotential/ --with-decryption --recursive \
  --query 'Parameters[].[Name,Value]' --output json |
  jq -r '.[] | "\(.[0] | split("/") | last)=\(.[1])"' > "$tmp"
if ! grep -q '^DATABASE_MIGRATION_URL=' "$tmp"; then
  echo "load-env: DATABASE_MIGRATION_URL is missing from /actionpotential/; set the parameters first (docs/aws-setup.md)" >&2
  exit 1
fi
echo "AWS_REGION=$REGION" >> "$tmp"
install -m 600 "$tmp" "$APP_DIR/.env"
