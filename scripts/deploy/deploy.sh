#!/usr/bin/env bash
# Runs on the host (sent through SSM by push-and-deploy.sh). Usage: deploy.sh <registry> <image-tag>
# Steps: load env from SSM, pull images, run migrations in a one-off web container, start, check /api/health, and put the
# previous images back if the check fails. Migrations are forward-only and are NOT rolled back.
set -euo pipefail
REGISTRY="${1:?registry required}"
TAG="${2:?image tag required}"
APP_DIR="${APP_DIR:-/opt/actionpotential}"
REGION="${AWS_REGION:-ap-south-1}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/health}"
cd "$APP_DIR"

# SSM returns at most ~24,000 characters of stdout, so keep the full output on the host as well.
exec > >(tee -a "$APP_DIR/deploy.log") 2>&1
echo "deploy: $(date -u +%FT%TZ) starting, tag $TAG"

on_exit() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "deploy: failed with exit code $status; container state and recent logs follow (full output: $APP_DIR/deploy.log)" >&2
    docker compose ps -a >&2 || true
    docker compose logs --tail 40 web worker scheduler >&2 || true
  fi
}
trap on_exit EXIT

PREVIOUS=""
[ -f .current-tag ] && PREVIOUS="$(cat .current-tag)"

"$APP_DIR/load-env.sh"
aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY" > /dev/null

export REGISTRY
export IMAGE_TAG="$TAG"
docker compose pull --quiet web worker scheduler

echo "deploy: running migrations with image $TAG"
docker compose run --rm --no-deps web sh -c 'node --experimental-strip-types scripts/migrate.ts "$DATABASE_MIGRATION_URL"'

wait_healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS -m 5 "$HEALTH_URL" -H 'X-Forwarded-For: 127.0.0.1' > /dev/null; then return 0; fi
    sleep 4
  done
  return 1
}

docker compose up -d --remove-orphans
if wait_healthy; then
  echo "$TAG" > .current-tag
  echo "deploy: healthy on $TAG"
  exit 0
fi

echo "deploy: /api/health failed on $TAG" >&2
if [ -n "$PREVIOUS" ]; then
  echo "deploy: rolling back to $PREVIOUS" >&2
  export IMAGE_TAG="$PREVIOUS"
  docker compose up -d --remove-orphans
  if wait_healthy; then echo "deploy: rolled back to $PREVIOUS and healthy" >&2; else echo "deploy: rollback also unhealthy" >&2; fi
else
  echo "deploy: no previous release to roll back to" >&2
fi
exit 1
