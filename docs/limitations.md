# Current limitations

- Lexical retrieval is real SQLite FTS5/BM25; semantic retrieval and hybrid fusion are not implemented.
- The development corpus is imported from complete PG-19 source files. Passage records are now written to a temporary SQLite FTS index in bounded batches while one source book is processed at a time. Full-corpus indexing has not been run or benchmarked; one unusually large book and SQLite index optimization still determine peak per-process memory.
- The default import uses PG-19 metadata. Optional Gutenberg RDF enrichment adds catalog fields to the normalized metadata store. Original and edition dates require independently sourced metadata.
- Citation positions count Unicode code points in the downloaded UTF-8 text with original line endings preserved. They are not byte offsets or printed pages. Bibliographic styles use only the metadata available in the corpus. Previous corpus generations are not retained.
- There is no relevance judgment set or benchmark result. PG-19's language-modeling splits do not supply search relevance judgments.
- Saved passages use browser local storage and are not synced across devices.
- A Go public API, Rust/Tantivy service, semantic retrieval, Qdrant index, and corpus analytics are not provided.
