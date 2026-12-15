# Current limitations

- Lexical retrieval uses Tantivy BM25. Hybrid fusion is available when a semantic search provider is configured.
- The development corpus is imported from complete PG-19 source files. Passage records are written to a citation catalog in bounded batches while one source book is processed at a time. Full-corpus indexing has not been run or benchmarked; processing a large source book can increase peak memory.
- The default import uses PG-19 metadata. Optional Gutenberg RDF enrichment adds catalog fields to the normalized metadata store. Original and edition dates require independently sourced metadata.
- Citation positions count Unicode code points in the downloaded UTF-8 text with original line endings preserved. They are not byte offsets or printed pages. Bibliographic styles use only the metadata available in the corpus. Previous corpus generations are not retained.
- There is no relevance judgment set or benchmark result. PG-19's language-modeling splits do not supply search relevance judgments.
- Saved passages use browser local storage and are not synced across devices.
- Passage encoding and reranking are available locally. Vector indexing and nearest-neighbor retrieval require a configured provider.
