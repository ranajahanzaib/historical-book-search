#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
cd "$root"
python3 - "$work/source.txt" <<'PY'
from pathlib import Path
import sys
source = Path("tests/fixtures/offsets.txt").read_bytes().replace(b"\r\n", b"\n")
Path(sys.argv[1]).write_bytes(source.replace(b"\n", b"\r\n"))
PY
cargo run --quiet --locked -p folio-ingestion --bin folio-ingest -- file \
  --input "$work/source.txt" --book-id 42 --snapshot fixture-v1 \
  --min-tokens 5 --target-tokens 7 --max-tokens 9 --overlap-tokens 2 \
  --dehyphenate --include-map --include-tokens --output "$work/document.json"
python3 tests/offsets/check.py "$work/source.txt" "$work/document.json"
node tests/offsets/check.mjs "$work/source.txt" "$work/document.json"
go run tests/offsets/check.go "$work/source.txt" "$work/document.json"
