#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export POSTGRES_DB=esoguwrapped_test POSTGRES_USER=wrapped POSTGRES_PASSWORD=wrapped POSTGRES_PORT=0
compose=(docker compose --env-file /dev/null -f docker-compose.dev.yml -p "esoguwrapped-test-$$")

cleanup() {
  local status=$?
  if ! "${compose[@]}" down --volumes; then status=1; fi
  exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" up --wait --wait-timeout 45
address=$("${compose[@]}" port db 5432)
export TEST_DATABASE_URL="postgres://wrapped:wrapped@${address}/esoguwrapped_test"
DATABASE_URL="$TEST_DATABASE_URL" npm run db:migrate
./node_modules/.bin/vitest run tests/integration --reporter=verbose "$@"
