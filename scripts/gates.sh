#!/usr/bin/env bash
set -uo pipefail
cd "$(dirname "$0")/.."

results=()
failures=0

run() {
  local name=$1
  shift
  if "$@"; then
    results+=("PASS  $name")
  else
    results+=("FAIL  $name")
    failures=$((failures + 1))
  fi
}

run "TypeScript" ./node_modules/.bin/tsc --noEmit
run "ESLint" npm run lint -- --max-warnings=0
run "Vitest (unit + integration)" npm test
run "Next build" npm run build
run "Playwright E2E" npm run test:e2e

printf '\nGates — %s/%s passed\n' "$((${#results[@]} - failures))" "${#results[@]}"
printf '%s\n' "${results[@]}"
if ((failures > 0)); then exit 1; fi
