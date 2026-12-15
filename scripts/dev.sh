#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
if [ -z "${FOLIO_SEARCH_URL:-}" ]; then
  index=$(sh scripts/prepare_search.sh)
  address=${FOLIO_SEARCH_ADDR:-127.0.0.1:3010}
  export FOLIO_SEARCH_URL="http://$address"
  target/release/folio-search "$index" data/raw/pg19 "$address" &
  search_pid=$!
  trap 'kill "$search_pid" 2>/dev/null || true' EXIT HUP INT TERM
  attempts=0
  until curl -fsS "$FOLIO_SEARCH_URL/health" >/dev/null 2>&1; do
    if ! kill -0 "$search_pid" 2>/dev/null || [ "$attempts" -ge 30 ]; then
      echo "Search service failed to start." >&2
      exit 1
    fi
    attempts=$((attempts + 1))
    sleep 1
  done
fi
PORT=${PORT:-3006} pnpm dev
