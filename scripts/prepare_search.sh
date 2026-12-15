#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
profile=$(python3 -c 'import json; print(json.load(open("data/processed/corpus.json"))["profile"])')
generation=$(python3 -c 'import json; print(json.load(open("data/processed/corpus.json"))["generation"])')
case "$profile" in dev|research|full) ;; *) echo "Invalid corpus profile" >&2; exit 1 ;; esac
case "$generation" in *[!a-f0-9]*|'') echo "Invalid corpus generation" >&2; exit 1 ;; esac
temporary=$(mktemp)
trap 'rm -f "$temporary"' EXIT HUP INT TERM
snapshot=$(python3 scripts/export_search_metadata.py data/processed/corpus.json \
  "${FOLIO_METADATA_DATABASE:-data/indexes/folio-metadata.sqlite}" "$temporary")
case "$snapshot" in base) ;; *[!a-f0-9]*|'') echo "Invalid metadata snapshot" >&2; exit 1 ;; esac
index="data/indexes/tantivy-$generation-$snapshot"
cargo build --release --locked -p folio-indexer -p folio-search >&2
if [ ! -d "$index" ]; then
  target/release/folio-indexer "data/manifests/pg19-$profile.json" "$temporary" data/raw/pg19 "$index"
fi
printf '%s\n' "$index"
