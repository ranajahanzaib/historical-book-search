# Text segmentation and offsets

Source text is preserved as UTF-8. Passage IDs and citation offsets refer to the downloaded PG-19 text, including its original line endings. Normalized text is an additional indexed field; normalization does not rewrite the source shown in the reader.

## Coordinate systems

`crates/segmentation::SourceIndex` maps boundaries among:

- UTF-8 byte offsets, used to slice the file safely.
- Unicode scalar-value character offsets, used by the API and reader.
- UTF-16 code-unit offsets, useful to browser clients.
- Unicode word-token offsets, used by passage configuration.

Ranges are zero-based and half-open: the start is included and the end is excluded. A byte position inside a multi-byte UTF-8 character is not a valid boundary. The reader reports source character offsets, not printed page numbers.

## Passage boundaries

The corpus importer groups wrapped source lines until about 180 whitespace-separated words, then stores a span that covers the original source. The Rust Tantivy indexer reproduces those compatible line-group spans so established passage IDs and citations remain stable. It trims leading and trailing whitespace from the indexed span but leaves all source bytes untouched.

The Rust segmentation library also offers configurable passage construction. Its defaults are 150 minimum, 220 target, 300 maximum, and 30 overlapping tokens. It prefers paragraph or sentence boundaries near the target while keeping the configured maximum. The active Tantivy indexer uses the compatibility grouping instead of these defaults.

## Structure and normalized fields

The structural segmenter identifies likely part, volume, book, chapter, section, preface, and appendix headings. It also records paragraph and sentence spans with confidence values. This is heuristic structure: a contents page can be mistaken for a heading, and confidence is not a proof that a hierarchy is correct.

The index stores the source passage and a normalized copy. Normalization uses Unicode NFKC, lowercases text, maps common curly quotes and dash variants, collapses whitespace, and drops trailing whitespace. Optional dehyphenation joins a word split across a line break only when letters occur on both sides. A character-range map associates every normalized character with the original source span.

The public lexical index uses normalized text for matching and source text for displayed hits. Citation verification reads the original source and checks the recorded character span. See [citations](citations.md) and [search](search-engine.md).
