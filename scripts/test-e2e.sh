#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export POSTGRES_DB=esoguwrapped_e2e POSTGRES_USER=wrapped POSTGRES_PASSWORD=wrapped POSTGRES_PORT=0
compose=(docker compose --env-file /dev/null -f docker-compose.dev.yml -p "esoguwrapped-e2e-$$")
SERVER_PID=""
SERVER_LOG="$(mktemp -t esoguwrapped-e2e-server.XXXXXX.log)"

stop_server() {
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
    SERVER_PID=""
  fi
}

cleanup() {
  local status=$?
  stop_server
  rm -f "$SERVER_LOG"
  if ! "${compose[@]}" down --volumes; then status=1; fi
  exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" up --wait --wait-timeout 45
address=$("${compose[@]}" port db 5432)
E2E_DATABASE_URL="postgres://wrapped:wrapped@${address}/esoguwrapped_e2e"

DATABASE_URL="$E2E_DATABASE_URL" npm run db:migrate
DATABASE_URL="$E2E_DATABASE_URL" npm run seed:fake -- --count 60 --seed 42
E2E_DATABASE_URL="$E2E_DATABASE_URL" ./node_modules/.bin/tsx tests/e2e/seed-reveal.ts

E2E_ADMIN_PASSWORD="e2e-admin-pass-2026"
ADMIN_PASSWORD_HASH=$(./node_modules/.bin/tsx -e "import { hashPassword } from './src/server/password'; hashPassword(process.argv[1]).then((h) => process.stdout.write(h));" "$E2E_ADMIN_PASSWORD")
E2E_PORT=$(node -e 'const net = require("node:net"); const s = net.createServer(); s.listen(0, "127.0.0.1", () => { process.stdout.write(String(s.address().port)); s.close(); });')
E2E_BASE_URL="http://127.0.0.1:${E2E_PORT}"

start_server() {
  local now_override=$1
  stop_server
  : > "$SERVER_LOG"
  DATABASE_URL="$E2E_DATABASE_URL" \
  DATA_SOURCE="live" \
  MOCK_EXTERNAL="1" \
  TRUST_PROXY="1" \
  NOW_OVERRIDE="$now_override" \
  APP_SECRET="e2e-secret-0123456789-abcdefghijklmnopqrstuvwxyz" \
  APP_ORIGIN="$E2E_BASE_URL" \
  KVKK_CONTROLLER_NAME="ESOGÜ Müzik Kulübü" \
  KVKK_CONTACT="kvkk@example.com" \
  ADMIN_PASSWORD_HASH="$ADMIN_PASSWORD_HASH" \
  ./node_modules/.bin/next dev -H 127.0.0.1 -p "$E2E_PORT" >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!

  local ready=0
  for _ in $(seq 1 60); do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "next dev beklenmedik şekilde sonlandı:" >&2
      cat "$SERVER_LOG" >&2
      exit 1
    fi
    if curl -sf "${E2E_BASE_URL}/kvkk" >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done
  if ((ready == 0)); then
    echo "next dev 60 saniyede hazır olmadı:" >&2
    cat "$SERVER_LOG" >&2
    exit 1
  fi
}

export E2E_BASE_URL E2E_ADMIN_PASSWORD

# Faz 1: Açılış öncesi (2026-12-05)
start_server "2026-12-05T12:00:00+03:00"
./node_modules/.bin/playwright test tests/e2e/app.spec.ts tests/e2e/reveal-privacy.spec.ts tests/e2e/first-party-network.spec.ts tests/e2e/mobile-layout.spec.ts tests/e2e/optional-name.spec.ts tests/e2e/hero-cta.spec.ts tests/e2e/intro.spec.ts tests/e2e/link-preview.spec.ts

# Faz 2: Açılış sonrası (2026-12-13)
start_server "2026-12-13T12:00:00+03:00"
./node_modules/.bin/playwright test tests/e2e/post-reveal.spec.ts tests/e2e/hero-cta.spec.ts
