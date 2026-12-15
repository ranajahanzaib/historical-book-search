#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
search_pid=
api_pid=
cleanup() {
  if [ -n "$api_pid" ]; then kill "$api_pid" 2>/dev/null || true; fi
  if [ -n "$search_pid" ]; then kill "$search_pid" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
wait_for() {
  url=$1
  pid=$2
  attempts=0
  until curl -fsS "$url" >/dev/null 2>&1; do
    if ! kill -0 "$pid" 2>/dev/null || [ "$attempts" -ge 30 ]; then
      echo "Service failed to start: $url" >&2
      exit 1
    fi
    attempts=$((attempts + 1))
    sleep 1
  done
}
if [ -z "${FOLIO_API_URL:-}" ]; then
  if [ -z "${FOLIO_SEARCH_URL:-}" ]; then
    index=$(sh scripts/prepare_search.sh)
    address=${FOLIO_SEARCH_ADDR:-127.0.0.1:3010}
    export FOLIO_SEARCH_URL="http://$address"
    target/release/folio-search "$index" data/raw/pg19 "$address" &
    search_pid=$!
    wait_for "$FOLIO_SEARCH_URL/health" "$search_pid"
  fi
  (cd services/api && go build -o ../../target/folio-api ./cmd/server)
  address=${FOLIO_API_ADDR:-127.0.0.1:3020}
  export FOLIO_API_URL="http://$address"
  port=${PORT:-3006}
  export FOLIO_PUBLIC_ORIGIN=${FOLIO_PUBLIC_ORIGIN:-http://localhost:$port}
  target/folio-api -root "$root" -listen "$address" &
  api_pid=$!
  wait_for "$FOLIO_API_URL/api/v1/health" "$api_pid"
fi
PORT=${PORT:-3006} pnpm dev
