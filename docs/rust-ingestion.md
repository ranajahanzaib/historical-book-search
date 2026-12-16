# Rust ingestion and segmentation

The Rust workspace reads complete UTF-8 source files without modifying them. It produces a source record, normalized text, structural spans, and overlapping passages. The [search service](search-engine.md) uses compatible passage identifiers for existing citations.

The `folio-ingest` CLI emits JSON documents for inspection and downstream processing. The active Tantivy index build uses the same `crates/segmentation` source-offset primitives while preserving the published line-group passage IDs. See [the full corpus ingestion flow](ingestion.md) and [segmentation and offset conventions](text-segmentation.md).

## Build and run

Install Rust 1.90 or later. From the repository root, run the CLI on a source file with a book ID and a snapshot identifier.

```bash
cargo run --locked --release -p folio-ingestion --bin folio-ingest -- file \
  --input data/raw/pg19/train/10.txt --book-id 10 --snapshot local-v1 \
  --output /tmp/book-10.json
```

For a prepared PG-19 manifest, use batch mode. The manifest must contain a `selected` list with book IDs, splits, SHA-256 checksums and byte sizes. If it has no `generation`, supply `--snapshot` explicitly.

```bash
cargo run --locked --release -p folio-ingestion --bin folio-ingest -- batch \
  --manifest data/manifests/pg19-dev.json --raw-root data/raw/pg19 \
  --snapshot local-v1 --output /tmp/pg19-passages.ndjson
```

Batch mode reads one book at a time and checks its size and checksum before emitting it. Each output line is a JSON document. File mode emits one JSON document and accepts `--sha256` for verification. Without `--output`, output goes to standard output and may be partial on failure. Output files must be new. A failed run removes the output file it created.

## Options and output

The default passage size is 150–300 source tokens, targeting 220 with 30 tokens of overlap. Change these using `--min-tokens`, `--target-tokens`, `--max-tokens` and `--overlap-tokens`. Require a positive minimum, ascending size limits and overlap smaller than the minimum. Short books and final passages may fall below the minimum. Passage boundaries prefer nearby paragraphs and sentences.

Normalization applies Unicode NFKC, whitespace collapse, lowercase and common punctuation folding. Use `--case-sensitive` or `--keep-punctuation` to disable the respective transformations. `--dehyphenate` joins alphabetic words split by a hyphen and line break. Source text and passage text remain unchanged.

The source record includes the book ID, snapshot, optional source revision and URL, SHA-256, encoding, byte size, character count and processing version. Passage IDs derive from the source identity, processing version, passage configuration and source offsets. Structural headings include parts, volumes, books, chapters, sections, prefaces and appendices. Heading and sentence detection use heuristics, and heading confidence values are heuristic scores rather than calibrated probabilities. Tables of contents and unusual typography can require review.

## Offset conventions

All source ranges are zero-based and half-open. Each span records UTF-8 byte offsets, Unicode scalar offsets, UTF-16 code-unit offsets and a range of source tokens. Tokens are Unicode word segments from the original text, excluding separators. Rust and Go can slice by bytes, Python can slice by Unicode scalar offsets, and JavaScript can slice by UTF-16 offsets.

Use `--include-tokens` to emit the token index and `--include-map` to emit one source character range per normalized Unicode scalar. A normalized character can cover multiple source characters, and several normalized characters can share a source range. These options increase output size substantially.

## Verification

```bash
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked
sh scripts/check_offsets.sh
```

The offset check also requires Python 3, Node.js and Go. It validates source spans and token offsets against a Unicode and CRLF fixture in each runtime.
