# Lexical search service

The Rust search service uses Tantivy for BM25 retrieval. The index is built from verified full source files. It retains the existing line-group passage IDs and character ranges so previously published citations continue to resolve. The SQLite passage catalog remains available to the citation and metadata tools.

For semantic-provider integration, reciprocal rank fusion, and reranker behavior, see [hybrid ranking](hybrid-ranking.md).

## Local setup

Install Rust 1.90 or later, Python 3, Node.js and pnpm. Import a corpus first.

```bash
make setup
make download PROFILE=dev COUNT=100
make dev
```

The first start builds the Rust binaries and a generation-specific index under `data/indexes`. Subsequent starts reuse it. If a completed Gutenberg metadata snapshot exists for the corpus, the build includes its authors, subjects and languages. A new metadata snapshot produces a separate index. Missing metadata stays absent. The service listens on `127.0.0.1:3010` by default. Set `FOLIO_SEARCH_ADDR` to change the local address, or set `FOLIO_SEARCH_URL` to use an already running service.

To build without starting the web app, run `make search-index`. The command prints the index directory. To build manually, pass the manifest, corpus JSON, raw root and a new destination directory to `folio-indexer`. The corpus and manifest generations and each source checksum and size are verified before the index is published.

```bash
cargo build --release --locked -p folio-indexer -p folio-search
target/release/folio-indexer data/manifests/pg19-dev.json \
  data/processed/corpus.json data/raw/pg19 /tmp/folio-index
target/release/folio-search /tmp/folio-index data/raw/pg19
```

The manual command uses metadata present in the supplied corpus JSON. To include the catalog snapshot, first run `scripts/export_search_metadata.py CORPUS DATABASE OUTPUT`.

## Query API

Send JSON to `POST /internal/search`. The service returns ranked results, a total and the corpus generation.

```bash
curl -s http://127.0.0.1:3010/internal/search \
  -H 'Content-Type: application/json' \
  -d '{"query":"text:public* AND year:[1800 TO 1850]","splits":["train"],"limit":20}'
```

Queries support implicit AND, `AND`, `OR`, `NOT`, parentheses, quoted phrases, prefix `*`, fuzzy terms such as `publick~1`, and phrase proximity such as `"electric light"~2`. Fields include `text`, `normalized_text`, `title`, `authors`, `subjects`, `chapter_titles`, `book_id`, `split`, `language` and `year`. Prefixes require two characters and fuzzy distance is limited to two. Proximity permits up to eight positions of movement.

Optional request fields include `year_from`, `year_to`, `language`, `splits`, `limit` and `offset`. Year bounds are inclusive. Unknown years do not match a year filter. Set `exact` to true for case-insensitive literal substring matching within passages. This mode scans matching stored passages and can be slower than indexed queries. Limits are 1–100 and offsets are capped at 10,000.

`GET /health` returns the active generation and index version. The web route checks the generation before returning results.

## Cross-boundary quotations

Send a quote to `POST /internal/quotations`. Omit `book_id` and `split` to search the indexed corpus. Supply either to narrow the scan.

```bash
curl -s http://127.0.0.1:3010/internal/quotations \
  -H 'Content-Type: application/json' \
  -d '{"book_id":"10","split":"train","quote":"In the beginning","mode":"exact","limit":5}'
```

Exact mode matches original source bytes. Approximate mode normalizes Unicode, case, punctuation and line-break hyphenation, then uses bounded character edit distance. Set `max_distance` to 0–3. Results include source checksums and original byte, character, UTF-16 and token spans. Source files are verified before matching. Corpus-wide scans can be expensive and are intended for local use.

## Verification

```bash
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
```

The service tests cover query operators, filters, literal matching, source integrity and quotations spanning passage boundaries.

## Historical spellings and ranking details

The public search endpoint accepts `variants` as a JSON object mapping a query word to up to four alternatives. Alternatives are matched alongside the original word in lexical clauses and quoted phrases, preserving phrase order and proximity. Prefix and fuzzy clauses retain their original meanings. Exact substring searches cannot use variants. The original passage text and citation offsets remain unchanged.

Use `GET /api/v1/search/variants?q=public` to obtain suggestions. Dictionary entries link to their source in `services/api/internal/api/spellings.json`. Rules such as replacing a final `-ick` with `-ic` are labeled heuristic. The web editor lets readers select, edit, remove or add alternatives before searching.

Set `explain=true` on search requests to include available BM25 scores, lexical and semantic ranks, vector similarity, fusion and reranker scores, matching terms and applied filters. Matching terms are the indexed tokens present in the returned document fields for positive query clauses. A phrase or metadata field can contribute a term even when it does not occur in the displayed passage. Unavailable scores are omitted. Detailed matching is opt-in because it adds work per result.

Dictionary entries can also include explicitly labeled inflections, such as the plural forms of “automaton”. These are offered for exploration and are never applied automatically.
