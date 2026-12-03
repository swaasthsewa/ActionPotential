#!/usr/bin/env bash
# Runs on a developer machine (decision "Deploy path to AWS", option A). Needs docker (buildx), aws CLI v2, jq and credentials
# for the actionpotential-deployer role (or an administrator). Usage:
#   scripts/deploy/push-and-deploy.sh <instance-id> [image-tag]
# Set SKIP_BUILD=1 to skip the image build and deploy an existing tag already in ECR (the image tag argument is then required).
# Reads AWS_REGION (default ap-south-1) and AWS_ACCOUNT_ID (default: from `aws sts get-caller-identity`).
# DEPLOY_WAIT_SECONDS (default 960: the 900-second SSM timeout plus a minute) bounds the wait for the result (CR2-R41.1, CR-O02);
# past it the script stops with exit code 2 and says where the host keeps the log. The command itself is not cancelled.
# DEPLOY_POLL_SECONDS (default 5) is the pause between two status reads.
set -euo pipefail
INSTANCE_ID="${1:?instance id required (stack output InstanceId)}"
if [ "${SKIP_BUILD:-}" = 1 ]; then TAG="${2:?SKIP_BUILD=1 needs the image tag as the second argument}"; else TAG="${2:-$(git rev-parse --short=12 HEAD)}"; fi
REGION="${AWS_REGION:-ap-south-1}"
WAIT_SECONDS="${DEPLOY_WAIT_SECONDS:-960}"
case "$WAIT_SECONDS" in ''|*[!0-9]*) echo "DEPLOY_WAIT_SECONDS must be a whole number of seconds" >&2; exit 1 ;; esac
POLL_SECONDS="${DEPLOY_POLL_SECONDS:-5}"
case "$POLL_SECONDS" in ''|*[!0-9]*|0) echo "DEPLOY_POLL_SECONDS must be a whole number of seconds, at least 1" >&2; exit 1 ;; esac
ACCOUNT="${AWS_ACCOUNT_ID:-$(aws sts get-caller-identity --query Account --output text)}"
REGISTRY="$ACCOUNT.dkr.ecr.$REGION.amazonaws.com"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"
if [ "${SKIP_BUILD:-}" != 1 ]; then
  for target in web worker scheduler; do
    docker buildx build --platform linux/arm64 --target "$target" -t "$REGISTRY/actionpotential/$target:$TAG" --push .
  done
fi

b64() { base64 < "$1" | tr -d '\n'; }
# The host needs no source: the compose file, Caddyfile and scripts travel inside the command (well under the 97 KB limit).
COMMANDS=$(jq -n \
  --arg compose "$(b64 docker-compose.yml)" --arg caddy "$(b64 Caddyfile)" \
  --arg load "$(b64 scripts/deploy/load-env.sh)" --arg deploy "$(b64 scripts/deploy/deploy.sh)" \
  --arg registry "$REGISTRY" --arg tag "$TAG" \
  '[ "set -euo pipefail", "mkdir -p /opt/actionpotential && cd /opt/actionpotential",
     "echo \($compose) | base64 -d > docker-compose.yml",
     "echo \($caddy) | base64 -d > Caddyfile",
     "echo \($load) | base64 -d > load-env.sh",
     "echo \($deploy) | base64 -d > deploy.sh",
     "chmod 755 load-env.sh deploy.sh",
     "./deploy.sh \($registry) \($tag)" ]')

CMD_ID=$(aws ssm send-command --region "$REGION" --instance-ids "$INSTANCE_ID" \
  --document-name AWS-RunShellScript --comment "deploy $TAG" --timeout-seconds 900 \
  --parameters "{\"commands\":$COMMANDS}" --query 'Command.CommandId' --output text)
echo "SSM command $CMD_ID sent for tag $TAG"

DEADLINE=$((SECONDS + WAIT_SECONDS))
while :; do
  STATUS=$(aws ssm get-command-invocation --region "$REGION" --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --query Status --output text 2>/dev/null || echo Pending)
  case "$STATUS" in
    Success) break ;;
    Failed|Cancelled|TimedOut|Cancelling)
      echo "deploy $STATUS" >&2
      for field in StandardOutputContent StandardErrorContent; do
        echo "--- last 80 lines of $field ---" >&2
        aws ssm get-command-invocation --region "$REGION" --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --query "$field" --output text | tail -n 80 >&2
      done
      echo "Full output is in /opt/actionpotential/deploy.log on the host." >&2
      exit 1 ;;
  esac
  if [ "$SECONDS" -ge "$DEADLINE" ]; then
    echo "deploy: no result after ${WAIT_SECONDS} seconds (last status: $STATUS). The command may still be running on the host;" >&2
    echo "check it with: aws ssm get-command-invocation --region $REGION --command-id $CMD_ID --instance-id $INSTANCE_ID" >&2
    echo "Full output is in /opt/actionpotential/deploy.log on the host." >&2
    exit 2
  fi
  sleep "$POLL_SECONDS"
done
aws ssm get-command-invocation --region "$REGION" --command-id "$CMD_ID" --instance-id "$INSTANCE_ID" --query StandardOutputContent --output text
