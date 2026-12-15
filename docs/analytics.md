# Corpus analytics

The analytics pipeline turns a local PG-19 import and a Project Gutenberg catalog snapshot into Parquet tables, DuckDB queries and downloadable reports. It verifies source checksums while checking passage offsets. It leaves the source files and search index unchanged.

## Build

Install [uv](https://docs.astral.sh/uv/) and import a corpus first with `make download PROFILE=dev COUNT=100`. Then download the official catalog and build the artifacts.

```bash
uv run --locked --project pipelines/analytics python pipelines/analytics/build.py --download-catalog
```

For reproducible runs, retain the downloaded catalog and pass its path explicitly. The catalog SHA-256 is recorded in the output manifest.

```bash
uv run --locked --project pipelines/analytics python pipelines/analytics/build.py \
  --catalog data/metadata/pg-catalog.csv.gz --replace
```

Plain CSV and gzip-compressed CSV are supported. The input must contain the Gutenberg catalog columns `Text#`, `Type`, `Title`, `Language`, `Authors` and `Subjects`. Only text records are included. The pipeline joins records by Gutenberg ID. A missing match remains visible in the book table and report.

Outputs default to `data/analytics/<generation>/`. Use `--output PATH` to choose another directory. Existing output is preserved unless `--replace` is supplied, and replacement requires a managed analytics manifest. Generated data is excluded from Git.

## Artifacts

- `books.parquet` contains split, publication year, character and byte lengths, source checksum and catalog match status.
- `passages.parquet` contains source offsets, word lengths, offset validity, segmentation confidence and normalized text hashes.
- `book_authors.parquet`, `book_subjects.parquet` and `book_languages.parquet` provide book-level coverage.
- `unmatched_catalog.parquet` lists Gutenberg text records outside the imported corpus. Corpus books without a catalog match are marked in `books.parquet`.
- `distributions.parquet` includes splits, publication centuries, book and passage lengths, confidence, authors, subjects and languages.
- `report.md`, `report.json` and `limitations.md` summarize ingestion and quality. `analytics-manifest.json` records input and artifact checksums and the DuckDB version.
- `queries.sql` contains example DuckDB queries. Run them from the output directory to resolve the relative Parquet paths.

When the web app runs, download the current generation's report at `/api/analytics/report` or `/api/analytics/report?format=json`. Download the limitations summary at `/api/analytics/report?document=limitations`. These endpoints return 404 until the default output has been generated.

## Interpretation

Character offsets count Unicode code points. Confidence is a heuristic averaging three signals, namely a whitespace boundary at each end and a length of 150–300 words. It is not a calibrated probability. Duplicate source detection compares raw byte checksums. Duplicate passage detection compares whitespace-normalized, case-folded text. Neither detects approximate duplicates.

Publication periods use PG-19 years where available. Gutenberg release dates describe digital releases and are not substituted for print dates. Catalog texts outside the imported corpus are expected. Missing fields remain unknown. Review the [official catalog documentation](https://www.gutenberg.org/ebooks/offline_catalogs.html) and [dataset provenance](dataset.md) for source terms.

## Tests

```bash
uv run --locked --project pipelines/analytics python -m unittest discover -s tests -v
```
