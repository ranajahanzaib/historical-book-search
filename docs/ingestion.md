# Corpus ingestion

The importer obtains complete PG-19 books from the published Google Cloud Storage bucket. It does not synthesize book text or fetch a different book by title. See [dataset provenance](dataset.md) before redistributing downloaded text.

## Requirements and profiles

Install the tools listed in the [README](../README.md#quick-start). Corpus acquisition requires internet access and enough local storage for the selected raw books and generated indexes. The repository does not yet have measured full-corpus storage or runtime figures.

```bash
make download PROFILE=dev COUNT=100
```

The `dev` profile selects up to 300 training books at evenly spaced positions in sorted numeric order, plus the first sorted validation and test books when available. The default is 100 training books. `research` selects the requested number of training books and does not add held-out books. `full` selects every listed object from all three splits; its `COUNT` value is ignored.

```bash
make download PROFILE=research COUNT=3000
make download PROFILE=full
```

`--count` must be a positive integer. A dev request larger than 300 is capped at 300 training books. The full profile contains the published 28,602 training, 50 validation, and 100 test files when all source objects are available.

## Verification and outputs

Downloads are pinned to object generations. Interrupted `.part` downloads resume with HTTP Range requests. The importer checks the expected byte count and provider MD5 before moving a source file into place, then records SHA-256 in `data/manifests/pg19-<profile>.json`.

The run writes:

- `data/raw/pg19/<split>/<book-id>.txt`: original UTF-8 source bytes.
- `data/manifests/pg19-<profile>.json`: selected source identities, object generations, URLs, sizes, checksums, and corpus generation.
- `data/processed/corpus.json` and `corpus-status.json`: book records and active generation.
- `data/indexes/pg19-search.sqlite`: passage lookup database used by the API.

The imported files and indexes are ignored by Git. Rerun the same download command after an interruption. Existing files are rechecked and reused only when they match the source size and MD5. A successful import replaces the passage database from a temporary SQLite file.

The active Tantivy index is built when `make dev` starts, or explicitly with `make search-index`. Its generation-specific directory is `data/indexes/tantivy-<generation>-<metadata-snapshot>/`. The indexer checks each source against the manifest before indexing. See [search engine](search-engine.md) for query syntax and [text segmentation](text-segmentation.md) for offsets.

## Optional catalog enrichment

Gutenberg catalog enrichment is separate from PG-19 acquisition. Download the catalog and create a snapshot with:

```bash
python3 scripts/gutenberg_metadata.py --download-catalog
python3 scripts/gutenberg_metadata.py --catalog data/metadata/rdf-files.tar.bz2
```

The metadata importer joins by verified ebook identifier. It preserves provenance and does not treat a digital release date as an original publication date. See [metadata storage](metadata.md).
