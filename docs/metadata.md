# Gutenberg metadata store

The metadata importer joins the active PG-19 corpus to Project Gutenberg's official RDF catalog by verified ebook ID. It writes a normalized SQLite database in WAL mode at `data/indexes/folio-metadata.sqlite`. The Tantivy search index can use a completed metadata snapshot, and the source files are never modified.

## Import

After importing a PG-19 corpus, download the official RDF archive and build the metadata store.

```bash
python3 scripts/gutenberg_metadata.py --download-catalog
```

The archive is cached in `data/metadata/rdf-files.tar.bz2`. Reuse a pinned local copy for reproducible imports.

```bash
python3 scripts/gutenberg_metadata.py --catalog data/metadata/rdf-files.tar.bz2
```

The importer also accepts a directory of `pg<ID>.rdf` files or one such file. Missing catalog records are marked as unmatched. A mismatched embedded ebook ID fails the import. The corpus command can run enrichment after indexing by supplying `--gutenberg-catalog PATH`.

```bash
python3 scripts/prepare_corpus.py --profile dev --count 100 \
  --gutenberg-catalog data/metadata/rdf-files.tar.bz2
```

## Dates and provenance

PG-19 publication years are stored as `pg19_publication` with year precision. Gutenberg's `issued` field is stored as `digital_release` and is never treated as a print publication date. Import time is recorded in UTC. Unknown dates remain absent.

To add independently sourced original or edition dates, pass `--date-metadata PATH`. The JSON object is keyed by Gutenberg ID. Each entry requires a kind, value, precision and provenance.

```json
{
  "42": [
    {
      "kind": "original_publication",
      "value": "1890",
      "precision": "year",
      "provenance": "Bibliographic source reference"
    }
  ]
}
```

Supported date kinds are `original_publication` and `edition_publication`. Supported precision values are `year`, `month` and `day`, with matching ISO date values. The example illustrates the input format only.

## Schema and access

The schema is defined in `scripts/metadata_schema.sql`. Snapshots retain catalog checksums, date provenance and source records. Books link to agents with roles, subjects, languages, bookshelves, rights, alternate titles and source URLs. Catalog fields are stored as supplied. Catalog rights statements do not establish rights in every jurisdiction.

Chapters use conservative heading detection and include a source section for unclassified text. Paragraphs are blank-line-delimited source spans. Passages retain the existing index IDs and verified Unicode character offsets, with links to overlapping paragraphs. Heading detection can include contents entries and does not establish a verified chapter hierarchy.

Imports use a single transaction after schema initialization. Repeating identical inputs reuses the completed snapshot. Changed catalog or date inputs create a new snapshot. WAL files may appear alongside the database while it is open. Back up the database using SQLite's backup facilities.

```bash
python3 scripts/query_metadata.py 10476
```

The read-only endpoint `/api/metadata/10476` returns the latest completed snapshot for the active corpus generation. Supply `?snapshot=SHA256` to read an older snapshot for the same generation. The source reader displays catalog authors when available.

Set `FOLIO_METADATA_DATABASE` to use a different database path for the importer and web reader. The command-line `--database` option takes precedence.

## Evaluation records

Store supplied query text, judgments, ranked results and computed metrics with explicit versions. Passage IDs must exist in the specified imported generation. Query files use TSV columns `query_id` and `query_text`. Judgment and run formats are described in [search evaluation](evaluation.md).

```bash
python3 scripts/store_evaluation.py \
  --database data/indexes/folio-metadata.sqlite --generation GENERATION \
  --queries queries.tsv --qrels qrels.tsv --run run.tsv \
  --query-set-version QUERIES_VERSION --judgment-version JUDGMENTS_VERSION \
  --retrieval-config CONFIG --k 10
```

Repeated identical inputs reuse the evaluation run. Macro metrics use an empty query ID in `evaluation_metrics`.

## Source

The [official offline catalog documentation](https://www.gutenberg.org/ebooks/offline_catalogs.html) describes the RDF archive and its date semantics. See [dataset provenance](dataset.md) for PG-19 source terms.
