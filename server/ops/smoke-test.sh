#!/usr/bin/env bash
# Runs a built server image and checks it: server/ops/smoke-test.sh <image>
# Removes the container and volume it makes.
set -euo pipefail

image="${1:?Usage: smoke-test.sh <image>}"
name="lander-smoke-$$"
volume="$name-data"
# Made-up values that satisfy the production checks. Nothing here sends mail.
env=(
  --env AUTH_SECRET=smoke-test-secret-that-is-used-nowhere-else
  --env RESEND_API_KEY=re_smoke_test
  --env MAIL_FROM=smoke@example.com
  --env MAIL_REPLY_TO=smoke@example.com
)

cleanup() {
  status=$?
  if [[ $status -ne 0 ]]; then docker logs "$name" 2>&1 || true; fi
  docker rm --force "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "Smoke test failed: $1" >&2
  exit 1
}

start() {
  local state port
  docker run --detach --name "$name" --publish 127.0.0.1::3000 --volume "$volume:/data" \
    "${env[@]}" "$image" >/dev/null
  for _ in $(seq 60); do
    state=$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' "$name")
    case "$state" in
      'running healthy') break ;;
      running*) sleep 1 ;;
      *) fail "the container is $state" ;;
    esac
  done
  [[ $state == 'running healthy' ]] || fail 'the HEALTHCHECK never passed'
  port=$(docker port "$name" 3000/tcp)
  [[ $(curl --fail --silent --show-error "http://$port/health") == '{"ok":true}' ]] ||
    fail '/health did not answer from outside the container'
}

# The server has to shut down on SIGTERM rather than be killed.
stop() {
  docker stop "$name" >/dev/null
  [[ $(docker inspect --format '{{.State.ExitCode}}' "$name") == 0 ]] ||
    fail 'the server did not exit cleanly'
  docker rm "$name" >/dev/null
}

start
[[ $(docker exec "$name" id -u) != 0 ]] || fail 'the image user is root'
[[ $(docker exec "$name" stat -c %u /proc/1) != 0 ]] || fail 'the server runs as root'

# The first dump is written just after startup.
for _ in $(seq 30); do
  docker exec "$name" sh -c 'ls /data/objects/dumps/*.gz' >/dev/null 2>&1 && break
  sleep 1
done

# Sharp has to load and convert in the image, as the user that the server runs as.
photo="$(dirname "${BASH_SOURCE[0]}")/../../.storybook/public/story-photos/mountain.webp"
output=$(docker exec --interactive "$name" npm run --silent photo-check <"$photo") ||
  fail 'a picture was not converted'
[[ $output == *'"thumbnailBytes":'* ]] || fail "a picture was not converted: $output"
if docker exec "$name" test -e node_modules/vitest; then
  fail "better-auth's optional peers are in the image"
fi

docker exec "$name" npm run restore -- latest --to /data/restored.sqlite
for command in export-account show-entitlement delete-account delete-photos; do
  output=$(docker exec "$name" npm run "$command" -- nobody@example.com 2>&1) &&
    fail "$command accepted an account that does not exist"
  [[ $output == *'Account not found'* ]] || fail "$command did not run: $output"
done

# A new container on the same volume, as after an update.
stop
docker run --rm --volume "$volume:/data" "${env[@]}" "$image" \
  npm run restore -- latest --to /data/lander.sqlite --replace
start
docker exec "$name" test -f /data/restored.sqlite || fail 'the volume did not keep its data'
stop

echo 'Smoke test passed'
